// The moments a plan names ("#n@s"), kept from being shown twice (Goa runs, 2026-12-22). Two gaps: a clip named with its
// moment in one section and without one in another could be given the same stretch again, and a move with more cuts than
// clips went round them from the same second each time (run 1's club burst was the same four flashes, twice).
import type { AssemblyClip } from '../assembler/types';
import type { Range } from '../assembler/moments';

/** The moves that go round their clips when they have more cuts than clips. */
export const GOES_ROUND = new Set(['cut', 'flash-cuts', 'zoom-punch', 'match-cut']);
/** A named moment is taken for this long when the build picks a start for the same clip elsewhere (s). */
const NAMED_SEC = 1;

/** The stretches the plan names, by clip, so the build's own picks keep away from them wherever they come in the reel. */
export function namedStretches(sections: ReadonlyArray<{ clips?: readonly string[] }>, find: (ref: string) => AssemblyClip | undefined, fps: number): Map<string, Range[]> {
  const out = new Map<string, Range[]>();
  for (const ref of sections.flatMap((s) => s.clips ?? [])) {
    const c = find(ref);
    if (c?.pinnedStartFrame === undefined) continue;
    const key = c.baseAssetId ?? c.assetId;
    out.set(key, [...(out.get(key) ?? []), [c.pinnedStartFrame, c.pinnedStartFrame + Math.round(NAMED_SEC * fps)]]);
  }
  return out;
}

/**
 * The start for a clip that comes round again in its section: it plays on from where it was cut, not the same frames
 * again. `start` when it has not played there yet, or when what follows is past the clip's end or refused by `ok`.
 */
export function playsOn(played: readonly Range[], start: number, len: number, room: number, ok: (s: number) => boolean = () => true): number {
  let s = start;
  for (const [a, b] of [...played].sort((x, y) => x[0] - y[0])) if (s < b && s + len > a) s = b;
  return s <= room && ok(s) ? s : start;
}
