import type { TimelineItem } from '../editor/types';
import { buildCaptionPages } from './captionPages';
import type { CaptionsData, CaptionCueEdit, CaptionWordOverride } from './types';
import { joinCaptionWords } from './types';
import { setCaptionWordOverride } from './wordOverrides';

export interface CueRow {
  id: string;
  laneId: string;
  manual: boolean;
  start: number;
  end: number;
  text: string;
  /** Visible words aligned with wordRefs; one may contain spaces. */
  words: string[];
  /** Set when a hard cut takes the line off screen early. */
  until?: number;
  /** The key of the visible word in this sentence in the wordOverrides index space */
  srcIdxs: number[];
  /** Stable identities aligned with srcIdxs. */
  wordRefs: string[];
}

export function fmtCueMs(ms: number): string {
  const seconds = Math.max(0, ms) / 1000;
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${(seconds - minutes * 60).toFixed(1).padStart(4, '0')}`;
}

/** Renders a paged recalculation of SingleStreamCaptions, but retains the override keys for each visible word.*/
export function buildCues(captions: CaptionsData, items: TimelineItem[], fps: number): CueRow[] {
  return buildCaptionPages(captions, items, fps).map((identity) => ({
    id: identity.id,
    laneId: identity.laneId,
    manual: identity.manual,
    start: identity.page.start,
    end: identity.page.end,
    text: joinCaptionWords(identity.page.words),
    words: identity.page.words.map((word) => word.text),
    ...(identity.page.until === undefined ? {} : { until: identity.page.until }),
    srcIdxs: identity.srcIdxs,
    wordRefs: identity.wordRefs,
  }));
}

/** Translate the text changes in sentence k into wordOverrides patches.*/
export function cueTextPatch(
  captions: CaptionsData,
  rows: CueRow[],
  index: number,
  text: string,
): Partial<CaptionsData> | null {
  const cue = rows[index];
  if (!cue || cue.srcIdxs.length === 0) return null;
  const allIndices = rows.flatMap((row) => row.srcIdxs);
  let next: Record<number, CaptionWordOverride> = { ...(captions.wordOverrides ?? {}) };
  const put = (source: number, wordRef: string, patch: CaptionWordOverride) => {
    next = setCaptionWordOverride(next, allIndices, source, wordRef, patch);
  };
  const tokens = text.trim().match(/\S+/gu) ?? [];
  // Words an earlier edit inserted have no source word of their own.
  const isSource = (ref: string) => !ref.includes(':insert:');
  const sourceAt = new Map(cue.wordRefs.map((ref, position) => [ref, cue.srcIdxs[position]!]));
  const rowRefs = cue.wordRefs.filter(isSource);
  if (!rowRefs.length) return null;
  const matching = cue.words.flatMap((word, position) => (isSource(cue.wordRefs[position]!)
    ? (word.match(/\S+/gu) ?? []).map((token) => ({ token: token.toLocaleLowerCase(), ref: cue.wordRefs[position]! }))
    : []));
  // LCS keeps exact source word timings where text is unchanged. Unmatched
  // tokens are assigned to the gap between their nearest preserved anchors.
  const same = (i: number, j: number) => matching[i]!.token === tokens[j]!.toLocaleLowerCase();
  const dp = Array.from({ length: matching.length + 1 }, () => Array(tokens.length + 1).fill(0));
  for (let i = matching.length - 1; i >= 0; i--) for (let j = tokens.length - 1; j >= 0; j--) {
    dp[i]![j] = same(i, j) ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  }
  const paired: Array<string | undefined> = tokens.map(() => undefined);
  for (let i = 0, j = 0; i < matching.length && j < tokens.length;) {
    if (same(i, j)) { paired[j] = matching[i]!.ref; i++; j++; }
    else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) i++; else j++;
  }
  // A source word with spaces is several tokens: keep them together as one word.
  const parts: Array<{ text: string; ref?: string }> = [];
  const used = new Set<string>();
  tokens.forEach((token, j) => {
    const ref = paired[j];
    const last = parts.at(-1);
    if (ref !== undefined && last?.ref === ref) last.text += ` ${token}`;
    else if (ref !== undefined && !used.has(ref)) { used.add(ref); parts.push({ text: token, ref }); }
    else parts.push({ text: token });
  });
  const editWords: CaptionCueEdit['words'] = [];
  for (let j = 0; j < parts.length;) {
    const part = parts[j]!;
    if (part.ref !== undefined) { editWords.push({ text: part.text, sourceRef: part.ref }); j++; continue; }
    let end = j;
    while (end < parts.length && parts[end]!.ref === undefined) end++;
    const beforeRef = parts[j - 1]?.ref;
    const afterRef = parts[end]?.ref;
    for (let k = j; k < end; k++) {
      editWords.push({ text: parts[k]!.text, ...(beforeRef === undefined ? {} : { beforeRef }), ...(afterRef === undefined ? {} : { afterRef }), insertionIndex: k - j, insertionCount: end - j });
    }
    j = end;
  }

  // Editing an edited line replaces its stretch of the earlier edit, which keeps
  // every source word it covered (deleted ones included) and any other row's words.
  const cueEdits = { ...(captions.cueEdits ?? {}) };
  const priors = Object.entries(cueEdits).filter(([, edit]) => edit.sourceRefs.some((ref) => rowRefs.includes(ref)));
  const sourceRefs = [...new Set(rowRefs.flatMap((ref) => priors.find(([, edit]) => edit.sourceRefs.includes(ref))?.[1].sourceRefs ?? [ref]))];
  const onRow = new Set(cue.wordRefs);
  const priorWords = priors.flatMap(([key, edit]) => edit.words.map((word, index) => ({ word, id: word.sourceRef ?? `${key}:insert:${index}` })));
  const first = priorWords.findIndex((entry) => onRow.has(entry.id));
  const lastOnRow = priorWords.reduce((found, entry, index) => (onRow.has(entry.id) ? index : found), -1);
  const words = first < 0 ? editWords : [
    ...priorWords.slice(0, first).map((entry) => entry.word),
    ...editWords,
    ...priorWords.slice(lastOnRow + 1).map((entry) => entry.word),
  ];
  // Clearing a cue hides its source words; with no edit record they would otherwise reappear.
  if (!tokens.length) rowRefs.forEach((ref) => put(sourceAt.get(ref)!, ref, { hidden: true }));
  for (const [key] of priors) delete cueEdits[key];
  // With an earlier edit, even an empty result is kept: it is what hides the words that edit deleted.
  if (words.length || priors.length) cueEdits[sourceRefs[0]!] = { sourceRefs, words };
  const nextRow = rows[index + 1];
  const nextPosition = nextRow?.wordRefs.findIndex(isSource) ?? -1;
  if (nextRow && nextPosition >= 0) put(nextRow.srcIdxs[nextPosition]!, nextRow.wordRefs[nextPosition]!, { forceBreak: true });
  return { wordOverrides: next, cueEdits };
}
