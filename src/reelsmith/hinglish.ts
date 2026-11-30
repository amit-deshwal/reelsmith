// RS-1288: Hindi captions in Latin letters, the way people text Hinglish ("kya baat hai yaar", "paanch hazaar"), not
// scholarly transliteration (kyā bāt hai yār). Devanagari is read syllable by syllable: the inherent "a" after a
// consonant is dropped at the end of a word and inside it where Hindi drops it (karna, samajhna, matlab, apna); long ā,
// ī, ū are doubled only where Hinglish doubles them (closed syllables: baat, kaam, teen, door), not at the end of a word
// (tha, nahi, tu). Common words use their usual spelling (hai, mein, nahi, accha). Text with no Devanagari is unchanged.

const CONSONANTS: Record<string, string> = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh',
  'ष': 'sh', 'स': 's', 'ह': 'h', 'ळ': 'l',
  // with nukta (precomposed and decomposed forms are both folded to these before lookup)
  'क़': 'q', 'ख़': 'kh', 'ग़': 'gh', 'ज़': 'z', 'ड़': 'd', 'ढ़': 'dh', 'फ़': 'f', 'य़': 'y',
};
type Vowel = 'a' | 'aa' | 'i' | 'ee' | 'u' | 'oo' | 'ri' | 'e' | 'ai' | 'o' | 'au';
const INDEPENDENT: Record<string, Vowel> = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o', 'ऍ': 'e',
};
const MATRAS: Record<string, Vowel> = {
  'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e',
};
const VIRAMA = '्', ANUSVARA = 'ं', CHANDRABINDU = 'ँ', VISARGA = 'ः', NUKTA = '़';

/** Usual Hinglish spellings of very common words (folded: chandrabindu as anusvara). */
const WORDS: Record<string, string> = {
  'है': 'hai', 'हैं': 'hain', 'में': 'mein', 'मैं': 'main', 'नहीं': 'nahi', 'नही': 'nahi', 'क्या': 'kya', 'यार': 'yaar',
  'भाई': 'bhai', 'हूं': 'hoon', 'हो': 'ho', 'तो': 'toh', 'ये': 'ye', 'यह': 'yeh', 'वो': 'wo', 'वह': 'woh', 'कि': 'ki',
  'की': 'ki', 'के': 'ke', 'का': 'ka', 'को': 'ko', 'से': 'se', 'पर': 'par', 'और': 'aur', 'भी': 'bhi', 'बहुत': 'bahut',
  'अच्छा': 'accha', 'अच्छी': 'acchi', 'अच्छे': 'acche', 'ठीक': 'theek', 'क्यों': 'kyun', 'कैसे': 'kaise', 'कहां': 'kahan',
  'यहां': 'yahan', 'वहां': 'wahan', 'जी': 'ji', 'हां': 'haan', 'अब': 'ab', 'सब': 'sab', 'कुछ': 'kuch', 'एक': 'ek',
  'दो': 'do', 'तीन': 'teen', 'हम': 'hum', 'तुम': 'tum', 'आप': 'aap', 'मुझे': 'mujhe', 'तुझे': 'tujhe', 'उसे': 'use',
  'इसे': 'ise', 'चलो': 'chalo', 'गया': 'gaya', 'गई': 'gayi', 'गए': 'gaye', 'था': 'tha', 'थी': 'thi', 'थे': 'the',
  'रहा': 'raha', 'रही': 'rahi', 'रहे': 'rahe', 'दिन': 'din', 'लोग': 'log', 'बात': 'baat', 'साथ': 'saath', 'पहले': 'pehle',
  'फिर': 'phir', 'अभी': 'abhi', 'सच': 'sach', 'मजा': 'maza', 'मज़ा': 'maza', 'जिंदगी': 'zindagi', 'ज़िंदगी': 'zindagi',
  'दोस्त': 'dost', 'दोस्तों': 'doston', 'हमने': 'humne', 'मैंने': 'maine', 'तुमने': 'tumne', 'उसने': 'usne', 'किया': 'kiya',
  'किए': 'kiye', 'किये': 'kiye', 'लिए': 'liye', 'लिये': 'liye', 'दिया': 'diya', 'लिया': 'liya', 'हुआ': 'hua', 'हुई': 'hui',
  'हुए': 'hue', 'वाला': 'wala', 'वाली': 'wali', 'वाले': 'wale', 'कोई': 'koi', 'कभी': 'kabhi', 'सबसे': 'sabse',
  'हज़ार': 'hazaar', 'हजार': 'hazaar', 'लाख': 'lakh', 'करोड़': 'crore', 'करोड': 'crore', 'रुपये': 'rupaye', 'रुपए': 'rupaye',
  // English words as whisper writes them in Devanagari: spelt as in English
  'बजट': 'budget', 'पार्टी': 'party', 'ट्रिप': 'trip', 'होटल': 'hotel', 'बीच': 'beach', 'फोटो': 'photo', 'फ़ोटो': 'photo',
  'वीडियो': 'video', 'प्लान': 'plan', 'टिकट': 'ticket', 'फ्लाइट': 'flight', 'कार': 'car', 'रोड': 'road', 'क्लब': 'club',
  'विला': 'villa', 'पूल': 'pool', 'फ्रेंड्स': 'friends', 'फ्रेंड': 'friend', 'सेल्फी': 'selfie', 'रील': 'reel', 'रील्स': 'reels',
  'पांच': 'paanch', 'मां': 'maa', 'गोवा': 'goa', 'चार': 'chaar', 'छह': 'chhe', 'सात': 'saat', 'आठ': 'aath', 'नौ': 'nau', 'दस': 'das',
};

const fold = (s: string) => s.normalize('NFC').replace(new RegExp(CHANDRABINDU, 'g'), ANUSVARA);

interface Syllable { cons: string[]; vowel: Vowel | null; independent: boolean; nasal: boolean; visarga: boolean; dropped?: boolean }

/** Reads one Devanagari word into syllables: a consonant cluster (possibly empty) and the vowel after it. */
function syllables(word: string): Syllable[] | null {
  const chars = [...word.normalize('NFD')];
  const out: Syllable[] = [];
  let cluster: string[] = [];
  /** the last consonant of the cluster had a virama (it joins the next one) */
  let joined = false;
  const flush = () => {
    if (cluster.length) out.push({ cons: cluster, vowel: joined ? null : 'a', independent: false, nasal: false, visarga: false });
    cluster = []; joined = false;
  };
  for (let i = 0; i < chars.length; i++) {
    let c = chars[i]!;
    if (chars[i + 1] === NUKTA) { c = (c + NUKTA).normalize('NFC'); i++; }
    if (CONSONANTS[c] !== undefined) {
      // a consonant after one with no virama: that one carried the inherent "a"
      if (cluster.length && !joined) flush();
      cluster.push(CONSONANTS[c]!); joined = false;
    } else if (c === VIRAMA) joined = true;
    else if (MATRAS[c] !== undefined) {
      out.push({ cons: cluster, vowel: MATRAS[c]!, independent: false, nasal: false, visarga: false }); cluster = []; joined = false;
    } else if (INDEPENDENT[c] !== undefined) {
      flush();
      out.push({ cons: [], vowel: INDEPENDENT[c]!, independent: true, nasal: false, visarga: false });
    } else if (c === ANUSVARA || c === CHANDRABINDU || c === VISARGA) {
      flush();
      const last = out.at(-1);
      if (!last) return null;
      if (c === VISARGA) last.visarga = true; else last.nasal = true;
    } else return null; // not a Devanagari letter: leave the word alone
  }
  flush();
  return out;
}

/** Hindi schwa deletion: the final inherent "a" of a longer word, and a medial one between a vowel and a consonant + vowel. */
function dropSchwas(s: Syllable[]): void {
  const n = s.length;
  const isSchwa = (k: number) => s[k]?.vowel === 'a' && !s[k]!.independent && !s[k]!.nasal && !s[k]!.visarga;
  // kept after a cluster ending in r, y, l or v: samudra, mitra, kavya
  if (n >= 2 && isSchwa(n - 1) && !(s[n - 1]!.cons.length > 1 && /^(r|y|l|v)$/.test(s[n - 1]!.cons.at(-1)!))) s[n - 1]!.dropped = true;
  for (let k = n - 2; k >= 1; k--) {
    if (!isSchwa(k) || s[k]!.cons.length !== 1) continue;
    const prev = s[k - 1]!, next = s[k + 1]!;
    const prevVoiced = prev.vowel !== null && !prev.dropped;
    const nextVoiced = next.vowel !== null && !next.dropped && next.cons.length >= 1;
    if (prevVoiced && nextVoiced) s[k]!.dropped = true;
  }
}

function vowelText(v: Vowel, closed: boolean, final: boolean, initial: boolean): string {
  switch (v) {
    // a word that is only the vowel (आ, "aa gaya") keeps it long
    case 'aa': return initial ? 'aa' : final ? 'a' : closed ? 'aa' : 'a';
    case 'ee': return final ? 'i' : 'ee';
    case 'oo': return final ? 'u' : 'oo';
    default: return v;
  }
}

/** One Devanagari word in Hinglish spelling; null when it is not (all) Devanagari. */
export function romanizeWord(word: string): string | null {
  const known = WORDS[fold(word)];
  if (known) return known;
  const s = syllables(fold(word));
  if (!s?.length) return null;
  dropSchwas(s);
  let out = '';
  for (let k = 0; k < s.length; k++) {
    const syl = s[k]!;
    let cons = syl.cons.join('');
    // च्छ is written "cch" (accha), ज्ञ "gy" (gyaan)
    cons = cons.replace(/^chchh$/, 'cch').replace(/^jn$/, 'gy');
    out += cons;
    if (syl.vowel && !syl.dropped) {
      const next = s[k + 1];
      // closed: the next syllable has no vowel of its own here, or starts with a cluster
      const closed = !!next && (next.dropped || next.vowel === null || next.cons.length > 1);
      const final = k === s.length - 1;
      out += vowelText(syl.vowel, closed || (syl.nasal && !final), final && !syl.nasal, k === 0 && syl.independent);
    }
    if (syl.nasal) {
      const nextCons = s[k + 1]?.cons[0] ?? '';
      out += /^(p|b|bh|ph|m)$/.test(nextCons) ? 'm' : 'n';
    }
    if (syl.visarga) out += 'h';
  }
  return out;
}

const DEVA_RUN = /[ऀ-ॿ]+/g;

/** A caption word's text in Latin letters: each run of Devanagari romanized, digits and punctuation kept, danda as a full stop. */
export function romanizeText(text: string): string {
  if (!/[ऀ-ॿ]/.test(text)) return text;
  return text
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/[।॥]/g, '.')
    .replace(DEVA_RUN, (run) => romanizeWord(run) ?? run);
}
