// RS-1288: Hindi captions in Latin letters, Hinglish spelling.
import assert from 'node:assert/strict';
import { romanizeText, romanizeWord } from './hinglish';

const cases: Record<string, string> = {
  // common words: their usual spelling
  'क्या': 'kya', 'है': 'hai', 'यार': 'yaar', 'नहीं': 'nahi', 'में': 'mein', 'अच्छा': 'accha', 'भाई': 'bhai',
  // schwa dropped at the end and inside (karna, samajhna, kamla, apna, matlab), kept after r/y clusters (samudra)
  'करना': 'karna', 'समझना': 'samajhna', 'कमला': 'kamla', 'अपना': 'apna', 'मतलब': 'matlab', 'समुद्र': 'samudra',
  'खर्च': 'kharch', 'दोस्त': 'dost',
  // long vowels doubled in closed syllables only
  'रात': 'raat', 'शाम': 'shaam', 'आज': 'aaj', 'रास्ता': 'raasta', 'खाना': 'khana', 'पानी': 'pani', 'हमारा': 'hamara', 'घूमना': 'ghoomna',
  // nukta, anusvara, conjuncts, loanwords
  'ज़िंदगी': 'zindagi', 'सफ़र': 'safar', 'पहाड़': 'pahaad', 'संबंध': 'sambandh', 'हिंदी': 'hindi', 'मुंबई': 'mumbai',
  'आ': 'aa', 'आना': 'aana', 'बजट': 'budget', 'पार्टी': 'party',
  'ज्ञान': 'gyaan', 'श्रद्धा': 'shraddha', 'ट्रिप': 'trip', 'बिल्कुल': 'bilkul', 'ज़्यादा': 'zyada', 'पैसे': 'paise',
};
for (const [deva, want] of Object.entries(cases)) assert.equal(romanizeWord(deva), want, deva);

// whole caption words: punctuation and digits kept, danda as a full stop, Latin text unchanged
assert.equal(romanizeText('चलते।'), 'chalte.');
assert.equal(romanizeText('"यार!"'), '"yaar!"');
assert.equal(romanizeText('₹५,०००'), '₹5,000');
assert.equal(romanizeText('Goa trip'), 'Goa trip');
assert.equal(romanizeText('₹1 लाख'), '₹1 lakh');
console.log('hinglish.verify: ok');
