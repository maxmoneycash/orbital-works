import {
  categoryLabel,
  data,
  formatDate,
  phaseColor,
  phaseLabel,
  statusOf,
  updatesForAsset,
} from '../data';
import { kindOf } from '../data/places';
import type { MoonAsset, NewsUpdate, TerrainFeature } from '../data/types';
import { $, esc, hostOf, icon } from './dom';
import type { UpdateTracker } from './updates';

export function inspectorMarkup(): string {
  return `
    <aside class="side-panel panel inspector" data-panel="detail" id="panel-detail" role="dialog" aria-modal="false" aria-labelledby="detail-title">
      <div class="panel-head" data-sheet-handle>
        <i class="sheet-grip" aria-hidden="true"></i>
        <div class="panel-bar">
          <button class="icon-btn plain" type="button" data-nav="-1" aria-label="Previous asset" title="Previous asset ([)">${icon.prev}</button>
          <button class="icon-btn plain" type="button" data-nav="1" aria-label="Next asset" title="Next asset (])">${icon.next}</button>
          <span class="panel-count" data-position></span>
          <button class="icon-btn plain" type="button" data-act="focus" aria-label="Centre the view" title="Centre the view (F)">${icon.center}</button>
          <button class="icon-btn plain" type="button" data-act="close-detail" aria-label="Close details" title="Close (Esc)">${icon.close}</button>
        </div>
        <h2 class="panel-title" id="detail-title" tabindex="-1" data-title></h2>
        <p class="panel-sub" data-subtitle></p>
      </div>
      <div class="panel-scroll" data-detail tabindex="-1"></div>
    </aside>`;
}

/** The panel of an asset or a place. Content is rebuilt only for another one; scrubbing touches just the arrival state. */
export class Inspector {
  private host: HTMLElement;
  private shownId: string | null = null;

  constructor(
    private root: HTMLElement,
    private tracker: UpdateTracker,
    private hasLanding: (id: string) => boolean,
  ) {
    this.host = $('[data-detail]', root);
  }

  show(a: MoonAsset, arrived: boolean) {
    if (this.shownId !== a.id) {
      this.root.classList.remove('place');
      this.root.style.setProperty('--c', phaseColor(Math.min(...a.phases)));
      this.fill(a.id, a.name, `${categoryLabel(a.category)} · ${a.site}`, this.body(a));
    }
    this.paintArrival(a, arrived);
  }

  /** A crater, ridge or mountain. It has no neighbours to step to, and all that is said about it is in the data. */
  showPlace(place: TerrainFeature) {
    if (this.shownId === place.id) return;
    this.root.classList.add('place');
    const body = `<p class="lede">${esc(place.description)}</p><p class="fine-print">${esc(data.meta.disclaimer)}</p>`;
    this.fill(place.id, place.name, kindOf(place), body);
    this.setPosition(-1, 0);
  }

  get showsPlace(): boolean {
    return this.root.classList.contains('place');
  }

  private fill(id: string, title: string, subtitle: string, body: string) {
    this.shownId = id;
    $('[data-title]', this.root).textContent = title;
    $('[data-subtitle]', this.root).textContent = subtitle;
    this.host.innerHTML = body;
    this.host.scrollTop = 0;
  }

  setPosition(index: number, total: number) {
    $('[data-position]', this.root).textContent = index >= 0 ? `${index + 1} of ${total}` : '';
  }

  private paintArrival(a: MoonAsset, arrived: boolean) {
    const year = Math.floor(a.arrivalYear);
    $('[data-arrival]', this.host).textContent = arrived ? 'On the surface' : `Arrives ${year}`;
    const notice = $('[data-notice]', this.host);
    // The button that hides the notice lives inside it: keep focus in the panel.
    if (arrived && notice.contains(document.activeElement)) $('[data-title]', this.root).focus({ preventScroll: true });
    notice.hidden = arrived;
    $('[data-act="watch-landing"]', this.host).hidden = !arrived || !this.hasLanding(a.id);
    $('[data-notice-year]', notice).textContent = String(year);
  }

  private body(a: MoonAsset): string {
    const status = statusOf(a.status);
    const changed = this.tracker.statusChangeLabel(a.id);
    const sources = [...a.sources, ...data.meta.primarySources.filter((p) => !a.sources.some((s) => s.url === p.url))];
    const history = updatesForAsset(a.id);
    return `
      <div class="badges">
        <span class="badge" style="--c:var(--text-2)" data-arrival></span>
        <span class="badge" style="--c:${status.color}"><i class="dot"></i>${esc(status.label)}</span>
        <span class="badge" style="--c:${phaseColor(Math.min(...a.phases))}">${esc(phaseLabel(a.phases))}</span>
        ${changed ? `<span class="badge" style="--c:var(--warm)">${esc(changed)}</span>` : ''}
        <button class="text-btn" type="button" data-act="watch-landing">${icon.play}Watch it land</button>
      </div>
      <div class="notice" data-notice>
        <span>Not on the surface yet, so it is drawn as a hologram.</span>
        <button class="link-btn" type="button" data-act="show-asset-timeline">Go to <span data-notice-year></span></button>
      </div>
      <p class="lede">${esc(a.description)}</p>
      <dl class="facts">
        <div><dt>Contractors</dt><dd>${esc(a.contractors.join(' · '))}</dd></div>
        <div><dt>Target</dt><dd>${esc(a.targetTimeframe)}</dd></div>
        ${a.specs.map((s) => `<div><dt>${esc(s.label)}</dt><dd>${esc(s.value)}</dd></div>`).join('')}
      </dl>
      <section class="block">
        <h3>Latest status <time>${esc(formatDate(a.latestUpdate.date))}</time></h3>
        <p>${esc(a.latestUpdate.text)}</p>
      </section>
      ${history.length ? this.history(history) : ''}
      <section class="block">
        <h3>Official sources</h3>
        <ul class="sources">${sources
          .map(
            (s) =>
              `<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer"><span>${esc(s.label)}<small>${esc(hostOf(s.url))}</small></span>${icon.external}</a></li>`,
          )
          .join('')}</ul>
      </section>`;
  }

  private history(items: NewsUpdate[]): string {
    const isNew = (u: NewsUpdate) => this.tracker.returning && this.tracker.fresh.has(u.id);
    return `<section class="block">
      <h3>In the updates feed</h3>
      <ol class="history">${items
        .map(
          (u) => `<li>
            <time>${esc(formatDate(u.date))}</time>${isNew(u) ? '<span class="new-pill">New</span>' : ''}
            <b>${esc(u.title)}</b>
            <p>${esc(u.summary)}</p>
            <div class="link-row">
              <button class="link-btn" type="button" data-timeline-update="${esc(u.id)}">Show on timeline</button>
              <a href="${esc(u.source.url)}" target="_blank" rel="noopener noreferrer">${esc(u.source.label)}</a>
            </div>
          </li>`,
        )
        .join('')}</ol>
    </section>`;
  }
}
