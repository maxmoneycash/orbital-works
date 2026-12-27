import { sourcesStore } from '../../stores/sources.svelte';

function formatAge(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return '<1m';
  if (min < 60) return `${min}m`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `${days}d`;
}

function epochRow(label: string, ms: number): string {
  return `  ${label}  <span class="val">${formatAge(ms)}</span>`;
}

export function getEpochAgeInfo(src: { id: string }): { label: string; stale: boolean; tooltip: string } | null {
  const state = sourcesStore.loadStates.get(src.id);
  if (state?.status !== 'loaded') return null;
  const reason = sourcesStore.staleReason(state);
  if (reason === 'clock') {
    return { label: 'Check clock', stale: true, tooltip: 'The saved fetch time is ahead of the system clock.' };
  }
  const ea = state.epochAge;
  if (!ea && !reason) return null;
  const cacheAge = state.fetchedAt == null ? null : sourcesStore.ageSince(state.fetchedAt);
  const lines: string[] = [];
  let label = '';
  if (ea) {
    // Every epoch in the distribution ages by the same wall-time delta.
    const elapsed = sourcesStore.ageSince(ea.measuredAt);
    label = formatAge(ea.avgMs + elapsed);
    lines.push(
      '<b>Epoch age</b> <span class="dim">(TLE freshness)</span>',
      epochRow('Newest ', ea.newestMs + elapsed),
      epochRow('P25    ', ea.p25Ms + elapsed),
      epochRow('Median ', ea.p50Ms + elapsed),
      epochRow('Average', ea.avgMs + elapsed),
      epochRow('P75    ', ea.p75Ms + elapsed),
      epochRow('Oldest ', ea.oldestMs + elapsed),
    );
  }
  if (cacheAge != null) {
    if (reason) label = 'Stale ' + formatAge(cacheAge);
    lines.push((ea ? '<div class="sep"></div>' : '') + 'Fetched <span class="val">' + formatAge(cacheAge) + '</span> ago');
    if (reason === 'expired') lines.push('Refresh to check for newer data.');
    if (reason === 'fallback') lines.push(state.rateLimited ? 'Rate limited. Using cached data.' : 'Refresh failed. Using cached data.');
  }
  return { label, stale: reason !== null, tooltip: lines.join('\n') };
}
