// RS-109: what a clip shows, from the local visual model's image vectors (upstream semantic search, SigLIP 2).
// Zero-shot: each tag has a few text prompts; a sample's tag scores are a CLIP-style softmax over tags.
// RS-1331: English prompts, for SigLIP 2 (its learned scale is about 112, so the same softmax fits).
import { normalizeVector, dot } from '../media/semantic-search/vectorSearch';

// sunrise, forest and workout (2026-12-09): without them a hazy sunrise read 'night lights', a forest trail and a cave
// shrine 'street / buildings', a push-up set 'cheering' (Ghoradeshwar), and the stage 1 log steered the agent wrong
export const SHOT_TAGS = ['scenery', 'people', 'portrait', 'action', 'food', 'detail', 'city', 'water', 'night', 'laughing', 'shouting', 'falling', 'dancing', 'celebrating', 'posing', 'sunrise', 'forest', 'workout'] as const;
/** Tags for people doing something worth watching (used by character-driven recipes to prefer them over scenery). */
export const CHARACTER_TAGS: readonly ShotTag[] = ['laughing', 'shouting', 'falling', 'dancing', 'celebrating', 'posing', 'portrait', 'action'];
export type ShotTag = typeof SHOT_TAGS[number];

export const SHOT_TAG_INFO: Record<ShotTag, { label: string; prompts: string[] }> = {
  scenery: { label: 'wide scenery', prompts: ['a wide landscape view', 'distant mountains and sky', 'an aerial view of a landscape'] },
  people: { label: 'group of people', prompts: ['a group photo of friends', 'several people standing together', 'a group of people outdoors'] },
  portrait: { label: 'face / selfie', prompts: ['a selfie of a man', "a close-up of a person's face"] },
  action: { label: 'person moving', prompts: ['a person walking', 'a person running or jumping', 'a person hiking up a mountain'] },
  food: { label: 'food and drink', prompts: ['a plate of food', 'food and drinks on a table', 'a cup of coffee'] },
  detail: { label: 'close-up detail', prompts: ['a close-up of an object', 'a hand holding an object', 'a close-up of a flower or plant'] },
  city: { label: 'buildings / temple / street', prompts: ['a city street with buildings', 'a busy street', 'an old building or temple'] },
  water: { label: 'beach / water', prompts: ['a beach with waves', 'a lake or river', 'a swimming pool', 'the sea'] },
  night: { label: 'night lights', prompts: ['city lights at night', 'a night view', 'a bonfire or fireworks'] },
  laughing: { label: 'laughing', prompts: ['a person laughing out loud', 'a group of friends laughing'] },
  shouting: { label: 'shouting / big reaction', prompts: ['a person shouting with mouth wide open', 'a person making a funny face'] },
  falling: { label: 'falling / slipping', prompts: ['a person falling to the ground', 'someone slipping and falling'] },
  dancing: { label: 'dancing', prompts: ['a person dancing', 'a crowd dancing in a nightclub'] },
  celebrating: { label: 'cheering / summit pose', prompts: ['a person with arms raised in celebration on a summit', 'a group of people cheering and giving high fives'] },
  posing: { label: 'posing', prompts: ['a person posing for a photo', 'a man in sunglasses posing'] },
  sunrise: { label: 'sunrise / sunset sky', prompts: ['an orange sky at sunrise', 'a sunset sky', 'the sun in morning haze'] },
  forest: { label: 'forest / trail', prompts: ['a path through a forest', 'a hiking trail in the woods', 'dense trees and bushes'] },
  workout: { label: 'workout / exercise', prompts: ['a group of people doing push-ups', 'people exercising outdoors', 'a person doing a workout'] },
};

/** Normalised text vectors per tag (one per prompt). */
export type TagPrompts = Record<ShotTag, number[][]>;

/** Per-clip result: mean tag probability over its samples, and the strongest tag. */
export interface ClipShotTags {
  scores: Record<ShotTag, number>;
  top: ShotTag;
  /** probability of `top`, 0..1 */
  confidence: number;
  samples: number;
}

/** the model's learned logit scale (≈100); keeps the softmax as sharp as the model was trained for. */
const LOGIT_SCALE = 100;

export async function embedTagPrompts(embedText: (text: string) => Promise<number[]>): Promise<TagPrompts> {
  const out = {} as TagPrompts;
  for (const tag of SHOT_TAGS) {
    out[tag] = [];
    for (const p of SHOT_TAG_INFO[tag].prompts) out[tag].push(normalizeVector(await embedText(p)));
  }
  return out;
}

/** Tag probabilities for one image vector (sum to 1). */
export function tagSample(vector: ArrayLike<number>, prompts: TagPrompts): Record<ShotTag, number> {
  const v = normalizeVector(vector);
  const logits = SHOT_TAGS.map((t) => LOGIT_SCALE * Math.max(...prompts[t].map((p) => dot(v, p))));
  const m = Math.max(...logits);
  const e = logits.map((l) => Math.exp(l - m));
  const sum = e.reduce((a, b) => a + b, 0);
  return Object.fromEntries(SHOT_TAGS.map((t, i) => [t, e[i]! / sum])) as Record<ShotTag, number>;
}

/** Average the sample probabilities of each asset. Assets without vectors are left out. */
export function tagClips(
  records: ReadonlyArray<{ assetId: string; vector: ArrayLike<number> }>, prompts: TagPrompts,
): Map<string, ClipShotTags> {
  const sums = new Map<string, { s: Record<ShotTag, number>; n: number }>();
  for (const r of records) {
    const p = tagSample(r.vector, prompts);
    const acc = sums.get(r.assetId) ?? { s: Object.fromEntries(SHOT_TAGS.map((t) => [t, 0])) as Record<ShotTag, number>, n: 0 };
    for (const t of SHOT_TAGS) acc.s[t] += p[t];
    acc.n += 1;
    sums.set(r.assetId, acc);
  }
  const out = new Map<string, ClipShotTags>();
  for (const [id, { s, n }] of sums) {
    const scores = Object.fromEntries(SHOT_TAGS.map((t) => [t, s[t] / n])) as Record<ShotTag, number>;
    const top = SHOT_TAGS.reduce((a, b) => (scores[b] > scores[a] ? b : a));
    out.set(id, { scores, top, confidence: scores[top], samples: n });
  }
  return out;
}
