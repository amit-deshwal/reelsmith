// RS-1288: numbers in captions written the way people write them.
import assert from 'node:assert/strict';
import { groupDigits, numberSpans } from './captionNumbers';

const NB = ' ';
/** The words with each number phrase replaced by its written form in [brackets]. */
function written(text: string, roman = false): string {
  const words = text.split(' ');
  const out: string[] = [];
  let i = 0;
  for (const s of numberSpans(words, { roman })) { out.push(...words.slice(i, s.from), `[${s.text}]`); i = s.to; }
  return [...out, ...words.slice(i)].join(' ').replaceAll(NB, '_');
}

assert.equal(groupDigits(1500000, true), '15,00,000');
assert.equal(groupDigits(1500000, false), '1,500,000');
assert.equal(groupDigits(5000, true), '5,000');
assert.equal(groupDigits(999, true), '999');
assert.equal(groupDigits(12345678.5, true), '1,23,45,678.5');

// English
const en: Array<[string, string]> = [
  ['we spent five thousand rupees on food', 'we spent [₹5,000] on food'],
  ['it cost one lakh rupees', 'it cost [₹1_lakh]'],
  ['one lakh', '[1_lakh]'],
  ['forty percent of us', '[40%] of us'],
  ['forty per cent', '[40%]'],
  ['a hundred percent sure', '[100%] sure'],
  ['hundred percent sure', '[100%] sure'],
  ['two lakh fifty thousand rupees', '[₹2,50,000]'],
  ['Rs. 1500000 total', '[₹15,00,000] total'],
  ['paid 5000 rupees.', 'paid [₹5,000.]'],
  ['got ₹5000 back', 'got [₹5,000] back'],
  ['about 40 percent', 'about [40%]'],
  ['fifteen lakh rupees', '[₹15_lakh]'],
  ['two point five crore', '[2.5_crore]'],
  ['three million dollars', '[$3_million]'],
  ['one hundred and five', '[105]'],
  ['twenty five people came', '[25] people came'],
  ['top ten spots', 'top [10] spots'],
  ['we were 15000 feet up', 'we were [15,000] feet up'],
  ['twenty twenty four was wild', '[2024] was wild'],
  ['nineteen ninety nine', '[1999]'],
  // left alone: small plain numbers, years in digits, short digit tokens
  ['one more time', 'one more time'],
  ['two friends and a dog', 'two friends and a dog'],
  ['it was 2019', 'it was 2019'],
  ['day 3 of the trip', 'day 3 of the trip'],
  // a comma ends a number: two numbers, not one
  ['five, ten', 'five, [10]'],
];
for (const [said, want] of en) assert.equal(written(said), want, said);

// Hindi
const hi: Array<[string, string]> = [
  ['हमने पाँच हज़ार रुपये खर्च किए', 'हमने [₹5,000] खर्च किए'],
  ['हमने पांच हजार रुपए खर्च किए', 'हमने [₹5,000] खर्च किए'],
  ['एक लाख रुपये', '[₹1_लाख]'],
  ['डेढ़ लाख', '[1.5_लाख]'],
  ['ढाई हज़ार रुपये', '[₹2,500]'],
  ['साढ़े तीन सौ', '[350]'],
  ['दो लाख पचास हज़ार रुपये', '[₹2,50,000]'],
  ['पचास प्रतिशत लोग', '[50%] लोग'],
  ['बीस साल', '[20] साल'],
  ['दो दोस्त', 'दो दोस्त'],
  ['5000 रुपये', '[₹5,000]'],
];
for (const [said, want] of hi) assert.equal(written(said), want, said);
// Hinglish captions write lakh in Latin letters
assert.equal(written('एक लाख रुपये', true), '[₹1_lakh]');

// a number phrase is one span from its first word to its last, so the caption merges it into one word
assert.deepEqual(numberSpans(['it', 'cost', 'five', 'thousand', 'rupees']).map((s) => [s.from, s.to]), [[2, 5]]);
console.log('captionNumbers.verify: ok');
