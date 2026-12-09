import type { Tone } from '../../../shared/reelsmith/directorPlan';

// What each tone wants and what breaks it. Words and effects carry a voice: a bouncing pop caption on a summit the
// user called "a big feat for us" read as childish, sparkles as cheap.
const PLAYFUL_TEXT = ['pop-words', 'wave', 'highlight', 'draw-on'];
const GLITCHY = ['glitch', 'neon', 'glitch-cut', 'chroma-glitch', 'pixelate', 'rgb-split', 'vhs', 'crt', 'prism-flash'];
const CARTOONY = ['cartoon', 'crayon', 'crayon-doodles', 'cut-paper', 'sticker', 'scrapbook-paper', 'halftone', 'posterize', 'riso', 'kaleidoscope', 'mirror', 'thermal', 'predator', 'bounce', 'sparkle'];
const PARTY = ['confetti', 'loading-bar'];
const BOUNCY = ['tile-pop', 'page-curl', 'slide-over', 'cube-turn'];

export const TONE_KIT: Record<Tone, { prefer: string[]; avoid: string[] }> = {
  royal: {
    prefer: ['cinematic-title', 'tracking-in', 'shine', 'rise-lines', 'landscape-title', 'big-title', 'light-dissolve', 'blur-focus', 'dipToBlack', 'zoom-through', 'light-leak', 'film-burn', 'light-rays', 'flare-sweep', 'anamorphic-flare', 'bloom', 'cinema-bars', 'soft-vignette', 'velocity', 'photo-3d', 'photo-parallax', 'hold', 'cards-finale'],
    avoid: [...PLAYFUL_TEXT, ...GLITCHY, ...CARTOONY, ...PARTY, ...BOUNCY, 'slam', 'words-on-beat', 'caption'],
  },
  epic: {
    prefer: ['cinematic-title', 'landscape-title', 'slam', 'punch-caps', 'rise-lines', 'tracking-in', 'split-reveal', 'zoom-through', 'whip-blur', 'impact-shake', 'radial-blur', 'flash', 'dipToBlack', 'zoom-blur', 'shake', 'light-rays', 'cinema-bars', 'anamorphic-flare', 'velocity', 'speed-ramp', 'strips-reveal', 'zoom-punch'],
    avoid: [...PLAYFUL_TEXT, ...CARTOONY, ...PARTY, ...BOUNCY, 'caption'],
  },
  hype: {
    prefer: ['punch-caps', 'rewind', 'slam', 'words-on-beat', 'glitch', 'title-shuffle', 'split-reveal', 'neon', 'glitch-cut', 'flash', 'spin-zoom', 'prism-flash', 'impact-shake', 'zoom-through', 'whip-blur', 'rgb-split', 'zoom-blur', 'shake', 'bounce', 'blackout', 'flash-cuts', 'zoom-punch', 'velocity'],
    avoid: ['crossfade', 'light-dissolve', 'pro-mist', 'typewriter', 'watercolor', 'pencil-sketch'],
  },
  playful: {
    prefer: ['pop-words', 'highlight', 'wave', 'rewind', 'follow-tag', 'draw-on', 'words-on-beat', 'sticker', 'annotate', 'chat-bubbles', 'notification', 'slide-over', 'tile-pop', 'whip-blur', 'zoomIn', 'bounce', 'subject-pop', 'freeze-intro', 'photo-stack'],
    avoid: ['cinema-bars', 'film-grain', 'moody-bleach', 'dipToBlack'],
  },
  funny: {
    prefer: ['pop-words', 'highlight', 'follow-tag', 'caption', 'rewind', 'slam', 'annotate', 'sticker', 'chat-bubbles', 'notification', 'loading-bar', 'freeze-intro', 'zoom-punch', 'whip-blur', 'impact-shake', 'bounce', 'subject-pop'],
    avoid: ['cinema-bars', 'light-dissolve', 'crossfade', 'pro-mist', 'moody-bleach'],
  },
  emotional: {
    prefer: ['typewriter', 'rise-lines', 'tracking-in', 'cinematic-title', 'crossfade', 'light-leak', 'blur-focus', 'light-dissolve', 'dipToWhite', 'pro-mist', 'halation', 'soft-vignette', 'fine-grain', 'hold', 'photo-drift', 'photo-parallax', 'photo-3d'],
    avoid: ['rewind', ...PLAYFUL_TEXT, ...GLITCHY, ...CARTOONY, ...PARTY, ...BOUNCY, 'slam', 'words-on-beat', 'flash-cuts', 'zoom-punch', 'shake'],
  },
  calm: {
    prefer: ['typewriter', 'rise-lines', 'tracking-in', 'cinematic-title', 'landscape-title', 'crossfade', 'light-dissolve', 'blur-focus', 'light-leak', 'soft-vignette', 'fine-grain', 'hold', 'photo-drift', 'photo-parallax'],
    avoid: [...PLAYFUL_TEXT, ...GLITCHY, ...CARTOONY, ...PARTY, ...BOUNCY, 'slam', 'words-on-beat', 'flash-cuts', 'zoom-punch', 'shake', 'impact-shake'],
  },
  nostalgic: {
    prefer: ['typewriter', 'draw-on', 'rise-lines', 'camcorder', 'film-burn', 'light-leak', 'dipToWhite', 'blur-focus', 'film-grain', 'sepia', 'vhs', 'film-damage', 'pro-mist', 'photo-stack', 'film-strip', 'photo-drift'],
    avoid: ['glitch', 'neon', 'glitch-cut', 'prism-flash', 'chroma-glitch', ...CARTOONY, ...PARTY, 'slam'],
  },
  romantic: {
    prefer: ['typewriter', 'rise-lines', 'tracking-in', 'shine', 'cinematic-title', 'light-leak', 'crossfade', 'blur-focus', 'light-dissolve', 'pro-mist', 'halation', 'bloom', 'photo-3d', 'hold'],
    avoid: [...GLITCHY, ...CARTOONY, 'loading-bar', ...BOUNCY, 'slam', 'flash-cuts', 'shake'],
  },
  moody: {
    prefer: ['cinematic-title', 'tracking-in', 'typewriter', 'dipToBlack', 'luma-blend', 'blur-focus', 'film-burn', 'film-grain', 'vignette', 'cinema-bars', 'duotone', 'silhouette'],
    avoid: [...PLAYFUL_TEXT, ...CARTOONY, ...PARTY, ...BOUNCY],
  },
};

/** Kit items whose voice fights the tone, as "id" list. */
export function toneClashes(tone: Tone, ids: readonly string[]): string[] {
  const avoid = new Set(TONE_KIT[tone].avoid);
  return ids.filter((id) => avoid.has(id));
}
