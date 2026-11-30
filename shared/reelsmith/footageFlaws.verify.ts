// RS-1286: text burned into a clip, bars around its picture, camera shake, and what the build does with them.
import assert from 'node:assert/strict';
import { burnedText, contentRect, flawsLogText, isShaky, shakeOf, textIn, textSimilarity, type TextFrame, type TextLine } from './footageFlaws';
import { fillTransformForContent } from '../../src/reelsmith/cropFocus';
import { scoreWindow, type ClipFeatures, type WindowFeatures } from '../../src/reelsmith/assembler/scoring';
import { pickFindings } from '../../src/reelsmith/director/pickAudit';

const line = (s: string, box: TextLine['box'], c = 0.9): TextLine => ({ s, c, box });
const frames = (n: number, at: (i: number) => TextLine[], step = 2): TextFrame[] => Array.from({ length: n }, (_, i) => ({ t: i * step, lines: at(i) }));

assert.ok(textSimilarity('@rohan_k', '@rohan k') > 0.85);
assert.ok(textSimilarity('ALOHA', 'summer') < 0.3);

// a handle in the bottom corner from 4 to 10 s (a sample every 2 s; Vision misses it once) is a watermark with its seconds
{
  const wm = (i: number) => (i >= 2 && i <= 4 && i !== 3 ? [line('@goa_party_vibes', [0.52, 0.92, 0.43, 0.03])] : i === 3 ? [line('@goa_party_vibe', [0.521, 0.921, 0.42, 0.03], 0.7)] : []);
  const found = burnedText(frames(8, wm), 2);
  assert.deepEqual(found.map((t) => [t.kind, t.from, t.to, t.text]), [['watermark', 4, 10, '@goa_party_vibes']]);
  // shots inside or overlapping it see it; a shot after it does not
  assert.equal(textIn({ text: found }, 9, 12)?.kind, 'watermark');
  assert.equal(textIn({ text: found }, 10.5, 12), undefined);
}

// scene text that drifts with a handheld camera, and small text off-centre that holds still (an odometer), are not burned in
{
  const drift = (i: number) => [line('ALOHA summer', [0.4 + i * 0.03, 0.5, 0.2, 0.04])];
  assert.deepEqual(burnedText(frames(6, drift), 2), []);
  const odometer = () => [line('33985 km', [0.566, 0.669, 0.084, 0.027])];
  assert.deepEqual(burnedText(frames(6, odometer), 2), []);
  // one sample of text is not a stretch
  assert.deepEqual(burnedText(frames(6, (i) => (i === 2 ? [line('@someone', [0.05, 0.05, 0.2, 0.03])] : [])), 2), []);
}

// a burned-in subtitle, centred low, is a caption; a screen recording (lines everywhere, most frames) is the whole clip
{
  const sub = burnedText(frames(5, () => [line('we made it to the top', [0.3, 0.78, 0.4, 0.035])]), 2);
  assert.deepEqual(sub.map((t) => [t.kind, t.from, t.to]), [['caption', 0, 10]]);
  const chat = burnedText(frames(4, () => Array.from({ length: 8 }, (_, k) => line(`message number ${k}`, [0.1, 0.1 + k * 0.1, 0.6, 0.03]))), 2);
  assert.deepEqual(chat.map((t) => [t.kind, t.from, t.to]), [['screen', 0, 8]]);
}

// bars: a 16:9 picture padded into a 9:16 frame with black (the same in every frame) is found; a dark sky over a lit
// street is not (one side only), and neither is a frame with no bars
{
  const w = 54, h = 96;
  const padded = (seed: number) => {
    const f = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) f[y * w + x] = y < 33 || y >= 63 ? 0 : 60 + ((x * 7 + y * 13 + seed * 31) % 150);
    return f;
  };
  const rect = contentRect({ w, h, frames: [padded(1), padded(2), padded(3)] });
  assert.ok(rect && Math.abs(rect.y - 33 / 96) < 0.011 && Math.abs(rect.h - 30 / 96) < 0.011 && rect.x === 0 && rect.w === 1, JSON.stringify(rect));
  const sky = (seed: number) => {
    const f = padded(seed);
    for (let y = 63; y < h; y += 1) for (let x = 0; x < w; x += 1) f[y * w + x] = 90 + ((x * 5 + y * 3 + seed) % 120);
    return f;
  };
  assert.equal(contentRect({ w, h, frames: [sky(1), sky(2)] }), undefined);
  const full = (seed: number) => Uint8Array.from({ length: w * h }, (_, i) => 40 + ((i * 7 + seed * 13) % 180));
  assert.equal(contentRect({ w, h, frames: [full(1), full(2)] }), undefined);

  // the build: the picture inside the bars covers a 1080x1920 canvas, centred on it (scale 1/0.3125 = 3.2)
  const fill = fillTransformForContent(1080, 1920, 1080, 1920, { x: 0, y: 0.34375, w: 1, h: 0.3125 })!;
  assert.equal(fill.scale, 3.2);
  assert.equal(fill.x, 0);
  assert.ok(Math.abs(fill.y) < 1e-9);
  // off-centre padding (more below than above) pans the picture back to the middle
  const low = fillTransformForContent(1080, 1920, 1080, 1920, { x: 0, y: 0.5, w: 1, h: 0.3 })!;
  assert.ok(low.y < 0, `${low.y}`);
}

// shake: a textured frame moved by hand jitter reads high; the same frame panning smoothly reads low
{
  const w = 192, h = 108;
  const base = (x: number, y: number) => 128 + 60 * Math.sin(x * 0.21) * Math.cos(y * 0.17) + 40 * Math.sin((x + y) * 0.07);
  const at = (dx: number, dy: number) => {
    const f = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) f[y * w + x] = Math.max(0, Math.min(255, Math.round(base(x + dx, y + dy))));
    return f;
  };
  const pan = Array.from({ length: 48 }, (_, i) => at(i * 0.8, i * 0.2));
  const jitter = Array.from({ length: 48 }, (_, i) => at(i * 0.8 + 3 * Math.sin(i * 2.1) + 2 * Math.sin(i * 3.3), 2.5 * Math.sin(i * 1.7 + 1)));
  const calm = shakeOf({ w, h, frames: pan })!;
  const shaky = shakeOf({ w, h, frames: jitter })!;
  assert.ok(calm < 0.2, `pan ${calm}`);
  assert.ok(shaky > 0.6, `jitter ${shaky}`);
  // only a clip from another phone is steadied; an iPhone clip is left alone however it reads
  assert.equal(isShaky({ shake: shaky }), true);
  assert.equal(isShaky({ shake: shaky, iphone: true }), false);
  assert.equal(isShaky({ shake: calm }), false);
}

// the shot log
assert.equal(flawsLogText({ text: [{ from: 4, to: 10, text: '@goa_party_vibes', kind: 'watermark', box: [0.5, 0.9, 0.4, 0.03] }], content: { x: 0, y: 0.3, w: 1, h: 0.4 }, shake: 1.7 }),
  'watermark "@goa_party_vibes" 4-10s · bars around the picture (cropped off) · shaky (steadied in the build)');
assert.equal(flawsLogText({ shake: 1.7, iphone: true }), '');

// casting: a window with text burned in scores far below the same window without it
{
  const w: WindowFeatures = { startFrame: 0, endFrame: 60, sharpness: 0.8, exposure: 0.8, motion: 0.3, subject: 0.3, speech: false };
  assert.ok(scoreWindow({ ...w, text: true }) < scoreWindow(w) * 0.25);
}

// the build review names a shot on the watermark and the clean stretch of the same clip
{
  const fps = 30;
  const win = (from: number, to: number, text = false): WindowFeatures => ({ startFrame: from * fps, endFrame: to * fps, sharpness: 0.7, exposure: 0.8, motion: 0.2, subject: 0.3, speech: false, ...(text ? { text: true } : {}) });
  const f: ClipFeatures = { assetId: 'a', dHash: '0', windows: [win(0, 2), win(2, 4), win(4, 6, true), win(6, 8, true), win(8, 10, true), win(10, 12)],
    flaws: { text: [{ from: 4, to: 10, text: '@goa_party_vibes', kind: 'watermark', box: [0.5, 0.9, 0.4, 0.03] }] } };
  const found = pickFindings({ used: [{ section: 2, assetId: 'a', inFrame: 5 * fps, frames: 2 * fps }], features: new Map([['a', f]]), fps, label: () => '#3', usedIds: new Set(['a']), clipCount: 1 });
  assert.equal(found[0]!.issue, 'section 2 shows #3@5, which has a watermark in the picture ("@goa_party_vibes", 4-10 s of the clip)');
  assert.equal(found[0]!.fix, 'use #3@0 instead: the same clip without it');
  // a shot clear of it says nothing about text
  assert.equal(pickFindings({ used: [{ section: 1, assetId: 'a', inFrame: 10 * fps, frames: 2 * fps }], features: new Map([['a', f]]), fps, label: () => '#3', usedIds: new Set(['a']), clipCount: 1 }).length, 0);
}

console.log('footageFlaws.verify: ok');

// casting: a clip whose only whole-shot stretch shows the watermark is started on a clean stretch instead
{
  const { pickMoment } = await import('../../src/reelsmith/assembler/moments');
  const w = (a: number, b: number, score: number, text = false) => ({ startFrame: a, endFrame: b, score, ...(text ? { text: true } : {}) });
  const clip = { assetId: 'c', name: 'c', src: '/c', kind: 'video' as const, durationInFrames: 300, score: 0.5,
    sourceAnalysis: { minShotFrames: 10, shotBoundariesFrame: [20, 40, 60, 80, 100, 160], windows: [w(0, 100, 0.6), w(100, 160, 0.12, true), w(160, 300, 0.3, true)] } };
  const s = pickMoment(clip, 30, [], 15)!;
  assert.ok(s + 30 <= 100, `start ${s}`);
}
console.log('footageFlaws.verify (casting): ok');
