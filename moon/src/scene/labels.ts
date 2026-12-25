import * as THREE from 'three';

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface LabelOptions {
  /** A name that does not fit shrinks to a small dot at the anchor (class 'compact') instead of vanishing. */
  dot?: boolean;
}

/** The name or the dot of a label. It goes at once, but comes only after it has been wanted for a while. */
interface Part {
  on: boolean;
  /** Since when it has been wanted without a break (ms). */
  since: number;
}

interface Label {
  id: string;
  el: HTMLElement;
  anchor: (out: THREE.Vector3) => THREE.Vector3 | null;
  priority: () => number;
  dot: boolean;
  /** Cached size of the full name; 0 = measure again before the next use. */
  w: number;
  h: number;
  /** This frame's anchor on screen, and the box its name takes up. */
  x: number;
  y: number;
  box: Box;
  /** How fast the anchor has just been moving over the screen (px/s). */
  speed: number;
  /** Standing in the crowd: the last priority below ALWAYS, negative until there is one. */
  rank: number;
  /** Selected, hovered or measuring: gives way to panels only. */
  raised: boolean;
  /** Has earned a place of its own, whether or not a raised name lies over it just now. */
  settled: boolean;
  /** When something else took that place (ms). */
  ousted: number;
  name: Part;
  pin: Part;
  /** Last state and position written to the DOM. */
  look: number;
  drawnX: number;
  drawnY: number;
}

/** Gap kept between two labels, and the length of the leader line below each one. */
const GAP = 4;
const LEADER = 10;
/** Priorities from here on (selected, hovered, measuring) put a name on top of the crowd. */
const ALWAYS = 100;
/** Rank bonus of a name that has its place, so two rivals do not take turns while orbiting. */
const STICKY = 5;
/** Extra room (px) a name needs to open; once open it stays until something really touches it. */
const ROOM = 3;
/**
 * A name that cannot shrink to a dot comes and goes as a whole. While it moves it also needs room for the way (s)
 * ahead of it, up to a limit (px), so it does not open only to leave again.
 */
const AHEAD = 1.5;
const AHEAD_MAX = 120;
/** Highest speed (px/s) reckoned with, and how long (s) a peak lingers: the view does not advance on every frame. */
const TOP_SPEED = 1000;
const SPEED_FADE = 0.12;
/**
 * How long (ms) a name must have had its place before it opens, at most how fast (px/s) it may move meanwhile, and
 * the shorter wait of raised names and dots. So nothing flashes by during a flight or under a passing mouse.
 */
const OPEN_AFTER = 250;
const APPEAR_AFTER = 70;
const OPEN_SPEED = 200;
/** How long (ms) a name that had to go leaves its place alone, so it does not blink where two names just touch. */
const REST = 1000;
/** How far (px) the centre of a dot may lie under the edge of a name or panel, to stay and to appear. */
const DOT_KEEPS = 6;
const DOT_NEEDS = 4;
/** Size of a dot, and the room (px) the names of craters and mountains leave around it. */
const DOT_RADIUS = 6.5;
const DOT_ROOM = 9;

/** Bits of `Label.look`. */
const NAME = 1;
const DOT = 2;
const GUEST = 4;

const touches = (a: Box, b: Box, room: number) =>
  a.x0 < b.x1 + room && a.x1 > b.x0 - room && a.y0 < b.y1 + room && a.y1 > b.y0 - room;

function touchesAny(box: Box, others: readonly Box[], room: number): boolean {
  for (const other of others) if (touches(box, other, room)) return true;
  return false;
}

/** Distance (px) from a point to a name, 0 on it. */
const distanceToName = (l: Label, x: number, y: number) =>
  Math.hypot(Math.max(0, Math.abs(x - l.x) - l.w / 2), Math.max(0, Math.abs(y - (l.y - LEADER - l.h / 2)) - l.h / 2));

/** Whether a point lies more than `depth` px inside a name, not counting its leader line. */
const covers = (l: Label, x: number, y: number, depth: number) =>
  x > l.box.x0 + GAP + depth && x < l.box.x1 - GAP - depth && y > l.box.y0 + depth && y < l.y - LEADER - depth;

/** Shown on top of the crowd without a place of its own: it leaves as soon as nobody points at it any more. */
const isGuest = (l: Label) => l.name.on && l.raised && !l.settled;

function show(part: Part, wanted: boolean, after: number, now: number) {
  if (!wanted) {
    part.on = false;
    part.since = now;
  } else if (now - part.since >= after) {
    part.on = true;
  }
}

const byStanding = (a: Label, b: Label) => b.rank + (b.settled ? STICKY : 0) - a.rank - (a.settled ? STICKY : 0);

/**
 * DOM labels projected from 3D anchors. The free screen is first shared out among the names by rank alone;
 * selected and hovered names then go on top. Pointing at things therefore never rearranges the map: what a
 * raised name pushed aside comes back when it leaves. A name without a place shows as a dot, or not at all.
 */
export class LabelLayer {
  readonly root: HTMLElement;
  enabled = true;
  private labels: Label[] = [];
  private inView: Label[] = [];
  private panels: Box[] = [];
  /** Places taken by names, and by names on top of the crowd. */
  private places: Box[] = [];
  private lifted: Box[] = [];
  private spot: Box = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private point = new THREE.Vector3();
  private lastUpdate = 0;
  /** Size of the layer, and where its corner lies in the window. */
  private width = 0;
  private height = 0;
  private corner = { left: 0, top: 0 };

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'label-layer';
    // The directory offers the same assets to the keyboard and to screen readers.
    this.root.setAttribute('aria-hidden', 'true');
    container.appendChild(this.root);
  }

  /** Adds a label. While its anchor is null it is not there at all; with a negative priority its name gets no place. */
  add(
    id: string,
    el: HTMLElement,
    anchor: Label['anchor'],
    priority: Label['priority'] = () => 0,
    { dot = false }: LabelOptions = {},
  ) {
    this.root.appendChild(el);
    this.labels.push({
      id,
      el,
      anchor,
      priority,
      dot,
      w: 0,
      h: 0,
      x: 0,
      y: 0,
      box: { x0: 0, y0: 0, x1: 0, y1: 0 },
      speed: 0,
      rank: -1,
      raised: false,
      settled: false,
      ousted: -Infinity,
      name: { on: false, since: 0 },
      pin: { on: false, since: 0 },
      look: 0,
      drawnX: NaN,
      drawnY: NaN,
    });
  }

  /** Forget cached sizes. Pass an id when only one label's text changed. */
  remeasure(id?: string) {
    for (const l of this.labels) if (!id || l.id === id) l.w = 0;
  }

  /** Screen areas (canvas pixels) covered by panels: labels keep out of them. */
  setObstacles(boxes: Box[]) {
    this.panels = boxes;
  }

  /**
   * The label the pointer is meant for, since the margins around them overlap: the one whose name or anchor, with or
   * without a dot, is nearest.
   */
  closest(e: MouseEvent): string | null {
    const x = e.clientX - this.corner.left;
    const y = e.clientY - this.corner.top;
    let id: string | null = null;
    let least = Infinity;
    for (const l of this.inView) {
      if (!l.name.on && !l.pin.on) continue;
      const toAnchor = Math.hypot(x - l.x, y - l.y) - DOT_RADIUS;
      const distance = l.name.on ? Math.min(toAnchor, distanceToName(l, x, y)) : toAnchor;
      if (distance >= least) continue;
      least = distance;
      id = l.id;
    }
    return id;
  }

  /** Places and paints every label. Once per frame, after the camera has moved. */
  update(camera: THREE.Camera, width: number, height: number) {
    this.root.classList.toggle('hidden', !this.enabled);
    if (!this.enabled) return;
    if (width !== this.width || height !== this.height) {
      this.width = width;
      this.height = height;
      this.corner = this.root.getBoundingClientRect();
    }
    const { inView } = this;
    const now = performance.now();
    const seconds = Math.max(1, now - this.lastUpdate) / 1000;
    this.lastUpdate = now;
    inView.length = 0;
    for (const l of this.labels) {
      if (this.project(l, camera, seconds)) {
        inView.push(l);
      } else {
        l.settled = false;
        show(l.name, false, 0, now);
        show(l.pin, false, 0, now);
      }
    }
    inView.sort(byStanding);
    this.settle(now);
    this.showNames(now);
    this.showDots(now);
    for (const l of inView) this.place(l);
    for (const l of this.labels) this.paint(l);
  }

  /** Works out where the label is on screen, or returns false when its anchor is hidden or outside. */
  private project(l: Label, camera: THREE.Camera, seconds: number): boolean {
    const p = l.anchor(this.point);
    if (!p) return false;
    p.project(camera);
    if (p.z > 1 || p.z < -1 || Math.abs(p.x) > 1.1 || Math.abs(p.y) > 1.1) return false;
    if (!l.w) {
      l.w = l.el.offsetWidth || 120;
      l.h = l.el.offsetHeight || 24;
    }
    const x = (p.x * 0.5 + 0.5) * this.width;
    const y = (-p.y * 0.5 + 0.5) * this.height;
    const speed = Math.min(TOP_SPEED, Math.hypot(x - l.x, y - l.y) / seconds);
    l.speed = Math.max(speed, l.speed * Math.exp(-seconds / SPEED_FADE));
    l.x = x;
    l.y = y;
    l.box.x0 = l.x - l.w / 2 - GAP;
    l.box.x1 = l.x + l.w / 2 + GAP;
    l.box.y0 = l.y - l.h - LEADER;
    l.box.y1 = l.y + 2;
    const priority = l.priority();
    l.raised = priority >= ALWAYS;
    if (!l.raised) l.rank = priority;
    return true;
  }

  /** Shares the free screen out among the names in order of standing, as if nothing were hovered or selected. */
  private settle(now: number) {
    const { places } = this;
    places.length = 0;
    for (const l of this.inView) {
      const { settled } = l;
      const room = settled ? 0 : l.dot ? ROOM : ROOM + Math.min(AHEAD_MAX, l.speed * AHEAD);
      l.settled =
        l.rank >= 0 &&
        (settled || now - l.ousted >= REST) &&
        this.isInside(l.box, room) &&
        !touchesAny(l.box, this.panels, room) &&
        !touchesAny(l.box, places, room) &&
        ((settled && l.dot) || !this.buriesDot(l, room));
      if (l.settled) places.push(l.box);
      else if (settled) l.ousted = now;
    }
  }

  private isInside(box: Box, room: number): boolean {
    return box.x0 >= room && box.x1 <= this.width - room && box.y0 >= room && box.y1 <= this.height - room;
  }

  /** Decides which names show: raised ones almost at once, the others in their place unless a raised one is on top. */
  private showNames(now: number) {
    const { inView, lifted } = this;
    lifted.length = 0;
    for (const l of inView) {
      if (!l.raised) continue;
      show(l.name, !touchesAny(l.box, this.panels, 0), APPEAR_AFTER, now);
      if (l.name.on) lifted.push(l.box);
    }
    for (const l of inView) {
      if (l.raised) continue;
      const { on } = l.name;
      const clear = l.settled && !touchesAny(l.box, lifted, on ? 0 : ROOM);
      show(l.name, clear && (on || l.speed < OPEN_SPEED), OPEN_AFTER, now);
    }
  }

  /** Marks the assets without a name, except where a panel or a name lies on top. */
  private showDots(now: number) {
    for (const l of this.inView) {
      // It stays under a name that is only visiting, so the pointer that opened the name keeps its hold.
      const wanted = l.dot && (!l.name.on || isGuest(l)) && this.isClear(l, l.pin.on ? DOT_KEEPS : DOT_NEEDS);
      show(l.pin, wanted, APPEAR_AFTER, now);
    }
  }

  /** Whether no panel or other name lies more than `depth` px over the anchor. */
  private isClear(l: Label, depth: number): boolean {
    const { spot } = this;
    spot.x0 = spot.x1 = l.x;
    spot.y0 = spot.y1 = l.y;
    if (touchesAny(spot, this.panels, -depth)) return false;
    for (const other of this.inView) if (other !== l && other.name.on && covers(other, l.x, l.y, depth)) return false;
    return true;
  }

  /**
   * Whether the name would lie on the dot of an asset that goes before it. Craters and mountains come last, unless one
   * is open, and their bare text keeps well clear of all hardware.
   */
  private buriesDot(l: Label, room: number): boolean {
    const depth = l.dot ? DOT_NEEDS : -DOT_ROOM - room;
    for (const other of this.inView) {
      if (other === l) return false;
      if (other.dot && covers(l, other.x, other.y, depth)) return true;
    }
    return false;
  }

  private place(l: Label) {
    const x = Math.round(l.x * 4) / 4;
    const y = Math.round(l.y * 4) / 4;
    if (x === l.drawnX && y === l.drawnY) return;
    l.drawnX = x;
    l.drawnY = y;
    l.el.style.transform = `translate3d(${x}px, ${y - LEADER}px, 0) translate(-50%, -100%)`;
  }

  private paint(l: Label) {
    const look = (l.name.on ? NAME : 0) | (l.pin.on ? DOT : 0) | (isGuest(l) ? GUEST : 0);
    if (look === l.look) return;
    l.look = look;
    l.el.classList.toggle('visible', l.name.on);
    l.el.classList.toggle('compact', l.pin.on);
    l.el.classList.toggle('guest', (look & GUEST) !== 0);
  }
}
