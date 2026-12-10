// Single-source-of-truth re-export from the self-contained /api/public/track.ts module.
// Keeping the full tracking engine inside /api/public/track.ts ensures Vercel's Node ESM
// runtime never fails with ERR_MODULE_NOT_FOUND on relative TS imports.
export {
  checkPublicTrackRateLimit,
  lookupPublicTracking,
  lookupPublicTrackingPhotos,
  mintPublicTrackingToken,
  signTrackingToken,
  verifyTrackingToken,
} from '../../api/public/track.ts';

export type {
  PublicTrackLinkResponse,
  PublicTrackPhotosResponse,
  PublicTrackResponse,
  PublicTrackingItem,
  PublicTrackingPhoto,
  PublicTrackingResult,
  PublicTrackingStatus,
  PublicTrackingTimelineStep,
} from '../../api/public/track.ts';
