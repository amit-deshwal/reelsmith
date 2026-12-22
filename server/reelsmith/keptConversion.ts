// The import conversion, kept by content (see keptMedia.ts): the same original with the same plan, code and ffmpeg gives
// the same copy, so a clip any project has imported before is converted in milliseconds.
import { ffmpegBin } from '../media-binaries.ts';
import { resolveH264Encoder } from '../media-acceleration.ts';
import { throwIfNormalizationAborted } from '../media-normalization-admission.ts';
import { binaryVersion, codeVersion, fileHash, keep, keptKey, keptMediaDir, takeKept } from './keptMedia.ts';
import { vtFallbacks, vtFfmpeg } from './vtNormalize.ts';

/** The code that decides the converted picture and sound. */
const SOURCES = ['../media-normalization.ts', '../media-acceleration.ts', './vtNormalize.ts', './importSize.ts'];

/** Runs `encode` (which writes `output`), or puts the kept conversion there. True when it was kept from before. */
export async function keptConversion(
  input: string, output: string, plan: unknown, encode: () => Promise<void>, signal?: AbortSignal,
): Promise<boolean> {
  if (!keptMediaDir()) { await encode(); return false; }
  const key = await (async () => {
    const ffmpeg = ffmpegBin();
    return keptKey('import', [
      await fileHash(input, signal), plan, codeVersion(SOURCES), await resolveH264Encoder(ffmpeg),
      await binaryVersion(ffmpeg), await binaryVersion(await vtFfmpeg(ffmpeg)),
    ]);
  })().catch(() => null);
  throwIfNormalizationAborted(signal);
  if (key && await takeKept(key, output)) return true;
  const fallbacks = vtFallbacks();
  await encode();
  // a passing failure of the media engine used the slower CPU path, whose picture differs: this copy is not kept
  if (key && !signal?.aborted && vtFallbacks() === fallbacks) await keep(key, output);
  return false;
}
