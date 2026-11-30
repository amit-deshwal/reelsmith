// RS-1281: the faces the server reads (Apple Vision, RS-1282's rs-faces helper) as each analysis window's focus rect,
// for runs without the page's face finder (the headless director). The eye trace and the shot-flow order read where the
// subject sits from the focus rect; without one every shot reads as "nobody found".
import type { ClipFeatures } from '../../src/reelsmith/assembler/scoring.ts';
import type { ClipFaces } from '../../shared/reelsmith/facePeople.ts';

/** Each window without a focus rect gets the largest face seen inside it (or within half a sampling step of it). */
export function withFaceFocus(features: ClipFeatures, faces: ClipFaces | null, fps: number): ClipFeatures {
  if (!faces?.faces.length || !(fps > 0)) return features;
  const slack = faces.step / 2;
  return {
    ...features,
    windows: features.windows.map((w) => {
      if (w.focusRect) return w;
      const from = w.startFrame / fps - slack, to = w.endFrame / fps + slack;
      const best = faces.faces.filter((f) => f.t >= from && f.t < to).sort((a, b) => b.box[2] * b.box[3] - a.box[2] * a.box[3])[0];
      if (!best) return w;
      const [x, y, bw, bh] = best.box;
      return { ...w, focusRect: { x, y, w: bw, h: bh } };
    }),
  };
}
