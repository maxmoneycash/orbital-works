import { assetById, categoryLabel, data, formatDate, formatMonth, monthKey, statusOf } from '../data';
import type { CategoryId, NewsUpdate, StatusId } from '../data/types';
import { loadSetting, saveSetting } from '../storage';
import { $, esc, icon } from './dom';

interface StatusSnapshot {
  version: string;
  statuses: Record<string, StatusId>;
  changed: Record<string, { from: StatusId; to: StatusId }>;
}

/**
 * Remembers which updates this browser has already seen, and which asset statuses changed
 * between the previous data refresh and the current one.
 */
export class UpdateTracker {
  /** Updates that were unseen when the page loaded; stays fixed for the session so the feed can mark them. */
  readonly fresh = new Set<string>();
  /** Assets mentioned by unread updates (cleared once the feed has been opened). */
  readonly assetsWithNews = new Set<string>();
  readonly statusChanges: Record<string, { from: StatusId; to: StatusId }>;
  private unread: number;
  /** False on the very first visit, when "new since your last visit" would be meaningless. */
  readonly returning: boolean;

  constructor() {
    const seen = loadSetting<string[] | null>('updates:seen', null);
    this.returning = Array.isArray(seen);
    const seenSet = new Set(Array.isArray(seen) ? seen : []);
    for (const u of data.updates) {
      if (seenSet.has(u.id)) continue;
      this.fresh.add(u.id);
      for (const id of u.assetIds) this.assetsWithNews.add(id);
    }
    this.unread = this.fresh.size;

    const current: Record<string, StatusId> = {};
    for (const a of data.assets) current[a.id] = a.status;
    const snap = loadSetting<StatusSnapshot | null>('statuses', null);
    const changed: StatusSnapshot['changed'] = {};
    const sameVersion = snap?.version === data.lastUpdated;
    for (const a of data.assets) {
      const before = sameVersion ? snap?.changed?.[a.id]?.from : snap?.statuses?.[a.id];
      if (before && before !== a.status && data.statuses.some(s => s.id === before)) {
        changed[a.id] = { from: before, to: a.status };
      }
    }
    this.statusChanges = changed;
    if (!sameVersion) {
      saveSetting('statuses', { version: data.lastUpdated, statuses: current, changed } satisfies StatusSnapshot);
    }
  }

  get unreadCount(): number {
    return this.unread;
  }

  /** Called when the feed is opened: everything currently published counts as read from now on. */
  markAllRead(): boolean {
    if (this.unread === 0 && this.returning) return false;
    const had = this.unread > 0;
    this.unread = 0;
    this.assetsWithNews.clear();
    saveSetting(
      'updates:seen',
      data.updates.map((u) => u.id),
    );
    return had;
  }

  statusChangeLabel(assetId: string): string | null {
    const c = this.statusChanges[assetId];
    if (!c) return null;
    return `Status changed: ${statusOf(c.from).label} → ${statusOf(c.to).label}`;
  }
}

export function updatesMarkup(): string {
  const chips = data.categories
    .map(
      (c) =>
        `<button class="chip" type="button" data-feed-cat="${esc(c.id)}" aria-pressed="false">${esc(c.label)}<span class="n" data-n></span></button>`,
    )
    .join('');
  return `
    <aside class="side-panel panel" data-panel="updates" id="panel-updates" role="dialog" aria-modal="false" aria-labelledby="updates-title">
      <div class="panel-head" data-sheet-handle>
        <i class="sheet-grip" aria-hidden="true"></i>
        <div class="panel-bar">
          <h2 class="panel-title" id="updates-title" tabindex="-1">Moon Base updates</h2>
          <button class="icon-btn plain" type="button" data-act="close-updates" aria-label="Close updates" title="Close (Esc)">${icon.close}</button>
        </div>
        <p class="panel-sub">Refreshed ${esc(formatDate(data.lastUpdated))} · <span data-feed-count></span></p>
      </div>
      <div class="panel-scroll" tabindex="-1">
        <div class="feed-tools">
          <label class="search">${icon.search}<input type="search" data-feed-search placeholder="Search updates" autocomplete="off" aria-label="Search updates" /></label>
          <div class="chips" role="group" aria-label="Update categories">${chips}</div>
        </div>
        <div data-feed></div>
      </div>
    </aside>`;
}

/** The updates feed: month groups, a "new since your last visit" section and jumps to the timeline. */
export class UpdatesPanel {
  private category: CategoryId | 'all' = 'all';
  private input: HTMLInputElement;

  constructor(
    private root: HTMLElement,
    private tracker: UpdateTracker,
  ) {
    this.input = $('[data-feed-search]', root);
    this.input.addEventListener('input', () => this.paint());
  }

  /** Pressing the active category again shows everything. */
  toggleCategory(id: CategoryId) {
    this.category = this.category === id ? 'all' : id;
    this.paint();
  }

  reset() {
    this.category = 'all';
    this.input.value = '';
    this.paint();
  }

  paint() {
    const items = filterUpdates(this.category, this.input.value);
    const total = data.updates.length;
    $('[data-feed]', this.root).innerHTML = feedHtml(items, this.tracker);
    $('[data-feed-count]', this.root).textContent =
      items.length === total ? `${total} updates` : `${items.length} of ${total} updates`;
    this.root.querySelectorAll<HTMLElement>('[data-feed-cat]').forEach((chip) => {
      const id = chip.dataset.feedCat as CategoryId;
      const n = filterUpdates(id, this.input.value).length;
      const active = id === this.category;
      chip.classList.toggle('active', active);
      chip.classList.toggle('empty', n === 0 && !active);
      chip.setAttribute('aria-pressed', String(active));
      $('[data-n]', chip).textContent = String(n);
    });
  }
}

function filterUpdates(category: CategoryId | 'all', search: string): NewsUpdate[] {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return data.updates.filter((u) => {
    if (category !== 'all' && u.category !== category) return false;
    if (!words.length) return true;
    const names = u.assetIds.map((id) => assetById.get(id)?.name ?? '').join(' ');
    const hay = `${u.title} ${u.summary} ${names} ${u.source.label} ${(u.changes ?? []).join(' ')}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

function feedHtml(items: NewsUpdate[], tracker: UpdateTracker): string {
  if (!items.length) {
    return `<div class="dir-empty"><b>No updates match</b><p>Try another category or fewer words.</p>
      <button class="btn" type="button" data-act="feed-reset">Show all updates</button></div>`;
  }
  // Newest first regardless of how the file is ordered; "YYYY-MM" sorts before any day in that month.
  const sorted = [...items].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const isNew = (u: NewsUpdate) => tracker.returning && tracker.fresh.has(u.id);
  const fresh = sorted.filter(isNew);
  const earlier = sorted.filter((u) => !isNew(u));
  if (!fresh.length || !earlier.length) return monthsHtml(sorted, isNew);
  return `<h3 class="feed-divider">New since your last visit</h3>${monthsHtml(fresh, isNew)}
    <h3 class="feed-divider">Earlier</h3>${monthsHtml(earlier, isNew)}`;
}

function monthsHtml(list: NewsUpdate[], isNew: (u: NewsUpdate) => boolean): string {
  let month = '';
  return list
    .map((u) => {
      const key = monthKey(u.date);
      const head = key === month ? '' : `<h4 class="feed-month">${esc(formatMonth(key))}</h4>`;
      month = key;
      return head + itemHtml(u, isNew(u));
    })
    .join('');
}

function itemHtml(u: NewsUpdate, isNew: boolean): string {
  const chips = u.assetIds
    .map((id) => assetById.get(id))
    .filter((a) => a !== undefined)
    .map((a) => `<button class="chip link" type="button" data-feed-asset="${esc(a.id)}">${icon.target}${esc(a.shortName)}</button>`)
    .join('');
  const changes = u.changes?.length ? `<ul class="feed-changes">${u.changes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : '';
  // The month heading already dates items that have no day.
  const day = u.date.length > 7 ? `<time>${esc(formatDate(u.date))}</time>` : '';
  return `<article class="feed-item">
    <div class="feed-meta"><span>${esc(categoryLabel(u.category))}</span>${day}${isNew ? '<span class="new-pill">New</span>' : ''}</div>
    <h5>${esc(u.title)}</h5>
    <p>${esc(u.summary)}</p>
    ${changes}
    <div class="chips">${chips}</div>
    <div class="link-row">
      <button class="link-btn" type="button" data-timeline-update="${esc(u.id)}">Show on timeline</button>
      <a href="${esc(u.source.url)}" target="_blank" rel="noopener noreferrer">${esc(u.source.label)}</a>
    </div>
  </article>`;
}
