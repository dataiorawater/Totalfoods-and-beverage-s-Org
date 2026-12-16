import { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabaseClient } from './supabaseClient';

export interface VoiceParticipant {
  userId: string;
  name: string;
  roleName: string;
  roleColor: string;
  avatar?: string;
  isMuted: boolean;
  isDeafened: boolean;
  isSpeaking: boolean;
  connectionState: 'self' | 'connecting' | 'connected' | 'reconnecting';
  joinedAt: string;
}

export interface VoiceMeetingCallbacks {
  onParticipantsChange: (participants: VoiceParticipant[]) => void;
  onStatusChange: (status: 'idle' | 'connecting' | 'connected' | 'error', error?: string | null) => void;
  onAudioBlockedChange?: (blocked: boolean) => void;
}

interface PeerEntry {
  peerId: string;
  pc: RTCPeerConnection;
  audioEl: HTMLAudioElement;
  pendingCandidates: RTCIceCandidateInit[];
  remoteAnalyser?: AnalyserNode;
  remoteSource?: MediaStreamAudioSourceNode;
  retryCount: number;
  lastNegotiationAt: number;
  disconnectTimer: number | null;
  connectionState: 'connecting' | 'connected' | 'reconnecting';
}

const FALLBACK_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:openrelay.metered.ca:80' },
  {
    urls: [
      'turn:openrelay.metered.ca:80',
      'turn:openrelay.metered.ca:443',
      'turn:openrelay.metered.ca:443?transport=tcp',
    ],
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
];

const SPEAKING_RMS_THRESHOLD = 0.022;
const MAX_PEER_RETRIES = 4;

let cachedClientIce: { servers: RTCIceServer[]; expiresAt: number } | null = null;

function isValidIceUrl(url: unknown): url is string {
  return typeof url === 'string' && /^(turns?|stuns?):/i.test(url.trim());
}

function sanitizeClientIceServers(rawList: unknown): RTCIceServer[] {
  if (!Array.isArray(rawList)) return [];
  const valid: RTCIceServer[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    let urls: string | string[] | null = null;
    if (isValidIceUrl(rec.urls)) {
      urls = rec.urls.trim();
    } else if (Array.isArray(rec.urls)) {
      const filtered = rec.urls.filter(isValidIceUrl).map((u) => u.trim());
      if (filtered.length > 0) urls = filtered;
    }
    if (!urls) continue;
    const entry: RTCIceServer = { urls };
    if (typeof rec.username === 'string' && rec.username.trim()) {
      entry.username = rec.username.trim();
    }
    if (typeof rec.credential === 'string' && rec.credential.trim()) {
      entry.credential = rec.credential.trim();
    }
    valid.push(entry);
  }
  return valid;
}

async function fetchIceFromSupabaseEdgeFunction(): Promise<RTCIceServer[] | null> {
  const supabase = getSupabaseClient();
  if (!supabase) return null;

  let timeoutId: number | null = null;
  try {
    const invokePromise = supabase.functions.invoke('voice-ice', {
      method: 'POST',
      body: {},
    });
    const timeoutPromise = new Promise<null>((resolve) => {
      timeoutId = window.setTimeout(() => resolve(null), 3500);
    });
    const result = await Promise.race([invokePromise, timeoutPromise]);
    if (!result || result.error || !result.data) return null;

    const payload = result.data as { success?: boolean; iceServers?: unknown };
    const sanitized = sanitizeClientIceServers(payload.iceServers);
    return sanitized.length > 0 ? sanitized : null;
  } catch {
    return null;
  } finally {
    if (timeoutId !== null) window.clearTimeout(timeoutId);
  }
}

async function fetchIceServers(): Promise<RTCIceServer[]> {
  if (cachedClientIce && Date.now() < cachedClientIce.expiresAt) {
    return cachedClientIce.servers;
  }

  // 1. Primary: Supabase Edge Function (`voice-ice`) using Supabase Secrets
  const supabaseIce = await fetchIceFromSupabaseEdgeFunction();
  if (supabaseIce && supabaseIce.length > 0) {
    cachedClientIce = {
      servers: supabaseIce,
      expiresAt: Date.now() + 5 * 60 * 1000,
    };
    return supabaseIce;
  }

  // 2. Secondary: Local / Vercel API route (`/api/chat?action=voice-ice`)
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch('/api/chat?action=voice-ice', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
      });
      if (res.ok) {
        const json = (await res.json()) as { success?: boolean; iceServers?: unknown };
        const sanitized = sanitizeClientIceServers(json?.iceServers);
        if (json?.success && sanitized.length > 0) {
          cachedClientIce = {
            servers: sanitized,
            expiresAt: Date.now() + 5 * 60 * 1000,
          };
          return sanitized;
        }
      }
    } finally {
      window.clearTimeout(timer);
    }
  } catch {
    // Fall back to built-in STUN + Open Relay TURN
  }

  // 3. Built-in fallback: Public STUN + Open Relay TURN (ports 80/443 TCP+UDP)
  return FALLBACK_ICE_SERVERS;
}

function computeRmsLevel(analyser: AnalyserNode, buffer: Uint8Array<ArrayBuffer>): number {
  analyser.getByteTimeDomainData(buffer);
  let sumSq = 0;
  for (let i = 0; i < buffer.length; i += 1) {
    const centered = (buffer[i] - 128) / 128;
    sumSq += centered * centered;
  }
  return Math.sqrt(sumSq / buffer.length);
}

export class VoiceMeetingEngine {
  private roomId: string | null = null;
  private selfMeta: Omit<
    VoiceParticipant,
    'isMuted' | 'isDeafened' | 'isSpeaking' | 'connectionState' | 'joinedAt'
  > | null = null;
  private joinedAt = '';
  private isMuted = false;
  private isDeafened = false;
  private isListenOnly = false;
  private isChannelSubscribed = false;
  private iceServers: RTCIceServer[] = FALLBACK_ICE_SERVERS;

  private localStream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private localSource: MediaStreamAudioSourceNode | null = null;
  private audioLevelTimer: number | null = null;
  private watchdogTimer: number | null = null;
  private helloRetryTimer: number | null = null;
  private analyserBuffer = new Uint8Array(new ArrayBuffer(256));

  private channel: RealtimeChannel | null = null;
  private peers = new Map<string, PeerEntry>();
  private presenceMeta = new Map<string, Omit<VoiceParticipant, 'isSpeaking' | 'connectionState'>>();
  private speakingMap = new Map<string, boolean>();
  private callbacks: VoiceMeetingCallbacks;
  private audioHostEl: HTMLDivElement | null = null;
  private audioBlocked = false;

  constructor(callbacks: VoiceMeetingCallbacks) {
    this.callbacks = callbacks;
  }

  public getActiveRoomId(): string | null {
    return this.roomId;
  }

  /**
   * Call inside a user click/tap gesture to unlock browser audio autoplay
   * (especially iOS Safari & Android Chrome) for all active remote voice streams.
   */
  public async unlockAudioPlayback(): Promise<void> {
    try {
      if (this.audioContext && this.audioContext.state === 'suspended') {
        await this.audioContext.resume();
      }
    } catch {
      // ignore
    }

    let anyBlocked = false;
    const playPromises: Promise<void>[] = [];
    this.peers.forEach((peer) => {
      peer.audioEl.muted = this.isDeafened;
      peer.audioEl.volume = 1;
      if (peer.audioEl.srcObject) {
        const p = peer.audioEl.play().catch(() => {
          anyBlocked = true;
        });
        playPromises.push(p);
      }
    });
    await Promise.all(playPromises);
    this.setAudioBlocked(anyBlocked);
  }

  public async join(
    roomId: string,
    me: {
      userId: string;
      name: string;
      roleName: string;
      roleColor: string;
      avatar?: string;
    }
  ): Promise<void> {
    if (this.roomId) {
      await this.leave();
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      throw new Error('ยังไม่ได้เชื่อมต่อ Supabase Realtime');
    }

    if (typeof RTCPeerConnection === 'undefined') {
      throw new Error('เบราว์เซอร์นี้ไม่รองรับ WebRTC สำหรับการคุยด้วยเสียง');
    }

    this.callbacks.onStatusChange('connecting', null);

    // Pre-create & resume AudioContext synchronously inside the user's click gesture
    this.initAudioContextDuringGesture();

    // Fetch STUN + TURN relay servers in parallel with microphone request
    const icePromise = fetchIceServers();

    let stream: MediaStream | null = null;
    let listenOnly = false;

    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
      } catch (err: any) {
        const errName = String(err?.name || '');
        if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
          // Device has no microphone -> allow joining in listen-only mode so user can still hear meeting
          listenOnly = true;
          stream = null;
        } else {
          const message =
            errName === 'NotAllowedError' || errName === 'PermissionDeniedError'
              ? 'ไม่ได้รับอนุญาตใช้ไมโครโฟน กรุณากดอนุญาตไมโครโฟนที่แถบที่อยู่ของเบราว์เซอร์แล้วลองใหม่'
              : 'ไม่สามารถเปิดไมโครโฟนได้ กรุณาตรวจสอบสิทธิ์ของเบราว์เซอร์';
          this.callbacks.onStatusChange('error', message);
          throw new Error(message);
        }
      }
    } else {
      listenOnly = true;
      stream = null;
    }

    this.iceServers = await icePromise;
    this.roomId = roomId;
    this.selfMeta = me;
    this.joinedAt = new Date().toISOString();
    this.isListenOnly = listenOnly;
    this.isMuted = listenOnly;
    this.isDeafened = false;
    this.isChannelSubscribed = false;
    this.localStream = stream;
    this.presenceMeta.clear();
    this.speakingMap.clear();
    this.setAudioBlocked(false);
    this.ensureAudioHost();
    this.setupAudioMonitor(stream, me.userId);

    this.presenceMeta.set(me.userId, {
      ...me,
      isMuted: this.isMuted,
      isDeafened: false,
      joinedAt: this.joinedAt,
    });
    this.emitParticipants();

    const safeChannelName = `chat_voice_signal:${roomId.replace(/[^A-Za-z0-9._:@-]/g, '_')}`;
    const channel = supabase.channel(safeChannelName, {
      config: {
        presence: { key: me.userId },
        broadcast: { self: false },
      },
    });

    // Assign channel BEFORE subscribe() so callbacks always recognize this.channel === channel
    this.channel = channel;

    channel
      .on('presence', { event: 'sync' }, () => {
        if (this.channel !== channel) return;
        this.handlePresenceSync(channel);
      })
      .on('broadcast', { event: 'webrtc:hello' }, ({ payload }) => {
        if (this.channel !== channel) return;
        void this.handlePeerHello(payload);
      })
      .on('broadcast', { event: 'webrtc:ready' }, ({ payload }) => {
        if (this.channel !== channel) return;
        void this.handlePeerReady(payload);
      })
      .on('broadcast', { event: 'webrtc:offer' }, ({ payload }) => {
        if (this.channel !== channel) return;
        void this.handleIncomingOffer(payload);
      })
      .on('broadcast', { event: 'webrtc:answer' }, ({ payload }) => {
        if (this.channel !== channel) return;
        void this.handleIncomingAnswer(payload);
      })
      .on('broadcast', { event: 'webrtc:ice' }, ({ payload }) => {
        if (this.channel !== channel) return;
        void this.handleIncomingIce(payload);
      })
      .subscribe(async (status) => {
        if (this.channel !== channel) return;
        if (status === 'SUBSCRIBED') {
          this.isChannelSubscribed = true;
          this.callbacks.onStatusChange(
            'connected',
            this.isListenOnly ? 'ไม่พบไมโครโฟน — เข้าร่วมในโหมดรับฟังเสียงอย่างเดียว' : null
          );
          await this.trackSelfPresence();
          this.handlePresenceSync(channel);
          this.broadcastHello();

          // Send a second hello after 1.2s to eliminate any simultaneous-join race
          if (this.helloRetryTimer !== null) window.clearTimeout(this.helloRetryTimer);
          this.helloRetryTimer = window.setTimeout(() => {
            if (this.channel === channel && this.isChannelSubscribed) {
              this.broadcastHello();
            }
          }, 1200);
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          this.isChannelSubscribed = false;
          this.callbacks.onStatusChange('error', 'สัญญาณห้องประชุมเสียงขาดชั่วคราว กำลังเชื่อมต่อใหม่...');
        }
      });

    // Periodic connection watchdog: recovers peers stuck in connecting/reconnecting
    this.watchdogTimer = window.setInterval(() => {
      this.runConnectionWatchdog();
    }, 3000);
  }

  public setMuted(muted: boolean): void {
    if (this.isListenOnly && !muted) {
      // No microphone available in listen-only mode
      return;
    }
    this.isMuted = muted;
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach((track) => {
        track.enabled = !muted;
      });
    }
    if (muted && this.selfMeta) {
      this.speakingMap.set(this.selfMeta.userId, false);
    }
    if (this.selfMeta) {
      const current = this.presenceMeta.get(this.selfMeta.userId);
      if (current) {
        this.presenceMeta.set(this.selfMeta.userId, { ...current, isMuted: muted });
      }
    }
    void this.trackSelfPresence();
    this.emitParticipants();
  }

  public setDeafened(deafened: boolean): void {
    this.isDeafened = deafened;
    this.peers.forEach((peer) => {
      peer.audioEl.muted = deafened;
      if (!deafened && peer.audioEl.srcObject) {
        void peer.audioEl.play().catch(() => {
          this.setAudioBlocked(true);
        });
      }
    });
    if (deafened && !this.isMuted) {
      this.setMuted(true);
      return;
    }
    if (this.selfMeta) {
      const current = this.presenceMeta.get(this.selfMeta.userId);
      if (current) {
        this.presenceMeta.set(this.selfMeta.userId, { ...current, isDeafened: deafened });
      }
    }
    void this.trackSelfPresence();
    this.emitParticipants();
  }

  public async leave(): Promise<void> {
    this.isChannelSubscribed = false;

    if (this.helloRetryTimer !== null) {
      window.clearTimeout(this.helloRetryTimer);
      this.helloRetryTimer = null;
    }
    if (this.watchdogTimer !== null) {
      window.clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.audioLevelTimer !== null) {
      window.clearInterval(this.audioLevelTimer);
      this.audioLevelTimer = null;
    }

    this.peers.forEach((peer) => {
      this.destroyPeer(peer);
    });
    this.peers.clear();

    if (this.localSource) {
      try {
        this.localSource.disconnect();
      } catch {
        // ignore
      }
      this.localSource = null;
    }
    this.localAnalyser = null;

    if (this.audioContext) {
      try {
        await this.audioContext.close();
      } catch {
        // ignore
      }
      this.audioContext = null;
    }

    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      this.localStream = null;
    }

    if (this.channel) {
      const ch = this.channel;
      this.channel = null;
      const supabase = getSupabaseClient();
      if (supabase) {
        await supabase.removeChannel(ch).catch(() => {
          // ignore cleanup failure
        });
      }
    }

    if (this.audioHostEl) {
      this.audioHostEl.remove();
      this.audioHostEl = null;
    }

    this.roomId = null;
    this.selfMeta = null;
    this.presenceMeta.clear();
    this.speakingMap.clear();
    this.isMuted = false;
    this.isDeafened = false;
    this.isListenOnly = false;
    this.setAudioBlocked(false);

    this.callbacks.onParticipantsChange([]);
    this.callbacks.onStatusChange('idle', null);
  }

  private setAudioBlocked(blocked: boolean): void {
    if (this.audioBlocked !== blocked) {
      this.audioBlocked = blocked;
      this.callbacks.onAudioBlockedChange?.(blocked);
    }
  }

  private initAudioContextDuringGesture(): void {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!this.audioContext) {
        this.audioContext = new AudioCtx();
      }
      if (this.audioContext.state === 'suspended') {
        void this.audioContext.resume().catch(() => {});
      }
    } catch {
      // ignore
    }
  }

  private ensureAudioHost(): void {
    if (typeof document === 'undefined') return;
    if (!this.audioHostEl) {
      const host = document.createElement('div');
      host.setAttribute('data-iora-voice-audio-host', 'true');
      host.style.position = 'fixed';
      host.style.bottom = '0px';
      host.style.left = '0px';
      host.style.width = '1px';
      host.style.height = '1px';
      host.style.opacity = '0';
      host.style.pointerEvents = 'none';
      document.body.appendChild(host);
      this.audioHostEl = host;
    }
  }

  private setupAudioMonitor(stream: MediaStream | null, selfUserId: string): void {
    try {
      if (!this.audioContext) {
        this.initAudioContextDuringGesture();
      }
      const ctx = this.audioContext;
      if (!ctx) return;

      if (stream && stream.getAudioTracks().length > 0) {
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.65;
        source.connect(analyser);
        this.localSource = source;
        this.localAnalyser = analyser;
      }

      this.audioLevelTimer = window.setInterval(() => {
        let changed = false;

        if (this.localAnalyser) {
          const isSpeakingNow =
            !this.isMuted && computeRmsLevel(this.localAnalyser, this.analyserBuffer) > SPEAKING_RMS_THRESHOLD;
          if (this.speakingMap.get(selfUserId) !== isSpeakingNow) {
            this.speakingMap.set(selfUserId, isSpeakingNow);
            changed = true;
          }
        }

        this.peers.forEach((peer, peerId) => {
          if (!peer.remoteAnalyser) return;
          const meta = this.presenceMeta.get(peerId);
          const isSpeakingNow =
            !meta?.isMuted &&
            computeRmsLevel(peer.remoteAnalyser, this.analyserBuffer) > SPEAKING_RMS_THRESHOLD;
          if (this.speakingMap.get(peerId) !== isSpeakingNow) {
            this.speakingMap.set(peerId, isSpeakingNow);
            changed = true;
          }
        });

        if (changed) {
          this.emitParticipants();
        }
      }, 180);
    } catch {
      // Non-fatal: voice audio still plays through <audio> elements
    }
  }

  private async trackSelfPresence(): Promise<void> {
    if (!this.channel || !this.selfMeta || !this.isChannelSubscribed) return;
    try {
      await this.channel.track({
        userId: this.selfMeta.userId,
        name: this.selfMeta.name,
        roleName: this.selfMeta.roleName,
        roleColor: this.selfMeta.roleColor,
        avatar: this.selfMeta.avatar || undefined,
        isMuted: this.isMuted,
        isDeafened: this.isDeafened,
        joinedAt: this.joinedAt,
      });
    } catch {
      // ignore transient track failure
    }
  }

  private broadcastHello(): void {
    if (!this.channel || !this.selfMeta || !this.isChannelSubscribed) return;
    void this.channel.send({
      type: 'broadcast',
      event: 'webrtc:hello',
      payload: {
        from: this.selfMeta.userId,
      },
    });
  }

  private isInitiatorFor(peerId: string): boolean {
    if (!this.selfMeta) return false;
    return this.selfMeta.userId.localeCompare(peerId) < 0;
  }

  private handlePresenceSync(channel: RealtimeChannel): void {
    if (!this.selfMeta) return;
    const state = channel.presenceState<Omit<VoiceParticipant, 'isSpeaking' | 'connectionState'>>();
    const activeIds = new Set<string>();
    const nextMeta = new Map<string, Omit<VoiceParticipant, 'isSpeaking' | 'connectionState'>>();

    Object.values(state).forEach((entries) => {
      entries.forEach((entry) => {
        if (entry?.userId) {
          activeIds.add(entry.userId);
          nextMeta.set(entry.userId, {
            userId: entry.userId,
            name: String(entry.name || 'พนักงาน'),
            roleName: String(entry.roleName || 'พนักงาน'),
            roleColor: String(entry.roleColor || 'slate'),
            avatar: entry.avatar,
            isMuted: Boolean(entry.isMuted),
            isDeafened: Boolean(entry.isDeafened),
            joinedAt: entry.joinedAt || new Date().toISOString(),
          });
        }
      });
    });

    if (!nextMeta.has(this.selfMeta.userId)) {
      nextMeta.set(this.selfMeta.userId, {
        ...this.selfMeta,
        isMuted: this.isMuted,
        isDeafened: this.isDeafened,
        joinedAt: this.joinedAt,
      });
      activeIds.add(this.selfMeta.userId);
    }

    this.presenceMeta = nextMeta;

    // Clean up peers who left
    Array.from(this.peers.keys()).forEach((peerId) => {
      if (!activeIds.has(peerId)) {
        const peer = this.peers.get(peerId);
        if (peer) this.destroyPeer(peer);
        this.peers.delete(peerId);
        this.speakingMap.delete(peerId);
      }
    });

    // Only initiate WebRTC connections once our channel is confirmed SUBSCRIBED
    if (this.isChannelSubscribed) {
      activeIds.forEach((peerId) => {
        if (peerId === this.selfMeta!.userId) return;
        if (!this.peers.has(peerId)) {
          const entry = this.createPeerConnection(peerId);
          if (this.isInitiatorFor(peerId)) {
            void this.sendOfferToPeer(entry, false);
          } else {
            // Let initiator know we are subscribed and ready to receive an offer
            void this.channel?.send({
              type: 'broadcast',
              event: 'webrtc:ready',
              payload: { to: peerId, from: this.selfMeta!.userId },
            });
          }
        }
      });
    }

    this.emitParticipants();
  }

  private async handlePeerHello(payload: any): Promise<void> {
    if (!this.selfMeta || !this.channel || !this.isChannelSubscribed) return;
    const peerId = typeof payload?.from === 'string' ? payload.from : '';
    if (!peerId || peerId === this.selfMeta.userId) return;

    if (this.isInitiatorFor(peerId)) {
      const existing = this.peers.get(peerId);
      if (existing && existing.connectionState === 'connected') return;
      // Rebuild cleanly if previous peer was stuck or didn't receive our earlier offer
      if (existing) {
        this.destroyPeer(existing);
        this.peers.delete(peerId);
      }
      const fresh = this.createPeerConnection(peerId);
      await this.sendOfferToPeer(fresh, false);
    } else {
      // Responder replies with webrtc:ready so initiator knows we are definitely listening
      void this.channel.send({
        type: 'broadcast',
        event: 'webrtc:ready',
        payload: {
          to: peerId,
          from: this.selfMeta.userId,
        },
      });
    }
  }

  private async handlePeerReady(payload: any): Promise<void> {
    if (!this.selfMeta || !this.channel || !this.isChannelSubscribed) return;
    if (!payload || payload.to !== this.selfMeta.userId || typeof payload.from !== 'string') return;
    const peerId = payload.from;
    if (!this.isInitiatorFor(peerId)) return;

    const existing = this.peers.get(peerId);
    if (existing && existing.connectionState === 'connected') return;
    // Avoid spamming offers within 1.5s if already negotiating
    if (existing && Date.now() - existing.lastNegotiationAt < 1500) return;

    if (existing) {
      this.destroyPeer(existing);
      this.peers.delete(peerId);
    }
    const fresh = this.createPeerConnection(peerId);
    await this.sendOfferToPeer(fresh, false);
  }

  private runConnectionWatchdog(): void {
    if (!this.selfMeta || !this.channel || !this.isChannelSubscribed) return;
    const now = Date.now();

    this.peers.forEach((peer, peerId) => {
      if (peer.connectionState === 'connected') return;
      const elapsed = now - peer.lastNegotiationAt;
      if (elapsed < 6500) return;
      if (peer.retryCount >= MAX_PEER_RETRIES) return;

      peer.retryCount += 1;
      peer.lastNegotiationAt = now;

      if (this.isInitiatorFor(peerId)) {
        // Rebuild PeerConnection cleanly and send fresh offer with TURN candidates
        const retryCount = peer.retryCount;
        this.destroyPeer(peer);
        this.peers.delete(peerId);
        const rebuilt = this.createPeerConnection(peerId);
        rebuilt.retryCount = retryCount;
        rebuilt.connectionState = 'reconnecting';
        this.emitParticipants();
        void this.sendOfferToPeer(rebuilt, false);
      } else {
        // Ask initiator to resend offer
        void this.channel?.send({
          type: 'broadcast',
          event: 'webrtc:ready',
          payload: { to: peerId, from: this.selfMeta!.userId },
        });
      }
    });
  }

  private createPeerConnection(peerId: string): PeerEntry {
    const existing = this.peers.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      iceCandidatePoolSize: 4,
    });

    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.setAttribute('playsinline', 'true');
    audioEl.setAttribute('webkit-playsinline', 'true');
    audioEl.volume = 1;
    audioEl.muted = this.isDeafened;
    this.audioHostEl?.appendChild(audioEl);

    const entry: PeerEntry = {
      peerId,
      pc,
      audioEl,
      pendingCandidates: [],
      retryCount: 0,
      lastNegotiationAt: Date.now(),
      disconnectTimer: null,
      connectionState: 'connecting',
    };

    if (this.localStream && this.localStream.getAudioTracks().length > 0) {
      this.localStream.getAudioTracks().forEach((track) => {
        pc.addTrack(track, this.localStream!);
      });
    } else {
      // Listen-only participant: explicitly request receiving remote audio
      try {
        pc.addTransceiver('audio', { direction: 'recvonly' });
      } catch {
        // ignore on older browsers
      }
    }

    pc.onicecandidate = (event) => {
      if (event.candidate && this.channel && this.selfMeta && this.isChannelSubscribed) {
        const json = event.candidate.toJSON();
        void this.channel.send({
          type: 'broadcast',
          event: 'webrtc:ice',
          payload: {
            to: peerId,
            from: this.selfMeta.userId,
            candidate: {
              candidate: json.candidate,
              sdpMid: json.sdpMid ?? null,
              sdpMLineIndex: json.sdpMLineIndex ?? null,
              usernameFragment: json.usernameFragment ?? null,
            },
          },
        });
      }
    };

    pc.ontrack = (event) => {
      const remoteStream =
        event.streams && event.streams.length > 0
          ? event.streams[0]
          : new MediaStream([event.track]);

      audioEl.srcObject = remoteStream;
      audioEl.volume = 1;
      audioEl.muted = this.isDeafened;
      this.tryPlayRemoteAudio(audioEl);

      // Attach speaking-level analyser cleanly (never blocks <audio> output)
      if (this.audioContext && !entry.remoteAnalyser) {
        try {
          if (this.audioContext.state === 'suspended') {
            void this.audioContext.resume().catch(() => {});
          }
          const remoteSource = this.audioContext.createMediaStreamSource(remoteStream);
          const remoteAnalyser = this.audioContext.createAnalyser();
          remoteAnalyser.fftSize = 256;
          remoteAnalyser.smoothingTimeConstant = 0.65;
          remoteSource.connect(remoteAnalyser);
          entry.remoteSource = remoteSource;
          entry.remoteAnalyser = remoteAnalyser;
        } catch {
          // ignore analyser errors on restricted browsers
        }
      }
    };

    const handleStateTransition = () => {
      const conn = pc.connectionState;
      const ice = pc.iceConnectionState;

      if (conn === 'connected' || ice === 'connected' || ice === 'completed') {
        if (entry.disconnectTimer !== null) {
          window.clearTimeout(entry.disconnectTimer);
          entry.disconnectTimer = null;
        }
        entry.connectionState = 'connected';
        entry.retryCount = 0;
        if (audioEl.srcObject && audioEl.paused && !this.isDeafened) {
          this.tryPlayRemoteAudio(audioEl);
        }
        this.emitParticipants();
        return;
      }

      if (conn === 'failed' || ice === 'failed') {
        if (entry.disconnectTimer !== null) {
          window.clearTimeout(entry.disconnectTimer);
          entry.disconnectTimer = null;
        }
        entry.connectionState = 'reconnecting';
        this.emitParticipants();

        if (entry.retryCount < MAX_PEER_RETRIES) {
          entry.retryCount += 1;
          entry.lastNegotiationAt = Date.now();
          if (this.isInitiatorFor(peerId)) {
            void this.sendOfferToPeer(entry, true);
          } else if (this.channel && this.selfMeta && this.isChannelSubscribed) {
            void this.channel.send({
              type: 'broadcast',
              event: 'webrtc:ready',
              payload: { to: peerId, from: this.selfMeta.userId },
            });
          }
        }
        return;
      }

      if (conn === 'disconnected' || ice === 'disconnected') {
        // Grace period: brief cellular/Wi-Fi hiccups often self-heal within 3.5s
        if (entry.disconnectTimer === null) {
          entry.disconnectTimer = window.setTimeout(() => {
            entry.disconnectTimer = null;
            if (pc.connectionState === 'disconnected' || pc.iceConnectionState === 'disconnected') {
              entry.connectionState = 'reconnecting';
              this.emitParticipants();
            }
          }, 3500);
        }
      }
    };

    pc.onconnectionstatechange = handleStateTransition;
    pc.oniceconnectionstatechange = handleStateTransition;

    this.peers.set(peerId, entry);
    return entry;
  }

  private tryPlayRemoteAudio(audioEl: HTMLAudioElement): void {
    const playAttempt = audioEl.play();
    if (playAttempt && typeof playAttempt.then === 'function') {
      playAttempt
        .then(() => {
          this.setAudioBlocked(false);
        })
        .catch(() => {
          // Autoplay blocked by mobile/desktop browser until user taps unlock button
          this.setAudioBlocked(true);
        });
    }
  }

  private async sendOfferToPeer(entry: PeerEntry, iceRestart: boolean): Promise<void> {
    if (!this.channel || !this.selfMeta || !this.isChannelSubscribed) return;
    try {
      entry.lastNegotiationAt = Date.now();
      const offer = await entry.pc.createOffer({
        iceRestart,
        offerToReceiveAudio: true,
        offerToReceiveVideo: false,
      });
      await entry.pc.setLocalDescription(offer);
      const localDesc = entry.pc.localDescription || offer;
      await this.channel.send({
        type: 'broadcast',
        event: 'webrtc:offer',
        payload: {
          to: entry.peerId,
          from: this.selfMeta.userId,
          sdp: {
            type: localDesc.type,
            sdp: localDesc.sdp,
          },
        },
      });
    } catch {
      // ignore transient negotiation errors; watchdog will retry cleanly
    }
  }

  private async handleIncomingOffer(payload: any): Promise<void> {
    if (!this.selfMeta || !this.channel || !this.isChannelSubscribed) return;
    if (!payload || payload.to !== this.selfMeta.userId || typeof payload.from !== 'string') return;
    if (!payload.sdp || typeof payload.sdp.sdp !== 'string' || payload.sdp.type !== 'offer') return;

    const peerId = payload.from;
    let entry = this.peers.get(peerId);
    if (entry && (entry.pc.connectionState === 'failed' || entry.pc.connectionState === 'closed')) {
      this.destroyPeer(entry);
      this.peers.delete(peerId);
      entry = undefined;
    }
    if (!entry) {
      entry = this.createPeerConnection(peerId);
    }

    try {
      entry.lastNegotiationAt = Date.now();
      if (entry.pc.signalingState !== 'stable') {
        await entry.pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
      }
      await entry.pc.setRemoteDescription(
        new RTCSessionDescription({ type: 'offer', sdp: payload.sdp.sdp })
      );
      await this.flushPendingCandidates(entry);

      const answer = await entry.pc.createAnswer();
      await entry.pc.setLocalDescription(answer);
      const localDesc = entry.pc.localDescription || answer;
      await this.channel.send({
        type: 'broadcast',
        event: 'webrtc:answer',
        payload: {
          to: peerId,
          from: this.selfMeta.userId,
          sdp: {
            type: localDesc.type,
            sdp: localDesc.sdp,
          },
        },
      });
    } catch {
      // ignore stale offer
    }
  }

  private async handleIncomingAnswer(payload: any): Promise<void> {
    if (!this.selfMeta) return;
    if (!payload || payload.to !== this.selfMeta.userId || typeof payload.from !== 'string') return;
    if (!payload.sdp || typeof payload.sdp.sdp !== 'string' || payload.sdp.type !== 'answer') return;

    const entry = this.peers.get(payload.from);
    if (!entry) return;

    try {
      if (entry.pc.signalingState === 'have-local-offer') {
        await entry.pc.setRemoteDescription(
          new RTCSessionDescription({ type: 'answer', sdp: payload.sdp.sdp })
        );
        await this.flushPendingCandidates(entry);
      }
    } catch {
      // ignore stale answer
    }
  }

  private async handleIncomingIce(payload: any): Promise<void> {
    if (!this.selfMeta) return;
    if (!payload || payload.to !== this.selfMeta.userId || typeof payload.from !== 'string') return;
    if (!payload.candidate || typeof payload.candidate.candidate !== 'string') return;

    const entry = this.peers.get(payload.from) || this.createPeerConnection(payload.from);
    if (entry.pc.remoteDescription && entry.pc.remoteDescription.type) {
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } catch {
        // ignore invalid/late candidate
      }
    } else {
      entry.pendingCandidates.push(payload.candidate);
    }
  }

  private async flushPendingCandidates(entry: PeerEntry): Promise<void> {
    while (entry.pendingCandidates.length > 0) {
      const candidate = entry.pendingCandidates.shift();
      if (!candidate) continue;
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // ignore stale candidate
      }
    }
  }

  private destroyPeer(entry: PeerEntry): void {
    if (entry.disconnectTimer !== null) {
      window.clearTimeout(entry.disconnectTimer);
      entry.disconnectTimer = null;
    }
    try {
      entry.remoteSource?.disconnect();
    } catch {
      // ignore
    }
    try {
      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.oniceconnectionstatechange = null;
      entry.pc.close();
    } catch {
      // ignore
    }
    try {
      entry.audioEl.pause();
      entry.audioEl.srcObject = null;
      entry.audioEl.remove();
    } catch {
      // ignore
    }
  }

  private emitParticipants(): void {
    const list: VoiceParticipant[] = [];
    this.presenceMeta.forEach((meta, userId) => {
      const isSelf = this.selfMeta?.userId === userId;
      const peer = this.peers.get(userId);
      list.push({
        ...meta,
        isSpeaking: Boolean(this.speakingMap.get(userId)),
        connectionState: isSelf ? 'self' : peer?.connectionState || 'connecting',
      });
    });

    list.sort((a, b) => {
      if (a.connectionState === 'self') return -1;
      if (b.connectionState === 'self') return 1;
      return a.name.localeCompare(b.name, 'th');
    });

    this.callbacks.onParticipantsChange(list);
  }
}
