// Reelsmith analysis routes (local ffmpeg only):
//   POST /api/reelsmith/clip-features  { src, fps }  -> features for scoring
//   POST /api/reelsmith/music-grid     { src }       -> bpm, beats, downbeat, energy, drop, loudest section
//   POST /api/reelsmith/instagram-finalize { src, presetId } -> validation report; re-encodes in place when needed
//   POST /api/reelsmith/export-parity  { src, state } -> V8 check: 5 editor stills vs the same frames of the exported file
//   POST /api/reelsmith/selection-sheet { items: [{ src, kind, atSec, label }] } -> numbered contact sheets for agent shot selection
//   POST /api/reelsmith/upscale        { src, width, height } -> 2x enhanced copy of a small photo (`{ available:false }` when not installed)
//   POST /api/reelsmith/still-frame    { src, atSec } -> a still of that moment saved next to the video (freeze frames)
//   POST /api/reelsmith/frame-jpeg     { src, atSec } -> that frame at full size as base64 JPEG (the export's cover)
//   POST /api/reelsmith/frame-scores   { src, times } -> { scores } of those frames as a cover (sharp subject, calm band)
//   POST /api/reelsmith/reverse-clip   { src, startSec, frames, fps } -> that span played backwards, saved next to the video
//   POST /api/reelsmith/smooth-slow    { src, startSec, rate, frames, fps } -> that span slowed with in-between frames (RS-1259)
//   POST /api/reelsmith/motion-blur    { src, startSec, rate, frames, fps, strength } -> that sped-up span with motion blur
//   POST /api/reelsmith/smooth-cut     { src, fromSec, toSec, frames, fps } -> frames morphing across a jump cut (silent)
//   POST /api/reelsmith/depth-map      { src, atSec? } -> the photo's depth map saved next to it (`{ available:false }` without the depth-lite pack)
//   POST /api/reelsmith/depth-track    { src, fromSec, toSec } -> RS-1260: a depth map per frame of a video span (an atlas and its index)
//   POST /api/reelsmith/person-matte   { src, fromSec, toSec, rate } -> RS-1274: Apple Vision person mattes of that span, saved in chunks (`{ available:false }` without the helper)
//   POST /api/reelsmith/no-sound-copy  { src, audioSrc? } -> RS-1241/1264: <name>.no-song.mp4 next to the export (picture copied; audioSrc = the song-free sound)
//   POST /api/reelsmith/speech-share   { src } -> RS-1251: { share } of seconds that are speech (narration vs song)
//   POST /api/reelsmith/qa-scan        { src, seams, motion? } -> RS-1266: the export's sha256 and a click measure at each audio seam (seconds); with motion, the picture's mean change per quarter second (RS-1271)
//   POST /api/reelsmith/brand-kit      { url } -> RS-1239: name, tagline, lines, facts, actions, links, colours of the one page the user named
//   POST /api/reelsmith/point-still    { id, jpegBase64 } -> RS-1277: the still of the frame the user circled
//   POST /api/reelsmith/song-model     { op: status|install|analyze, src?, wait? } -> RS-1294: the local song model and a song's sections
//   POST /api/reelsmith/taste          { op: list|remember|edit|delete, ... } -> RS-1275: the user's taste rules (<profile>/taste.json)
//   POST /api/reelsmith/stabilize      { src, startSec, seconds } -> RS-1286: a steadied copy of a shaky span (vidstab), shake before/after
//   POST /api/reelsmith/voice-split    { src, part: voice|rest } -> RS-1293: the clip with only its voice (or only the rest), Demucs, made once (`{ available:false }` without the song model)
//   POST /api/reelsmith/track-point    { src, atSec, fromSec, toSec, box } -> RS-1290: a thing followed both ways from atSec (Apple Vision tracker)
//   POST /api/reelsmith/geo            { op: graphic|places, graphic?, clips: [{ src }], width?, height?, tiles?, gpx?, follow?, at? } -> RS-1284: a map graphic's pictures and route, or the clips' places
//   POST /api/reelsmith/voice-model    { op: status|install|speak, lines?: [{ text, voice }], style?, gap? } -> RS-1295: the local voice model, and a script spoken with its word times
//   POST /api/reelsmith/people         { op: find|name, clips?: [{ id, src }], thumbs?, name?, centroid?, was? } -> RS-1282: the people across the clips (`{ available:false }` without the helper)
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { resolveUploadFile, uploadDir, uploadNameOfSource } from '../media-dir.ts';
import { readJsonBody, sendJson } from '../plugins/export-http.ts';
import { songGridOf } from './songGrid.ts';
import { installVoiceModel, speakVoiceover, voiceModelStatus } from './voiceModel.ts';
import { LINE_GAP, MAX_STYLE_CHARS, voiceOf } from '../../shared/reelsmith/voiceScript.ts';
import { analyzeSongStructure, cachedStructure, installSongModel, songModelStatus, warmSongStructure } from './songStructure.ts';
import { extractClipFeatures, extractReferenceCuts, speechShareOf } from './clipFeatures.ts';
import { contentKey, keptByContent, readFeatures, writeFeatures } from './featureDiskCache.ts';
import { readFrameRate } from './mediaFps.ts';
import { finalizeForInstagram } from './instagramFinalize.ts';
import { upscaleAvailable, upscalePhoto } from './upscale.ts';
import { extractStill, frameJpeg } from './stillFrame.ts';
import { frameScores } from './frameScore.ts';
import { reverseSpan } from './reverseClip.ts';
import { motionBlurSpan, smoothSlowSpan } from './smoothSlow.ts';
import { presteadyClip, steadyWithShake } from './stabilize.ts';
import { muffledSong } from './songMuffle.ts';
import { voiceCopy, voiceSplitAvailable } from './voiceSplit.ts';
import { isShaky } from '../../shared/reelsmith/footageFlaws.ts';
import { smoothCutSpan } from './smoothCut.ts';
import { depthMapFor, depthPackInstalled } from './depthMap.ts';
import { depthTrackFor } from './depthTrack.ts';
import { personMatteFor } from './personMatte.ts';
import { exportParity } from './exportParity.ts';
import { fetchBrandKit } from './brandFetch.ts';
import { tasteFile, tasteOp } from './tasteStore.ts';
import { reactionFaces } from './reactionFaces.ts';
import { faceThumb, nameFace, peopleFile, peopleOf } from './facePeople.ts';
import { facesHelper } from './facePeopleHelper.ts';
import { trackPoint } from './pointTrack.ts';
import { findObjects, installObjectModel, objectModelStatus, objectTracks } from './objectTrack.ts';
import { checkClips, checkModelStatus, installCheckModel } from './clipCheck.ts';
import type { ObjectTrackRequest } from '../../shared/reelsmith/objectTrack.ts';
import { geoGraphic, placesSummary } from './geoMap.ts';
import { MAP_STYLES, type MapStyle } from '../../shared/reelsmith/geoMap.ts';
import { homedir } from 'node:os';
import { pointStillDir, savePointStill } from './pointStills.ts';
import { runtimeProfile } from '../runtime-profile.ts';
import { noSoundCopy } from './noSoundCopy.ts';
import { qaScan } from './qaScan.ts';
import { buildSelectionSheets, MAX_SHEET_CELLS } from './selectionSheet.ts';
import { REEL_PRESETS, presetForCanvas } from '../../shared/reelsmith/instagramPreset.ts';

const BUILTIN_AUDIO_DIR = fileURLToPath(new URL('../../assets/audio/', import.meta.url));

/** An imported file (/media/uploads/...) or one of the bundled library songs (/audio/track-1.mp3). */
export function localFile(src: unknown): string | { error: string } {
  const builtin = typeof src === 'string' ? /^\/audio\/([\w-]+\.(?:mp3|m4a|wav))$/.exec(src)?.[1] : undefined;
  if (builtin) {
    const file = join(BUILTIN_AUDIO_DIR, builtin);
    return existsSync(file) ? file : { error: `media not found: ${builtin}` };
  }
  const name = typeof src === 'string' ? uploadNameOfSource(src) : null;
  if (!name) return { error: 'src must be a /media/uploads/ or /audio/ path' };
  return resolveUploadFile(name) ?? { error: `media not found: ${name}` };
}

/** Clip analysis is the slow part of Assemble and Preview; cache it per file version. */
const featureCache = new Map<string, ReturnType<typeof extractClipFeatures>>();

export function reelsmithAnalyzePlugin(): Plugin {
  return {
    name: 'reelsmith-analyze',
    configureServer(server) {
      const route = (path: string, handler: (body: Record<string, unknown>, gone: AbortSignal) => Promise<unknown>) => {
        server.middlewares.use(path, async (req, res) => {
          if (req.method !== 'POST') { sendJson(res, 405, { error: 'use POST' }); return; }
          try {
            // `gone`: the page or the agent stopped waiting (it closed, or the run was cancelled); tests pass a bare response
            const gone = new AbortController();
            res.once?.('close', () => { if (!res.writableEnded) gone.abort(); });
            const body = (await readJsonBody(req)) as Record<string, unknown>;
            sendJson(res, 200, { ok: true, ...(await handler(body ?? {}, gone.signal) as object) });
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            server.config.logger.error(`[reelsmith-analyze] ${message}`);
            sendJson(res, /ENOENT|spawn/i.test(message) ? 503 : 400, { error: message });
          }
        });
      };
      route('/api/reelsmith/clip-features', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        const fps = Number(body.fps) > 0 ? Number(body.fps) : 30;
        const { mtimeMs, size } = await stat(file);
        const key = `${file}|${mtimeMs}|${size}|${fps}|${body.kind === 'image'}`;
        // the promise is cached, so a build that arrives while the director's warm-up is still analysing waits for it
        let work = featureCache.get(key);
        if (!work) {
          const image = body.kind === 'image';
          // 2026-12-08: read from disk first (same content, rate and analysis code), else analyse and keep it
          const read = async () => {
            const content = await contentKey(file).catch(() => null);
            const kept = content ? await readFeatures(content, fps, image) : null;
            if (kept) return kept;
            const made = await extractClipFeatures(file, String(body.assetId ?? ''), fps, { maxSec: 90, stillImage: image });
            if (content) void writeFeatures(content, fps, image, made);
            return made;
          };
          // RS-1314: the faces around its laughs and shouts, kept on their own (the analysis above stays as it is)
          work = read().then(async (made) => {
            const faces = image ? undefined : await reactionFaces(file, made.sounds);
            return faces ? { ...made, reactionFaces: faces } : made;
          });
          if (featureCache.size > 500) featureCache.delete(featureCache.keys().next().value!);
          featureCache.set(key, work);
          work.catch(() => { if (featureCache.get(key) === work) featureCache.delete(key); });
        }
        const features = await work;
        // RS-1286: a shaky clip from another phone is steadied now, in the background, so the build finds the copy
        if (body.kind !== 'image' && isShaky(features.flaws)) {
          const name = uploadNameOfSource(String(body.src));
          if (name) presteadyClip(file, uploadDir(), name);
        }
        return { features: { ...features, assetId: String(body.assetId ?? features.assetId) } };
      });
      // RS-1250: each clip's frame rate (null when unreadable), for the Director's timeline rate
      route('/api/reelsmith/media-fps', async (body) => {
        const srcs = Array.isArray(body.srcs) ? body.srcs.slice(0, 200) : [];
        return { fps: await Promise.all(srcs.map(async (src) => {
          const file = localFile(src);
          return typeof file === 'string' ? readFrameRate(file) : null;
        })) };
      });
      // RS-1251: how much of an audio file is speech, so the director can tell the user's narration from a song
      route('/api/reelsmith/speech-share', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        return { share: await keptByContent('speech', file, ['clipFeatures.ts'], () => speechShareOf(file)) };
      });
      route('/api/reelsmith/reference-cuts', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        return extractReferenceCuts(file, Number(body.fps) > 0 ? Number(body.fps) : 30);
      });
      route('/api/reelsmith/selection-sheet', async (body) => {
        const raw = Array.isArray(body.items) ? body.items.slice(0, MAX_SHEET_CELLS) : [];
        const items = raw.flatMap((entry) => {
          const e = entry as Record<string, unknown>;
          const file = localFile(e.src);
          return typeof file === 'string' ? [{ file, kind: e.kind === 'image' ? 'image' as const : 'video' as const, atSec: Number(e.atSec) || 0, label: String(e.label ?? '').slice(0, 12) }] : [];
        });
        if (!items.length) throw new Error('no usable items');
        return await buildSelectionSheets(items);
      });
      // RS-1234: a full-size frame of a file (the export's cover), returned, not saved
      route('/api/reelsmith/frame-jpeg', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        const atSec = Number(body.atSec);
        if (!(atSec >= 0)) throw new Error('atSec must be a number of seconds');
        return await frameJpeg(file, atSec);
      });
      // RS-1234: which of the export's frames makes the best cover
      route('/api/reelsmith/frame-scores', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        const times = (Array.isArray(body.times) ? body.times : []).slice(0, 48).map(Number).filter((t) => t >= 0);
        if (!times.length) throw new Error('times must be a list of seconds');
        return { scores: (await frameScores(file, times)).map((s) => s.score) };
      });
      route('/api/reelsmith/still-frame', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        const atSec = Number(body.atSec);
        if (!(atSec >= 0)) throw new Error('atSec must be a number of seconds');
        const still = await extractStill(file, atSec, uploadDir(), uploadNameOfSource(String(body.src))!);
        return { src: `/media/uploads/${encodeURIComponent(still.name)}`, width: still.width, height: still.height };
      });
      route('/api/reelsmith/reverse-clip', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        const r = await reverseSpan(file, Number(body.startSec), Math.round(Number(body.frames)), Number(body.fps), uploadDir(), uploadNameOfSource(String(body.src))!);
        return { src: `/media/uploads/${encodeURIComponent(r.name)}`, width: r.width, height: r.height, frames: r.frames, hasAudio: r.hasAudio, cached: r.cached };
      });
      route('/api/reelsmith/geo', async (body) => {
        const clips = Array.isArray(body.clips) ? body.clips as Array<{ src?: unknown }> : [];
        const files = clips.map((c) => localFile(c.src)).filter((f): f is string => typeof f === 'string');
        if (body.op === 'places') return { places: await placesSummary(files) };
        const graphic = String(body.graphic);
        if (graphic !== 'map-intro' && graphic !== 'trip-route' && graphic !== 'trek-route') throw new Error('graphic must be map-intro, trip-route or trek-route');
        const width = Math.round(Number(body.width)), height = Math.round(Number(body.height));
        if (!(width >= 64 && width <= 4096 && height >= 64 && height <= 4096)) throw new Error('width and height must be the frame size');
        // a GPX file the user named: only a .gpx file, read for its track points
        let gpx: string | undefined;
        if (typeof body.gpx === 'string' && body.gpx.trim()) {
          gpx = body.gpx.trim().replace(/^~(?=\/)/, homedir());
          if (!/\.gpx$/i.test(gpx)) throw new Error('params.gpx must be the path of a .gpx file');
          if (!existsSync(gpx)) throw new Error(`no GPX file at ${gpx}`);
          if ((await stat(gpx)).size > 30 << 20) throw new Error('the GPX file is over 30 MB');
        }
        const tiles = MAP_STYLES.includes(body.tiles as MapStyle) ? body.tiles as MapStyle : undefined;
        const at = Number.isInteger(body.at) ? Number(body.at) : undefined;
        const r = await geoGraphic({
          graphic, clips: files.map((file) => ({ file })), width, height, dir: uploadDir(), srcOf: (n) => `/media/uploads/${encodeURIComponent(n)}`,
          ...(tiles ? { style: tiles } : {}), ...(gpx ? { gpx } : {}), ...(body.follow === 'straight' ? { follow: 'straight' as const } : {}), ...(at !== undefined ? { at } : {}),
        });
        return { props: r.props, notes: r.notes };
      });
      route('/api/reelsmith/track-point', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        const b = (body.box ?? {}) as Record<string, unknown>;
        const box = { x: Number(b.x), y: Number(b.y), w: Number(b.w), h: Number(b.h) };
        if (![box.x, box.y, box.w, box.h].every(Number.isFinite) || !(box.w > 0) || !(box.h > 0)) throw new Error('box must be { x, y, w, h } in 0..1 of the frame');
        const atSec = Number(body.atSec), fromSec = Number(body.fromSec ?? body.atSec), toSec = Number(body.toSec ?? body.atSec);
        if (![atSec, fromSec, toSec].every((v) => v >= 0)) throw new Error('atSec, fromSec and toSec must be source seconds');
        const { samples, atSec: at, lostBefore, lostAfter, ms } = await trackPoint({ file, atSec, fromSec, toSec, box });
        return { atSec: at, samples, ms, ...(lostBefore !== undefined ? { lostBefore } : {}), ...(lostAfter !== undefined ? { lostAfter } : {}) };
      });
      route('/api/reelsmith/stabilize', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        const startSec = Number(body.startSec), seconds = Number(body.seconds);
        // the copy may cover more than asked (a short clip is steadied whole): the clip plays it from r.startSec
        const r = await steadyWithShake(file, startSec, seconds, uploadDir(), uploadNameOfSource(String(body.src))!);
        if (!r) return { skipped: 'this ffmpeg has no vidstab' };
        return { src: `/media/uploads/${encodeURIComponent(r.name)}`, width: r.width, height: r.height, frames: r.frames, fps: r.fps, startSec: r.startSec, cached: r.cached, ...(r.before !== undefined ? { before: r.before } : {}), ...(r.after !== undefined ? { after: r.after } : {}) };
      });
      route('/api/reelsmith/voice-split', async (body) => {
        if (!voiceSplitAvailable()) return { available: false };
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        const part = body.part === 'rest' ? 'rest' : 'voice';
        const r = await voiceCopy(file, part, uploadDir(), uploadNameOfSource(String(body.src))!);
        return { available: true, src: `/media/uploads/${encodeURIComponent(r.name)}`, part, voiceDb: r.voiceDb, restDb: r.restDb, seconds: r.seconds, ms: r.ms, cached: r.cached };
      });
      route('/api/reelsmith/song-muffle', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        const r = await muffledSong(file, Number(body.fromSec), Number(body.toSec), uploadDir(), uploadNameOfSource(String(body.src)) ?? basename(String(body.src)));
        return { src: `/media/uploads/${encodeURIComponent(r.name)}`, cached: r.cached };
      });
      route('/api/reelsmith/smooth-slow', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        // Imported media can be a reference to a file outside uploads. The returned /media/uploads URL must point
        // to a copy in this profile's writable media directory, not beside that external source.
        const r = await smoothSlowSpan(file, Number(body.startSec), Number(body.rate), Math.round(Number(body.frames)), Number(body.fps), uploadDir(), uploadNameOfSource(String(body.src))!);
        if ('skipped' in r) return { skipped: r.skipped, ...(r.unavailable ? { unavailable: true } : {}) };
        return { src: `/media/uploads/${encodeURIComponent(r.name)}`, width: r.width, height: r.height, frames: r.frames, hasAudio: r.hasAudio, cached: r.cached };
      });
      route('/api/reelsmith/motion-blur', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        const r = await motionBlurSpan(file, Number(body.startSec), Number(body.rate), Math.round(Number(body.frames)), Number(body.fps), Number(body.strength), uploadDir(), uploadNameOfSource(String(body.src))!);
        if ('skipped' in r) return { skipped: r.skipped, ...(r.unavailable ? { unavailable: true } : {}) };
        return { src: `/media/uploads/${encodeURIComponent(r.name)}`, width: r.width, height: r.height, frames: r.frames, hasAudio: r.hasAudio, cached: r.cached };
      });
      route('/api/reelsmith/smooth-cut', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        const r = await smoothCutSpan(file, Number(body.fromSec), Number(body.toSec), Math.round(Number(body.frames)), Number(body.fps), uploadDir(), uploadNameOfSource(String(body.src))!);
        if ('skipped' in r) return { skipped: r.skipped, ...(r.unavailable ? { unavailable: true } : {}) };
        return { src: `/media/uploads/${encodeURIComponent(r.name)}`, width: r.width, height: r.height, frames: r.frames, cached: r.cached };
      });
      route('/api/reelsmith/depth-map', async (body) => {
        if (!depthPackInstalled()) return { available: false };
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        const atSec = body.atSec === undefined || body.atSec === null ? undefined : Number(body.atSec);
        if (atSec !== undefined && !(atSec >= 0)) throw new Error('atSec must be a number of seconds');
        // (as for smooth-slow: a referenced import's map is written to this profile's media directory, not beside the source)
        const r = await depthMapFor(file, atSec, uploadDir(), uploadNameOfSource(String(body.src))!);
        return { available: true, src: `/media/uploads/${encodeURIComponent(r.name)}`, width: r.width, height: r.height, cached: r.cached };
      });
      route('/api/reelsmith/depth-track', async (body) => {
        if (!depthPackInstalled()) return { available: false };
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        const fromSec = Number(body.fromSec), toSec = Number(body.toSec);
        if (!(fromSec >= 0) || !(toSec >= fromSec)) throw new Error('fromSec and toSec must be seconds, toSec not before fromSec');
        const r = await depthTrackFor(file, fromSec, toSec, uploadDir(), uploadNameOfSource(String(body.src))!);
        return { available: true, src: `/media/uploads/${encodeURIComponent(r.name)}`, count: r.meta.count, cached: r.cached, ms: r.ms };
      });
      route('/api/reelsmith/person-matte', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        const fromSec = Number(body.fromSec), toSec = Number(body.toSec), rate = Number(body.rate ?? 30);
        if (!(fromSec >= 0) || !(toSec >= fromSec)) throw new Error('fromSec and toSec must be seconds, toSec not before fromSec');
        if (!(rate > 0)) throw new Error('rate must be mattes per second');
        const r = await personMatteFor(file, fromSec, toSec, rate, uploadDir(), uploadNameOfSource(String(body.src))!);
        if ('error' in r) return { available: false, reason: r.error };
        return { available: true, src: `/media/uploads/${encodeURIComponent(r.name)}`, rate: r.meta.rate, made: r.made.length, ms: r.ms };
      });
      route('/api/reelsmith/upscale', async (body) => {
        if (!upscaleAvailable()) return { available: false };
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        const width = Number(body.width); const height = Number(body.height);
        if (!(width > 0 && height > 0)) throw new Error('width and height are required');
        const r = await upscalePhoto(file, { width, height }, uploadDir(), uploadNameOfSource(String(body.src))!);
        return { available: true, src: `/media/uploads/${encodeURIComponent(r.name)}`, width: r.width, height: r.height, cached: r.cached };
      });
      route('/api/reelsmith/no-sound-copy', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        let audio: string | undefined;
        if (body.audioSrc !== undefined) {
          const a = localFile(body.audioSrc);
          if (typeof a !== 'string') throw new Error(a.error);
          audio = a;
        }
        const copy = await noSoundCopy(file, audio);
        return { src: `/media/uploads/${encodeURIComponent(copy.name)}`, name: copy.name, bytes: copy.bytes, kept: copy.kept };
      });
      route('/api/reelsmith/qa-scan', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        const seams = Array.isArray(body.seams) ? (body.seams as unknown[]).map(Number).filter((t) => Number.isFinite(t) && t >= 0) : [];
        return await qaScan(file, seams, { motion: body.motion === true });
      });
      route('/api/reelsmith/brand-kit', async (body) => ({ kit: await fetchBrandKit(body.url) }));
      route('/api/reelsmith/taste', (body) => tasteOp(tasteFile(runtimeProfile().rootDir), body));
      route('/api/reelsmith/people', async (body) => {
        const named = peopleFile(runtimeProfile().rootDir);
        if (body.op === 'name') {
          const centroid = Array.isArray(body.centroid) ? (body.centroid as unknown[]).map(Number) : [];
          if (typeof body.name !== 'string' || centroid.length < 64 || centroid.some((v) => !Number.isFinite(v))) throw new Error('name and the person\'s centroid are required');
          return { named: (await nameFace(named, body.name, centroid, typeof body.was === 'string' ? body.was : undefined)).map((p) => p.name) };
        }
        const helper = await facesHelper();
        if ('error' in helper) return { available: false, reason: helper.error };
        const clips: Array<{ id: string; file: string }> = [];
        for (const c of Array.isArray(body.clips) ? body.clips as Array<{ id?: unknown; src?: unknown }> : []) {
          const file = localFile(c.src);
          if (typeof c.id === 'string' && typeof file === 'string') clips.push({ id: c.id, file });
        }
        const found = await peopleOf(clips, named);
        const fileOf = new Map(clips.map((c) => [c.id, c.file]));
        const people = await Promise.all(found.people.map(async (p) => ({
          ...p, centroid: p.centroid.map((v) => Math.round(v * 1e4) / 1e4),
          ...(body.thumbs === true && fileOf.get(p.best.clip) ? { thumb: await faceThumb(fileOf.get(p.best.clip)!, p.best.t, p.best.box) } : {}),
        })));
        return { available: true, people, byClip: found.byClip, ...(found.sideways ? { sideways: found.sideways } : {}), ...(found.together ? { together: found.together } : {}), ms: found.ms };
      });
      route('/api/reelsmith/point-still', (body) => savePointStill(pointStillDir(), body));
      route('/api/reelsmith/export-parity', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        return { check: await exportParity(file, body.state as never) };
      });
      route('/api/reelsmith/instagram-finalize', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        const preset = REEL_PRESETS[String(body.presetId ?? 'instagram-reel')];
        if (!preset) throw new Error(`unknown preset ${String(body.presetId)}`);
        // RS-904: the size follows the project's canvas; only supported shapes are accepted
        const sized = body.width === undefined && body.height === undefined ? preset : presetForCanvas(preset, Number(body.width), Number(body.height));
        if (!sized) throw new Error(`unsupported canvas ${String(body.width)}x${String(body.height)}`);
        const holds = Array.isArray(body.holds) ? (body.holds as unknown[]).filter((h): h is [number, number] => Array.isArray(h) && h.length === 2 && h.every(Number.isFinite)) : [];
        // the delivered file has the preset's size when it passes (a 4K render is re-encoded down to it)
        return { result: await finalizeForInstagram(file, sized, {}, holds), width: sized.width, height: sized.height };
      });
      route('/api/reelsmith/music-grid', async (body) => {
        const file = localFile(body.src);
        if (typeof file !== 'string') throw new Error(file.error);
        // RS-1294: once the song model has analysed this song (the first read starts it), its sections, beats and bars
        const structure = cachedStructure(file);
        if (!structure) warmSongStructure(file);
        return { grid: await songGridOf(file, structure) };
      });
      route('/api/reelsmith/voice-model', async (body, gone) => {
        if (body.op === 'install') { void installVoiceModel().catch(() => undefined); return { status: voiceModelStatus() }; }
        if (body.op === 'speak') {
          const lines = (Array.isArray(body.lines) ? body.lines : []).flatMap((entry) => {
            const e = entry as Record<string, unknown>;
            const text = typeof e.text === 'string' ? e.text.trim().slice(0, 300) : '';
            return text && voiceOf(e.voice) ? [{ text, voice: String(e.voice) }] : [];
          }).slice(0, 24);
          if (!lines.length) throw new Error('no lines to speak (each needs text and a known voice)');
          const clamp = (v: unknown, r: { default: number; min: number; max: number }) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(r.max, Math.max(r.min, v)) : r.default);
          const style = typeof body.style === 'string' && body.style.trim() ? body.style.trim().slice(0, MAX_STYLE_CHARS) : undefined;
          const r = await speakVoiceover(lines, { ...(style ? { style } : {}), gap: clamp(body.gap, LINE_GAP), outDir: uploadDir(), signal: gone });
          return { ...r, src: `/media/uploads/${encodeURIComponent(r.name)}` };
        }
        return { status: voiceModelStatus() };
      });
      // RS-1320: things named in words, found in a frame (look) or followed with masks through a span (track)
      route('/api/reelsmith/objects', async (body) => {
        if (body.op === 'install') { void installObjectModel().catch(() => undefined); return { status: objectModelStatus() }; }
        if (body.op !== 'look' && body.op !== 'track') return { status: objectModelStatus() };
        const asked = (Array.isArray(body.items) ? body.items : []).slice(0, 80) as Array<Record<string, unknown>>;
        const text = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 80) : '');
        if (body.op === 'look') {
          const looks = asked.map((l) => {
            const file = localFile(l.src);
            if (typeof file !== 'string') throw new Error(file.error);
            return { file, atSec: Math.max(0, Number(l.atSec) || 0), phrases: (Array.isArray(l.phrases) ? l.phrases : []).map(text).filter(Boolean).slice(0, 6) };
          });
          return { seen: await findObjects(looks) };
        }
        const requests = asked.map((r): ObjectTrackRequest => {
          const box = Array.isArray(r.box) && r.box.length === 4 && r.box.every((v) => Number.isFinite(v)) ? r.box as ObjectTrackRequest['box'] : undefined;
          const q = { src: String(r.src), phrase: text(r.phrase), fromSec: Number(r.fromSec), toSec: Number(r.toSec), rate: Number(r.rate), ...(box ? { box, atSec: Number(r.atSec) } : {}) };
          if (!q.phrase || !(q.fromSec >= 0) || !(q.toSec >= q.fromSec) || !(q.rate > 0)) throw new Error('each item needs src, phrase, fromSec, toSec and rate');
          return q;
        });
        return { tracks: await objectTracks(requests, (src) => { const file = localFile(src); return typeof file === 'string' ? { file, dir: uploadDir(), name: uploadNameOfSource(src)! } : { error: file.error }; }, (n) => `/media/uploads/${encodeURIComponent(n)}`) };
      });
      // RS-1332: does this clip really show the phrase? (a yes or no from a local vision model)
      route('/api/reelsmith/clip-check', async (body, gone) => {
        if (body.op === 'install') { void installCheckModel().catch(() => undefined); return { status: checkModelStatus() }; }
        if (body.op !== 'check') return { status: checkModelStatus() };
        const asks = (Array.isArray(body.items) ? body.items : []).slice(0, 12).map((entry) => {
          const e = entry as Record<string, unknown>, file = localFile(e.src);
          if (typeof file !== 'string') throw new Error(file.error);
          const phrase = typeof e.phrase === 'string' ? e.phrase.trim().slice(0, 120) : '';
          if (!phrase) throw new Error('each item needs src and phrase');
          return { file, phrase, atSec: Math.max(0, Number(e.atSec) || 0), scan: e.scan === true };
        });
        return { answers: await checkClips(asks, { signal: gone, ...(Number(body.withinMs) > 0 ? { withinMs: Number(body.withinMs) } : {}) }) };
      });
      route('/api/reelsmith/song-model', async (body, gone) => {
        if (body.op === 'install') { void installSongModel().catch(() => undefined); return { status: songModelStatus() }; }
        if (body.op === 'analyze') {
          const file = localFile(body.src);
          if (typeof file !== 'string') throw new Error(file.error);
          return { structure: body.wait === true ? await analyzeSongStructure(file, undefined, gone) : (warmSongStructure(file), cachedStructure(file)), status: songModelStatus() };
        }
        return { status: songModelStatus() };
      });
    },
  };
}
