import { searchYouTubeVideosDirect } from '../../src/utils/youtubeSearchCore';

export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, items: [], error: 'Method not allowed' });
  }

  const q = typeof req.query?.q === 'string' ? req.query.q.trim() : '';
  const limit = typeof req.query?.limit === 'string' ? Number(req.query.limit) : 8;
  if (!q) {
    return res.status(400).json({
      success: false,
      items: [],
      error: 'กรุณาพิมพ์ชื่อเพลงหรือศิลปินที่ต้องการค้นหา',
    });
  }

  const result = await searchYouTubeVideosDirect(q, Number.isFinite(limit) ? limit : 8);
  return res.status(result.success ? 200 : 502).json(result);
}
