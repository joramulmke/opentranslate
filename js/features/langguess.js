// A fast language guess on this device, without asking an AI model:
//   - guessLanguage: "Detect language" in Advanced mode (one AI request per translation instead of two),
//   - checkAnswer: is an AI model's answer a translation into the language asked for? Small local models
//     sometimes answer in English, repeat the text unchanged, or loop on a phrase.
// Uses Chrome's LanguageDetector where there is one, else franc (MIT, in vendor/).
import { recentLangs, deviceLanguage } from '../store.js';

// franc returns ISO 639-3 codes; the ones the app knows
export const ISO3 = {
  afr: 'af', arb: 'ar', azj: 'az', bel: 'be', bul: 'bg', ben: 'bn', bos: 'bs', cat: 'ca', ces: 'cs', dan: 'da', deu: 'de',
  ell: 'el', eng: 'en', spa: 'es', est: 'et', eus: 'eu', pes: 'fa', fin: 'fi', fra: 'fr', glg: 'gl', guj: 'gu', heb: 'he',
  hin: 'hi', hrv: 'hr', hun: 'hu', ind: 'id', isl: 'is', ita: 'it', jpn: 'ja', kan: 'kn', kor: 'ko', lit: 'lt', lvs: 'lv',
  mal: 'ml', mar: 'mr', zlm: 'ms', mlt: 'mt', nob: 'no', nld: 'nl', nno: 'nn', pol: 'pl', por: 'pt', ron: 'ro', rus: 'ru',
  slk: 'sk', slv: 'sl', als: 'sq', srp: 'sr', swe: 'sv', tam: 'ta', tel: 'te', tha: 'th', tgl: 'tl', tur: 'tr', uig: 'ug',
  ukr: 'uk', urd: 'ur', vie: 'vi', cmn: 'zh',
};

let franc = null;
export function loadFranc() {
  franc ??= import(/* webpackIgnore: true */ new URL('vendor/franc/franc-min.js', document.baseURI).href).then((m) => m.francAll);
  franc.catch(() => { franc = null; });
  return franc;
}

const base = (c) => String(c || '').split('-')[0].toLowerCase();

let chromeDetector = null;
async function chromeGuess(text) {
  const D = globalThis.LanguageDetector;
  if (typeof D?.create !== 'function') return null;
  try {
    if (typeof D.availability === 'function' && (await D.availability()) !== 'available') return null;
    chromeDetector ??= D.create();
    const [best] = await (await chromeDetector).detect(text);
    if (!best || best.detectedLanguage === 'und') return null;
    return { language: best.detectedLanguage, confidence: best.confidence };
  } catch { chromeDetector = null; return null; }
}

/** franc's ranking as [[code, score]] (best first, score 0–1), app codes only. */
async function francRank(text) {
  const francAll = await loadFranc();
  return francAll(text, { only: Object.keys(ISO3), minLength: 3 })
    .filter(([c]) => ISO3[c]).map(([c, s]) => [ISO3[c], s]);
}

/**
 * The language of `text`, on this device: { language, confidence }, or null when it can't tell.
 * A close call on a short text goes to a language you use.
 */
export async function guessLanguage(text) {
  const sample = String(text || '').slice(0, 1000);
  if (sample.replace(/[\s\d\p{P}\p{S}]/gu, '').length < 2) return null;
  const c = await chromeGuess(sample);
  if (c && c.confidence >= 0.5) return c;
  let ranked;
  try { ranked = await francRank(sample); } catch { return c; }
  let [best] = ranked;
  if (!best) return c;
  const margin = sample.length < 40 ? 0.15 : 0.05;
  const mine = new Set([deviceLanguage(), ...(globalThis.navigator?.languages || []),
    ...recentLangs.get('source'), ...recentLangs.get('target')].map(base));
  const preferred = ranked.find(([code, score]) => mine.has(code) && score >= best[1] - margin);
  if (preferred) best = preferred;
  return { language: best[0], confidence: Math.max(0, Math.min(1, best[1])) };
}

/* ------------------------------------------------------------ checking an answer */

// the script a language is written in; languages not listed are written in Latin letters
const SCRIPTS = {
  Cyrillic: ['ru', 'uk', 'bg', 'be', 'mk', 'kk', 'ky', 'mn', 'tg', 'tt', 'ba', 'cv'],
  Arabic: ['ar', 'fa', 'ur', 'ps', 'ug', 'ckb', 'sd'],
  Hebrew: ['he', 'yi'], Greek: ['el'], Devanagari: ['hi', 'mr', 'ne', 'sa'], Bengali: ['bn', 'as'],
  Gurmukhi: ['pa'], Gujarati: ['gu'], Oriya: ['or'], Tamil: ['ta'], Telugu: ['te'], Kannada: ['kn'], Malayalam: ['ml'],
  Sinhala: ['si'], Thai: ['th'], Lao: ['lo'], Khmer: ['km'], Myanmar: ['my'], Georgian: ['ka'], Armenian: ['hy'],
  Ethiopic: ['am', 'ti'], Tibetan: ['bo'], Hangul: ['ko'],
};
const NOT_LATIN = new Map(Object.entries(SCRIPTS).flatMap(([s, langs]) => langs.map((l) => [l, s])));
const scriptRe = (s) => new RegExp(`\\p{Script=${s}}`, 'u');
/** Serbian and a few others are written in two scripts: either is fine. */
const EITHER = new Set(['sr', 'bs', 'uz', 'az', 'kk', 'mn']);

/** Share of the letters in `text` that belong to the script `target` is written in (1 = all). */
export function scriptShare(text, target) {
  const t = base(target);
  const letters = [...String(text)].filter((ch) => /\p{L}/u.test(ch));
  if (!letters.length) return 1;
  let ok;
  if (t === 'ja') ok = (ch) => /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(ch);
  else if (t === 'zh') ok = (ch) => /\p{Script=Han}/u.test(ch);
  else if (t === 'ko') ok = (ch) => /[\p{Script=Hangul}\p{Script=Han}]/u.test(ch);
  else if (EITHER.has(t)) return 1;
  else if (NOT_LATIN.has(t)) { const re = scriptRe(NOT_LATIN.get(t)); ok = (ch) => re.test(ch); }
  else ok = (ch) => /\p{Script=Latin}/u.test(ch);
  return letters.filter(ok).length / letters.length;
}

const norm = (s) => String(s).toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, ' ').trim();
const words = (s) => norm(s).split(' ').filter((w) => /\p{L}/u.test(w));

/** A phrase that repeats over and over ("the the the …", a line again and again): the model looped. */
export function looped(out) {
  const s = String(out);
  if (/(.{2,60}?)(?:\s*\1){5,}/su.test(s)) return true;
  const lines = s.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length >= 6) {
    const counts = new Map();
    for (const l of lines) counts.set(l, (counts.get(l) || 0) + 1);
    if (Math.max(...counts.values()) >= Math.max(4, lines.length / 2)) return true;
  }
  return false;
}

/**
 * Is `out` a translation of `input` into `target`? null when it looks fine, else why not:
 * 'unchanged' (the text came back as it was), 'wrong-language', 'looped' or 'length'.
 */
export async function checkAnswer(input, out, source, target) {
  const o = String(out || '').trim();
  const i = String(input || '').trim();
  if (!o) return 'length';
  if (looped(o) && !looped(i)) return 'looped';
  // far longer or far shorter than the text: an explanation, a loop cut off, or half the text missing
  if (o.length > i.length * 5 + 80) return 'length';
  if (i.length >= 80 && o.length < i.length / 8) return 'length';
  const t = base(target);
  const sameLang = source && source !== 'auto' && base(source) === t;
  if (sameLang) return null;
  // the same text back: fine for a name ("Hotel Adler") or a word that is the same in both languages
  if (norm(o) === norm(i) && words(i).length >= 3 && i.length >= 12) return 'unchanged';
  if (scriptShare(o, t) < 0.5 && scriptShare(i, t) < 0.9) return 'wrong-language';
  // the language itself, on text long enough to tell (in Latin letters English, German and Spanish look alike)
  if (words(o).length >= 4 && o.length >= 25) {
    let ranked = [];
    try { ranked = await francRank(o.slice(0, 600)); } catch { return null; }
    const [best] = ranked;
    const mine = ranked.find(([c]) => c === t);
    const suspects = new Set(['en', base(source)]);
    if (best && best[0] !== t && suspects.has(best[0]) && (!mine || mine[1] < 0.85) && best[1] >= 0.9) return 'wrong-language';
  }
  return null;
}

/** Why an answer was turned down, for the "Why?" list. */
export const answerProblem = (why, targetName) => ({
  unchanged: 'returned untranslated text',
  'wrong-language': `answered in another language than ${targetName}`,
  looped: 'repeated itself instead of translating',
  length: 'answered with something that is not a translation',
}[why] || 'gave an unusable answer');
