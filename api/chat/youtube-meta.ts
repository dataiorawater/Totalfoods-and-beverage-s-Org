export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  const rawId = typeof req.query?.videoId === 'string' ? req.query.videoId.trim() : '';
  if (!/^[A-Za-z0-9_-]{11}$/.test(rawId)) {
    return res.status(400).json({
      success: false,
      error: 'รหัสวิดีโอ YouTube ไม่ถูกต้อง',
    });
  }

  const fallbackThumb = `https://i.ytimg.com/vi/${rawId}/hqdefault.jpg`;
  try {
    const watchUrl = `https://www.youtube.com/watch?v=${rawId}`;
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
    const response = await fetch(oembedUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(7000),
    });

    if (!response.ok) {
      return res.status(200).json({
        success: true,
        videoId: rawId,
        title: `YouTube (${rawId})`,
        authorName: '',
        thumbnailUrl: fallbackThumb,
      });
    }

    const data = (await response.json()) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
    };

    const safeThumb =
      typeof data.thumbnail_url === 'string' && data.thumbnail_url.startsWith('https://')
        ? data.thumbnail_url
        : fallbackThumb;

    return res.status(200).json({
      success: true,
      videoId: rawId,
      title: String(data.title || '').trim().slice(0, 220) || `YouTube (${rawId})`,
      authorName: String(data.author_name || '').trim().slice(0, 120),
      thumbnailUrl: safeThumb,
    });
  } catch {
    return res.status(200).json({
      success: true,
      videoId: rawId,
      title: `YouTube (${rawId})`,
      authorName: '',
      thumbnailUrl: fallbackThumb,
    });
  }
}
