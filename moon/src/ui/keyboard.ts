import { isTextEntry } from './focus';

/** Fractions in [-1, 1] of full keyboard speed along each axis; positive zoom moves closer. */
export type MoveInput = (panX: number, panY: number, orbitX: number, orbitY: number, zoom: number) => void;

export type Command =
  | 'play'
  | 'help'
  | 'home'
  | 'asset-prev'
  | 'asset-next'
  | 'milestone-prev'
  | 'milestone-next'
  | 'search'
  | 'labels'
  | 'grid'
  | 'holograms'
  | 'focus'
  | 'north'
  | 'tour'
  | 'updates'
  | 'measure'
  | 'mode'
  | 'drive'
  | 'photo';

export interface KeyboardHost {
  /** A dialog, the intro or drive mode owns the keyboard. Photo mode keeps all but the movement keys to itself. */
  isBlocked(): boolean;
  /** Offered first, whatever has focus. Returns true when something was closed. */
  escape(target: EventTarget | null): boolean;
  command(command: Command): void;
  view(index: number): void;
  move: MoveInput;
}

const COMMANDS: Record<string, Command> = {
  ' ': 'play',
  '?': 'help',
  '0': 'home',
  home: 'home',
  '[': 'asset-prev',
  ']': 'asset-next',
  ',': 'milestone-prev',
  '.': 'milestone-next',
  '/': 'search',
  l: 'labels',
  c: 'grid',
  o: 'holograms',
  f: 'focus',
  n: 'north',
  t: 'tour',
  u: 'updates',
  m: 'measure',
  b: 'mode',
  g: 'drive',
  p: 'photo',
  h: 'photo',
};

type Axis = 'left' | 'right' | 'up' | 'down' | 'turnLeft' | 'turnRight' | 'in' | 'out';

/** Physical keys, so the held state survives a layout or Shift change between keydown and keyup. */
const AXES: Record<string, Axis> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  KeyA: 'left',
  KeyD: 'right',
  KeyW: 'up',
  KeyS: 'down',
  KeyQ: 'turnLeft',
  KeyE: 'turnRight',
  Equal: 'in',
  NumpadAdd: 'in',
  Minus: 'out',
  NumpadSubtract: 'out',
};

/** Whether a physical key moves the map. */
export const isMovementKey = (code: string) => code in AXES;

/** Keys the timeline slider uses itself while it has focus. */
const SLIDER_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', ' ']);
/** Panels whose own arrow keys and scrolling win over the map. */
const SCROLL_AREAS = '.panel-scroll, .dir-list, .modal';

/** Shortcuts, and movement keys as held axes: the camera moves for as long as a key is down. */
export class Keyboard {
  private held = new Set<string>();
  private shift = false;
  private sent = '';

  constructor(private host: KeyboardHost) {
    window.addEventListener('keydown', (e) => this.onDown(e));
    window.addEventListener('keyup', (e) => this.onUp(e));
    window.addEventListener('blur', () => this.release());
    document.addEventListener('visibilitychange', () => this.release());
    document.addEventListener('focusin', (e) => {
      if (isTextEntry(e.target)) this.release();
    });
  }

  /** Lets go of every movement key, e.g. because a dialog opened. */
  release() {
    this.held.clear();
    this.shift = false;
    this.send();
  }

  private onDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      if (this.host.escape(e.target)) e.preventDefault();
      return;
    }
    if (this.host.isBlocked() || isTextEntry(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Shift') {
      this.shift = true;
      this.send();
      return;
    }
    if (this.belongsToFocus(e)) return;

    if (e.code in AXES) {
      e.preventDefault();
      if (e.repeat) return;
      this.shift = e.shiftKey;
      this.held.add(e.code);
      this.send();
      return;
    }
    if (e.repeat) return;
    if (e.key >= '1' && e.key <= '9') {
      this.host.view(Number(e.key) - 1);
      e.preventDefault();
      return;
    }
    const command = COMMANDS[e.key.toLowerCase()];
    if (!command) return;
    e.preventDefault();
    this.host.command(command);
  }

  private onUp(e: KeyboardEvent) {
    if (e.key === 'Shift') this.shift = false;
    this.held.delete(e.code);
    this.send();
  }

  /** True when the focused control or panel has its own use for this key. */
  private belongsToFocus(e: KeyboardEvent): boolean {
    const target = e.target instanceof HTMLElement ? e.target : null;
    if (!target) return false;
    if (e.key === ' ' && target.closest('button, a, [role="option"]')) return true;
    if (target instanceof HTMLInputElement) return SLIDER_KEYS.has(e.key);
    return SCROLL_KEYS.has(e.key) && target.closest(SCROLL_AREAS) !== null;
  }

  private send() {
    const on = (axis: Axis) => (([...this.held].some((code) => AXES[code] === axis) ? 1 : 0));
    const x = on('right') - on('left');
    const y = on('up') - on('down');
    const turn = on('turnRight') - on('turnLeft');
    const zoom = on('in') - on('out');
    const input = this.shift ? [0, 0, x + turn, y, zoom] : [x, y, turn, 0, zoom];
    const key = input.join();
    if (key === this.sent) return;
    this.sent = key;
    this.host.move(input[0], input[1], Math.max(-1, Math.min(1, input[2])), input[3], input[4]);
  }
}
