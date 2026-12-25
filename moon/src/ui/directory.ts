import { assetById, categoryLabel, data, phaseColor, phaseLabel, statusOf } from '../data';
import { kindOf } from '../data/places';
import type { CategoryId, MoonAsset, StatusId, TerrainFeature } from '../data/types';
import { hasActiveFilters, isArrived, matchesFacets, sortAssets } from '../logic';
import type { AppState, SortMode, Store } from '../state';
import { loadSetting } from '../storage';
import { $, el, esc, icon } from './dom';
import { excerpt, highlight, isSearchMatch, searchAssets, searchPlaces, suggestTerm, type SearchHit } from './search';
import type { UpdateTracker } from './updates';

export function directoryMarkup(): string {
  const chip = (attr: string, id: string | number, label: string, color = '') =>
    `<button class="chip" type="button" ${attr}="${esc(String(id))}" aria-pressed="false"${color ? ` style="--c:${color}"` : ''}>${color ? '<i class="dot"></i>' : ''}${esc(label)}<span class="n" data-n></span></button>`;
  return `
    <aside class="explorer panel" id="directory" aria-label="Asset directory">
      <div class="search-row">
        <label class="search">
          ${icon.search}
          <input type="search" data-search placeholder="Search assets and places" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"
            role="combobox" aria-label="Search assets and places" aria-expanded="true" aria-controls="dir-list" aria-autocomplete="list" />
          <kbd class="hide-touch" title="Press / to search">/</kbd>
          <button class="search-clear" type="button" data-act="clear-search" aria-label="Clear search" hidden>${icon.close}</button>
        </label>
        <button class="icon-btn plain only-modal" type="button" data-act="explorer" aria-label="Close the directory">${icon.close}</button>
      </div>
      <div class="chips" role="group" aria-label="Category">
        ${data.categories.map((c) => chip('data-cat', c.id, c.label)).join('')}
      </div>
      <div class="dir-head">
        <span data-count aria-live="off"></span>
        <button class="text-btn" type="button" data-act="filters" aria-expanded="false" aria-controls="dir-facets">${icon.filter}Filters<b data-filter-count hidden></b></button>
        <label class="sort">Sort
          <select data-sort aria-label="Sort the directory">
            <option value="arrival">Arrival</option>
            <option value="name">Name</option>
            <option value="status">Status</option>
          </select>
        </label>
      </div>
      <div class="facets" id="dir-facets" hidden>
        <div class="chips" role="group" aria-label="Status">${data.statuses.map((s) => chip('data-status', s.id, s.label, s.color)).join('')}</div>
        <div class="chips" role="group" aria-label="Phase">${data.phases.map((p) => chip('data-phase-filter', p.id, p.name, p.color)).join('')}</div>
      </div>
      <div class="dir-list" id="dir-list" role="listbox" aria-label="Assets and places" tabindex="-1"></div>
      <div class="dir-empty" data-dir-empty hidden></div>
      <div class="dir-note" data-hidden-matches hidden></div>
    </aside>`;
}

/** On phones, the way into the search. It tells what is being filtered, and clears it. */
export function searchPillMarkup(): string {
  return `
    <div class="search-pill panel">
      ${icon.search}
      <button type="button" data-act="search"><span data-pill></span></button>
      <button class="icon-btn plain" type="button" data-act="clear-all" aria-label="Clear search and filters" hidden>${icon.close}</button>
    </div>`;
}

/**
 * The asset list with its search box and filters. Search ranks results and also finds craters, ridges and mountains;
 * filters hide assets.
 */
export class Directory {
  /** By the id of the asset or place. */
  private rows = new Map<string, HTMLElement>();
  private input: HTMLInputElement;
  private list: HTMLElement;
  private pill: HTMLElement;
  /** The assets in the list, in its order. */
  private shown: MoonAsset[] = [];
  /** Everything in the list that can be chosen, by id: while searching, places as well. */
  private options: string[] = [];
  /** Headings over the assets that are on the surface and over those still to come. */
  private here = groupHeading();
  private coming = groupHeading();
  private listKey = '';
  /** Row the arrow keys are on, or -1 while the visitor is only typing. */
  private active = -1;
  private filtersOpen = false;

  constructor(
    private root: HTMLElement,
    private store: Store,
    private tracker: UpdateTracker,
    private onPick: (id: string) => void,
  ) {
    this.input = $('[data-search]', root);
    this.list = $('.dir-list', root);
    this.pill = $('.search-pill', root.parentElement!);
    this.list.append(this.here, this.coming);
    for (const a of data.assets) this.list.appendChild(this.buildRow(a));
    for (const f of data.terrain.features) this.list.appendChild(this.buildPlaceRow(f));
    // The visitor's choice counts from one visit to the next where there is room for the directory at all.
    if (!loadSetting('directory', true)) store.set({ explorerOpen: false });
    this.input.addEventListener('input', () => store.set({ search: this.input.value }));
    this.input.addEventListener('keydown', (e) => this.onKey(e));
    this.input.addEventListener('blur', () => this.setActive(-1));
    const sort = $<HTMLSelectElement>('[data-sort]', root);
    // While it has the focus it takes every key for itself, so after a choice with the mouse it gives that up.
    let isPointed = false;
    sort.addEventListener('pointerdown', () => (isPointed = true));
    sort.addEventListener('keydown', () => (isPointed = false));
    sort.addEventListener('change', () => {
      store.set({ sort: sort.value as SortMode });
      if (isPointed) sort.blur();
    });
    if (store.state.statuses.length || store.state.phases.length) this.toggleFilters(true);
  }

  focusSearch() {
    this.input.focus({ preventScroll: true });
    this.input.select();
  }

  /** Steps through what the list currently shows, wrapping at the ends. */
  neighbour(id: string | null, dir: number): MoonAsset | undefined {
    const n = this.shown.length;
    if (!n) return undefined;
    const i = this.shown.findIndex((a) => a.id === id);
    return this.shown[i < 0 ? (dir > 0 ? 0 : n - 1) : (i + dir + n) % n];
  }

  positionOf(id: string): { index: number; total: number } {
    return { index: this.shown.findIndex((a) => a.id === id), total: this.shown.length };
  }

  /** How much the list shows, in words. */
  get summary(): string {
    return $('[data-count]', this.root).textContent!;
  }

  toggleFilters(open = !this.filtersOpen) {
    this.filtersOpen = open;
    $('.facets', this.root).hidden = !open;
    $('[data-act="filters"]', this.root).setAttribute('aria-expanded', String(open));
  }

  // --- Painting -------------------------------------------------------------

  /** Filters, search or sorting changed. */
  paint(s: AppState) {
    if (this.input.value !== s.search) this.input.value = s.search;
    $('.search-clear', this.root).hidden = s.search === '';
    const sort = $<HTMLSelectElement>('[data-sort]', this.root);
    if (sort.value !== s.sort) sort.value = s.sort;
    this.paintChips(s);
    this.paintList(s);
    this.paintPill(s);
  }

  /** What the row and the headings say about who is there already. */
  paintArrived(s: AppState) {
    for (const a of data.assets) {
      const arrived = isArrived(a, s);
      const row = this.rows.get(a.id)!;
      row.classList.toggle('future', !arrived);
      row.title = arrived ? 'On the surface' : `Arrives ${Math.floor(a.arrivalYear)}`;
    }
    this.placeHeadings(s);
  }

  paintSelection(selectedId: string | null, hoveredId: string | null) {
    for (const [id, row] of this.rows) {
      row.classList.toggle('selected', id === selectedId);
      row.classList.toggle('hover', id === hoveredId);
      row.setAttribute('aria-selected', String(id === selectedId));
    }
  }

  revealSelected(id: string) {
    this.rows.get(id)?.scrollIntoView({ block: 'nearest' });
  }

  paintNews() {
    for (const { id } of data.assets) $('.news-dot', this.rows.get(id)!).hidden = !this.tracker.assetsWithNews.has(id);
  }

  private buildRow(a: MoonAsset): HTMLElement {
    const row = this.addRow(a.id, 'dir-item', String(Math.floor(a.arrivalYear)));
    row.style.setProperty('--c', phaseColor(Math.min(...a.phases)));
    $('.dir-name', row).insertAdjacentHTML('beforeend', '<i class="news-dot" title="Mentioned in a new update" hidden></i>');
    row.addEventListener('pointerenter', () => this.store.set({ hoveredId: a.id }));
    row.addEventListener('pointerleave', () => {
      if (this.store.state.hoveredId === a.id) this.store.set({ hoveredId: null });
    });
    this.paintAssetRow(a, null);
    return row;
  }

  private buildPlaceRow(f: TerrainFeature): HTMLElement {
    const row = this.addRow(f.id, 'dir-item place', kindOf(f));
    row.hidden = true;
    return row;
  }

  /** @param side short text at the right */
  private addRow(id: string, className: string, side: string): HTMLElement {
    const row = el('div', className);
    row.id = `dir-row-${id}`;
    row.dataset.id = id;
    row.setAttribute('role', 'option');
    row.innerHTML = `<i class="dir-bar"></i>
      <span class="dir-name"><span data-name></span></span>
      <span class="dir-side">${esc(side)}</span>
      <span class="dir-meta" data-meta></span>`;
    // Keep the caret in the search box when a result is clicked.
    row.addEventListener('pointerdown', (e) => {
      if (document.activeElement === this.input) e.preventDefault();
    });
    this.rows.set(id, row);
    return row;
  }

  private paintAssetRow(a: MoonAsset, hit: SearchHit | null) {
    const changed = this.tracker.statusChangeLabel(a.id);
    const about = `${esc(a.contractors[0] ?? '')} · ${esc(statusOf(a.status).label)}${changed ? ` <em title="${esc(changed)}">changed</em>` : ''}`;
    this.paintRowText(a.id, a.shortName, about, hit);
  }

  /** @param about HTML of the second line, unless the search has a better one */
  private paintRowText(id: string, name: string, about: string, hit: SearchHit | null) {
    const row = this.rows.get(id)!;
    $('[data-name]', row).innerHTML = highlight(name, hit?.nameRanges ?? []);
    const found = hit?.context && excerpt(hit.context);
    $('[data-meta]', row).innerHTML = found ? highlight(found.text, found.ranges) : about;
  }

  private paintList(s: AppState) {
    const searching = s.search.trim() !== '';
    const hits = searchAssets(s.search);
    const places = searchPlaces(s.search);
    const hitById = new Map([...places, ...hits].map((h) => [h.id, h]));
    this.shown = searching
      ? hits.map((h) => assetById.get(h.id)!).filter((a) => matchesFacets(a, s))
      : sortAssets(data.assets.filter((a) => matchesFacets(a, s)), s.sort);
    this.options = this.shown.map((a) => a.id);
    // Of two equally good matches the place comes first: whoever types "shackleton" means the crater.
    const score = (id: string) => hitById.get(id)!.score;
    if (places.length) this.options = [...places.map((h) => h.id), ...this.options].sort((a, b) => score(b) - score(a));
    $('[data-count]', this.root).textContent = countLabel(this.options.length, searching, hasActiveFilters(s));

    const key = `${s.search.trim()}|${this.options.join()}`;
    if (key !== this.listKey) {
      this.listKey = key;
      for (const [id, row] of this.rows) row.hidden = !this.options.includes(id);
      for (const a of this.shown) this.paintAssetRow(a, hitById.get(a.id) ?? null);
      for (const f of data.terrain.features) this.paintRowText(f.id, f.name, esc(f.description), hitById.get(f.id) ?? null);
      // Re-appending moves the existing rows into their ranked place.
      for (const id of this.options) this.list.appendChild(this.rows.get(id)!);
      if (searching) this.list.scrollTop = 0;
      this.setActive(searching && this.options.length && document.activeElement === this.input ? 0 : -1);
      this.paintEmpty(s, hits.length - this.shown.length);
    }
    this.placeHeadings(s);
  }

  /** As long as the list is in order of arrival, two headings part what is there from what is still to come. */
  private placeHeadings(s: AppState) {
    const next = this.shown.findIndex((a) => !isArrived(a, s));
    const parted = next >= 0 && s.sort === 'arrival' && s.search.trim() === '';
    const place = (heading: HTMLElement, title: string, first: MoonAsset | undefined, n: number) => {
      heading.hidden = !parted || n === 0;
      if (heading.hidden || !first) return;
      const text = `${title} · ${n}`;
      if (heading.textContent !== text) heading.textContent = text;
      const row = this.rows.get(first.id)!;
      if (row.previousElementSibling !== heading) row.before(heading);
    };
    place(this.here, 'On the surface', this.shown[0], next);
    place(this.coming, 'Still to come', this.shown[next], this.shown.length - next);
  }

  /** The count goes first, because a long name is cut off. */
  private paintPill(s: AppState) {
    const isFiltered = hasActiveFilters(s);
    const query = s.search.trim();
    const names = [
      ...(s.category === 'all' ? [] : [categoryLabel(s.category)]),
      ...s.statuses.map((id) => statusOf(id).label),
      ...s.phases.map((id) => phaseLabel([id])),
      ...(query ? [query] : []),
    ];
    const count = query ? countLabel(this.options.length, true, true) : `${this.shown.length} of ${data.assets.length}`;
    const text = `${count} · ${names.join(', ')}`;
    $('[data-pill]', this.pill).textContent = isFiltered ? text : 'Search the base';
    const button = $('[data-act="search"]', this.pill);
    if (isFiltered) button.setAttribute('aria-label', `Search the base. ${text}`);
    else button.removeAttribute('aria-label');
    $('[data-act="clear-all"]', this.pill).hidden = !isFiltered;
  }

  private paintEmpty(s: AppState, hiddenByFilters: number) {
    const empty = $('[data-dir-empty]', this.root);
    const note = $('[data-hidden-matches]', this.root);
    const query = s.search.trim();
    empty.hidden = this.options.length > 0;
    note.hidden = true;
    if (this.options.length) {
      if (query && hiddenByFilters > 0) {
        note.hidden = false;
        note.innerHTML = `${hiddenByFilters} more ${hiddenByFilters === 1 ? 'match is' : 'matches are'} hidden by filters. <button class="link-btn" type="button" data-act="clear-facets">Show all</button>`;
      }
      return;
    }
    if (query && hiddenByFilters > 0) {
      empty.innerHTML = `<b>Hidden by filters</b><p>“${esc(query)}” matches ${hiddenByFilters}, but the current filters leave ${hiddenByFilters === 1 ? 'it' : 'them'} out.</p>
        <button class="btn" type="button" data-act="clear-facets">Clear filters</button>`;
    } else if (query) {
      const suggestion = suggestTerm(query);
      empty.innerHTML = `<b>Nothing matches “${esc(query)}”</b>
        <p>${suggestion ? `Did you mean <button class="link-btn" type="button" data-suggest="${esc(suggestion)}">${esc(suggestion)}</button>?` : 'Search covers assets and places, contractors, sites, phases and specs.'}</p>
        <button class="btn" type="button" data-act="clear-search">Clear search</button>`;
    } else {
      empty.innerHTML = `<b>No asset fits these filters</b><p>Try removing a status or a phase.</p>
        <button class="btn" type="button" data-act="clear-facets">Clear filters</button>`;
    }
  }

  private paintChips(s: AppState) {
    const count = (skip: 'category' | 'statuses' | 'phases', test: (a: MoonAsset) => boolean) =>
      data.assets.filter((a) => matchesFacets(a, s, skip) && isSearchMatch(a, s.search) && test(a)).length;
    const paint = (selector: string, state: (value: string) => { on: boolean; n: number }) => {
      this.root.querySelectorAll<HTMLElement>(`[${selector}]`).forEach((chip) => {
        const { on, n } = state(chip.getAttribute(selector)!);
        chip.classList.toggle('active', on);
        chip.classList.toggle('empty', n === 0 && !on);
        chip.setAttribute('aria-pressed', String(on));
        $('[data-n]', chip).textContent = String(n);
      });
    };
    paint('data-cat', (v) => ({ on: s.category === v, n: count('category', (a) => a.category === (v as CategoryId)) }));
    paint('data-status', (v) => ({
      on: s.statuses.includes(v as StatusId),
      n: count('statuses', (a) => a.status === v),
    }));
    paint('data-phase-filter', (v) => ({
      on: s.phases.includes(Number(v)),
      n: count('phases', (a) => a.phases.includes(Number(v))),
    }));
    const facets = s.statuses.length + s.phases.length;
    const badge = $('[data-filter-count]', this.root);
    badge.hidden = facets === 0;
    badge.textContent = String(facets);
  }

  // --- Keyboard -------------------------------------------------------------

  private onKey(e: KeyboardEvent) {
    const last = this.options.length - 1;
    if (e.key === 'ArrowDown') this.setActive(this.active >= last ? 0 : this.active + 1);
    else if (e.key === 'ArrowUp') this.setActive(this.active <= 0 ? last : this.active - 1);
    else if (e.key === 'Enter') {
      const id = this.options[Math.max(0, this.active)];
      if (id) this.onPick(id);
    } else return;
    e.preventDefault();
  }

  private setActive(index: number) {
    this.active = index;
    const id = this.options[index];
    for (const [rowId, row] of this.rows) row.classList.toggle('active', rowId === id);
    if (!id) {
      this.input.removeAttribute('aria-activedescendant');
      return;
    }
    const row = this.rows.get(id)!;
    this.input.setAttribute('aria-activedescendant', row.id);
    row.scrollIntoView({ block: 'nearest' });
  }
}

function groupHeading(): HTMLElement {
  const heading = el('div', 'dir-group');
  heading.setAttribute('role', 'presentation');
  heading.hidden = true;
  return heading;
}

function countLabel(n: number, searching: boolean, filtered: boolean): string {
  if (searching) return `${n} ${n === 1 ? 'match' : 'matches'}`;
  return filtered ? `${n} of ${data.assets.length} assets` : `${n} assets`;
}
