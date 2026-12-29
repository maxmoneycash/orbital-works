import './drive.css';
import { loadSetting, saveSetting } from '../storage';
import { $, el, esc, icon, svg } from '../ui/dom';
import { isShortLayout } from '../ui/viewport';
import { formatRange, type DriveMap } from './driveMap';
import type { DriveCommand, TouchPads } from './input';
import { SPEED_LIMIT } from './physics';
import { siteFact, type Survey, type SurveySite } from './survey';

/** Compass tape scale (px per degree); it spans two turns so it never runs out. */
const TAPE = { scale: 2.6, from: -360, to: 720 };
const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** A phone has less room, and its card covers the tools. */
const CARD_SECONDS = { mouse: 8, touch: 5 };
/** The last card makes way for the summary a little sooner. */
const LAST_CARD_SECONDS = 4.5;
const HINT_SECONDS = 16;
const NOTICE_SECONDS = 6;
/** How far the marker's label reaches above the point it marks (px). */
const PIN_LABEL_RISE = 39;
/** Side of the route picture in the summary (px); .drive-route in drive.css has the same size. */
const PICTURE = 200;
/** Where the map opens as a sheet from the survey row. The same query as in drive.css. */
const SHEET = '(pointer: coarse), (max-width: 640px), (max-height: 500px)';
const MAP_KEY = 'drive-map';
const DEG = 180 / Math.PI;

const LAMP = svg('<path d="M10 6.5a5.5 5.5 0 0 0 0 11c2.2 0 3-1.6 3-5.5s-.8-5.5-3-5.5z"/><path d="M16.5 8.5 21 7.5M16.5 12H21M16.5 15.5l4.5 1"/>');
const RESET = svg('<path d="M4 12a8 8 0 1 0 2.6-5.9"/><path d="M4 4.5V9h4.5"/>');
const VIEW = svg('<rect x="3" y="7" width="12.5" height="10" rx="2.2"/><path d="m15.5 11 5.5-3v8l-5.5-3z"/>');
const AUTO = svg('<circle cx="5.5" cy="18.5" r="2"/><path d="M7.5 18.5H13a3.2 3.2 0 0 0 0-6.4h-2a3.2 3.2 0 0 1 0-6.4h8.5"/><path d="m16.6 2.8 2.9 2.9-2.9 2.9"/>');
const MAP = svg('<path d="m3.5 6 5.7-2 5.6 2 5.7-2v14l-5.7 2-5.6-2-5.7 2z"/><path d="M9.2 4v14M14.8 6v14"/>');

export interface DriveReadout {
  x: number;
  z: number;
  /** Compass heading (rad). */
  heading: number;
  /** m/s along the nose. */
  speed: number;
  pitch: number;
  lean: number;
  /** Boost is held, by the driver or by the auto-drive. */
  boost: boolean;
  auto: boolean;
  /** Bearing (rad) and distance (m) to the target site. */
  bearing: number;
  range: number;
  /** The target is far enough away to skip the ground in between. */
  canSkip: boolean;
  airTime: number;
  /** Where the target site is on screen, as shares of its width and height, or null when out of view. */
  pin: { x: number; y: number } | null;
}

export interface NoticeOptions {
  /** Second line, in smaller type. */
  aside?: string;
  /** Stays until `releaseNotice`. */
  hold?: boolean;
}

export const formatTime = (seconds: number) => {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const turn = (a: number) => ((a % 360) + 360) % 360;

/** The elements marked with `data-part` that change while driving. */
const PARTS = ['top', 'strip', 'tape', 'mark', 'skip', 'survey', 'sites', 'card', 'pin', 'bar', 'horizon', 'tools', 'hints', 'done'] as const;
type Part = (typeof PARTS)[number];

/** The instrument panel shown while driving. Every write to the page is gated on a visible change. */
export class DriveHud {
  /** Touch controls, or null with a mouse and keyboard. */
  readonly pads: TouchPads | null;
  private readonly root = el('div', 'drive-hud');
  private readonly text = new Map<string, string>();
  private readonly nodes: Record<Part, HTMLElement>;
  /** What the card shows: a logged site, or a line of advice, which never pushes a site away. */
  private message: 'none' | 'site' | 'note' = 'none';
  private cardTime = 0;
  /** Advice that came while a site was shown. It gets what is left of its time. */
  private waiting: { html: string; seconds: number } | null = null;
  private hintTime = 0;
  private summaryDue = false;
  private padHints = false;
  private readonly sheet = window.matchMedia(SHEET);
  private sheetOpen = false;
  private mapOn = loadSetting<boolean>(MAP_KEY, true);
  // Sizes in CSS px, taken when they change, so that a frame never asks for the layout.
  private width = 0;
  private height = 0;
  private stripHalf = 0;
  /** The site marker hides behind the instruments above this line. */
  private pinTop = 0;
  private pinHalf = 0;
  private pinText = '';
  private readonly cardBox = { left: 0, right: 0, bottom: 0 };
  /** The tools and the map, which stand at the right edge. */
  private beside: { left: number; top: number; bottom: number }[] = [];

  constructor(
    private readonly mount: HTMLElement,
    private readonly touch: boolean,
    private readonly map: DriveMap,
    private readonly command: (c: DriveCommand) => void,
  ) {
    this.root.innerHTML = markup(touch);
    const part = (name: string) => $(`[data-part="${name}"]`, this.root);
    this.nodes = Object.fromEntries(PARTS.map((name) => [name, part(name)])) as Record<Part, HTMLElement>;
    this.nodes.card.before(map.root);
    this.pads = touch
      ? { stick: part('stick'), pedals: part('pedals'), go: part('go'), brake: part('brake'), boost: part('boost') }
      : null;
    this.bind();
    this.sheet.addEventListener('change', () => this.paintMap());
    this.paintMap();
  }

  show(survey: Survey, best: number | null) {
    this.mount.append(this.root);
    this.nodes.done.hidden = true;
    this.summaryDue = false;
    this.waiting = null;
    this.closeCard();
    this.closeSheet();
    this.hintTime = HINT_SECONDS;
    this.nodes.hints.classList.remove('gone');
    this.paintSurvey(survey, best);
  }

  hide() {
    this.root.remove();
  }

  /** @param driving false until the driver has touched a control, which keeps the hints up */
  frame(dt: number, r: DriveReadout, survey: Survey, driving: boolean) {
    const heading = turn(r.heading * DEG);
    this.move('tape', `translateX(${(-(heading - TAPE.from) * TAPE.scale).toFixed(1)}px)`);
    this.write('heading', `${String(Math.round(heading) % 360).padStart(3, '0')}°`);
    this.write('point', POINTS[Math.round(heading / 45) % 8]);
    this.write('speed', String(Math.round(Math.abs(r.speed) * 3.6)));
    this.move('bar', `scaleX(${Math.min(1, Math.abs(r.speed) / SPEED_LIMIT.boost).toFixed(3)})`);
    this.nodes.bar.classList.toggle('boost', r.boost);
    const tilt = Math.acos(Math.min(1, Math.cos(r.pitch) * Math.cos(r.lean))) * DEG;
    this.write('tilt', `${Math.round(tilt)}°`);
    this.move('horizon', `rotate(${(-r.lean * DEG).toFixed(1)}deg) translateY(${Math.max(-14, Math.min(14, r.pitch * DEG * 0.45)).toFixed(1)}px)`);
    this.write('gear', gear(r));
    this.write('clock', formatTime(survey.elapsed));
    this.paintTarget(r, survey.target);
    this.map.frame(dt, survey, r);
    this.expire(dt, driving);
  }

  /** Card with one fact about the site that has just been logged. */
  announce(site: SurveySite, survey: Survey, best: number | null) {
    const { asset } = site;
    const { spec, text } = siteFact(asset);
    this.waiting = null;
    this.openCard(
      'site',
      `<div class="drive-card-head"><span>Site logged</span><span>${survey.logged} / ${survey.sites.length}</span></div>
      <strong>${esc(asset.name)}</strong><p>${esc(text)}</p>${spec ? `<small>${esc(spec)}</small>` : ''}`,
      this.touch ? CARD_SECONDS.touch : CARD_SECONDS.mouse,
    );
    this.closeSheet();
    this.paintSurvey(survey, best);
  }

  /** A line of advice where the site cards appear. It waits while one of them is up. */
  notice(text: string, { aside, hold = false }: NoticeOptions = {}) {
    const html = `<p>${esc(text)}</p>${aside ? `<small>${esc(aside)}</small>` : ''}`;
    const seconds = hold ? Infinity : NOTICE_SECONDS;
    if (this.message === 'site') this.waiting = { html, seconds };
    else this.openCard('note', html, seconds);
  }

  /** Lets go of a notice that was to stay: it goes after so many seconds. */
  releaseNotice(seconds: number) {
    if (this.waiting?.seconds === Infinity) this.waiting.seconds = seconds;
    if (this.cardTime === Infinity) this.cardTime = seconds;
  }

  get showsSite() {
    return this.message === 'site';
  }

  /** Puts the card away; what waited behind it comes next. */
  closeCard() {
    this.nodes.card.hidden = true;
    this.message = 'none';
    this.cardTime = 0;
    const { waiting } = this;
    this.waiting = null;
    if (this.summaryDue) this.openSummary();
    else if (waiting) this.openCard('note', waiting.html, waiting.seconds);
  }

  /** Closes the innermost thing that is open, or brings a result that is still waiting forward. False when there is neither. */
  stepBack(): boolean {
    if (this.summaryDue) {
      this.closeCard();
      return true;
    }
    return this.dismissSummary() || this.closeSheet();
  }

  dismissSummary(): boolean {
    const { done } = this.nodes;
    if (done.hidden) return false;
    done.hidden = true;
    return true;
  }

  /** Lists the gamepad's buttons instead of the keys, or the other way round. */
  setDevice(pad: boolean) {
    if (pad === this.padHints) return;
    this.padHints = pad;
    const { hints } = this.nodes;
    hints.innerHTML = hintRows(pad ? PAD_HINTS : KEY_HINTS);
    hints.hidden = this.pads !== null && !pad;
    hints.classList.remove('gone');
    this.hintTime = HINT_SECONDS;
  }

  /** Fills in the summary, which appears when the card of the last site has been read. @param best null: no time counts yet */
  finish(survey: Survey, best: number | null, record: boolean) {
    const row = (label: string, value: string) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
    $('[data-part="summary"]', this.nodes.done).innerHTML =
      row(survey.assisted ? 'Time with auto-drive' : 'Time', formatTime(survey.elapsed)) +
      (best === null ? '' : row(record ? 'New best' : 'Best', formatTime(best))) +
      row('Distance', `${(survey.distance / 1000).toFixed(1)} km`) +
      row('Top speed', `${Math.round(survey.topSpeed * 3.6)} km/h`) +
      row('Longest jump', `${survey.longestJump.toFixed(1)} s`);
    $('[data-part="count"]', this.nodes.done).textContent =
      survey.sites.length === 1 ? 'The only site is logged' : `All ${survey.sites.length} sites logged`;
    this.map.paint($<HTMLCanvasElement>('.drive-route', this.nodes.done).getContext('2d')!, PICTURE, survey, null);
    this.summaryDue = true;
    this.cardTime = LAST_CARD_SECONDS;
    this.paintSurvey(survey, best);
  }

  setView(label: string) {
    this.write('view', label);
  }

  setLights(on: boolean) {
    this.press('lights', on);
  }

  setAuto(on: boolean) {
    this.press('auto', on);
  }

  toggleHints() {
    this.nodes.hints.classList.toggle('gone');
    this.hintTime = Infinity;
  }

  /** Shows or hides the map. Beside the survey box it is remembered; as a sheet it only stays for a look. */
  toggleMap() {
    if (this.sheet.matches) this.sheetOpen = !this.sheetOpen;
    else saveSetting(MAP_KEY, (this.mapOn = !this.mapOn));
    // Only a phone on its side has room for both.
    if (this.sheetOpen && this.showsSite && !this.summaryDue && !isShortLayout()) this.closeCard();
    this.paintMap();
  }

  /** Returns true when the map was open as a sheet. */
  closeSheet(): boolean {
    if (!this.sheetOpen) return false;
    this.sheetOpen = false;
    this.paintMap();
    return true;
  }

  // ---------------------------------------------------------------------------
  // Input

  private bind() {
    const run = (button: HTMLElement) => this.command(button.dataset.drive as DriveCommand);
    this.root.addEventListener('click', (e) => {
      const button = (e.target as HTMLElement).closest<HTMLElement>('button[data-drive]');
      if (!button) return;
      // Leave the keyboard to the rover: a focused button would swallow the handbrake key.
      if (e.detail > 0) button.blur();
      run(button);
    });
    // Browsers send no click for a second finger, and the first one is busy on a pedal.
    this.root.addEventListener('touchend', (e) => {
      // A browser that no longer lets go of the touch sends the click after all.
      if (!e.cancelable) return;
      const touch = e.changedTouches[0];
      const pressed = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-drive], .drive-card');
      if (!pressed?.contains(document.elementFromPoint(touch.clientX, touch.clientY))) return;
      e.preventDefault();
      if (pressed === this.nodes.card) this.closeCard();
      else if (!pressed.disabled) run(pressed);
    });
    // The scene around the map is outside of `root`, which lets presses through to it.
    window.addEventListener('pointerdown', (e) => {
      if (this.sheetOpen && !this.root.contains(e.target as Node)) this.closeSheet();
    }, { capture: true });
    const { top, strip, tools } = this.nodes;
    const sizes = new ResizeObserver(() => {
      this.width = this.root.clientWidth;
      this.height = this.root.clientHeight;
      this.stripHalf = strip.clientWidth / 2 - 6;
      this.pinTop = top.offsetTop + top.offsetHeight + PIN_LABEL_RISE;
      this.beside = [tools, this.map.root].map((node) => ({
        left: node.offsetLeft,
        top: node.offsetTop,
        bottom: node.offsetTop + node.offsetHeight,
      }));
      this.measureCard();
    });
    for (const node of [this.root, top, strip, tools, this.map.root]) sizes.observe(node);
  }

  // ---------------------------------------------------------------------------
  // Painting

  private paintSurvey(survey: Survey, best: number | null) {
    this.write('logged', `${survey.logged}/${survey.sites.length}`);
    this.write('best', best === null ? 'No best time yet' : `Best ${formatTime(best)}`);
    this.nodes.sites.innerHTML = survey.sites.map((s) => `<i class="${s.logged ? 'on' : ''}"></i>`).join('');
    for (const action of ['next', 'auto']) this.tool(action).disabled = survey.complete;
  }

  private paintMap() {
    const open = this.sheet.matches ? this.sheetOpen : this.mapOn;
    this.map.root.hidden = !open;
    this.nodes.survey.setAttribute('aria-expanded', String(open));
  }

  private paintTarget(r: DriveReadout, target: SurveySite | null) {
    const { mark, pin, skip } = this.nodes;
    mark.classList.toggle('off', !target);
    this.write('target', target ? target.asset.shortName : 'All sites logged');
    this.write('range', target ? formatRange(r.range) : '');
    skip.hidden = !target || !r.canSkip;
    if (target) {
      const offset = (turn((r.bearing - r.heading) * DEG + 180) - 180) * TAPE.scale;
      const half = this.stripHalf;
      const edge = Math.abs(offset) <= half ? '' : offset < 0 ? 'left' : 'right';
      if (mark.dataset.edge !== edge) mark.dataset.edge = edge;
      this.move('mark', `translateX(${Math.max(-half, Math.min(half, offset)).toFixed(1)}px)`);
    }
    pin.classList.toggle('off', !target || !r.pin || !this.paintPin(target, r.pin, r.range));
  }

  /** Moves the marker to its site. Returns false where the instruments or the card are in the way. */
  private paintPin(target: SurveySite, at: { x: number; y: number }, range: number): boolean {
    const x = at.x * this.width;
    const y = at.y * this.height;
    const text = `${target.asset.shortName} · ${formatRange(range)}`;
    // Digits are all equally wide, so the label only has to be measured when its length changes.
    if (this.write('pinName', text) && text.length !== this.pinText.length) {
      this.pinHalf = (this.nodes.pin.firstElementChild as HTMLElement).offsetWidth / 2 + 8;
    }
    this.pinText = text;
    let edge = this.width;
    for (const box of this.beside) if (y > box.top && y < box.bottom + PIN_LABEL_RISE) edge = Math.min(edge, box.left);
    // The label stays in the open while its arrow follows the site to the edge.
    const middle = Math.max(this.pinHalf, Math.min(edge - this.pinHalf, x));
    this.move('pinLabel', `translateX(calc(-50% + ${(middle - x).toFixed(1)}px))`);
    this.move('pin', `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`);
    const { left, right, bottom } = this.cardBox;
    const behindCard =
      this.message !== 'none' && y < bottom + PIN_LABEL_RISE && middle + this.pinHalf > left && middle - this.pinHalf < right;
    return y >= this.pinTop && x < edge && !behindCard;
  }

  private openCard(kind: 'site' | 'note', html: string, seconds: number) {
    const { card } = this.nodes;
    card.innerHTML = html;
    card.classList.toggle('note', kind === 'note');
    card.hidden = false;
    this.message = kind;
    this.cardTime = seconds;
    this.measureCard();
  }

  private measureCard() {
    if (this.message === 'none') return;
    const { card } = this.nodes;
    // Keep the site name and count above the thumbs. Restore the full fact
    // when there's room again, without measuring during the driving loop.
    card.classList.remove('brief');
    if (this.pads && this.message === 'site') {
      const limit = Math.min(this.pads.stick.offsetTop, this.pads.pedals.offsetTop) - 8;
      if (card.offsetTop + card.offsetHeight > limit) card.classList.add('brief');
    }
    const { left, right } = card.getBoundingClientRect();
    this.cardBox.left = left;
    this.cardBox.right = right;
    // Not from the rectangle, which moves while the card slides in.
    this.cardBox.bottom = card.offsetTop + card.offsetHeight;
  }

  private openSummary() {
    const { done } = this.nodes;
    this.summaryDue = false;
    done.hidden = false;
    // The box and not a button in it: Space stays the handbrake, and Tab goes to the first button.
    done.focus({ preventScroll: true });
  }

  private expire(dt: number, driving: boolean) {
    const { waiting } = this;
    if (waiting && (waiting.seconds -= dt) <= 0) this.waiting = null;
    if (this.cardTime > 0) {
      this.cardTime -= dt;
      if (this.cardTime <= 0) this.closeCard();
    }
    if (this.hintTime > 0 && driving) {
      this.hintTime -= dt;
      if (this.hintTime <= 0) this.nodes.hints.classList.add('gone');
    }
  }

  private tool(action: string) {
    return $<HTMLButtonElement>(`[data-drive="${action}"]`, this.nodes.tools);
  }

  private press(action: string, on: boolean) {
    this.tool(action).setAttribute('aria-pressed', String(on));
  }

  /** Returns true when the text on the page changed. */
  private write(key: string, value: string): boolean {
    if (this.text.get(key) === value) return false;
    this.text.set(key, value);
    $(`[data-text="${key}"]`, this.root).textContent = value;
    return true;
  }

  private move(node: 'tape' | 'mark' | 'pin' | 'pinLabel' | 'horizon' | 'bar', transform: string) {
    const key = `move:${node}`;
    if (this.text.get(key) === transform) return;
    this.text.set(key, transform);
    const part = node === 'pinLabel' ? (this.nodes.pin.firstElementChild as HTMLElement) : this.nodes[node];
    part.style.transform = transform;
  }
}

/** The small line under the speed. */
function gear({ auto, airTime, speed, boost }: DriveReadout): string {
  if (auto) return 'Auto';
  if (airTime > 0.35) return `Air ${airTime.toFixed(1)} s`;
  if (speed < -0.2) return 'Reverse';
  return boost ? 'Boost' : 'km/h';
}

function tape(): string {
  const { scale, from, to } = TAPE;
  let marks = '';
  for (let a = from; a <= to; a += 15) {
    const major = a % 45 === 0;
    const x = ((a - from) * scale).toFixed(1);
    marks += major
      ? `<b style="left:${x}px">${POINTS[turn(a) / 45]}</b>`
      : `<i style="left:${x}px"></i>`;
  }
  return marks;
}

const button = (action: DriveCommand, label: string, key: string, body: string, extra = '') =>
  `<button class="icon-btn" type="button" data-drive="${action}" aria-label="${label}" title="${label} (${key})" ${extra}>${body}</button>`;

const KEY_HINTS: [string, string][] = [
  ['W A S D', 'Drive'],
  ['Shift', 'Boost'],
  ['Space', 'Handbrake'],
  ['T', 'Auto-drive'],
  ['N', 'Next site'],
  ['M', 'Map'],
  ['C', 'Camera'],
  ['P', 'Photo'],
  ['L', 'Lights'],
  ['R', 'Reset'],
  ['H', 'Hide'],
];

/** Names as on an Xbox pad; the browser's standard layout has the same buttons in the same places. */
const PAD_HINTS: [string, string][] = [
  ['RT', 'Drive'],
  ['LT', 'Brake, reverse'],
  ['A', 'Boost'],
  ['B', 'Handbrake'],
  ['LB', 'Auto-drive'],
  ['RB', 'Next site'],
  ['Y', 'Camera'],
  ['X', 'Reset'],
  ['Start', 'Leave'],
];

const hintRows = (hints: [string, string][]) => hints.map(([key, label]) => `<span><kbd>${key}</kbd>${label}</span>`).join('');

function markup(touch: boolean): string {
  return `
    <div class="drive-pin off" data-part="pin" aria-hidden="true"><span data-text="pinName"></span></div>
    <div class="drive-top" data-part="top">
      ${button('exit', 'Leave the rover', 'Esc', `${icon.close}<span class="drive-wide">Leave</span>`)}
      <div class="drive-compass panel float" role="group" aria-label="Compass">
        <div class="drive-strip" data-part="strip">
          <div class="drive-window" aria-hidden="true"><div class="drive-tape" data-part="tape">${tape()}</div></div>
          <span class="drive-mark" data-part="mark" aria-hidden="true"></span>
          <span class="drive-lubber" aria-hidden="true"></span>
        </div>
        <div class="drive-goal">
          <span data-text="target"></span><span data-text="range"></span>
          <button type="button" data-part="skip" data-drive="skip" title="Goes there at once and adds the time of the drive" hidden>Skip ahead</button>
        </div>
      </div>
      <button class="drive-survey panel float" type="button" data-part="survey" data-drive="map" title="Map of the survey (M)">
        <span class="drive-row"><span class="drive-label">Site survey</span><strong data-text="logged"></strong>${MAP}</span>
        <span class="drive-sites" data-part="sites" aria-hidden="true"></span>
        <span class="drive-row"><span data-text="clock"></span><span class="drive-label" data-text="best"></span></span>
      </button>
    </div>
    <div class="drive-card panel float" data-part="card" role="status" hidden></div>
    <div class="drive-tools" data-part="tools">
      ${button('view', 'Change camera', 'C', `${VIEW}<span class="drive-wide" data-text="view"></span>`)}
      ${button('lights', 'Headlights', 'L', LAMP, 'aria-pressed="true"')}
      ${button('next', 'Next site', 'N', icon.target)}
      ${button('auto', 'Auto-drive to the next site', 'T', AUTO, 'aria-pressed="false"')}
      ${button('photo', 'Take a photo', 'P', icon.camera)}
      ${button('reset', 'Put the rover back on its wheels', 'R', RESET)}
    </div>
    <div class="drive-dash panel float">
      <div class="drive-cell"><span class="drive-label">Heading</span><strong data-text="heading"></strong><span data-text="point"></span></div>
      <div class="drive-speed"><strong data-text="speed"></strong><span data-text="gear"></span><i class="drive-bar"><b data-part="bar"></b></i></div>
      <div class="drive-cell"><span class="drive-label">Tilt</span><strong data-text="tilt"></strong>
        <span class="drive-horizon" aria-hidden="true"><i data-part="horizon"></i></span></div>
    </div>
    <div class="drive-hints panel float" data-part="hints" ${touch ? 'hidden' : ''}>
      ${hintRows(KEY_HINTS)}
    </div>
    ${touch ? pads() : ''}
    <div class="drive-done panel" data-part="done" role="dialog" aria-labelledby="drive-done-title" tabindex="-1" hidden>
      <canvas class="drive-route" role="img" aria-label="Map of the route driven"></canvas>
      <div>
        <span class="drive-label">Site survey complete</span>
        <h2 id="drive-done-title" data-part="count"></h2>
        <dl data-part="summary"></dl>
      </div>
      <div class="drive-done-actions">
        <button class="btn primary" type="button" data-drive="dismiss">Keep driving <kbd class="hide-touch">Enter</kbd></button>
        <button class="btn" type="button" data-drive="restart">Drive again</button>
        <button class="btn" type="button" data-drive="exit">Back to map</button>
      </div>
    </div>`;
}

function pads(): string {
  return `
    <div class="drive-stick" data-part="stick" role="presentation"><i></i></div>
    <div class="drive-pedals" data-part="pedals">
      <button type="button" class="drive-pedal small" data-part="boost" aria-label="Boost">Boost</button>
      <button type="button" class="drive-pedal" data-part="brake" aria-label="Brake and reverse">Brake</button>
      <button type="button" class="drive-pedal go" data-part="go" aria-label="Accelerate">Go</button>
    </div>`;
}
