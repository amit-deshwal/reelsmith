// RS-1288: numbers in captions written the way people write them. Whisper writes what it hears: "five thousand rupees",
// "one lakh", "forty percent", "पाँच हज़ार रुपये", or digits without the sign ("5000 rupees", "Rs. 1500000"). A caption
// reads better as ₹5,000, ₹1 lakh, 40%, ₹15,00,000. Each number phrase becomes ONE caption word (the first word's
// start to the last word's end), with no-break spaces inside, so a page or a line never splits it.
//
// Rules (from how Indian Reels captions are written):
// - a currency or percent always takes digits and its sign: ₹ for rupees (Rs, INR, रुपये), $ for dollars, % for percent;
// - plain numbers from 10 up take digits; zero to nine stay words ("one more", "two friends", "दो दोस्त");
// - a number said in lakh or crore with nothing after it keeps the word ("₹1 lakh", "₹2.5 crore", "डेढ़ लाख" → "₹1.5
//   लाख"), so do million and billion; anything else is grouped: Indian (15,00,000) unless it is dollars or said in
//   millions (western 1,500,000);
// - a year stays a year ("twenty twenty four" → 2024, "2019" unchanged); a bare four-digit number is left alone.

export interface NumberSpan {
  /** first word index of the phrase */
  from: number;
  /** one past its last word */
  to: number;
  /** the phrase as written, punctuation of its first and last word kept */
  text: string;
}

export interface NumberOptions {
  /** write lakh and crore in Latin letters even after Devanagari number words (Hinglish captions) */
  roman?: boolean;
}

const NBSP = ' ';

// ---- word tables ----

const EN_UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const EN_TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
type Scale = 'thousand' | 'lakh' | 'crore' | 'million' | 'billion';
const SCALE_VALUE: Record<Scale, number> = { thousand: 1e3, lakh: 1e5, crore: 1e7, million: 1e6, billion: 1e9 };
const EN_SCALES: Record<string, Scale> = {
  thousand: 'thousand', thousands: 'thousand', lakh: 'lakh', lakhs: 'lakh', lac: 'lakh', lacs: 'lakh',
  crore: 'crore', crores: 'crore', million: 'million', millions: 'million', billion: 'billion', billions: 'billion',
};

/** Hindi 0-99: every number has its own word. Keys are folded (no nukta, chandrabindu as anusvara). */
const HI_UNITS_RAW: Array<[number, string[]]> = [
  [0, ['शून्य']], [1, ['एक']], [2, ['दो']], [3, ['तीन']], [4, ['चार']], [5, ['पाँच', 'पांच']], [6, ['छह', 'छः', 'छै', 'छे']],
  [7, ['सात']], [8, ['आठ']], [9, ['नौ']], [10, ['दस']], [11, ['ग्यारह']], [12, ['बारह']], [13, ['तेरह']], [14, ['चौदह']],
  [15, ['पंद्रह', 'पन्द्रह']], [16, ['सोलह']], [17, ['सत्रह']], [18, ['अठारह']], [19, ['उन्नीस']], [20, ['बीस']],
  [21, ['इक्कीस']], [22, ['बाईस']], [23, ['तेईस']], [24, ['चौबीस']], [25, ['पच्चीस']], [26, ['छब्बीस']], [27, ['सत्ताईस']],
  [28, ['अट्ठाईस', 'अठाईस']], [29, ['उनतीस']], [30, ['तीस']], [31, ['इकतीस', 'इकत्तीस']], [32, ['बत्तीस']], [33, ['तैंतीस']],
  [34, ['चौंतीस']], [35, ['पैंतीस']], [36, ['छत्तीस']], [37, ['सैंतीस']], [38, ['अड़तीस', 'अड़तीस']], [39, ['उनतालीस', 'उंतालीस']],
  [40, ['चालीस']], [41, ['इकतालीस']], [42, ['बयालीस']], [43, ['तैंतालीस']], [44, ['चवालीस', 'चौवालीस']], [45, ['पैंतालीस']],
  [46, ['छियालीस']], [47, ['सैंतालीस']], [48, ['अड़तालीस']], [49, ['उनचास']], [50, ['पचास']], [51, ['इक्यावन']], [52, ['बावन']],
  [53, ['तिरपन', 'तिरेपन']], [54, ['चौवन', 'चौव्वन']], [55, ['पचपन']], [56, ['छप्पन']], [57, ['सत्तावन']], [58, ['अट्ठावन']],
  [59, ['उनसठ']], [60, ['साठ']], [61, ['इकसठ']], [62, ['बासठ']], [63, ['तिरसठ']], [64, ['चौंसठ']], [65, ['पैंसठ']], [66, ['छियासठ']],
  [67, ['सड़सठ', 'सरसठ']], [68, ['अड़सठ']], [69, ['उनहत्तर']], [70, ['सत्तर']], [71, ['इकहत्तर']], [72, ['बहत्तर']], [73, ['तिहत्तर']],
  [74, ['चौहत्तर']], [75, ['पचहत्तर']], [76, ['छिहत्तर']], [77, ['सतहत्तर']], [78, ['अठहत्तर']], [79, ['उन्यासी', 'उनासी']],
  [80, ['अस्सी']], [81, ['इक्यासी']], [82, ['बयासी']], [83, ['तिरासी']], [84, ['चौरासी']], [85, ['पचासी']], [86, ['छियासी']],
  [87, ['सत्तासी']], [88, ['अट्ठासी']], [89, ['नवासी']], [90, ['नब्बे']], [91, ['इक्यानबे', 'इक्यानवे']], [92, ['बानबे', 'बानवे']],
  [93, ['तिरानबे', 'तिरानवे']], [94, ['चौरानबे', 'चौरानवे']], [95, ['पचानबे', 'पचानवे']], [96, ['छियानबे', 'छियानवे']],
  [97, ['सत्तानबे', 'सत्तानवे']], [98, ['अट्ठानबे', 'अट्ठानवे']], [99, ['निन्यानबे', 'निन्यानवे']],
];
/** Folds spellings whisper mixes: nukta dropped, chandrabindu as anusvara. */
export const foldDevanagari = (s: string): string => s.normalize('NFD').replace(/़/g, '').replace(/ँ/g, 'ं').normalize('NFC');
const HI_UNITS = new Map<string, number>(HI_UNITS_RAW.flatMap(([n, ws]) => ws.map((w) => [foldDevanagari(w), n] as [string, number])));
const HI_SCALES = new Map<string, Scale>([['हजार', 'thousand'], ['लाख', 'lakh'], ['करोड', 'crore'], ['मिलियन', 'million'], ['बिलियन', 'billion']].map(([w, s]) => [foldDevanagari(w!), s as Scale]));
const HI_HUNDRED = foldDevanagari('सौ');
/** डेढ़ 1.5, ढाई 2.5 stand for a number; साढ़े N is N + 0.5, सवा N is N + 0.25, पौने N is N - 0.25. */
const HI_FRACTION = new Map<string, number>([['डेढ़', 1.5], ['ढाई', 2.5]].map(([w, v]) => [foldDevanagari(w as string), v as number]));
const HI_PLUS = new Map<string, number>([['साढ़े', 0.5], ['सवा', 0.25], ['पौने', -0.25]].map(([w, v]) => [foldDevanagari(w as string), v as number]));

const RUPEE_WORDS = new Set(['rupees', 'rupee', 'rs', 'rs.', 'inr', 'rupaye', 'rupaiye', 'rupay', 'rupaya', 'rupiya', 'rupiye',
  ...['रुपये', 'रुपए', 'रुपया', 'रुपयों', 'रूपये', 'रूपए', 'रु', 'रु.'].map(foldDevanagari)]);
const DOLLAR_WORDS = new Set(['dollars', 'dollar', 'bucks', 'usd', ...['डॉलर'].map(foldDevanagari)]);
const PERCENT_WORDS = new Set(['percent', 'percentage', '%', ...['प्रतिशत', 'परसेंट', 'पर्सेंट', 'फीसदी', 'फीसद'].map(foldDevanagari)]);

const LAKH_WORD: Record<'lakh' | 'crore', { latin: string; deva: string }> = { lakh: { latin: 'lakh', deva: 'लाख' }, crore: { latin: 'crore', deva: 'करोड़' } };

// ---- tokens ----

interface Token { lead: string; core: string; trail: string; key: string; deva: boolean }

const LEAD = /^[\s"'“‘(¿¡[]+/;
const TRAIL = /[\s"'”’)\].,!?;:…।॥]+$/;

function tokenOf(text: string): Token {
  const lead = text.match(LEAD)?.[0] ?? '';
  let rest = text.slice(lead.length);
  const trail = rest.match(TRAIL)?.[0] ?? '';
  rest = rest.slice(0, rest.length - trail.length);
  const deva = /[ऀ-ॿ]/.test(rest);
  // Devanagari digits read as ASCII digits
  const core = rest.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));
  return { lead, core, trail: trail.replace(/^\s+|\s+$/g, ''), key: deva ? foldDevanagari(core) : core.toLowerCase(), deva };
}

// ---- formatting ----

/** 1500000 → "15,00,000" (Indian) or "1,500,000" (western); decimals kept to two places. */
export function groupDigits(value: number, indian: boolean): string {
  const neg = value < 0;
  const fixed = Math.round(Math.abs(value) * 100) / 100;
  const [int, dec] = String(fixed).split('.');
  let out: string;
  if (int!.length <= 3) out = int!;
  else if (indian) {
    const last = int!.slice(-3);
    const head = int!.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    out = `${head},${last}`;
  } else out = int!.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${out}${dec ? `.${dec}` : ''}`;
}

const trimNumber = (n: number) => String(Math.round(n * 100) / 100);

// ---- parsing ----

interface Parsed {
  value: number;
  /** words used */
  used: number;
  /** the smallest scale word said, when nothing smaller came after it ("two lakh", "1.5 crore") */
  tailScale?: Scale;
  /** a scale word from the western system was said */
  western: boolean;
  /** the number came from words (not a digit token) */
  spoken: boolean;
  /** the number looks like a year */
  year: boolean;
  /** a digit token that should be left as written unless a sign joins it (a bare 4-digit number) */
  bareDigits: boolean;
  deva: boolean;
}

const DIGITS = /^(\d{1,3}(?:,\d{2,3})+|\d+)(?:\.(\d+))?$/;

function digitValue(core: string): number | null {
  const m = core.match(DIGITS);
  if (!m) return null;
  return Number(`${m[1]!.replace(/,/g, '')}${m[2] ? `.${m[2]}` : ''}`);
}

/** A scale word at token k (English or Hindi). */
function scaleAt(tokens: readonly Token[], k: number): Scale | undefined {
  const t = tokens[k];
  if (!t) return undefined;
  return t.deva ? HI_SCALES.get(t.key) : EN_SCALES[t.key];
}

/** Whether token k may continue a number: it has no punctuation ending it. */
const open = (tokens: readonly Token[], k: number) => !tokens[k]!.trail;

/** English words from token i: "two lakh fifty thousand", "one hundred and five", "a thousand", "two point five". */
function parseEnglish(tokens: readonly Token[], i: number): Parsed | null {
  let total = 0, current = 0, k = i, last: 'none' | 'unit' | 'teen' | 'tens' | 'hundred' | 'scale' | 'a' = 'none';
  let tailScale: Scale | undefined, western = false, lastScaleValue = Infinity, any = false;
  for (; k < tokens.length; k++) {
    const t = tokens[k]!;
    if (t.deva) break;
    // "twenty-five": both halves in one word
    const parts = t.key.split('-').filter(Boolean);
    if (parts.length === 2 && EN_TENS[parts[0]!] !== undefined && EN_UNITS[parts[1]!] !== undefined && EN_UNITS[parts[1]!]! < 10) {
      if (last === 'unit' || last === 'teen' || last === 'tens' || current % 100 !== 0) break;
      current += EN_TENS[parts[0]!]! + EN_UNITS[parts[1]!]!; last = 'unit'; any = true; tailScale = undefined;
      if (!open(tokens, k)) { k++; break; }
      continue;
    }
    const w = t.key;
    if (w === 'a' && last === 'none') {
      const next = tokens[k + 1]?.key;
      if (!next || !open(tokens, k) || !(next === 'hundred' || EN_SCALES[next])) break;
      current = 1; last = 'a'; continue;
    }
    if (w === 'and' && (last === 'hundred' || last === 'scale') && open(tokens, k)) {
      const next = tokens[k + 1]?.key ?? '';
      if (EN_UNITS[next] === undefined && EN_TENS[next] === undefined && !/^[a-z]+-[a-z]+$/.test(next)) break;
      continue;
    }
    if (EN_UNITS[w] !== undefined) {
      const v = EN_UNITS[w]!;
      if (last === 'unit' || last === 'teen' || (last === 'tens' && v >= 10)) break;
      if (last !== 'tens' && current % 100 !== 0) break;
      current += v; last = v >= 10 ? 'teen' : 'unit'; any = true; tailScale = undefined;
    } else if (EN_TENS[w] !== undefined) {
      if (last === 'unit' || last === 'teen' || last === 'tens' || current % 100 !== 0) break;
      current += EN_TENS[w]!; last = 'tens'; any = true; tailScale = undefined;
    } else if (w === 'hundred' || w === 'hundreds') {
      // "hundred percent sure"
      if (last === 'none' && open(tokens, k) && PERCENT_WORDS.has(tokens[k + 1]?.key ?? '')) { current = 100; last = 'hundred'; any = true; continue; }
      if (last !== 'unit' && last !== 'teen' && last !== 'a') break;
      if (current >= 100) break;
      current *= 100; last = 'hundred'; any = true;
    } else if (EN_SCALES[w]) {
      const s = EN_SCALES[w]!;
      if (last === 'none' || last === 'scale' || SCALE_VALUE[s] >= lastScaleValue) break;
      total += (current || 1) * SCALE_VALUE[s]; current = 0; last = 'scale'; any = true;
      tailScale = s; lastScaleValue = SCALE_VALUE[s]; western ||= s === 'million' || s === 'billion';
    } else break;
    if (!open(tokens, k)) { k++; break; }
  }
  if (!any || last === 'a') return null;
  let value = total + current;
  // "two point five", "one point two lakh"
  if (tokens[k]?.key === 'point' && open(tokens, k - 1) && open(tokens, k) && !tailScale) {
    let d = k + 1, decimals = '';
    while (tokens[d] && EN_UNITS[tokens[d]!.key] !== undefined && EN_UNITS[tokens[d]!.key]! < 10) {
      decimals += String(EN_UNITS[tokens[d]!.key]); d++;
      if (!open(tokens, d - 1)) break;
    }
    if (decimals) {
      value = Number(`${value}.${decimals}`); k = d;
      const s = open(tokens, k - 1) ? scaleAt(tokens, k) : undefined;
      if (s) { value *= SCALE_VALUE[s]; tailScale = s; western ||= s === 'million' || s === 'billion'; k++; }
    }
  }
  return { value, used: k - i, tailScale, western, spoken: true, year: false, bareDigits: false, deva: false };
}

/** "nineteen ninety nine", "twenty twenty four": a year said in two halves. */
function parseYear(tokens: readonly Token[], i: number): Parsed | null {
  const first = tokens[i]?.key;
  const century = first === 'nineteen' ? 19 : first === 'twenty' ? 20 : undefined;
  if (century === undefined || !open(tokens, i)) return null;
  const next = tokens[i + 1]?.key ?? '';
  // "twenty five" is 25, not a year: the second half must start with a teen or a tens word
  if (!(EN_TENS[next] !== undefined || (EN_UNITS[next] !== undefined && EN_UNITS[next]! >= 10) || /^[a-z]+-[a-z]+$/.test(next))) return null;
  if (century === 20 && EN_UNITS[next] !== undefined && EN_UNITS[next]! < 10) return null;
  const rest = parseEnglish(tokens, i + 1);
  if (!rest || rest.value < 10 || rest.value > 99 || rest.tailScale) return null;
  return { value: century * 100 + rest.value, used: 1 + rest.used, western: false, spoken: true, year: true, bareDigits: false, deva: false };
}

/** Hindi words from token i: "पाँच हज़ार", "दो लाख पचास हज़ार", "एक हज़ार पाँच सौ", "डेढ़ लाख", "साढ़े तीन सौ". */
function parseHindi(tokens: readonly Token[], i: number): Parsed | null {
  let total = 0, current = 0, k = i, last: 'none' | 'unit' | 'hundred' | 'scale' | 'plus' = 'none';
  let tailScale: Scale | undefined, lastScaleValue = Infinity, any = false, plus = 0, western = false;
  for (; k < tokens.length; k++) {
    const t = tokens[k]!;
    if (!t.deva) break;
    const w = t.key;
    if (HI_PLUS.has(w) && (last === 'none' || last === 'scale' || last === 'hundred')) {
      if (!open(tokens, k)) break;
      plus = HI_PLUS.get(w)!; last = 'plus'; continue;
    }
    const unit = HI_FRACTION.get(w) ?? HI_UNITS.get(w);
    if (unit !== undefined) {
      if (last === 'unit' || (last === 'hundred' && current % 100 !== 0)) break;
      current += unit + (last === 'plus' ? plus : 0); plus = 0; last = 'unit'; any = true; tailScale = undefined;
    } else if (w === HI_HUNDRED) {
      if (last !== 'unit' || current >= 100) break;
      current *= 100; last = 'hundred';
    } else if (HI_SCALES.has(w)) {
      const s = HI_SCALES.get(w)!;
      if (last !== 'unit' && last !== 'hundred') break;
      if (SCALE_VALUE[s] >= lastScaleValue) break;
      total += current * SCALE_VALUE[s]; current = 0; last = 'scale'; tailScale = s; lastScaleValue = SCALE_VALUE[s];
      western ||= s === 'million' || s === 'billion';
    } else break;
    if (!open(tokens, k)) { k++; break; }
  }
  if (!any) return null;
  // a साढ़े / सवा left over belongs to the next phrase: give it back
  if (last === 'plus') k--;
  return { value: total + current, used: k - i, tailScale, western, spoken: true, year: false, bareDigits: false, deva: true };
}

/** A digit token at i ("5,000", "1.5", "₹5000", "Rs.500", "$20", "40%"), with a scale word after it ("5 lakh"). */
function parseDigits(tokens: readonly Token[], i: number): (Parsed & { sign?: '₹' | '$'; percent?: boolean }) | null {
  let core = tokens[i]!.core;
  let sign: '₹' | '$' | undefined, percent = false;
  const pre = core.match(/^(₹|rs\.?|inr|\$)\s*/i);
  if (pre) { sign = pre[1] === '$' ? '$' : '₹'; core = core.slice(pre[0].length); }
  if (core.endsWith('%')) { percent = true; core = core.slice(0, -1); }
  const value = digitValue(core);
  if (value === null) return null;
  let used = 1, tailScale: Scale | undefined, western = false;
  const s = !percent && open(tokens, i) ? scaleAt(tokens, i + 1) : undefined;
  if (s) { used = 2; tailScale = s; western = s === 'million' || s === 'billion'; }
  const bareDigits = !sign && !percent && !tailScale && !core.includes(',') && /^\d{4}$/.test(core);
  return { value: tailScale ? value * SCALE_VALUE[tailScale] : value, used, tailScale, western, spoken: false, year: bareDigits && value >= 1000 && value <= 2100, bareDigits, deva: false, sign, percent };
}

/**
 * The number phrases among caption word texts, each with how it should be written. Words in no phrase are left alone.
 */
export function numberSpans(texts: readonly string[], opts: NumberOptions = {}): NumberSpan[] {
  const tokens = texts.map(tokenOf);
  const out: NumberSpan[] = [];
  for (let i = 0; i < tokens.length;) {
    const t = tokens[i]!;
    // a sign word before the number: "rs 500", "rupees five thousand" is rare; "Rs." and "INR" are common
    let k = i, sign: '₹' | '$' | undefined, percent = false;
    const signWord = t.key === 'rs' || t.key === 'inr' || t.core === '₹' || t.core === '$';
    if (signWord && (open(tokens, i) || t.trail === '.') && tokens[i + 1]) { sign = t.core === '$' ? '$' : '₹'; k = i + 1; }
    const digits = tokens[k] && /[\d₹$]/.test(tokens[k]!.core) ? parseDigits(tokens, k) : null;
    const parsed = digits ?? (tokens[k]?.deva ? parseHindi(tokens, k) : parseYear(tokens, k) ?? parseEnglish(tokens, k));
    if (!parsed) { i++; continue; }
    if (digits?.sign) sign = digits.sign;
    if (digits?.percent) percent = true;
    let end = k + parsed.used;
    // a sign word after it: "five thousand rupees", "40 percent", "forty per cent", "पाँच हज़ार रुपये"
    if (!percent && !sign && open(tokens, end - 1) && tokens[end]) {
      const after = tokens[end]!.key;
      if (RUPEE_WORDS.has(after)) { sign = '₹'; end++; }
      else if (DOLLAR_WORDS.has(after)) { sign = '$'; end++; }
      else if (PERCENT_WORDS.has(after)) { percent = true; end++; }
      else if (after === 'per' && tokens[end + 1]?.key === 'cent' && open(tokens, end)) { percent = true; end += 2; }
    }
    const marked = !!sign || percent;
    // what is left alone: zero to nine said as a plain word, a year written in digits, a lone digit token with nothing to add
    if (!marked && parsed.spoken && !parsed.tailScale && !parsed.year && parsed.value < 10) { i = end; continue; }
    if (!marked && !parsed.spoken && !parsed.tailScale && (parsed.bareDigits || parsed.value < 1000)) { i = end; continue; }
    if (!marked && parsed.year && !parsed.spoken) { i = end; continue; }
    const indian = !(parsed.western || sign === '$');
    let body: string;
    if (parsed.year) body = String(parsed.value);
    else if (parsed.tailScale && !percent) {
      const n = parsed.value / SCALE_VALUE[parsed.tailScale];
      const word = parsed.tailScale === 'lakh' || parsed.tailScale === 'crore'
        ? (parsed.deva && !opts.roman ? LAKH_WORD[parsed.tailScale].deva : LAKH_WORD[parsed.tailScale].latin)
        : parsed.tailScale === 'thousand' ? null : parsed.tailScale;
      body = word ? `${trimNumber(n)}${NBSP}${word}` : groupDigits(parsed.value, indian);
    } else body = groupDigits(parsed.value, indian);
    const text = `${sign ?? ''}${body}${percent ? '%' : ''}`;
    out.push({ from: i, to: end, text: `${tokens[i]!.lead}${text}${tokens[end - 1]!.trail}` });
    i = end;
  }
  return out;
}
