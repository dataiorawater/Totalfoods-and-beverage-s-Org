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
}

interface PeerEntry {
  peerId: string;
  pc: RTCPeerConnection;
  audioEl: HTMLAudioElement;
  pendingCandidates: RTCIceCandidateInit[];
  remoteAnalyser?: AnalyserNode;
  remoteSource?: MediaStreamAudioSourceNode;
  iceRestartAttempted: boolean;
  connectionState: 'connecting' | 'connected' | 'reconnecting';
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
];

const SPEAKING_RMS_THRESHOLD = 0.022;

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
  private selfMeta: Omit<VoiceParticipant, 'isMuted' | 'isDeafened' | 'isSpeaking' | 'connectionState' | 'joinedAt'> | null = null;
  private joinedAt = '';
  private isMuted = false;
  private isDeafened = false;

  private localStream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private localSource: MediaStreamAudioSourceNode | null = null;
  private audioLevelTimer: number | null = null;
  private analyserBuffer = new Uint8Array(new ArrayBuffer(256));

  private channel: RealtimeChannel | null = null;
  private peers = new Map<string, PeerEntry>();
  private presenceMeta = new Map<string, Omit<VoiceParticipant, 'isSpeaking' | 'connectionState'>>();
  private speakingMap = new Map<string, boolean>();
  private callbacks: VoiceMeetingCallbacks;
  private audioHostEl: HTMLDivElement | null = null;

  constructor(callbacks: VoiceMeetingCallbacks) {
    this.callbacks = callbacks;
  }

  public getActiveRoomId(): string | null {
    return this.roomId;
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

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('เบราว์เซอร์นี้ไม่รองรับการคุยด้วยเสียง (ต้องเปิดผ่าน HTTPS)');
    }

    if (typeof RTCPeerConnection === 'undefined') {
      throw new Error('เบราว์เซอร์นี้ไม่รองรับ WebRTC สำหรับการคุยด้วยเสียง');
    }

    this.callbacks.onStatusChange('connecting', null);

    let stream: MediaStream;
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
      const message =
        errName === 'NotAllowedError' || errName === 'PermissionDeniedError'
          ? 'ไม่ได้รับอนุญาตใช้ไมโครโฟน กรุณากดอนุญาตไมโครโฟนที่แถบที่อยู่ของเบราว์เซอร์แล้วลองใหม่'
          : errName === 'NotFoundError' || errName === 'DevicesNotFoundError'
            ? 'ไม่พบอุปกรณ์ไมโครโฟนบนเครื่องนี้ กรุณาตรวจสอบการเชื่อมต่อไมค์'
            : 'ไม่สามารถเปิดไมโครโฟนได้ กรุณาตรวจสอบสิทธิ์ของเบราว์เซอร์';
      this.callbacks.onStatusChange('error', message);
      throw new Error(message);
    }

    this.roomId = roomId;
    this.selfMeta = me;
    this.joinedAt = new Date().toISOString();
    this.isMuted = false;
    this.isDeafened = false;
    this.localStream = stream;
    this.presenceMeta.clear();
    this.speakingMap.clear();
    this.ensureAudioHost();
    this.setupAudioMonitor(stream, me.userId);

    // Register self immediately so UI renders instantly
    this.presenceMeta.set(me.userId, {
      ...me,
      isMuted: false,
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

    channel
      .on('presence', { event: 'sync' }, () => {
        this.handlePresenceSync(channel);
      })
      .on('broadcast', { event: 'webrtc:offer' }, ({ payload }) => {
        void this.handleIncomingOffer(payload);
      })
      .on('broadcast', { event: 'webrtc:answer' }, ({ payload }) => {
        void this.handleIncomingAnswer(payload);
      })
      .on('broadcast', { event: 'webrtc:ice' }, ({ payload }) => {
        void this.handleIncomingIce(payload);
      })
      .subscribe(async (status) => {
        if (this.channel !== channel) return;
        if (status === 'SUBSCRIBED') {
          this.callbacks.onStatusChange('connected', null);
          await this.trackSelfPresence();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          this.callbacks.onStatusChange('error', 'สัญญาณห้องประชุมเสียงขาดชั่วคราว กำลังเชื่อมต่อใหม่...');
        }
      });

    this.channel = channel;
  }

  public setMuted(muted: boolean): void {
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

    this.callbacks.onParticipantsChange([]);
    this.callbacks.onStatusChange('idle', null);
  }

  private ensureAudioHost(): void {
    if (typeof document === 'undefined') return;
    if (!this.audioHostEl) {
      const host = document.createElement('div');
      host.setAttribute('data-iora-voice-audio-host', 'true');
      host.style.position = 'fixed';
      host.style.width = '0px';
      host.style.height = '0px';
      host.style.overflow = 'hidden';
      host.style.pointerEvents = 'none';
      document.body.appendChild(host);
      this.audioHostEl = host;
    }
  }

  private setupAudioMonitor(stream: MediaStream, selfUserId: string): void {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.audioContext = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.65;
      source.connect(analyser);
      this.localSource = source;
      this.localAnalyser = analyser;

      this.audioLevelTimer = window.setInterval(() => {
        let changed = false;

        if (this.localAnalyser) {
          const isSpeakingNow = !this.isMuted && computeRmsLevel(this.localAnalyser, this.analyserBuffer) > SPEAKING_RMS_THRESHOLD;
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
      // Non-fatal: WebRTC voice still works without visual speaking ring
    }
  }

  private async trackSelfPresence(): Promise<void> {
    if (!this.channel || !this.selfMeta) return;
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

    // Always keep self present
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

    // Connect to new peers (deterministic tie-breaker prevents glare: lower userId sends offer)
    activeIds.forEach((peerId) => {
      if (peerId === this.selfMeta!.userId) return;
      if (!this.peers.has(peerId)) {
        const shouldInitiate = this.selfMeta!.userId.localeCompare(peerId) < 0;
        const entry = this.createPeerConnection(peerId);
        if (shouldInitiate) {
          void this.sendOfferToPeer(entry, false);
        }
      }
    });

    this.emitParticipants();
  }

  private createPeerConnection(peerId: string): PeerEntry {
    const existing = this.peers.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.setAttribute('playsinline', 'true');
    audioEl.muted = this.isDeafened;
    this.audioHostEl?.appendChild(audioEl);

    const entry: PeerEntry = {
      peerId,
      pc,
      audioEl,
      pendingCandidates: [],
      iceRestartAttempted: false,
      connectionState: 'connecting',
    };

    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => {
        pc.addTrack(track, this.localStream!);
      });
    }

    pc.onicecandidate = (event) => {
      if (event.candidate && this.channel && this.selfMeta) {
        void this.channel.send({
          type: 'broadcast',
          event: 'webrtc:ice',
          payload: {
            to: peerId,
            from: this.selfMeta.userId,
            candidate: event.candidate.toJSON(),
          },
        });
      }
    };

    pc.ontrack = (event) => {
      const remoteStream = event.streams?.[0] || new MediaStream([event.track]);
      audioEl.srcObject = remoteStream;
      audioEl.muted = this.isDeafened;
      void audioEl.play().catch(() => {
        // Browser may require gesture if not already unlocked
      });

      if (this.audioContext && !entry.remoteAnalyser) {
        try {
          if (this.audioContext.state === 'suspended') {
            void this.audioContext.resume();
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

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (state === 'connected') {
        entry.connectionState = 'connected';
        entry.iceRestartAttempted = false;
        this.emitParticipants();
      } else if (state === 'disconnected' || state === 'failed') {
        entry.connectionState = 'reconnecting';
        this.emitParticipants();
        if (
          state === 'failed' &&
          !entry.iceRestartAttempted &&
          this.selfMeta &&
          this.selfMeta.userId.localeCompare(peerId) < 0
        ) {
          entry.iceRestartAttempted = true;
          void this.sendOfferToPeer(entry, true);
        }
      }
    };

    this.peers.set(peerId, entry);
    return entry;
  }

  private async sendOfferToPeer(entry: PeerEntry, iceRestart: boolean): Promise<void> {
    if (!this.channel || !this.selfMeta) return;
    try {
      const offer = await entry.pc.createOffer({ iceRestart });
      await entry.pc.setLocalDescription(offer);
      await this.channel.send({
        type: 'broadcast',
        event: 'webrtc:offer',
        payload: {
          to: entry.peerId,
          from: this.selfMeta.userId,
          sdp: offer,
        },
      });
    } catch {
      // ignore transient negotiation errors
    }
  }

  private async handleIncomingOffer(payload: any): Promise<void> {
    if (!this.selfMeta || !this.channel) return;
    if (!payload || payload.to !== this.selfMeta.userId || typeof payload.from !== 'string') return;
    if (!payload.sdp || typeof payload.sdp.sdp !== 'string' || payload.sdp.type !== 'offer') return;

    const peerId = payload.from;
    const entry = this.createPeerConnection(peerId);

    try {
      if (entry.pc.signalingState !== 'stable') {
        await entry.pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
      }
      await entry.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      await this.flushPendingCandidates(entry);

      const answer = await entry.pc.createAnswer();
      await entry.pc.setLocalDescription(answer);
      await this.channel.send({
        type: 'broadcast',
        event: 'webrtc:answer',
        payload: {
          to: peerId,
          from: this.selfMeta.userId,
          sdp: answer,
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
        await entry.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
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
    try {
      entry.remoteSource?.disconnect();
    } catch {
      // ignore
    }
    try {
      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.onconnectionstatechange = null;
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
