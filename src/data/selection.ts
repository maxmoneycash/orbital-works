/** Selection order assigns orbit colors and the first satellite to scrub.
 * A refreshed source can list the very same satellites in a different order. */
export function refreshSelection<T extends { noradId: number }>(
  selected: ReadonlySet<T>, catalogue: ReadonlyMap<number, T>,
): Set<T> {
  const next = new Set<T>();
  for (const sat of selected) {
    const replacement = catalogue.get(sat.noradId);
    if (replacement) next.add(replacement);
  }
  return next;
}
