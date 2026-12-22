// A build looks at the same pictures again and again: every fix round lays the captions and lines out over the shots it
// kept, and each look is a new <video>, a seek and seventeen passes of the face model (about 3 s of a 9 s fix on the Goa
// clips, 2026-12-22). What a look finds depends only on the file and the moment (a re-cut copy has its own file name), so
// it is kept for the page's life. The oldest goes first past the limit.
import type { AimShot } from './graphics';
import type { FoundPerson } from './aimMarkers';

/** One moment of one file, at the size it is drawn to the detectors. */
const lookKey = (s: AimShot) => `${s.kind}|${s.src}|${s.kind === 'image' ? 0 : Math.round(s.sec * 1000)}|${s.width}x${s.height}`;

/**
 * `look`, made once a picture. Callers in flight share the run. A failed look is not kept, nor is one that found nobody
 * until some look has found someone: with the detectors not loaded every picture looks empty.
 */
export function rememberLooks<T>(look: (shot: AimShot) => Promise<T>, peopleOf: (seen: T) => readonly FoundPerson[] | undefined, limit: number): (shot: AimShot) => Promise<T> {
  const seen = new Map<string, Promise<T>>();
  let works = false;
  return (shot) => {
    const key = lookKey(shot);
    const hit = seen.get(key);
    if (hit) { seen.delete(key); seen.set(key, hit); return hit; }
    const drop = () => { if (seen.get(key) === run) seen.delete(key); };
    const run: Promise<T> = look(shot).then((r) => {
      const people = peopleOf(r);
      if (people?.length) works = true;
      if (!people || !works) drop();
      return r;
    }, (e: unknown) => { drop(); throw e; });
    seen.set(key, run);
    if (seen.size > limit) seen.delete(seen.keys().next().value!);
    return run;
  };
}

/** An async call answered once per set of arguments (a job started early is picked up where it is). */
export function once<A extends unknown[], R>(call: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  const made = new Map<string, Promise<R>>();
  return (...args) => {
    const key = JSON.stringify(args);
    let run = made.get(key);
    if (!run) { run = call(...args); made.set(key, run); }
    return run;
  };
}
