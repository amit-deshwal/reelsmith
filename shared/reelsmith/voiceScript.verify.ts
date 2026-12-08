import assert from 'node:assert/strict';
import { BOTH_VOICES, DEFAULT_VOICE, lineLang, VOICES, voiceOf, scriptLines, scriptWordTimes, spokenText, toMs, voiceModelLine } from './voiceScript.ts';

// lines: trimmed, empties dropped, limits
assert.deepEqual(scriptLines(['  No joining fee. ', '', 'See you  on the trail!']), ['No joining fee.', 'See you on the trail!']);
assert.deepEqual(scriptLines('One.\n\nTwo.'), ['One.', 'Two.']);
assert.ok('error' in (scriptLines([]) as object));
assert.ok('error' in (scriptLines(Array.from({ length: 17 }, () => 'x')) as object));
assert.ok('error' in (scriptLines(['x'.repeat(221)]) as object));
assert.ok('error' in (scriptLines(42) as object));

// language from the line's script, not the voice
assert.equal(lineLang('See you on the trail'), 'en');
assert.equal(lineLang('चलो, ट्रेल पर मिलते हैं।'), 'hi');
assert.equal(lineLang('Chalo, trail pe milte hain'), 'en', 'Hinglish in Latin letters is aligned as English');

// rupees said the way people say them; the rest untouched
assert.equal(spokenText('Only ₹500 for 2 days.', 'en'), 'Only 500 rupees for 2 days.');
assert.equal(spokenText('Just Rs. 1,500 per trek', 'en'), 'Just 1500 rupees per trek');
assert.equal(spokenText('₹1.5 lakh total', 'en'), '1.5 lakh rupees total');
assert.equal(spokenText('₹500 rupees only', 'en'), '500 rupees only', 'no double rupees');
assert.equal(spokenText('सिर्फ ₹500 फीस', 'hi'), 'सिर्फ 500 रुपये फीस');
assert.equal(spokenText('No joining fee.', 'en'), 'No joining fee.');

// one said word per script word: paired one to one
const pair = scriptWordTimes('No joining fee.', [{ start: 1, end: 1.2 }, { start: 1.25, end: 1.7 }, { start: 1.75, end: 2.1 }], { start: 1, end: 2.1 });
assert.deepEqual(pair.map((w) => [w.text, w.start, w.end]), [['No', 1, 1.2], ['joining', 1.25, 1.7], ['fee.', 1.75, 2.1]]);

// "₹500" said as three words: the script's words share the speaking time by their letters, in order, inside the line
const said = [{ start: 0, end: 0.3 }, { start: 0.35, end: 0.6 }, { start: 0.65, end: 1.0 }, { start: 1.05, end: 1.4 }, { start: 1.45, end: 1.6 }, { start: 1.65, end: 2.0 }];
const shared = scriptWordTimes('Only ₹500 for two days.', said, { start: 0, end: 2 });
assert.deepEqual(shared.map((w) => w.text), ['Only', '₹500', 'for', 'two', 'days.']);
for (let k = 0; k < shared.length; k++) {
  const w = shared[k]!;
  assert.ok(w.start >= 0 && w.end <= 2 && w.end > w.start, `${w.text} inside the line`);
  if (k) assert.ok(w.start >= shared[k - 1]!.end - 1e-9, 'in order, no overlap');
}
assert.ok(shared[1]!.end - shared[1]!.start > shared[2]!.end - shared[2]!.start, 'the amount takes longer than "for"');
assert.equal(shared.at(-1)!.end, 2);

// nothing said came back: spread over the line
const flat = scriptWordTimes('a bb', [], { start: 3, end: 4.5 });
assert.equal(flat[0]!.start, 3);
assert.equal(flat[1]!.end, 4.5);
assert.ok(flat[0]!.end < flat[1]!.end);

// ms, never overlapping
assert.deepEqual(toMs([{ text: 'a', start: 0.1, end: 0.3004 }, { text: 'b', start: 0.3, end: 0.3 }]), [{ text: 'a', start: 100, end: 300 }, { text: 'b', start: 300, end: 301 }]);

assert.match(voiceModelLine({ state: 'absent' }), /5 GB/);
assert.match(voiceModelLine({ state: 'installing', note: 'downloading' }), /installing, downloading/);
// the voices: Indian personas, each with a pinned sample; the defaults are among them, a woman and a man
assert.ok(VOICES.every((v) => /^[0-9a-f]{64}$/.test(v.sha256) && v.sample.endsWith(v.id)));
assert.equal(voiceOf(DEFAULT_VOICE)?.gender, 'woman');
assert.deepEqual(BOTH_VOICES.map((v) => voiceOf(v)?.gender), ['woman', 'man']);
console.log('voiceScript ok');
