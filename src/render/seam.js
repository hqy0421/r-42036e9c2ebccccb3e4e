// Seam routing shared by the combined wall raster and each device PNG.
//
// At every wall pixel the caller already has a per-device evaluation:
//   evaluations: Map<deviceId, { cover: boolean, weight: number }>
// where `weight` is the original straight-edge fade weight from pixels.js and
// `cover` means the device is enabled, its mapped pixel lies inside its quad
// and no occlusion masks the point.
//
// `effective` starts from the original weights of the devices being rendered.
// For every seam whose two members both cover the point, the seam takes over
// the hand-off and writes complementary smoothstep shares. In every other case
// the original fade weights are left untouched, so an occluded or uncovered
// partner leaves the remaining projector on its original edge blend.

import { seamAShare } from "../geometry/seam.js";

export function applySeamRouting(seams, x, y, evaluations, effective) {
  for (const seam of seams) {
    const first = evaluations.get(seam.a);
    const second = evaluations.get(seam.b);
    if (!first || !second || !first.cover || !second.cover) continue;
    const shareA = seamAShare(seam, x, y);
    effective.set(seam.a, shareA);
    effective.set(seam.b, 1 - shareA);
  }
  return effective;
}

// Resolve the baked weight for one device raster pixel that maps to wall (x,y).
// Returns the seam share when this device's seam partner also covers the
// point, otherwise the device's original fade weight.
export function seamDeviceWeight(seam, selfId, x, y, selfCover, partnerCover, originalWeight) {
  if (!seam || !selfCover || !partnerCover) return originalWeight;
  const shareA = seamAShare(seam, x, y);
  return seam.a === selfId ? shareA : 1 - shareA;
}
