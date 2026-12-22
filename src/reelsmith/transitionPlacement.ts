// A clip inside a shader transition stands where it stands outside it (2026-12-22). GlTransition drew both clips fitted
// and centred, without their transform: on the director's contain-fit canvas (RS-1304) a 3:4 phone clip went to black
// bars for the length of every shader transition and jumped back to full frame after it, and a pushed-in 9:16 shot lost
// its zoom. Same order as the clip's own layer (ClipWrapper, appearanceAt): the zoom about its focal point, the crop,
// then scale, rotation and move about the middle of the canvas.
import type { TimelineItem } from '../editor/types';
import { sampleKeyframes } from '../editor/keyframes';
import { resolveClipScaleAxes } from '../editor/clipTransformScale';
import { hasFlexCrop, normalizedFlexCrop } from '../editor/flexCrop';
import { zoomAt } from '../editor/zoom';

type Placed = Pick<TimelineItem, 'transform' | 'keyframes' | 'zoom' | 'durationInFrames'>;
type Ctx = Pick<CanvasRenderingContext2D, 'translate' | 'rotate' | 'scale' | 'beginPath' | 'rect' | 'clip' | 'canvas'>;

/** Sets the canvas up so that a picture fitted to it lands where the clip's layer shows it at `frame` (clip frames). */
export function placeLikeClip(ctx: Ctx, item: Placed, frame: number): void {
  const { width: W, height: H } = ctx.canvas;
  const t = item.transform;
  const key = (prop: 'x' | 'y' | 'rotation' | 'scale' | 'scaleX' | 'scaleY') => { const k = item.keyframes?.[prop]; return k?.length ? sampleKeyframes(k, frame) : undefined; };
  const { scaleX, scaleY } = resolveClipScaleAxes(t, { scale: key('scale'), scaleX: key('scaleX'), scaleY: key('scaleY') });
  ctx.translate(W / 2 + ((key('x') ?? t?.x ?? 0) / 100) * W, H / 2 + ((key('y') ?? t?.y ?? 0) / 100) * H);
  ctx.rotate(((key('rotation') ?? t?.rotation ?? 0) * Math.PI) / 180);
  ctx.scale(scaleX, scaleY);
  ctx.translate(-W / 2, -H / 2);
  if (hasFlexCrop(t?.crop)) {
    const c = normalizedFlexCrop(t?.crop);
    ctx.beginPath();
    ctx.rect(c.left * W, c.top * H, (1 - c.left - c.right) * W, (1 - c.top - c.bottom) * H);
    ctx.clip();
  }
  if (item.zoom) {
    const z = zoomAt(item.zoom, frame, item.durationInFrames);
    ctx.translate(z.focalX * W, z.focalY * H);
    ctx.scale(z.magnification, z.magnification);
    ctx.translate(-z.focalX * W, -z.focalY * H);
  }
}
