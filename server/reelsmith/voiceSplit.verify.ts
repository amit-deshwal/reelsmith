// RS-1293: a clip's sound split into voice and the rest (Demucs). Names and the stats sidecar always; with the song model
// installed (it carries Demucs), a known mix: a spoken line (macOS `say`) over a synthetic band (chords and a kick) on a
// picture, split into two copies with the same picture and length; the band falls well under the voice in the voice copy,
// the voice keeps its level, and a second call finds the copies made (each source is split once).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegBin, ffprobeBin } from '../media-binaries.ts';
import { songModelDirs } from './songStructure.ts';
import { voiceCopy, voiceSplitAvailable, voiceSplitNames } from './voiceSplit.ts';

assert.deepEqual(voiceSplitNames('IMG_2502.MOV'), { voice: 'IMG_2502.voice.mp4', rest: 'IMG_2502.rest.mp4', stats: 'IMG_2502.voice.json' });
assert.deepEqual(voiceSplitNames('a.steady-0-9000.mp4'), { voice: 'a.steady-0-9000.voice.mp4', rest: 'a.steady-0-9000.rest.mp4', stats: 'a.steady-0-9000.voice.json' });

const sayAvailable = (() => { try { execFileSync('which', ['say']); return true; } catch { return false; } })();
if (!voiceSplitAvailable() || !sayAvailable) {
  console.log(`voiceSplit.verify: ok (names only: ${!sayAvailable ? 'no `say` here' : 'the song model is not installed'})`);
} else {
  const dir = mkdtempSync(join(tmpdir(), 'rs-voice-verify-'));
  try {
    const ff = (...args: string[]) => execFileSync(ffmpegBin(), ['-v', 'error', '-y', ...args]);
    execFileSync('say', ['-o', join(dir, 'line.aiff'), 'We made it to the top of the fort, and the view from here is unreal. Look at those clouds rolling in over the valley.']);
    const SEC = 7;
    ff('-i', join(dir, 'line.aiff'), '-af', `apad,atrim=0:${SEC}`, '-ar', '44100', '-ac', '2', join(dir, 'voice.wav'));
    // a band: three-note chords changing every beat at 120 bpm, a decaying kick on each beat
    const band = '0.12*(sin(2*PI*(220+55*floor(mod(t,2)))*t)+sin(2*PI*277.2*t)+sin(2*PI*329.6*t))*(0.6+0.4*sin(2*PI*2*t))+0.5*sin(2*PI*60*t)*exp(-12*mod(t,0.5))';
    ff('-f', 'lavfi', '-i', `aevalsrc=exprs='${band}':s=44100:d=${SEC}`, '-ac', '2', join(dir, 'band.wav'));
    // the clip: a test picture with voice + band at -6 dB under it
    ff('-f', 'lavfi', '-i', `testsrc2=s=320x568:r=30:d=${SEC}`, '-i', join(dir, 'voice.wav'), '-i', join(dir, 'band.wav'),
      '-filter_complex', '[2]volume=0.5[b];[1][b]amix=inputs=2:normalize=0:duration=first[a]', '-map', '0:v', '-map', '[a]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', join(dir, 'clip.mp4'));

    const started = Date.now();
    const v = await voiceCopy(join(dir, 'clip.mp4'), 'voice', dir, 'clip.mp4');
    const ms = Date.now() - started;
    assert.equal(v.name, 'clip.voice.mp4');
    assert.equal(v.cached, false);
    assert.ok(existsSync(join(dir, 'clip.rest.mp4')) && existsSync(join(dir, 'clip.voice.json')), 'both copies and the stats are made at once');
    // the same picture, the same length
    const probe = (f: string) => JSON.parse(execFileSync(ffprobeBin(), ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,nb_frames,duration', '-of', 'json', join(dir, f)]).toString()).streams as Array<Record<string, string | number>>;
    const [src, out] = [probe('clip.mp4'), probe('clip.voice.mp4')];
    const pic = (s: typeof src) => s.find((x) => x.codec_type === 'video')!;
    assert.deepEqual([pic(out).width, pic(out).height, pic(out).nb_frames], [pic(src).width, pic(src).height, pic(src).nb_frames]);
    assert.ok(Math.abs(Number(out.find((x) => x.codec_type === 'audio')!.duration) - SEC) < 0.1);

    // how much of the band and of the voice each copy has: least squares on the known parts (mono, 16 kHz)
    const pcm = (f: string) => { const b = execFileSync(ffmpegBin(), ['-v', 'error', '-i', join(dir, f), '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], { maxBuffer: 64 << 20 }); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
    const voice = pcm('voice.wav'), bandHalf = pcm('band.wav').map((x) => x * 0.5);
    const fit = (y: Float32Array) => {
      const n = Math.min(y.length, voice.length, bandHalf.length);
      let vv = 0, bb = 0, vb = 0, yv = 0, yb = 0;
      for (let i = 0; i < n; i++) { vv += voice[i]! ** 2; bb += bandHalf[i]! ** 2; vb += voice[i]! * bandHalf[i]!; yv += y[i]! * voice[i]!; yb += y[i]! * bandHalf[i]!; }
      const det = vv * bb - vb * vb;
      return { voice: (yv * bb - yb * vb) / det, band: (yb * vv - yv * vb) / det };
    };
    const dB = (x: number) => 20 * Math.log10(Math.max(1e-6, Math.abs(x)));
    const inVoice = fit(pcm('clip.voice.mp4')), inRest = fit(pcm('clip.rest.mp4'));
    console.log(`split ${SEC} s in ${(ms / 1000).toFixed(1)} s: voice copy has voice ${dB(inVoice.voice).toFixed(1)} dB, band ${dB(inVoice.band).toFixed(1)} dB; rest copy has voice ${dB(inRest.voice).toFixed(1)} dB, band ${dB(inRest.band).toFixed(1)} dB`);
    assert.ok(dB(inVoice.voice) > -2, 'the voice keeps its level');
    assert.ok(dB(inVoice.band) < -15, 'most of the band is gone from the voice copy');
    assert.ok(dB(inRest.band) > -3 && dB(inRest.voice) < -12, 'the rest copy has the band and little voice');
    const stats = JSON.parse(readFileSync(join(dir, 'clip.voice.json'), 'utf8')) as { voiceDb: number; restDb: number };
    assert.equal(stats.voiceDb, v.voiceDb);

    // made once: the rest copy (and the voice copy again) come from what is there
    const t1 = Date.now();
    const r = await voiceCopy(join(dir, 'clip.mp4'), 'rest', dir, 'clip.mp4');
    assert.equal(r.name, 'clip.rest.mp4');
    assert.equal(r.cached, true);
    assert.ok(Date.now() - t1 < 500, 'no second split');

    // a file with no sound says so
    ff('-f', 'lavfi', '-i', 'testsrc2=s=160x284:r=30:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'mute.mp4'));
    await assert.rejects(voiceCopy(join(dir, 'mute.mp4'), 'voice', dir, 'mute.mp4'), /no sound/);
    assert.ok(existsSync(songModelDirs().python));
    console.log('voiceSplit.verify: ok');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
