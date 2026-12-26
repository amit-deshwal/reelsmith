// A director plan built and exported headlessly, through the same steps as the app (real clip analysis (no in-page face finding: that needs a
// browser; RS-1282's people are read on the server as in the app),
// beat detection, the director compiler, track binding, the export renderer). For checking director features (RS-1213
// graphics) on real footage without the agent in the loop.
//   node --import tsx server/reelsmith/director-reel.mts <clips folder> <song file> <plan.json> <out.mp4> [song-words.json]
// song-words.json: the song's transcript ([{ text, start, end }] in ms), as the app has it after import, so lines can
// come in with the singer.
// The plan names clips "#n" in the folder's sorted order (videos and photos), like reels_director_options numbers them;
// "musicStart": "suggest" uses the song suggestion the agent gets.
import { execFileSync } from 'node:child_process';
import { ffprobeBin } from '../media-binaries.ts';
import { copyFileSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { parsePlan } from '../../shared/reelsmith/directorPlan.ts';
import { emptyProjectDoc } from '../../src/app/appShell.ts';
import { historyReduce, type History } from '../../src/editor/reduce.ts';
import { activeTimeline, type MediaAsset } from '../../src/editor/types.ts';
import { acceptExportSubmission } from '../plugins/export-submission.ts';
import { h264RenderOptions, renderTimeline, setUploadsDirProvider } from '../plugins/export-rendering.ts';
import { withExportPermit } from '../plugins/export-runtime.ts';
import { seedKeystore } from '../keystore.ts';
import { analyzeBeats, beatsFromModel, decodeMono } from './beatDetect.ts';
import { CHROMA_HOP_SEC, chromaFrames } from './songChroma.ts';
import { songOnsets } from './songOnsets.ts';
import { extractClipFeatures } from './clipFeatures.ts';
import { detectDropBeat } from '../../src/reelsmith/assembler/drop.ts';
import { runRecipe, type AnalyzeApi } from '../../src/reelsmith/runRecipe.ts';
import { defaultValues } from '../../src/reelsmith/setupForm.ts';
import { bindTracks } from '../../src/reelsmith/trackBinding.ts';
import { directorRecipe } from '../../src/reelsmith/director/assembleDirector.ts';
import { resolveClipRef, songSuggestion } from '../../src/reelsmith/agent/directorTools.ts';
import { analyzeSongStructure } from './songStructure.ts';
import { pickFindings } from '../../src/reelsmith/director/pickAudit.ts';
import { reviewDirectorPlan } from '../../src/reelsmith/director/review.ts';
import { heroSection, namedSections, reelSections } from '../../src/reelsmith/director/songSections.ts';
import { finalizeForInstagram } from './instagramFinalize.ts';
import { qaScan } from './qaScan.ts';
import { longShots, stillCheck } from '../../src/reelsmith/qaReport.ts';
import { vocalPhraseStarts } from '../../src/reelsmith/director/vocalEntry.ts';
import { noSoundCopy } from './noSoundCopy.ts';
import { musicNote, songOnTimeline, withoutSong } from '../../src/reelsmith/exportMusic.ts';
import { reverseSpan } from './reverseClip.ts';
import { depthMapFor, depthPackInstalled } from './depthMap.ts';
import { depthTrackFor } from './depthTrack.ts';
import { withDepthMaps } from '../../src/reelsmith/depthMaps.ts';
import { withPersonMattes } from '../../src/reelsmith/personMattes.ts';
import { personMatteFor } from './personMatte.ts';
import { motionBlurSpan, smoothSlowSpan } from './smoothSlow.ts';
import { rewindClips } from '../../src/reelsmith/agent/rewindClips.ts';
import { smoothSlowClips } from '../../src/reelsmith/agent/smoothSlowClips.ts';
import { steadyClips } from '../../src/reelsmith/agent/steadyClips.ts';
import { voiceClips } from '../../src/reelsmith/agent/voiceClips.ts';
import { steadyWithShake } from './stabilize.ts';
import { voiceCopy, voiceSplitAvailable } from './voiceSplit.ts';
import { muffledSong } from './songMuffle.ts';
import { muffleSong } from '../../src/reelsmith/director/songBuild.ts';
import { REEL_PRESETS, presetForCanvas } from '../../shared/reelsmith/instagramPreset.ts';
import type { ClipFeatures } from '../../src/reelsmith/assembler/scoring.ts';
import { reviewMoments, sheetSidecarName } from '../../src/reelsmith/exportReview.ts';
import { coverCandidates, coverMoment, coverSidecarName, paintCover, pickCover } from '../../src/reelsmith/exportCover.ts';
import { frameChroma } from './frameChroma.ts';
import { keepLookColour } from '../../src/reelsmith/lookColour.ts';
import { frameScores } from './frameScore.ts';
import { buildSelectionSheets } from './selectionSheet.ts';
import { placeCaptionOverlay, sectionSpans, stampDirector } from '../../src/reelsmith/director/finishBuild.ts';
import { ffmpegBin } from '../media-binaries.ts';
import { HDR_TO_SDR_FILTERS } from '../media-normalization.ts';
import type { ShotLooker } from '../../src/reelsmith/captionPlace.ts';
import { buildCaptionPages } from '../../src/captions/captionPages.ts';
import { joinCaptionWords } from '../../src/captions/types.ts';
import { pageHasScrim } from '../../src/reelsmith/captionSmart.ts';
import { captionTrackEntries } from '../../src/editor/types.ts';
import { frameJpeg } from './stillFrame.ts';
import { clipFaces, peopleOf } from './facePeople.ts';
import { withFaceFocus } from './faceFocus.ts';
import { clipPeopleText, peopleFindings, peopleSummary, screenSeconds, type PeopleOf } from '../../src/reelsmith/director/people.ts';
import { homedir } from 'node:os';
import { publishPack, publishPackInput, postSidecarName } from '../../src/reelsmith/publishPack.ts';
import { geoGraphic, placesSummary } from './geoMap.ts';
import { placesNote } from '../../src/reelsmith/director/places.ts';
import { MAP_STYLES, type MapStyle } from '../../shared/reelsmith/geoMap.ts';
import { holdHeavyLock } from './heavyLock.mjs';

const FPS = 30;
const [folderArg, songArg, planArg, outArg, wordsArg] = process.argv.slice(2);
if (!folderArg || !songArg || !planArg || !outArg) throw new Error('usage: director-reel.mts <clips folder> <song file> <plan.json> <out.mp4>');
await holdHeavyLock('director-reel');
const work = mkdtempSync(join(tmpdir(), 'rs-director-'));
const media = join(work, 'media');
mkdirSync(media);
setUploadsDirProvider(() => media);
seedKeystore({ MEDIA_DIR: media });

const probe = (file: string) => JSON.parse(execFileSync(ffprobeBin(), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], { maxBuffer: 1 << 26 }).toString());
const link = (file: string, safe: string) => { try { linkSync(file, join(media, safe)); } catch { copyFileSync(file, join(media, safe)); } };
const folder = resolve(folderArg);
const files = readdirSync(folder).filter((f) => /\.(mov|mp4|m4v|jpe?g|png)$/i.test(f)).sort();
const assets: MediaAsset[] = files.map((f, i) => {
  const safe = `c${i}${extname(f).toLowerCase()}`;
  link(join(folder, f), safe);
  const p = probe(join(folder, f));
  const v = p.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
  const rot = Math.abs(Number(v.side_data_list?.find((d: { rotation?: number }) => d.rotation !== undefined)?.rotation ?? 0));
  const [w, h] = rot === 90 || rot === 270 ? [v.height, v.width] : [v.width, v.height];
  const image = /\.(jpe?g|png)$/i.test(f);
  return { id: `clip${i + 1}`, name: f, kind: image ? 'image' : 'video', src: `/media/uploads/${safe}`, durationInFrames: image ? 150 : Math.floor(Number(p.format.duration) * FPS), width: w, height: h } as MediaAsset;
});
const songFile = resolve(songArg);
link(songFile, `song${extname(songFile).toLowerCase()}`);
const song = { id: 'song', name: basename(songFile), kind: 'audio', src: `/media/uploads/song${extname(songFile).toLowerCase()}`, durationInFrames: Math.floor(Number(probe(songFile).format.duration) * FPS) } as MediaAsset;
// RS-1288: RS_VOICEOVER=<audio> RS_VOICE_WORDS=<words.json> plays a narration whose words become the captions
const voiceFile = process.env.RS_VOICEOVER ? resolve(process.env.RS_VOICEOVER) : undefined;
if (voiceFile) link(voiceFile, `voice${extname(voiceFile).toLowerCase()}`);
const voiceAsset = voiceFile ? { id: 'voice', name: basename(voiceFile), kind: 'audio', src: `/media/uploads/voice${extname(voiceFile).toLowerCase()}`, durationInFrames: Math.floor(Number(probe(voiceFile).format.duration) * FPS) } as MediaAsset : undefined;
const byFile = (a: Pick<MediaAsset, 'src'>) => join(media, decodeURIComponent(a.src.replace('/media/uploads/', '')));
const upload = (name: string) => `/media/uploads/${encodeURIComponent(name)}`;
const analysed = new Map<string, ClipFeatures>();
const api: AnalyzeApi = {
  clipFeatures: async (a, fps) => {
    const f = withFaceFocus(await extractClipFeatures(byFile(a), a.id, fps, { maxSec: 90 }), a.kind === 'video' ? await clipFaces(byFile(a), a.id).catch(() => null) : null, fps);
    if (f) analysed.set(a.id, f);
    return f;
  },
  musicGrid: async (a) => {
    const pcm = await decodeMono(byFile(a));
    // RS-1294: the song model's sections, beats and bars (waited for here: about a minute the first time, then cached)
    const structure = await analyzeSongStructure(byFile(a));
    const g = (structure?.beats && structure.downbeats ? beatsFromModel(pcm, structure.beats, structure.downbeats) : null) ?? analyzeBeats(pcm);
    if (!g) return null;
    console.log(`beats: ${structure?.beats ? 'the song model' : 'the local beat finder'}, ${g.bpm} bpm, first downbeat ${g.beatTimesSec[g.downbeatIndex]?.toFixed(2)} s`);
    const downbeatIndex = g.downbeatIndex;
    const drop = detectDropBeat(g.energyPerBeat, 4, 2, downbeatIndex);
    return { durationSec: g.durationSec, beatTimesSec: g.beatTimesSec, beatsPerBar: 4, downbeatIndex, loudestStartSec: g.loudestStartSec, dropSec: drop === null ? undefined : g.beatTimesSec[drop], energyPerBeat: g.energyPerBeat, chroma: { hopSec: CHROMA_HOP_SEC, frames: chromaFrames(pcm) }, onsets: songOnsets(pcm),
      ...(structure ? { structure } : {}) };
  },
  // RS-1282: who is in each clip (Apple Vision faces and the local face model; names from the default profile's people.json)
  people: async (list) => {
    const vids = list.filter((a) => a.kind === 'video');
    const r = await peopleOf(vids.map((a) => ({ id: a.id, file: byFile(a) })), join(homedir(), '.reelsmith', 'people.json'));
    return { people: r.people.map(({ id, name, clips, seen }) => ({ id, ...(name ? { name } : {}), clips, seen })), byClip: r.byClip };
  },
  // the copies the app's build makes after the compile (finishBuild.ts): rewinds reversed, slow motion smoothed (RS-1259)
  reverseClip: async (src, startSec, frames, fps) => {
    const r = await reverseSpan(byFile({ src }), startSec, frames, fps);
    return { src: upload(r.name), width: r.width, height: r.height, frames: r.frames };
  },
  smoothSlow: async (src, startSec, rate, frames, fps) => {
    const r = await smoothSlowSpan(byFile({ src }), startSec, rate, frames, fps);
    return 'skipped' in r ? r : { src: upload(r.name), width: r.width, height: r.height, frames: r.frames };
  },
  // RS-1286: shaky clips from other phones steadied (vidstab), with the shake before and after
  stabilize: async (src, startSec, seconds) => {
    const r = await steadyWithShake(byFile({ src }), startSec, seconds);
    if (!r) return { skipped: 'this ffmpeg has no vidstab' };
    return { src: upload(r.name), width: r.width, height: r.height, frames: r.frames, fps: r.fps, startSec: r.startSec, ...(r.before !== undefined ? { before: r.before } : {}), ...(r.after !== undefined ? { after: r.after } : {}) };
  },
  // RS-1293: talking over a clip's own music: the voice-only copy (Demucs, with the song model); RS_VOICE_SPLIT=off for a before
  voiceSplit: async (src, part) => {
    if (!voiceSplitAvailable() || process.env.RS_VOICE_SPLIT === 'off') return null;
    const file = byFile({ src });
    const r = await voiceCopy(file, part, dirname(file), basename(file));
    console.log(`voice split: ${basename(file)} -> ${r.name} (voice ${r.voiceDb} dB, rest ${r.restDb} dB, ${r.cached ? 'cached' : `${(r.ms / 1000).toFixed(1)} s`})`);
    return { src: upload(r.name), voiceDb: r.voiceDb, restDb: r.restDb, cached: r.cached };
  },
  // RS-1300: the song muffled before the drop; RS_MUFFLE=off for a before
  songMuffle: async (src, fromSec, toSec) => {
    if (process.env.RS_MUFFLE === 'off') return { error: 'RS_MUFFLE=off' };
    const r = await muffledSong(byFile({ src }), fromSec, toSec, media, basename(byFile({ src })));
    console.log(`song muffled ${fromSec}-${toSec} s -> ${r.name}`);
    return { src: upload(r.name) };
  },
  // RS-1284: map graphics from the clips' GPS (or the plan's GPX file), drawn into this run's media folder
  geoGraphic: async (req) => {
    const r = await geoGraphic({
      graphic: req.graphic as 'map-intro', clips: req.clips.map((a) => ({ file: byFile(a) })), width: req.width, height: req.height, dir: media, srcOf: upload,
      ...(MAP_STYLES.includes(req.tiles as MapStyle) ? { style: req.tiles as MapStyle } : {}), ...(req.gpx ? { gpx: resolve(req.gpx.replace(/^~(?=\/)/, homedir())) } : {}),
      ...(req.follow === 'straight' ? { follow: 'straight' as const } : {}), ...(req.at !== undefined ? { at: req.at } : {}),
    });
    return { props: r.props as unknown as Record<string, unknown>, notes: r.notes };
  },
  motionBlur: async (src, startSec, rate, frames, fps, strength) => {
    const r = await motionBlurSpan(byFile({ src }), startSec, rate, frames, fps, strength);
    return 'skipped' in r ? r : { src: upload(r.name), width: r.width, height: r.height, frames: r.frames };
  },
};

const rawPlan = JSON.parse(readFileSync(resolve(planArg), 'utf8'));
const grid = await api.musicGrid(song);
if (rawPlan.musicStart === 'suggest' && grid) {
  const gaps = grid.beatTimesSec.slice(1).map((t, i) => t - grid.beatTimesSec[i]!).sort((a, b) => a - b);
  const bpm = Math.round(60 / gaps[Math.floor(gaps.length / 2)]!);
  const sug = songSuggestion(grid, bpm, grid.durationSec);
  console.log(`song: ${bpm} bpm, ${sug.note}${sug.energy ? `\n${sug.energy}` : ''}`);
  rawPlan.musicStart = sug.musicStart;
}
// RS-1278: a plan without musicStart starts at the song's best part for its length; show the three the agent would see
if (rawPlan.musicStart === undefined && grid?.chroma) {
  const gaps = grid.beatTimesSec.slice(1).map((t, i) => t - grid.beatTimesSec[i]!).sort((a, b) => a - b);
  const beat = gaps[Math.floor(gaps.length / 2)]!;
  const seconds = (rawPlan.sections ?? []).reduce((n: number, x: { seconds?: number; beats?: number }) => n + (x.seconds ?? (x.beats ?? 4) * beat), 0);
  const sug = songSuggestion(grid, Math.round(60 / beat), grid.durationSec, undefined, [], { seconds, ...(rawPlan.loop ? { loop: true } : {}) });
  for (const [i, p] of (sug.bestParts ?? []).entries()) console.log(`best part ${i + 1} for ${seconds.toFixed(1)} s: ${p.musicStart}-${p.to} s: ${p.why}`);
  // RS-1279: the song's sections, and the ones the reel plays
  if (sug.sections) console.log(`sections (${sug.sectionsBy}): ${sug.sections}`);
  if (sug.reelSections) console.log(`in the reel: ${sug.reelSections}${sug.payoffAtBeat !== undefined ? `; payoff at beat ${sug.payoffAtBeat}` : ''}`);
}
// RS-1282: the people the agent's shot log would show
const people: PeopleOf | null = await api.people!(assets).catch((e: unknown) => { console.log(`people: not read (${(e as Error).message})`); return null; });
if (people) {
  console.log(`people: ${peopleSummary(people, (id) => assets.findIndex((a) => a.id === id) + 1) || 'nobody seen clearly'}`);
  for (const [i, a] of assets.entries()) { const t = clipPeopleText(people.byClip[a.id], people.people); if (t) console.log(`  #${i + 1} ${a.name}: ${t}`); }
}
// RS-1284: the places line stage 1 gives the agent
console.log(`places: ${placesNote(await placesSummary(assets.map((a) => byFile(a)))) ?? 'no GPS in the clips'}`);
const visual = assets;
for (const s of rawPlan.sections ?? []) if (s.clips) s.clips = s.clips.map((r: string) => resolveClipRef(r, visual) ?? r);
// RS-1281: RS_FLOW_OFF=1 keeps every section's clips in the order cast or listed (the baseline for the shot-flow order)
if (process.env.RS_FLOW_OFF === '1') for (const s of rawPlan.sections ?? []) s.order ??= 'as-listed';
const parsed = parsePlan({ ...rawPlan, music: 'song', ...(voiceAsset ? { voiceover: 'voice' } : {}) });
if (!parsed.ok) throw new Error(parsed.errors.join('; '));
const plan = parsed.plan;
const recipe = directorRecipe(plan);
const values = defaultValues(recipe);
values.media.clips = assets.map((a) => ({ assetId: a.id, kind: a.kind as 'video' | 'image' }));
values.media.music = [{ assetId: song.id, kind: 'audio' }];
const started = Date.now();
const vocalStarts = wordsArg ? vocalPhraseStarts(JSON.parse(readFileSync(resolve(wordsArg), 'utf8'))) : [];
if (wordsArg) console.log(`singer: ${vocalStarts.length} phrases (${vocalStarts.slice(0, 12).join(', ')}${vocalStarts.length > 12 ? '...' : ''} s)`);
const voiceover = voiceAsset && voiceFile ? { assetId: voiceAsset.id, name: voiceAsset.name, src: voiceAsset.src, kind: 'audio' as const, durationSec: voiceAsset.durationInFrames / FPS,
  transcript: process.env.RS_VOICE_WORDS ? JSON.parse(readFileSync(resolve(process.env.RS_VOICE_WORDS), 'utf8')) : undefined } : undefined;
const out = await runRecipe(api, { recipe, values, assets: [...assets, song, ...(voiceAsset ? [voiceAsset] : [])], fps: FPS, replaceTimeline: true, plan, seed: 7, ...(vocalStarts.length ? { vocalStarts } : {}), ...(voiceover ? { voiceover } : {}) });
if (!out.action) throw new Error(out.messages.join('; '));
for (const m of out.messages) console.log(`note: ${m}`);
for (const e of out.result.report.lineEntries ?? []) console.log(`line with the singer: section ${e.section} comes in ${e.afterSec} s after its cut`);
// RS-1281: sections whose shots were put in a new order so the cuts flow, and the eye trace and direction after the build
for (const f of out.result.report.flowOrders ?? []) console.log(`flow: section ${f.section}: ${f.moved} shots moved, subject jump ${f.eyeBefore ?? '-'} -> ${f.eyeAfter ?? '-'}, direction flips ${f.flipsBefore} -> ${f.flipsAfter}`);
{
  const r = out.result.report;
  const bySection = new Map<number, number[]>();
  for (const j of r.eyeJumps ?? []) bySection.set(j.section, [...(bySection.get(j.section) ?? []), j.jump]);
  for (const [k, js] of bySection) {
    const sorted = [...js].sort((a, b) => a - b);
    console.log(`eye trace: section ${k}: ${js.length} fast cuts measured, median jump ${sorted[Math.floor(sorted.length / 2)]}, ${(r.flips ?? []).filter((x) => x.section === k).length} direction flips`);
  }
  const found = reviewDirectorPlan({ plan, spans: sectionSpans(out.action.actions, plan.sections.length, FPS), ...(r.eyeJumps?.length ? { eyeJumps: r.eyeJumps } : {}), ...(r.flips?.length ? { flips: r.flips } : {}) })
    .filter((f) => /jumps across the frame|turns round/.test(f.issue));
  for (const f of found) console.log(`eye trace: ${f.issue} -> ${f.fix}`);
}
for (const a of out.action.actions) if (a.type === 'add' && (a.item.props?.rsSfx === 'action' || a.item.props?.rsSfx === 'thud')) console.log(`sound on the action: ${a.item.props.rsSfx} at ${(Number(a.item.props.rsAt) / FPS).toFixed(2)} s`);
for (const f of out.result.report.actionFits ?? []) console.log(`start moved for the movement: section ${f.section} ${assets.find((a) => a.id === f.assetId)?.name} ${f.shiftSec > 0 ? '+' : ''}${f.shiftSec} s`);
{
  const at = Date.now();
  const notes = [...await steadyClips(out.action.actions, api, FPS), ...await voiceClips(out.action.actions, api), ...await muffleSong(out.action.actions, api), ...await rewindClips(out.action.actions, api, FPS), ...await smoothSlowClips(out.action.actions, api, FPS)];
  // RS-1288: the captions' scrim measured page by page on the shots (no faces or hands here: the app finds those in-page)
  const canvasAction = out.action.actions.find((a): a is Extract<typeof a, { type: 'setCanvas' }> => a.type === 'setCanvas');
  if (canvasAction) {
    const hdr = new Map<string, boolean>();
    const look: ShotLooker = async (shot) => {
      const file = byFile(shot);
      if (!hdr.has(file)) hdr.set(file, ['arib-std-b67', 'smpte2084'].includes(probe(file).streams.find((s: { codec_type: string }) => s.codec_type === 'video')?.color_transfer));
      const w = 360, h = Math.round((360 * shot.height) / shot.width / 2) * 2;
      const raw = execFileSync(ffmpegBin(), ['-v', 'error', ...(shot.kind === 'video' ? ['-ss', String(shot.sec)] : []), '-i', file, '-frames:v', '1',
        '-vf', [`scale=${w}:${h}`, ...(hdr.get(file) ? HDR_TO_SDR_FILTERS : []), 'format=rgba'].join(','), '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 });
      return { people: [], hands: [], pixels: { width: w, height: h, data: raw } };
    };
    notes.push(...await placeCaptionOverlay(out.action.actions, [...assets, song], canvasAction, FPS, look));
    const set = out.action.actions.find((a) => a.type === 'setCaptions') as { captions?: { rsSmart?: { scrimAt?: Array<[number, number]> }; layout?: unknown } } | undefined;
    if (set?.captions?.rsSmart) console.log(`captions: scrim on ${set.captions.rsSmart.scrimAt?.length ?? 0} pages ${JSON.stringify(set.captions.rsSmart.scrimAt ?? [])}`);
  }
  for (const m of notes) console.log(`note: ${m}`);
  const copies = out.action.actions.flatMap((a) => {
    const from = a.type === 'add' ? (a.item.props as { rsSmooth?: { playbackRate: number; motionBlur?: number } } | undefined)?.rsSmooth : undefined;
    return a.type === 'add' && from ? [{ blur: from.motionBlur !== undefined, text: `${((a.startFrame ?? 0) / FPS).toFixed(2)}-${(((a.startFrame ?? 0) + a.item.durationInFrames) / FPS).toFixed(2)} s at ${from.playbackRate}x` }] : [];
  });
  const sec = ((Date.now() - at) / 1000).toFixed(1);
  for (const [blur, label] of [[false, 'slow motion smoothed'], [true, 'fast parts blurred along their motion']] as const) {
    const these = copies.filter((c) => c.blur === blur).map((c) => c.text);
    if (these.length) console.log(`${label}: ${these.length} clip${these.length === 1 ? '' : 's'} (all copies in ${sec} s): ${these.join(', ')}`);
  }
}
// RS-1255: the pick audit the build review runs in the app
console.log(`pick audit: ${out.result.report.momentUse?.length ?? 0} shots checked against ${analysed.size} analysed clips`);
for (const f of pickFindings({ used: out.result.report.momentUse ?? [], features: analysed, fps: FPS, usedIds: new Set(out.result.report.usedAssetIds), clipCount: assets.length, label: (id) => `#${assets.findIndex((a) => a.id === id) + 1}`, isImage: (id) => assets.find((a) => a.id === id)?.kind === 'image' })) console.log(`pick audit: ${f.issue} -> ${f.fix}`);
// RS-1279: the build review's payoff check, as the app runs it (the peak against the song's chorus or drop)
if (grid) {
  const parts = namedSections(grid)?.sections;
  const hero = parts ? heroSection(reelSections(parts, grid.beatTimesSec, out.result.report.musicStartSec, grid.beatTimesSec.length)) : undefined;
  const spans = sectionSpans(out.action.actions, plan.sections.length, FPS);
  if (hero) {
    const payoff = { at: Math.round((hero.songSec - out.result.report.musicStartSec) * 100) / 100, name: hero.drop ? 'drop' : 'chorus' };
    const gaps = grid.beatTimesSec.slice(1).map((t, i) => t - grid.beatTimesSec[i]!).sort((a, b) => a - b);
    const found = reviewDirectorPlan({ plan, spans, musicStartSec: out.result.report.musicStartSec, song: { seconds: grid.durationSec, bpm: Math.round(60 / gaps[Math.floor(gaps.length / 2)]!) }, payoff }).filter((f) => /misses it/.test(f.issue));
    console.log(`payoff: the song's ${payoff.name} comes in at ${payoff.at} s of the reel; sections start at ${spans.map((x) => x.from.toFixed(2)).join(', ')} s${found.length ? `\npayoff: ${found.map((f) => `${f.issue} -> ${f.fix}`).join('; ')}` : ' (the peak is on it)'}`);
  }
}
// RS-1285: the build review's sound checks (a laugh or a splash silent under the song, a heard shot that is music)
{
  const r = out.result.report;
  const found = reviewDirectorPlan({ plan, spans: sectionSpans(out.action.actions, plan.sections.length, FPS), ...(r.voices?.length ? { voices: r.voices } : {}), ...(r.heard?.length ? { heard: r.heard } : {}), ...(r.musicHeard?.length ? { musicHeard: r.musicHeard } : {}) })
    .filter((f) => /silent under the song|two songs at once|talks through/.test(f.issue));
  console.log(`sound: ${(r.heard ?? []).map((x) => `${x.sound} at ${x.at} s (section ${x.section}) muted`).join(', ') || 'no laugh, cheer or splash muted under the song'}${found.length ? `\nsound: ${found.map((f) => `${f.issue} -> ${f.fix}`).join('; ')}` : ''}`);
}
// RS-1282: the build review's people check
if (people) {
  const found = peopleFindings({ plan: plan.people, of: people, used: out.result.report.momentUse ?? [], fps: FPS, label: (id) => `#${assets.findIndex((a) => a.id === id) + 1}` });
  const secs = screenSeconds(out.result.report.momentUse ?? [], people.byClip, FPS);
  const seen = people.people.filter((p) => secs.get(p.id)).map((p) => `${p.name ?? p.id} ${secs.get(p.id)!.toFixed(1)} s`);
  console.log(`people on screen: ${seen.join(', ') || 'none'} (of ${people.people.length})${found.length ? `\npeople: ${found.map((f) => `${f.issue} -> ${f.fix}`).join('; ')}` : ''}`);
}
// RS-1287: RS_MATCH_OFF=1 renders the same reel with the colour match at strength 0 (any GL effect shifts colour, so the
// jump at the cuts is measured against this, not against a reel without the effect)
{
  let matched = 0;
  for (const a of out.action.actions) {
    if (a.type !== 'add') continue;
    const fx = a.item.effects?.find((e) => e.id === 'match_gain');
    if (!fx) continue;
    matched += 1;
    if (process.env.RS_MATCH_OFF === '1') fx.overrides = { ...fx.overrides, intensity: 0 };
  }
  console.log(`colour match: ${matched} shots${process.env.RS_MATCH_OFF === '1' ? ' (at strength 0 for the baseline)' : ''}`);
}
let h: History = { past: [], present: emptyProjectDoc(), future: [] };
h = historyReduce(h, { type: 'batch', label: 'pool', actions: [...assets, song, ...(voiceAsset ? [voiceAsset] : [])].map((asset) => ({ type: 'addAsset', asset })) } as never);
// RS-1273: the look turned down where it drains a shot, as the app's build does; RS_LOOK_COLOUR=off for a before
if (process.env.RS_LOOK_COLOUR !== 'off') {
  const t0 = Date.now();
  const notes = await keepLookColour(out.action.actions, { ...activeTimeline(h.present), assets: h.present.assets } as never, frameChroma);
  console.log(`look colour (${((Date.now() - t0) / 1000).toFixed(1)} s): ${notes.join('; ') || 'nothing to turn down'}`);
}
// the run goes with the reel on its canvas, as the agent's build stamps it (the sheet and the cover read its sections)
// RS_STORY: the user's story, saved as the treatment's (the publish pack's caption reads it)
out.action.actions = stampDirector(out.action.actions, { v: 1, fps: FPS, ...(process.env.RS_STORY ? { treatment: { story: process.env.RS_STORY } as never } : {}), build: { plan, spans: sectionSpans(out.action.actions, plan.sections.length, FPS), builds: 1 } });
h = historyReduce(h, bindTracks(out.action, activeTimeline(h.present)));
const doc = h.present;
const tl = activeTimeline(doc);
// RS-1288: the caption pages as the export draws them, and which get the scrim
for (const { captions } of captionTrackEntries(tl)) {
  if (!captions?.rsSmart) continue;
  const pages = buildCaptionPages(captions, tl.items, FPS);
  console.log(`caption pages: ${pages.map(({ page }) => `${(page.start / 1000).toFixed(2)}${page.until ? `-${(page.until / 1000).toFixed(2)}cut` : ''} "${joinCaptionWords(page.words).replaceAll('\u00a0', ' ')}"${pageHasScrim(captions, page) ? ' [scrim]' : ''}`).join(' | ')}`);
}
if (process.env.RS_PAGES_ONLY === '1') process.exit(0);
// depth and sky maps, as the app's export fills them in (withDepthMaps), made here directly instead of through its route
// (the render reads the project's timeline, so the project carries them too)
const depthFetcher = async (url: string, init: RequestInit) => {
  const req = JSON.parse(String(init.body)) as { src: string; atSec?: number; fromSec?: number; toSec?: number };
  if (!depthPackInstalled()) return { ok: true, json: async () => ({ available: false }) };
  const source = join(media, decodeURIComponent(req.src.replace('/media/uploads/', '')));
  const r = url.endsWith('/depth-track') ? await depthTrackFor(source, req.fromSec!, req.toSec!) : await depthMapFor(source, req.atSec);
  return { ok: true, json: async () => ({ available: true, src: `/media/uploads/${encodeURIComponent(r.name)}` }) };
};
// RS-1274: and the Apple Vision person mattes of clips with a person effect (MediaPipe draws them without the helper)
const matteFetcher = async (_url: string, init: RequestInit) => {
  const req = JSON.parse(String(init.body)) as { src: string; fromSec: number; toSec: number; rate: number };
  const r = await personMatteFor(join(media, decodeURIComponent(req.src.replace('/media/uploads/', ''))), req.fromSec, req.toSec, req.rate);
  return { ok: true, json: async () => ('error' in r ? { available: false } : { available: true, src: `/media/uploads/${encodeURIComponent(r.name)}` }) };
};
const exportState = await withPersonMattes(await withDepthMaps({ ...tl, assets: doc.assets }, depthFetcher), matteFetcher);
const exportProject = await withPersonMattes(await withDepthMaps(doc, depthFetcher), matteFetcher);
const submission = await acceptExportSubmission({ state: exportState, project: exportProject, timelineId: tl.id, format: 'video', codec: 'h264', resolution: '1080p' } as never);
try {
  const p = submission.plan;
  const opts = await h264RenderOptions(p.media.codec, { preferSpeed: true });
  await withExportPermit(() => renderTimeline({ state: p.state, project: p.project, timelineId: p.timelineId, outputLocation: resolve(outArg), codec: p.media.codec, frameRange: p.frameRange, scale: p.scale, videoBitrate: p.videoBitrate, ...opts }));
} finally { await submission.cleanup(); }
// the app's "Make it Instagram-ready": check the file against the Instagram rules, fix only the sound when that is all that fails
{
  const preset = presetForCanvas(REEL_PRESETS['instagram-reel']!, tl.width, tl.height) ?? REEL_PRESETS['instagram-reel']!;
  const fin = await finalizeForInstagram(resolve(outArg), preset);
  console.log(`instagram check: ${fin.ok ? (fin.reencoded ? 'fixed (sound re-encoded)' : 'passed as rendered') : 'FAILED'}`);
  for (const c of (fin.second ?? fin.first).checks) console.log(`  ${c.id} ${c.status} ${c.detail}`);
  // RS-1271: the QA report's still check (long shots whose picture barely moves), on the delivered file
  const shots = longShots(tl);
  const { quarters } = await qaScan(resolve(outArg), [], { motion: shots.length > 0 });
  const still = stillCheck(shots, quarters ?? null);
  console.log(`  still ${still.status} ${still.detail}${quarters ? ` [long shots ${shots.map(([a, b]) => `${a.toFixed(2)}-${b.toFixed(2)}`).join(', ')}]` : ''}`);
}
// RS-1232/1234: the contact sheet and the Instagram cover, as the app's export writes them next to the video
{
  const file = resolve(outArg);
  const seconds = out.result.report.totalFrames / FPS;
  const moments = reviewMoments(tl, seconds);
  const sheets = await buildSelectionSheets(moments.map((m) => ({ file, kind: 'video' as const, atSec: m.atSec, label: m.label })));
  sheets.sheets.forEach((s, i) => writeFileSync(join(dirname(file), sheetSidecarName(basename(file), i)), Buffer.from(s.base64, 'base64')));
  console.log(`contact sheet: ${moments.length} cells (${moments.map((m) => m.label).join(', ')})`);
  const candidates = coverCandidates(tl, seconds);
  const scores = (await frameScores(file, candidates.map((c) => c.atSec))).map((s) => s.score);
  const pick = pickCover(candidates, scores) ?? coverMoment(tl, seconds);
  console.log(`cover candidates: ${candidates.map((c, i) => `${c.atSec.toFixed(1)}${c.title ? '*' : ''}=${scores[i]}`).join(' ')}`);
  const frame = await frameJpeg(file, pick.atSec);
  // the app draws the cover on an OffscreenCanvas; here a Node canvas (pdfjs-dist's) with the app's Geist Bold
  const { createCanvas, loadImage, GlobalFonts } = await import('@napi-rs/canvas');
  GlobalFonts.registerFromPath(resolve(import.meta.dirname, '../../public/fonts/Geist-Bold.woff2'), 'Geist');
  const image = await loadImage(Buffer.from(frame.base64, 'base64'));
  const canvas = createCanvas(image.width, image.height);
  paintCover(canvas.getContext('2d') as never, image, pick.title, (w, h) => createCanvas(w, h).getContext('2d') as never);
  writeFileSync(join(dirname(file), coverSidecarName(basename(file))), await canvas.encode('jpeg', 92));
  console.log(`cover: ${pick.atSec.toFixed(2)} s${pick.title ? `, titled "${pick.title}"` : ', no title'}`);
}
// RS-1291: the publish pack, as the app's export writes it (people from this run's face groups)
{
  const file = resolve(outArg);
  const input = publishPackInput(tl, out.result.report.totalFrames / FPS);
  const named = people?.people.map((p) => p.name).filter((n): n is string => !!n) ?? [];
  const pack = publishPack({ ...input, people: named, ...(people?.people.length ? { peopleCount: people.people.length } : {}) });
  writeFileSync(join(dirname(file), postSidecarName(basename(file))), pack.text);
  console.log(`post: ${postSidecarName(basename(file))}\n${pack.text}`);
}
// RS-1241/1264: the copy for Instagram's music, as the app's export makes it: the sound rendered again without the song
{
  const s = songOnTimeline(tl);
  if (s) {
    const { state, project } = withoutSong(s.id, exportState, exportProject, tl.id);
    const stem = join(media, 'no-song-sound.mp3');
    const sub = await acceptExportSubmission({ state, project, timelineId: tl.id, format: 'audio', codec: 'mp3' } as never);
    try { await withExportPermit(() => renderTimeline({ state: sub.plan.state, project: sub.plan.project, timelineId: sub.plan.timelineId, outputLocation: stem, codec: 'mp3' })); } finally { await sub.cleanup(); }
    const copy = await noSoundCopy(resolve(outArg), stem);
    console.log(`no-song copy: ${copy.name} (${copy.kept === 'sound' ? 'voice and natural sound kept' : 'no sound'}). ${musicNote(s)}`);
  }
}
console.log(`exported ${resolve(outArg)} (${(out.result.report.totalFrames / FPS).toFixed(1)} s) in ${((Date.now() - started) / 1000).toFixed(0)} s`);
rmSync(work, { recursive: true, force: true });
