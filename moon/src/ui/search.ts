import { categoryLabel, data, phaseLabel, statusOf } from '../data';
import { kindOf } from '../data/places';
import type { MoonAsset, TerrainFeature } from '../data/types';
import { sortAssets } from '../logic';
import { esc } from './dom';

/** Half-open character range of a match inside a field's text. */
export interface MatchRange {
  start: number;
  end: number;
}

export interface SearchHit {
  /** Of the asset or place. */
  id: string;
  score: number;
  /** Matches inside the short name, for highlighting the row title. */
  nameRanges: MatchRange[];
  /** Where the query matched when the name alone does not explain the hit. */
  context: { label: string; text: string; ranges: MatchRange[] } | null;
}

interface Field {
  label: string;
  text: string;
  lower: string;
  weight: number;
  words: { start: number; text: string }[];
}

interface TokenMatch {
  quality: number;
  range: MatchRange;
}

const WORD = /[\p{L}\p{N}]+/gu;
/** Scores are relative: a prefix match in a name should always beat a stray hit in a description. */
const QUALITY = { word: 1.2, prefix: 1, joined: 0.9, inside: 0.55, typo: 0.4 };

function makeField(label: string, text: string, weight: number): Field {
  const lower = text.toLowerCase();
  const words = [...lower.matchAll(WORD)].map((m) => ({ start: m.index, text: m[0] }));
  return { label, text, lower, weight, words };
}

/** The first field must stay the name in the row's title, because its ranges are highlighted there. */
function fieldsOf(a: MoonAsset): Field[] {
  return [
    makeField('Name', a.shortName, 12),
    makeField('Full name', a.name, 10),
    makeField('Category', categoryLabel(a.category), 7),
    makeField('Status', statusOf(a.status).label, 6),
    makeField('Phase', a.phases.map((p) => phaseLabel([p])).join(', '), 6),
    makeField('Contractor', a.contractors.join(' · '), 7),
    makeField('Site', a.site, 5),
    makeField('Target', a.targetTimeframe, 4),
    ...a.specs.map((s) => makeField(s.label, `${s.label}: ${s.value}`, 3)),
    makeField('About', a.description, 2),
  ];
}

const fieldsOfPlace = (f: TerrainFeature): Field[] => [
  makeField('Name', f.name, 12),
  makeField('Kind', kindOf(f), 7),
  makeField('About', f.description, 2),
];

interface Entry {
  id: string;
  fields: Field[];
}

/** In order of arrival, which decides between equally good matches. */
const assetIndex: Entry[] = sortAssets(data.assets, 'arrival').map((a) => ({ id: a.id, fields: fieldsOf(a) }));
const placeIndex: Entry[] = data.terrain.features.map((f) => ({ id: f.id, fields: fieldsOfPlace(f) }));

/** Edit distance with transpositions, abandoned as soon as it must exceed `max`. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const swap = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? before[j - 2] + 1 : Infinity;
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), swap);
      best = Math.min(best, row[j]);
    }
    if (best > max) return max + 1;
    before = prev;
    prev = row;
  }
  return prev[b.length];
}

/** Typing mistakes allowed for a token of this length. Numbers and short codes must be exact. */
function tolerance(token: string): number {
  if (/\d/.test(token) || token.length < 4) return 0;
  return token.length < 8 ? 1 : 2;
}

/** Matches "mk1" against "MK 1" and "lr1" against "LR-1" by reading adjacent words as one. */
function matchJoined(field: Field, token: string): MatchRange | null {
  for (let i = 0; i < field.words.length - 1; i++) {
    const [a, b] = [field.words[i], field.words[i + 1]];
    if (token.length > a.text.length && (a.text + b.text).startsWith(token)) {
      return { start: a.start, end: b.start + token.length - a.text.length };
    }
  }
  return null;
}

function matchToken(field: Field, token: string, forgiving: boolean): TokenMatch | null {
  // "craters" also means every crater.
  const singular = token.length > 4 && /[^s]s$/.test(token) ? token.slice(0, -1) : token;
  for (const w of field.words) {
    if (w.text.startsWith(token) || w.text === singular) {
      const quality = w.text === token ? QUALITY.word : QUALITY.prefix;
      return { quality, range: { start: w.start, end: w.start + Math.min(token.length, w.text.length) } };
    }
  }
  const joined = matchJoined(field, token);
  if (joined) return { quality: QUALITY.joined, range: joined };
  const at = token.length >= 3 ? field.lower.indexOf(token) : -1;
  if (at >= 0) return { quality: QUALITY.inside, range: { start: at, end: at + token.length } };

  const max = forgiving ? tolerance(token) : 0;
  if (max === 0) return null;
  for (const w of field.words) {
    // Compare against the word and its same-length prefix, so "refuel" half-typed wrongly still hits.
    if (editDistance(token, w.text, max) <= max || editDistance(token, w.text.slice(0, token.length), max) <= 1) {
      return { quality: QUALITY.typo, range: { start: w.start, end: w.start + w.text.length } };
    }
  }
  return null;
}

const ROMAN = ['', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix'];

/**
 * "phase 2" is one idea: without joining, the bare "2" would match every 2028. The same goes for
 * "mark 1", which the names shorten to "Mk", and for "artemis 3", which NASA writes as "Artemis III".
 */
function tokenize(query: string): string[] {
  const joined = query
    .toLowerCase()
    .replace(/\bmark\b/g, 'mk')
    .replace(/\b(phase|mk)\s+(\d)/g, '$1$2')
    .replace(/\bartemis\s+(\d)\b/g, (_, n: string) => `artemis ${ROMAN[Number(n)]}`);
  return joined.match(WORD) ?? [];
}

function match({ id, fields }: Entry, tokens: string[], forgiving: boolean): SearchHit | null {
  let score = 0;
  const nameRanges: MatchRange[] = [];
  let context: SearchHit['context'] = null;
  let contextScore = 0;
  for (const token of tokens) {
    let best = 0;
    let bestField: Field | null = null;
    let bestRange: MatchRange | null = null;
    let inName = false;
    for (const [i, field] of fields.entries()) {
      const m = matchToken(field, token, forgiving);
      if (!m) continue;
      if (i === 0) {
        nameRanges.push(m.range);
        inName = true;
      }
      const s = m.quality * field.weight;
      if (s > best) {
        best = s;
        bestField = field;
        bestRange = m.range;
      }
    }
    if (!bestField || !bestRange) return null;
    score += best;
    if (!inName && best > contextScore) {
      contextScore = best;
      context = { label: bestField.label, text: bestField.text, ranges: [bestRange] };
    }
  }
  return { id, score, nameRanges, context };
}

/** The entries that match all words, best first. */
function rank(entries: Entry[], tokens: string[], forgiving: boolean): SearchHit[] {
  if (!tokens.length) return [];
  return entries
    .map((entry) => match(entry, tokens, forgiving))
    .filter((h) => h !== null)
    .sort((a, b) => b.score - a.score);
}

interface Results {
  query: string;
  assets: SearchHit[];
  places: SearchHit[];
  assetIds: Set<string>;
}

let last: Results = { query: '', assets: [], places: [], assetIds: new Set() };

/** Typing mistakes are only looked for when nothing has the words as they stand: "solar" is not a misspelt "polar". */
function search(text: string): Results {
  const query = text.trim();
  if (query === last.query) return last;
  const tokens = tokenize(query);
  const find = (forgiving: boolean) => [assetIndex, placeIndex].map((index) => rank(index, tokens, forgiving));
  let [assets, places] = find(false);
  if (!assets.length && !places.length) [assets, places] = find(true);
  last = { query, assets, places, assetIds: new Set(assets.map((h) => h.id)) };
  return last;
}

/** Every asset matching all words of the query, best first. An empty query matches nothing. */
export const searchAssets = (query: string): SearchHit[] => search(query).assets;

/** The same for craters, ridges and mountains. */
export const searchPlaces = (query: string): SearchHit[] => search(query).places;

export function isSearchMatch(asset: MoonAsset, query: string): boolean {
  return !query.trim() || search(query).assetIds.has(asset.id);
}

/** The closest searchable term to a query that found nothing, if one is plausibly what was meant. */
export function suggestTerm(query: string): string | null {
  const q = query.trim().toLowerCase();
  if (q.length < 3) return null;
  const terms = new Set<string>(data.terrain.features.map((f) => f.name));
  for (const a of data.assets) {
    terms.add(a.shortName);
    for (const c of a.contractors) terms.add(c.replace(/\s*\(.*\)/, ''));
    terms.add(categoryLabel(a.category));
  }
  let best: string | null = null;
  let bestDistance = Math.max(2, Math.floor(q.length / 2));
  for (const term of terms) {
    for (const candidate of [term.toLowerCase(), ...(term.toLowerCase().match(WORD) ?? [])]) {
      const d = editDistance(q, candidate, bestDistance);
      if (d < bestDistance) {
        bestDistance = d;
        best = term;
      }
    }
  }
  return best;
}

/** Escaped HTML with the matched ranges wrapped in <mark>. */
export function highlight(text: string, ranges: MatchRange[]): string {
  let html = '';
  let at = 0;
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    const start = Math.max(at, r.start);
    if (r.end <= start) continue;
    html += `${esc(text.slice(at, start))}<mark>${esc(text.slice(start, r.end))}</mark>`;
    at = r.end;
  }
  return html + esc(text.slice(at));
}

/** Cuts long context down to a window around its first match. */
export function excerpt(context: NonNullable<SearchHit['context']>, max = 54): { text: string; ranges: MatchRange[] } {
  const first = context.ranges[0];
  if (context.text.length <= max || !first) return { text: context.text, ranges: context.ranges };
  const from = Math.max(0, first.start - 14);
  const lead = from > 0 ? '…' : '';
  const shift = lead.length - from;
  const tail = from + max < context.text.length ? '…' : '';
  return {
    text: lead + context.text.slice(from, from + max) + tail,
    ranges: context.ranges.map((r) => ({ start: r.start + shift, end: Math.min(r.end, from + max) + shift })),
  };
}
