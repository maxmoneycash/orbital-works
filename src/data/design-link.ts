import { shareLink } from './share-link';
import { isDesign, saveDesign } from './design-history';
import { decodeDesign, encodeDesign } from './design-share';
import type { Design } from './design-parts';

export async function designUrl(design: Design) {
  return `${location.origin}/s?d=${await encodeDesign(design)}`;
}

export function shareDesign(name: string, url: string, mobile: boolean) {
  return shareLink({ title: `${name} — Orbital Works`, url }, mobile);
}

/** Ignore a decode that outlives its panel, or a link the visitor has left.
 * The URL is the durable copy until the design is safely in local history. */
export async function openDesignLink(active: () => boolean) {
  const encoded = new URLSearchParams(location.search).get('d');
  if (!encoded) return;
  const design = await decodeDesign(encoded);
  const url = new URL(location.href);
  if (!active() || url.searchParams.get('d') !== encoded) return;
  if (!isDesign(design)) return null;

  const entry = saveDesign(design, { shared: true });
  if (!entry.temporary) clearSavedLink(encoded);
  return entry;
}

/** A tab-only import may reach storage later, after a slot is freed. */
export function clearSavedLink(encoded: string) {
  const url = new URL(location.href);
  if (url.searchParams.get('d') !== encoded) return;
  url.searchParams.delete('d');
  // Offline /s and the normal redirect to / both opened the Earth tracker.
  if (url.pathname === '/s' || url.pathname === '/') url.pathname = '/earth';
  try {
    window.history.replaceState(window.history.state, '', url);
  } catch { /* A blocked history API can leave the original link in place. */ }
}
