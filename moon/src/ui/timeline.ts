import { assetById, data, formatYear, phaseColor, phaseForYear, yearOfDate } from '../data';
import type { Phase, TimelineEntry } from '../data/types';
import { $, esc, icon } from './dom';
import { isShortLayout } from './viewport';

const { start: START, end: END } = data.timelineRange;
const SPAN = END - START;
/** Pointer distance (px) inside which a dragged value locks onto a stop, and where the pull ends. */
const MAGNET_CORE = 4;
const MAGNET_REACH = 11;
/** Movement (px) that turns a press on a stop into a scrub. */
const DRAG_SLOP = 4;
/** Horizontal tolerance (px) for hovering or tapping a stop. */
const HIT_RADIUS = 9;
const TIP_MS = 2800;
/** Least space (px) between two names above the track. */
const NAME_GAP = 10;
const QUARTER = 0.25;
const MONTH = 1 / 12;
/** Years between two dates that count as the same stop, and by which a step has to move on at least. */
const SAME_STOP = 0.02;
const STEP_MIN = 0.011;

const clampYear = (year: number) => Math.min(END, Math.max(START, year));
const percent = (year: number) => ((year - START) / SPAN) * 100;
const stops = allStops();

/** A mark on the track: a milestone, or the arrival of an asset that no milestone names. */
export interface Stop extends TimelineEntry {
  /** An asset that arrives at the same time as an unrelated milestone, as a sentence of its own. */
  also?: string;
  /** Made for an asset without a milestone. Its name on the track gives way to the others. */
  minor?: boolean;
}

/** Every milestone, and every arrival, so that stepping through them leaves nothing out. */
function allStops(): Stop[] {
  const all: Stop[] = data.timeline.map((m) => ({ ...m }));
  const named = new Set(data.timeline.map((m) => m.assetId));
  for (const a of data.assets) {
    if (named.has(a.id)) continue;
    const shared = all.find((m) => !m.assetId && Math.abs(m.year - a.arrivalYear) < SAME_STOP);
    if (shared) Object.assign(shared, { assetId: a.id, also: `Also arriving: ${a.shortName}.` });
    else all.push({ year: a.arrivalYear, label: a.shortName, detail: a.site, assetId: a.id, minor: true });
  }
  return all.sort((a, b) => a.year - b.year);
}

/** What the box above a mark says, in one piece. */
export const describe = (s: Stop) => [`${s.label}.`, s.detail, s.also].filter(Boolean).join(' ');

export interface TimelineEvents {
  /** The visitor moved the playhead by dragging, clicking the track or using the slider keys. */
  onSeek(year: number): void;
  onStop(stop: Stop): void;
}

/**
 * Pulls a dragged year toward the nearest stop. Within `core` it locks on; between `core` and
 * `reach` the pull fades out linearly, so the playhead never jumps and every year stays reachable.
 */
function magnetize(year: number, core: number, reach: number): number {
  let i = 0;
  for (let k = 1; k < stops.length; k++) {
    if (Math.abs(stops[k].year - year) < Math.abs(stops[i].year - year)) i = k;
  }
  const at = stops[i].year;
  const side = year < at ? -1 : 1;
  const neighbour = stops[i + side]?.year;
  // Between close neighbours the pull must end half way, or crossing over would skip.
  const limit = neighbour === undefined ? reach : Math.min(reach, Math.abs(neighbour - at) / 2);
  const inner = Math.min(core, limit * 0.4);
  const d = Math.abs(year - at);
  if (d <= inner) return at;
  if (d >= limit) return year;
  return at + side * limit * ((d - inner) / (limit - inner));
}

function trackMarkup(): string {
  const phases = data.phases
    .map((p) => {
      const place = `left:${percent(p.startYear)}%;width:${((p.endYear - p.startYear) / SPAN) * 100}%`;
      return `<button class="tl-phase-tab" type="button" data-phase="${p.id}" style="${place};--c:${p.color}">
        <b>${esc(p.name)}</b><span class="tl-phase-count" data-pcount></span><span class="tl-phase-title">${esc(p.title)}</span>
      </button>`;
    })
    .join('');
  const bands = data.phases
    .map((p) => `<i style="width:${((p.endYear - p.startYear) / SPAN) * 100}%;--c:${p.color}"></i>`)
    .join('');
  const ticks: string[] = [];
  for (let y = START; y < END; y++) {
    ticks.push(`<span style="left:${percent(y)}%">${y === END - 1 ? `${y}+` : y}</span>`);
  }
  const marks = stops
    .map((m, i) => {
      const asset = m.assetId ? assetById.get(m.assetId) : undefined;
      const color = asset ? phaseColor(Math.min(...asset.phases)) : 'var(--text-3)';
      return `<i class="tl-mark" data-mark="${i}" style="left:${percent(m.year)}%;--c:${color}"><span>${esc(m.label)}</span></i>`;
    })
    .join('');
  const now = yearOfDate(new Date());
  const nowTick = now >= START && now <= END ? `<i class="tl-now" style="left:${percent(now)}%"><span>Today</span></i>` : '';

  return `
    <div class="tl-phases">${phases}</div>
    <div class="tl-scrub" data-scrub>
      <div class="tl-rail">${bands}</div>
      <div class="tl-rail tl-fill" data-fill>${bands}</div>
      ${nowTick}
      <div class="tl-marks" aria-hidden="true">${marks}</div>
      <div class="tl-ticks" aria-hidden="true">${ticks.join('')}</div>
      <input class="tl-range" data-testid="timeline-slider" type="range" min="${START}" max="${END}" step="any" value="${START}" aria-label="Timeline year" />
      <div class="tl-thumb" data-thumb aria-hidden="true"><span class="tl-bubble" data-bubble></span></div>
      <div class="tl-tip" data-tip aria-hidden="true"></div>
    </div>`;
}

export function timelineMarkup(): string {
  return `
    <section class="timeline panel" aria-label="Moon Base build timeline">
      <div class="tl-transport">
        <button class="icon-btn plain" type="button" data-act="milestone-prev" aria-label="Previous stop on the timeline" title="Previous arrival or milestone (,)">${icon.stepBack}</button>
        <button class="play-btn" type="button" data-act="play" aria-label="Play timeline" title="Play or pause (Space)">${icon.play}</button>
        <button class="icon-btn plain" type="button" data-act="milestone-next" aria-label="Next stop on the timeline" title="Next arrival or milestone (.)">${icon.stepForward}</button>
      </div>
      <div class="tl-readout">
        <div class="tl-year"><b data-year></b><span data-quarter></span></div>
        <div class="tl-phase-name" data-phase-label></div>
      </div>
      <div class="tl-track">${trackMarkup()}</div>
      <div class="tl-modes">
        <div class="seg" role="group" aria-label="Build mode">
          <button type="button" data-mode="year" title="Show what has arrived by the selected year (B)">By year</button>
          <button type="button" data-mode="full" title="Show the full planned base (B)">Full base</button>
        </div>
        <div class="tl-options">
          <button class="tl-chip" type="button" data-act="speed" title="Playback speed"><span data-speed>1×</span></button>
          <button class="tl-chip" type="button" data-act="loop" aria-pressed="false" aria-label="Loop playback" title="Loop playback">${icon.loop}</button>
          <button class="tl-chip wide" type="button" data-act="holo" aria-pressed="false" title="Show assets that have not arrived yet (O)">Holograms</button>
        </div>
      </div>
    </section>`;
}

/** The scrubber: one pointer handler for the whole track, with the native slider behind it for the keyboard. */
export class Timeline {
  private scrub: HTMLElement;
  private range: HTMLInputElement;
  private thumb: HTMLElement;
  private bubble: HTMLElement;
  private fill: HTMLElement;
  private tip: HTMLElement;
  private marks: HTMLElement[];
  private tabs: HTMLElement[];
  private yearText: HTMLElement;
  private quarterText: HTMLElement;
  private phaseText: HTMLElement;
  /** The "Today" line, while today is on the timeline. */
  private today: HTMLElement | null;
  private width = 1;
  private year = START;
  private press: { id: number; x: number; mark: number | null; moved: boolean } | null = null;
  private tipTimer = 0;
  private tipIndex = -1;
  // Change-detection keys: playback calls paint() every frame.
  private label = '';
  private phaseId = -1;
  private passed = -1;

  constructor(
    private root: HTMLElement,
    private events: TimelineEvents,
  ) {
    this.scrub = $('[data-scrub]', root);
    this.range = $('.tl-range', root);
    this.thumb = $('[data-thumb]', root);
    this.bubble = $('[data-bubble]', root);
    this.fill = $('[data-fill]', root);
    this.tip = $('[data-tip]', root);
    this.yearText = $('[data-year]', root);
    this.quarterText = $('[data-quarter]', root);
    this.phaseText = $('[data-phase-label]', root);
    this.today = root.querySelector('.tl-now');
    this.marks = [...root.querySelectorAll<HTMLElement>('.tl-mark')];
    this.tabs = [...root.querySelectorAll<HTMLElement>('.tl-phase-tab')];

    this.scrub.addEventListener('pointerdown', (e) => this.onDown(e));
    this.scrub.addEventListener('pointermove', (e) => this.onMove(e));
    this.scrub.addEventListener('pointerup', (e) => this.onUp(e));
    this.scrub.addEventListener('pointercancel', () => this.endPress());
    // A finger also leaves when it is lifted, and what it tapped is to be read then.
    this.scrub.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && !this.press) this.hideTip();
    });
    this.range.addEventListener('keydown', (e) => this.onKey(e));
    // Assistive technology can change the slider without keys or pointers.
    this.range.addEventListener('input', () => this.events.onSeek(clampYear(Number(this.range.value))));
    new ResizeObserver(() => this.layout()).observe(this.scrub);
  }

  /** The stop at `dir` from a year, if any. */
  adjacent(dir: -1 | 1, year: number): Stop | undefined {
    if (dir > 0) return stops.find((m) => m.year > year + STEP_MIN);
    return stops.filter((m) => m.year < year - STEP_MIN).pop();
  }

  // --- Painting -------------------------------------------------------------

  /** Runs every frame while the year glides on: transforms and changed text only, no layout reads. */
  paint(year: number) {
    this.year = year;
    this.place();
    this.range.value = String(Math.round(year * 1000) / 1000);
    let passed = 0;
    while (passed < stops.length && stops[passed].year <= year + 1e-6) passed++;
    if (passed !== this.passed) {
      this.passed = passed;
      this.marks.forEach((mark, i) => mark.classList.toggle('passed', i < passed));
    }
    const label = formatYear(year, END);
    const phase = phaseForYear(Math.min(year, END - 0.01));
    if (label !== this.label || phase.id !== this.phaseId) this.paintLabel(label, phase);
  }

  private place() {
    const fraction = (this.year - START) / SPAN;
    this.thumb.style.transform = `translateX(${(fraction * this.width).toFixed(2)}px)`;
    this.fill.style.clipPath = `inset(0 ${(100 - fraction * 100).toFixed(3)}% 0 0)`;
  }

  private paintLabel(label: string, phase: Phase) {
    this.label = label;
    this.phaseId = phase.id;
    const [year, quarter = ''] = label.split(' · ');
    this.yearText.textContent = year;
    this.quarterText.textContent = quarter;
    this.bubble.textContent = label;
    this.phaseText.textContent = phase.name;
    this.range.setAttribute('aria-valuetext', `${label}, ${phase.name}`);
    for (const tab of this.tabs) tab.classList.toggle('active', Number(tab.dataset.phase) === phase.id);
  }

  /** "3/8 on site" counters; `arrived` tells whether an asset is on the surface right now. */
  paintCounts(arrived: (assetId: string) => boolean) {
    for (const tab of this.tabs) {
      const phase = data.phases.find((p) => p.id === Number(tab.dataset.phase))!;
      const all = data.assets.filter((a) => a.phases.includes(phase.id));
      const on = all.filter((a) => arrived(a.id)).length;
      $('[data-pcount]', tab).textContent = `${on}/${all.length}`;
      tab.title = `${phase.name}, ${phase.title}: ${on} of ${all.length} assets on site. ${phase.description}`;
    }
  }

  /** Measures the track and shows the names that fit without touching each other. */
  private layout() {
    this.width = this.scrub.clientWidth || 1;
    this.place();
    const names = this.marks.map((mark) => mark.firstElementChild as HTMLElement);
    const widths = names.map((n) => n.offsetWidth);
    // "Today" always keeps its place. Then the milestones go before the other arrivals and, among
    // themselves, the earlier ones before the later.
    const placed: { x: number; half: number }[] = [];
    if (this.today) placed.push({ x: this.today.offsetLeft, half: this.today.firstElementChild!.clientWidth / 2 });
    const place = (i: number) => {
      const x = (percent(stops[i].year) / 100) * this.width;
      const half = widths[i] / 2;
      const fits =
        x - half > -4 && x + half < this.width + 4 && placed.every((p) => Math.abs(x - p.x) > half + p.half + NAME_GAP);
      names[i].classList.toggle('fits', fits);
      if (fits) placed.push({ x, half });
    };
    stops.forEach((m, i) => !m.minor && place(i));
    stops.forEach((m, i) => m.minor && place(i));
  }

  // --- Box above a mark -----------------------------------------------------

  /** Shows the details of a stop above its mark; with `ms`, only for that long. */
  showTip(stop: Stop, ms = 0) {
    const i = stops.indexOf(stop);
    window.clearTimeout(this.tipTimer);
    if (ms) this.tipTimer = window.setTimeout(() => this.hideTip(), ms);
    if (i === this.tipIndex) return;
    this.tipIndex = i;
    const also = stop.also ? `<span>${esc(stop.also)}</span>` : '';
    this.tip.innerHTML = `<b>${esc(stop.label)}</b><span>${esc(stop.detail)}</span>${also}`;
    // Keep the whole box in sight, and let its arrow point at the mark. On a phone on its side a drawer covers the end.
    const drawer = isShortLayout() ? document.querySelector<HTMLElement>('.side-panel.open') : null;
    this.tip.style.maxWidth = drawer ? `min(320px, ${drawer.offsetLeft - 16}px)` : '';
    const half = this.tip.offsetWidth / 2;
    const x = (percent(stop.year) / 100) * this.width;
    const page = this.scrub.getBoundingClientRect();
    const min = 8 - page.left + half;
    const max = (drawer?.offsetLeft ?? window.innerWidth) - 8 - page.left - half;
    const centre = Math.min(max, Math.max(min, x));
    this.tip.style.left = `${centre}px`;
    this.tip.style.setProperty('--arrow', `${x - centre}px`);
    this.tip.classList.add('show');
    this.root.classList.add('has-tip');
    this.marks.forEach((mark, k) => mark.classList.toggle('hover', k === i));
  }

  /** Shows the box for as long as it takes to read it. */
  flashTip(stop: Stop) {
    // One that is up already may have to make room for a drawer that has just opened.
    this.hideTip();
    this.showTip(stop, TIP_MS);
  }

  hideTip() {
    window.clearTimeout(this.tipTimer);
    if (this.tipIndex < 0) return;
    this.tipIndex = -1;
    this.tip.classList.remove('show');
    this.root.classList.remove('has-tip');
    for (const mark of this.marks) mark.classList.remove('hover');
  }

  // --- Pointer --------------------------------------------------------------

  private xOf(e: PointerEvent): number {
    return e.clientX - this.scrub.getBoundingClientRect().left;
  }

  private yearAt(x: number, magnetic: boolean): number {
    const perPx = SPAN / this.width;
    const raw = clampYear(START + x * perPx);
    return magnetic ? magnetize(raw, MAGNET_CORE * perPx, MAGNET_REACH * perPx) : raw;
  }

  private markAt(x: number): number | null {
    let best: number | null = null;
    let bestD = HIT_RADIUS;
    stops.forEach((m, i) => {
      const d = Math.abs((percent(m.year) / 100) * this.width - x);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }

  private onDown(e: PointerEvent) {
    if (e.button !== 0 || this.press) return;
    this.scrub.setPointerCapture(e.pointerId);
    // For the arrow keys. After a finger the focus would only leave its ring and the year standing on the thumb.
    if (e.pointerType !== 'touch') this.range.focus({ preventScroll: true });
    e.preventDefault();
    const x = this.xOf(e);
    // Grabbing the thumb must not nudge it, and a press on a stop may still turn out to be a tap.
    const onThumb = Math.abs(((this.year - START) / SPAN) * this.width - x) < 12;
    this.press = { id: e.pointerId, x, mark: this.markAt(x), moved: false };
    this.root.classList.add('scrubbing');
    if (!onThumb && this.press.mark === null) this.events.onSeek(this.yearAt(x, true));
  }

  private onMove(e: PointerEvent) {
    const x = this.xOf(e);
    if (!this.press) {
      const mark = e.pointerType === 'mouse' ? this.markAt(x) : null;
      if (mark !== null) this.showTip(stops[mark]);
      else this.hideTip();
      return;
    }
    if (e.pointerId !== this.press.id) return;
    if (!this.press.moved && Math.abs(x - this.press.x) < DRAG_SLOP) return;
    this.press.moved = true;
    const year = this.yearAt(x, !e.altKey);
    const locked = stops.find((m) => Math.abs(m.year - year) < 1e-6);
    if (locked) this.showTip(locked);
    else this.hideTip();
    this.events.onSeek(year);
  }

  private onUp(e: PointerEvent) {
    const p = this.press;
    if (!p || e.pointerId !== p.id) return;
    this.endPress();
    if (!p.moved && p.mark !== null) {
      this.events.onStop(stops[p.mark]);
      if (e.pointerType !== 'mouse') this.flashTip(stops[p.mark]);
    } else if (this.tipIndex >= 0) {
      this.flashTip(stops[this.tipIndex]);
    }
  }

  private endPress() {
    this.press = null;
    this.root.classList.remove('scrubbing');
  }

  // --- Slider keys ----------------------------------------------------------

  private onKey(e: KeyboardEvent) {
    const step = e.shiftKey ? MONTH : QUARTER;
    const targets: Record<string, number> = {
      ArrowRight: this.nextStop(step, 1),
      ArrowUp: this.nextStop(step, 1),
      ArrowLeft: this.nextStop(step, -1),
      ArrowDown: this.nextStop(step, -1),
      PageUp: this.nextStop(1, 1),
      PageDown: this.nextStop(1, -1),
      Home: START,
      End: END,
    };
    const year = targets[e.key];
    if (year === undefined) return;
    e.preventDefault();
    this.events.onSeek(clampYear(year));
  }

  /** The next multiple of `step`, so keys land on whole quarters, months and years. */
  private nextStop(step: number, dir: -1 | 1): number {
    const at = (this.year - START) / step;
    const next = dir > 0 ? Math.floor(at + 1e-6) + 1 : Math.ceil(at - 1e-6) - 1;
    return START + next * step;
  }
}
