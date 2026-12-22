// The treatment's kit against the footage and itself (split from treatment.ts, which re-exports it).
import { REEL_LOOKS } from '../looks';
import { catalogKind } from './catalogText';
import type { FitLine } from './footageFit';
import { TONE_KIT } from './toneKit';
import { treatmentIds, type Treatment, type TreatmentContext, type TreatmentFinding } from './treatment';

const LOUD_TONES: ReadonlySet<string> = new Set(['hype']);
const PLACES_STORY = /\b(trip|road ?trip|drive|drove|route|journey|travel(?:led|ed)?|visited|went to|places|stops?|from \w+ to \w+)\b/i;
const MAPS = ['map-intro', 'trip-route', 'trek-route', 'route-map', 'boarding-pass'];

/**
 * 2026-12-08: the kit, against the footage and itself. The review of 43 runs found the same kit on almost every reel
 * (punch-caps 66% of lines, zoom-blur 61% of effects, no graphic in 39 of 43, a map never unasked although stage 1 said
 * the GPS fit in 31), and a look stacked on its own effects (halation on the cinematic-travel look washed the sea out).
 */
export function kitFindings(t: Treatment, ctx: Pick<TreatmentContext, 'fit' | 'brand'>): TreatmentFinding[] {
  const out: TreatmentFinding[] = [];
  const offer = (lines: readonly FitLine[]) => lines.slice(0, 3).map((l) => `${l.features.slice(0, 3).join('/')} (${l.fits}: ${l.refs.slice(0, 2).join(' ')})`).join('; ');
  // punch-caps outside a hype or promo reel
  if (t.textStyles.includes('punch-caps') && !LOUD_TONES.has(t.tone) && !ctx.brand && !t.shotList) {
    const own = TONE_KIT[t.tone].prefer.filter((id) => catalogKind(id) === 'style').slice(0, 4);
    out.push({ issue: `punch-caps in a ${t.tone} reel: it is the hype and promo voice, and nearly every reel has had it`, fix: `speak in the ${t.tone} reel's own styles: ${own.join(', ')}` });
  }
  // nothing in the kit uses what this footage is good for
  const fit = (ctx.fit ?? []).filter((l) => !/^GPS/.test(l.fits));
  if (fit.length) {
    const kit = new Set(treatmentIds(t).concat(t.parts.map((p) => p.move)));
    const used = fit.filter((l) => l.features.some((f) => kit.has(f.split(' ')[0]!)));
    if (!used.length) out.push({ issue: 'the kit uses none of what this footage is good for (stage 1\'s footageFit)', fix: `make one of them the signature or the ending: ${offer(fit)}` });
  }
  // a trip across places with GPS, and no map
  const gps = (ctx.fit ?? []).find((l) => /^GPS/.test(l.fits));
  if (gps && PLACES_STORY.test(t.story) && !t.graphics.some((g) => MAPS.includes(g))) {
    out.push({ issue: 'a trip across places, the clips carry GPS, and the reel never shows where', fix: `a map from the clips' GPS: ${gps.features.join(', ')}, 5-8 beats after the hook or as the opener, with the user's place names` });
  }
  // a look already carries these effects: the same effect twice washes the picture out
  const look = t.look ? REEL_LOOKS.find((l) => l.id === t.look) : undefined;
  if (look) {
    const inLook = new Set(look.steps.map((x) => x.assetId.replace(/^builtin:fx-/, '')));
    const twice = t.effects.filter((e) => inLook.has(e));
    if (twice.length) out.push({ issue: `${twice.join(', ')} ${twice.length > 1 ? 'are' : 'is'} already in the ${look.id} look: stacked twice it washes the picture out`, fix: `drop ${twice.join(', ')} from the effects (the look has ${twice.length > 1 ? 'them' : 'it'}), or drop the look` });
  }
  return out;
}
