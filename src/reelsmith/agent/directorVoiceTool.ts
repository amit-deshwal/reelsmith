// RS-1295: reels_director_voiceover. The director writes the voiceover script itself (an ad read for the story, like a
// real voice ad) and this speaks it with the local voice model (VoxCPM2 with Indian voices, server/reelsmith/voiceModel.ts),
// line by line, in one voice or two taking turns. The file goes into My Media with the script's words timed by forced
// alignment of the known text (the captions read exactly the script), so the plan passes it as `voiceover` and the RS-1251 path leads the reel with it.
import type { AgentContext } from '../../agent/context';
import type { MediaAsset } from '../../editor/types';
import { BOTH_VOICES, DEFAULT_VOICE, LINE_GAP, MAX_STYLE_CHARS, scriptLines, VOICES, voiceOf } from '../../../shared/reelsmith/voiceScript';
import type { AnalyzeApi, VoiceModelReply } from '../runRecipe';

type Args = Record<string, unknown>;
type Spoken = Extract<VoiceModelReply, { src: string }>;

/** How long the tool waits for an install it started (the model is about 5 GB) before asking to be called again. */
export const INSTALL_WAIT_MS = 6 * 60_000;
const POLL_MS = 3000;

export const VOICEOVER_NEXT = 'Pass assetId as plan.voiceover (any song the user imported plays under it as music, dipped while it speaks). Its words become captions on their own. Cut to its lines: give sections `seconds` so a cut lands at each line start (the "from-to" times) and each line plays over shots of what it says; the sections must add up to at least its seconds plus 0.5. On-screen text must not repeat what the voice says. To change a line, call this again with the whole script.';

const num = (v: unknown, r: { default: number; min: number; max: number }) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(r.max, Math.max(r.min, v)) : r.default);

/** Each line's voice: its own `voice`, else the call's voice; "both" alternates the pair line by line. */
export function lineVoices(args: Args): Array<{ text: string; voice: string }> | { error: string } {
  const raw = Array.isArray(args.script) ? args.script : typeof args.script === 'string' ? args.script.split(/\n+/) : null;
  if (!raw) return { error: 'script must be a list of lines' };
  const own = raw.map((l) => (l && typeof l === 'object' ? (l as { voice?: unknown }).voice : undefined));
  const lines = scriptLines(raw.map((l) => (l && typeof l === 'object' ? (l as { text?: unknown }).text : l)));
  if ('error' in lines) return lines;
  const kept = raw.map((l, k) => ({ text: l && typeof l === 'object' ? (l as { text?: unknown }).text : l, voice: own[k] }))
    .filter((l) => typeof l.text === 'string' && l.text.trim());
  const pair = Array.isArray(args.voices) && args.voices.length === 2 && args.voices.every((v) => voiceOf(v)) ? args.voices as string[] : [...BOTH_VOICES];
  const both = args.voice === 'both';
  if (!both && args.voice !== undefined && !voiceOf(args.voice)) return { error: `unknown voice ${JSON.stringify(args.voice)}; use one of ${VOICES.map((v) => v.id).join(', ')} or "both"` };
  const bad = kept.find((l) => l.voice !== undefined && !voiceOf(l.voice));
  if (bad) return { error: `unknown voice ${JSON.stringify(bad.voice)} on "${String(bad.text).slice(0, 30)}"` };
  return lines.map((text, k) => ({
    text,
    voice: (kept[k]?.voice as string | undefined) ?? (both ? pair[k % 2]! : (args.voice as string | undefined) ?? DEFAULT_VOICE),
  }));
}

const asLine = (l: { text: string; voice: string; start: number; end: number }, voices: number) =>
  `${l.start.toFixed(1)}-${l.end.toFixed(1)} ${voices > 1 ? `[${l.voice}] ` : ''}${l.text}`;

/** Wait for the model to be installed (starting the install when it is not); its status line when it is not ready. */
async function ready(api: Pick<AnalyzeApi, 'voiceModel'>, ctx: AgentContext, waitMs: number, pollMs: number): Promise<true | { installing: string } | { error: string }> {
  const started = Date.now();
  let asked = false;
  for (;;) {
    const r = await api.voiceModel!({ op: 'status' });
    if ('error' in r) return r;
    if (!('status' in r)) return true;
    const s = r.status;
    if (s.state === 'installed') return true;
    if (s.state === 'error' && asked) return { error: `the voice model install failed: ${s.note ?? 'unknown error'}` };
    if (s.state === 'absent' || s.state === 'error') { asked = true; await api.voiceModel!({ op: 'install' }); }
    ctx.onToolProgress?.(`Installing the local voice model (about 5 GB, once)${s.note ? `: ${s.note}` : ''}`);
    if (Date.now() - started > waitMs) return { installing: s.note ?? 'installing' };
    await new Promise((res) => setTimeout(res, pollMs));
  }
}

export async function directorVoiceover(args: Args, ctx: AgentContext, api: Pick<AnalyzeApi, 'voiceModel'>, opts: { installWaitMs?: number; pollMs?: number; newId?: () => string } = {}) {
  if (!api.voiceModel) return { error: 'the local voice model is not available here (it runs in the Reelsmith app)' };
  const lines = lineVoices(args);
  if ('error' in lines) return lines;
  const ok = await ready(api, ctx, opts.installWaitMs ?? INSTALL_WAIT_MS, opts.pollMs ?? POLL_MS);
  if (ok !== true) return 'installing' in ok ? { installing: true, note: ok.installing, next: 'The voice model is still downloading: call reels_director_voiceover again with the same script.' } : ok;
  ctx.onToolProgress?.(`Recording the voiceover (${lines.length} lines, about ${Math.round(12 + lines.length * 5)} s)`);
  const style = typeof args.style === 'string' && args.style.trim() ? args.style.trim().slice(0, MAX_STYLE_CHARS) : undefined;
  const r = await api.voiceModel({ op: 'speak', lines, ...(style ? { style } : {}), gap: num(args.gap, LINE_GAP) });
  if ('error' in r) return r;
  if (!('src' in r)) return { error: 'the voice model returned no audio' };
  const spoken = r as Spoken;
  const fps = ctx.getState().fps;
  const voices = [...new Set(lines.map((l) => l.voice))];
  const known = (ctx.getDoc().assets ?? []).find((a) => a.src === spoken.src);
  const asset: MediaAsset = known ?? {
    id: opts.newId?.() ?? crypto.randomUUID(),
    name: `Voiceover (${voices.map((v) => voiceOf(v)?.label.split(',')[0] ?? v).join(' + ')}).m4a`,
    kind: 'audio', src: spoken.src, durationInFrames: Math.max(1, Math.round(spoken.seconds * fps)),
    transcript: spoken.words.map((w) => ({ ...w })), transcribeStatus: 'done',
    props: { rsVoiceScript: { lines: lines.map((l) => l.text), voices: lines.map((l) => l.voice) } },
  };
  if (!known) ctx.commands.addAsset(asset);
  const words = spoken.words.length;
  return {
    ok: true, assetId: asset.id, name: asset.name, seconds: Math.round(spoken.seconds * 10) / 10, voices,
    lines: spoken.lines.map((l) => asLine(l, voices.length)),
    wordsPerSec: Math.round((words / Math.max(0.1, spoken.seconds)) * 10) / 10,
    next: VOICEOVER_NEXT,
  };
}

