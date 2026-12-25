import { esc } from './dom';

interface Control {
  /** Keys to press, or in words what to do with the mouse or the fingers. */
  use: string[] | string;
  label: string;
}

export interface ControlGroup {
  title: string;
  /** Sections for one kind of pointer. Those for keys are of no use on touch devices either. */
  touch?: boolean;
  items: Control[];
  note?: string;
}

/** Single source of truth for the "?" sheet, in its two columns. The handlers are in keyboard.ts, camera.ts and src/drive/input.ts. */
const COLUMNS: ControlGroup[][] = [
  [
    {
      title: 'Mouse',
      items: [
        { use: 'Drag', label: 'Orbit and tilt' },
        { use: 'Right-drag', label: 'Pan (Shift and drag too)' },
        { use: 'Scroll', label: 'Zoom toward the pointer' },
        { use: 'Double click', label: 'Zoom in on that spot' },
        { use: 'Click', label: 'Open an asset, a label or the name of a place' },
        { use: 'Minimap', label: 'Click to fly there, drag to move along' },
        { use: 'Back, Forward', label: 'In the browser: return to earlier views' },
      ],
    },
    {
      title: 'On the map',
      touch: true,
      items: [
        { use: 'Drag', label: 'Orbit and tilt' },
        { use: 'Two fingers', label: 'Pan, pinch to zoom, twist to turn' },
        { use: 'Double tap', label: 'Zoom in on that spot' },
        { use: 'Tap and slide', label: 'Tap, touch again and slide up or down to zoom' },
        { use: 'Tap', label: 'Open an asset, a label or the name of a place' },
        { use: 'Back', label: 'Return to the earlier view' },
      ],
    },
    {
      title: 'Move the camera',
      items: [
        { use: ['←', '↑', '↓', '→'], label: 'Pan while held (W A S D too)' },
        { use: ['Shift'], label: 'With the arrow keys: orbit and tilt' },
        { use: ['Q', 'E'], label: 'Orbit left / right' },
        { use: ['+', '−'], label: 'Zoom in / out' },
        { use: ['1', '–', '5'], label: 'Camera views' },
        { use: ['0'], label: 'Home: back to the Overview' },
        { use: ['N'], label: 'Reset north' },
      ],
    },
    {
      title: 'Assets and places',
      items: [
        { use: ['/'], label: 'Search, then ↑ ↓ and Enter' },
        { use: ['[', ']'], label: 'Previous / next asset' },
        { use: ['F'], label: 'Centre the view on what is open' },
        { use: ['T'], label: 'Start or stop the guided tour' },
        { use: ['U'], label: 'Moon Base updates' },
      ],
    },
  ],
  [
    {
      title: 'Timeline',
      items: [
        { use: ['Space'], label: 'Play / pause (pauses the tour while one runs)' },
        { use: [',', '.'], label: 'Previous / next arrival or milestone' },
        { use: ['B'], label: 'By year ↔ full planned base' },
        { use: ['←', '→'], label: 'On the slider: one quarter. Shift: one month' },
        { use: ['PgUp', 'PgDn'], label: 'On the slider: one year' },
        { use: ['Alt'], label: 'While dragging: do not snap to milestones' },
      ],
    },
    {
      title: 'Modes and layers',
      items: [
        { use: ['G'], label: 'Drive a rover' },
        { use: ['P', 'H'], label: 'Photo mode: hide the interface' },
        { use: ['M'], label: 'Measure a distance' },
        { use: ['L'], label: 'Asset labels' },
        { use: ['C'], label: 'Contours and 100 m grid' },
        { use: ['O'], label: 'Future holograms' },
        { use: ['Esc'], label: 'Close panel / clear selection' },
      ],
    },
    {
      title: 'In the rover',
      items: [
        { use: ['W', 'A', 'S', 'D'], label: 'Drive (arrow keys too)' },
        { use: ['Shift', 'Space'], label: 'Boost, handbrake' },
        { use: ['T', 'N'], label: 'Auto-drive, next site' },
        { use: ['M', 'C'], label: 'Map, camera' },
        { use: ['L', 'R'], label: 'Headlights, reset the rover' },
        { use: ['P', 'H'], label: 'Photo, hide the list of keys' },
        { use: ['Enter'], label: 'Close the summary and keep driving' },
        { use: ['Esc'], label: 'Close what is open, then leave the rover' },
      ],
      note: 'Drag to look around, scroll to zoom. A gamepad works too.',
    },
    {
      title: 'In the rover',
      touch: true,
      items: [
        { use: 'Left thumb', label: 'Steer' },
        { use: 'Right thumb', label: 'Drive, brake and boost' },
        { use: 'Drag', label: 'Look around' },
        { use: 'Two fingers', label: 'Zoom' },
      ],
    },
  ],
];

const keyHtml = (k: string) => (k === '–' ? '<span class="sep">to</span>' : `<kbd>${esc(k)}</kbd>`);

const controlHtml = ({ use, label }: Control) =>
  `<div><dt>${typeof use === 'string' ? esc(use) : use.map(keyHtml).join('')}</dt><dd>${esc(label)}</dd></div>`;

const groupHtml = ({ title, touch, items, note }: ControlGroup) => `
  <section class="${touch ? 'only-touch' : 'hide-touch'}">
    <h3>${esc(title)}</h3>
    <dl>${items.map(controlHtml).join('')}</dl>
    ${note ? `<p>${esc(note)}</p>` : ''}
  </section>`;

export function shortcutSheetHtml(): string {
  return `<div class="shortcut-grid">${COLUMNS.map((groups) => `<div>${groups.map(groupHtml).join('')}</div>`).join('')}</div>`;
}
