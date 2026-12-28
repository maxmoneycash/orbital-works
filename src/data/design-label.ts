import type { HistoryEntry } from './design-history';

/** Distinguish namesakes in Designer and Command without renaming a design
 * or changing the contents of its share link. Exact ties use history order. */
export function designLabel(entry: HistoryEntry, history: readonly HistoryEntry[], reserved: readonly string[] = []) {
  const { name, altKm } = entry.design;
  const matches = history.filter(e => e.design.name === name);
  if (matches.length < 2 && !reserved.includes(name)) return name;
  const altitude = Math.round(altKm);
  const atHeight = matches.filter(e => Math.round(e.design.altKm) === altitude);
  const order = atHeight.length > 1 ? ` · ${atHeight.findIndex(e => e.id === entry.id) + 1}` : '';
  return `${name} · ${altitude} km${order}`;
}
