/**
 * Local design history.
 *
 * Generated designs used to vanish on reload, which meant every visit started
 * from nothing and there was no reason to come back. This keeps the last few in
 * localStorage so a returning visitor finds their spacecraft where they left
 * them — no account, no database, no network.
 *
 * Stored as plain JSON rather than through the share codec: localStorage has
 * megabytes to spare, so compression buys nothing here and would make the
 * entries opaque to anyone inspecting their own storage.
 */
import { GEOM_KINDS, PART_CATS, PART_DIRS, PART_SLOTS, type Design } from './design-parts';

const KEY = 'orbital_designs';

/** Ten is roughly a session's worth of exploring, and stays well inside quota. */
const LIMIT = 10;

export interface HistoryEntry {
  id: string;
  savedAt: number;
  design: Design;
  /** A second craft with the same name keeps its own Command key across edits. */
  variantId?: string;
  /** A tab-local entry that hasn't reached storage. */
  temporary?: true;
}

export function isDesign(d: unknown): d is Design {
  if (!d || typeof d !== 'object') return false;
  const x = d as Partial<Design>;
  // The same guard runs for links and saved drafts. Do not send a partial
  // design into the budget, parts list or geometry builder.
  return [x.name, x.operator, x.missionClass, x.blurb, x.rationale].every(v => typeof v === 'string')
    && Number.isFinite(x.altKm) && Number.isFinite(x.incDeg)
    && Array.isArray(x.libraryParts) && x.libraryParts.every(id => typeof id === 'string')
    && Array.isArray(x.customParts) && x.customParts.length + x.libraryParts.length > 0
    && x.customParts.every(p => p
      && [p.id, p.name, p.note, p.spec].every(v => typeof v === 'string')
      && Number.isFinite(p.mass) && Number.isFinite(p.power)
      && PART_CATS.includes(p.cat) && PART_SLOTS.includes(p.slot)
      && PART_DIRS.includes(p.dir) && GEOM_KINDS.includes(p.geom?.kind));
}

// Command rereads the history on opening. Include this tab's unsaved designs
// there too, without accidentally flushing them to disk on an unrelated save.
let temporary: HistoryEntry[] = [];

// Legacy entries may have no variantId, or two can claim the same one.
// Keep the first selection intact and give the other its own stable key on
// this parsed copy. A later edit carries that key even if the order changes.
function assignCommandKeys(entries: HistoryEntry[]) {
  const names = new Set<string>(), variants = new Set<string>();
  // An inferred key must not take a saved selection from a later entry.
  const reserved = new Set(entries.map(entry => entry.variantId));
  for (const entry of entries) {
    if (!entry.variantId && !names.has(entry.design.name)) {
      names.add(entry.design.name);
      continue;
    }
    let key = entry.variantId;
    if (typeof key !== 'string' || !key || variants.has(key)) {
      key = entry.id;
      while (!key || variants.has(key) || reserved.has(key)) key += '-';
      entry.variantId = key;
    }
    variants.add(key);
  }
}

function readStored(): { entries: HistoryEntry[]; writable: boolean } {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return { entries: [], writable: false };
    // Keep readable spacecraft available. A save must not silently delete
    // an unreadable neighbour, or merge two different crafts with one key.
    const ids = new Set<string>();
    const entries = parsed.filter(e => {
      if (!e || typeof e.id !== 'string' || !isDesign(e.design) || ids.has(e.id)) return false;
      ids.add(e.id);
      return true;
    });
    const visible = entries.slice(0, LIMIT);
    assignCommandKeys(visible);
    return { entries: visible, writable: entries.length === parsed.length };
  } catch {
    // Do not treat inaccessible history as permission to overwrite it.
    return { entries: [], writable: false };
  }
}

export function loadHistory(): HistoryEntry[] {
  return [...temporary, ...readStored().entries];
}

function writeStored(entries: HistoryEntry[]): boolean {
  const raw = JSON.stringify(entries);
  try {
    localStorage.setItem(KEY, raw);
    return true;
  } catch {
    return false;
  }
}

// Compare every field in the link, independent of the order the server
// originally emitted them in. Equal names alone say nothing about the parts.
function payload(d: Design) {
  return JSON.stringify([d.name, d.operator, d.missionClass, d.altKm, d.incDeg,
    d.blurb, d.rationale, d.libraryParts, d.customParts]);
}

/** Only a deliberate revision can replace an existing design. A shared
 * spacecraft must never evict a local one, even when all ten slots are full. */
export function saveDesign(design: Design, options: { shared?: boolean; revision?: string } = {}): HistoryEntry {
  const { entries: stored, writable } = readStored();
  const key = payload(design);
  const match = (e: HistoryEntry) => e.design.name === design.name && payload(e.design) === key;
  const saved = stored.find(match);
  if (saved) {
    temporary = temporary.filter(e => !match(e));
    return saved;
  }

  const pending = temporary.find(match);
  const previous = [...temporary, ...stored].find(e => e.id === options.revision && e.design.name === design.name);
  const savedAt = Date.now();
  const id = pending?.id ?? globalThis.crypto?.randomUUID?.() ?? (savedAt + '-' + Math.random());
  const entry: HistoryEntry = { id, savedAt, design };
  if (previous && !previous.temporary) {
    entry.variantId = previous.variantId;
  } else if (stored.some(e => e.design.name === design.name)) {
    entry.variantId = id;
  }

  // A rename, stale revision or temporary copy needs a new slot. Only a
  // new design made here should displace an older one at the history limit.
  const protect = options.shared || (options.revision !== undefined && (!previous || previous.temporary));
  if (!writable || (protect && stored.length >= LIMIT)
    || !writeStored([entry, ...stored.filter(e => e !== previous)].slice(0, LIMIT))) {
    entry.temporary = true;
  }
  temporary = temporary.filter(e => e !== pending && e !== previous);
  if (entry.temporary) temporary = [entry, ...temporary].slice(0, LIMIT);
  return entry;
}

export function removeDesign(id: string): HistoryEntry[] {
  temporary = temporary.filter(e => e.id !== id);
  const { entries: stored, writable } = readStored();
  if (writable && stored.some(e => e.id === id)) writeStored(stored.filter(e => e.id !== id));
  return loadHistory();
}
