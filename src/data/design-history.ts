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
import { GEOM_KINDS, GEOM_MATS, PART_CATS, PART_DIRS, PART_SLOTS, type Design } from './design-parts';
import { PART_BY_ID } from './spacecraft';

const KEY = 'orbital_designs';

/** Ten is roughly a session's worth of exploring, and stays well inside quota. */
const LIMIT = 10;

export interface HistoryEntry {
  id: string;
  savedAt: number;
  design: Design;
  /** Namesakes and tab-only craft keep their own Command keys across edits. */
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
    && Array.isArray(x.libraryParts) && x.libraryParts.every(id =>
      typeof id === 'string' && Object.prototype.hasOwnProperty.call(PART_BY_ID, id))
    && Array.isArray(x.customParts) && x.customParts.length + x.libraryParts.length > 0
    && x.customParts.every(p => p
      && [p.id, p.name, p.note, p.spec].every(v => typeof v === 'string')
      && Number.isFinite(p.mass) && Number.isFinite(p.power)
      && PART_CATS.includes(p.cat) && PART_SLOTS.includes(p.slot)
      && PART_DIRS.includes(p.dir) && GEOM_KINDS.includes(p.geom?.kind)
      && (p.geom.mat === undefined || GEOM_MATS.includes(p.geom.mat))
      && [p.burst, p.geom.thin, p.geom.plume].every(v => v === undefined || typeof v === 'boolean')
      && [p.area, p.capacity, p.thrust, p.isp, p.prop, p.pointing, p.downlink, p.isl,
        p.geom.w, p.geom.d, p.geom.h, p.geom.t, p.geom.r, p.geom.len, p.geom.wid,
        p.geom.rows, p.geom.cols, p.geom.count, p.geom.panels, p.geom.sides]
        .every(v => v === undefined || Number.isFinite(v)));
}

// Command rereads the history on opening. Include this tab's unsaved designs
// there too, without accidentally flushing them to disk on an unrelated save.
let temporary: HistoryEntry[] = [];
// When all ten drafts are the only copies, make room for the latest link
// and its adaptation separately. More links can only replace these previews.
const previews = new Map<'link' | 'copy', HistoryEntry>();

function drafts() {
  return [...previews.values()].reverse().concat(temporary);
}

function discardDrafts(match: (entry: HistoryEntry) => boolean) {
  temporary = temporary.filter(e => !match(e));
  for (const [slot, entry] of previews) if (match(entry)) previews.delete(slot);
}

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

function readStored(includeOverflow = false): { entries: HistoryEntry[]; writable: boolean } {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(parsed)) return { entries: [], writable: false };
    // Keep readable spacecraft available. A save must not silently delete
    // an unreadable neighbour, or merge two different crafts with one key.
    const ids = new Set<string>();
    const entries = parsed.filter(e => {
      if (!e || typeof e.id !== 'string' || !isDesign(e.design) || ids.has(e.id)) return false;
      ids.add(e.id);
      return true;
    });
    // Never truncate a longer history on write. Explicit removal reads all
    // entries so it can keep the ones below the display limit intact.
    const visible = includeOverflow ? entries : entries.slice(0, LIMIT);
    assignCommandKeys(visible);
    return { entries: visible, writable: visible.length === parsed.length };
  } catch {
    // Do not treat inaccessible history as permission to overwrite it.
    return { entries: [], writable: false };
  }
}

export function loadHistory(): HistoryEntry[] {
  return [...drafts(), ...readStored().entries];
}

function writeStored(entries: HistoryEntry[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

// Compare every field in the link, independent of the order the server
// originally emitted them in. Equal names alone say nothing about the parts.
function payload(d: Design) {
  const fields = (value: object) => Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([d.name, d.operator, d.missionClass, d.altKm, d.incDeg,
    d.blurb, d.rationale, d.libraryParts, d.customParts.map(({ geom, ...part }) => [fields(part), fields(geom)])]);
}

/** Only a deliberate revision can replace an existing design. A shared
 * spacecraft or an adaptation of it must never evict a local one. */
export function saveDesign(design: Design, options: { shared?: boolean; fork?: boolean; revision?: string } = {}): HistoryEntry {
  const { entries: stored, writable } = readStored();
  const key = payload(design);
  const match = (e: HistoryEntry) => e.design.name === design.name && payload(e.design) === key;
  const saved = stored.find(match);
  if (saved) {
    discardDrafts(match);
    return saved;
  }

  const unsaved = drafts();
  const pending = unsaved.find(match);
  const previous = options.shared || options.fork ? undefined
    : [...unsaved, ...stored].find(e => e.id === options.revision && e.design.name === design.name);
  const savedAt = Date.now();
  const id = pending?.id ?? globalThis.crypto?.randomUUID?.() ?? (savedAt + '-' + Math.random());
  const entry: HistoryEntry = { id, savedAt, design };
  // The entry id tracks one revision. Command follows the same craft through
  // tab-only edits and the transition to a durable copy.
  const temporaryKey = pending?.variantId ?? (previous?.temporary ? previous.variantId : undefined);
  if (previous && !previous.temporary) {
    entry.variantId = previous.variantId;
  } else if (temporaryKey || stored.some(e => e.design.name === design.name)) {
    entry.variantId = temporaryKey ?? id;
  }

  // A rename, stale revision or temporary copy needs a new slot. Only a
  // new design made here should displace an older one at the history limit.
  const newDesign = !options.shared && !options.fork && !pending && options.revision === undefined;
  const replacesStored = previous && !previous.temporary;
  if (!writable || (!newDesign && !replacesStored && stored.length >= LIMIT)
    || !writeStored([entry, ...stored.filter(e => e !== previous)].slice(0, LIMIT))) {
    entry.temporary = true;
    // A failed write left the original in place. Do not take its selection.
    entry.variantId = temporaryKey ?? id;
  }
  const link = pending ? pending === previews.get('link') : options.shared;
  discardDrafts(e => e === pending || e === previous);
  if (entry.temporary) {
    if (!newDesign && temporary.length >= LIMIT) {
      const slot = link ? 'link' : 'copy';
      previews.delete(slot);
      previews.set(slot, entry);
    } else {
      temporary = [entry, ...temporary].slice(0, LIMIT);
    }
  }
  return entry;
}

export function removeDesign(id: string): HistoryEntry[] {
  discardDrafts(e => e.id === id);
  const { entries: stored, writable } = readStored(true);
  if (writable && stored.some(e => e.id === id)) writeStored(stored.filter(e => e.id !== id));
  return loadHistory();
}
