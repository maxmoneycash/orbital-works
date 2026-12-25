import { data, formatDate } from '../data';
import type { CameraView } from '../data/types';
import { QUALITY_SETTINGS, type QualitySetting } from '../scene/quality';
import { directoryMarkup, searchPillMarkup } from './directory';
import { esc, icon } from './dom';
import { inspectorMarkup } from './inspector';
import { photoMarkup } from './photo';
import { playbillMarkup } from './playback';
import { timelineMarkup } from './timeline';
import { tourMarkup } from './tour';
import { updatesMarkup } from './updates';

const QUALITY_LABEL: Record<QualitySetting, string> = {
  auto: 'Auto',
  high: 'High',
  balanced: 'Balanced',
  performance: 'Fast',
};

const VIEW_ICONS: Record<string, string> = {
  overview: icon.globe,
  landing: icon.pad,
  // A low dome with a door. The house stands for Home.
  habitation:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 18.5h19M4 18.5a8 8 0 0 1 16 0"/><path d="M9.8 18.5v-2.6a2.2 2.2 0 0 1 4.4 0v2.6"/></svg>',
  power: icon.bolt,
  rovers: icon.rover,
};

/** Where there is little room the button says the short name, or nothing; it is always called by the full one. */
function viewButton({ id, label, short = label }: CameraView, index: number): string {
  return `<button class="view-btn" type="button" data-view="${esc(id)}" aria-label="${esc(label)}" title="${esc(label)} (${index + 1})">
    ${VIEW_ICONS[id] ?? ''}<span class="long">${esc(label)}</span><span class="short">${esc(short)}</span></button>`;
}

/** The way back to the site that this page belongs to: in front of the brand, and by itself on phones, which do not show that. */
const wayBack = (look = '') =>
  `<a class="icon-btn ${look}" href="/" aria-label="Back to Orbital Works" title="Back to Orbital Works">${icon.prev}</a>`;

function topbar(): string {
  return `
    <header class="topbar">
      ${wayBack()}
      <div class="brand panel">
        ${wayBack('plain')}
        <i class="brand-logo" aria-hidden="true"></i>
        <div class="brand-text">
          <h1>${esc(data.meta.title)}</h1>
          <p>${esc(data.meta.subtitle)}</p>
        </div>
        <button class="icon-btn plain" type="button" data-act="explorer" aria-controls="directory" aria-label="Asset directory" title="Show or hide the directory">${icon.panel}</button>
      </div>
      ${searchPillMarkup()}
      <nav class="views panel" aria-label="Camera views">${data.views.map(viewButton).join('')}</nav>
      <div class="top-actions">
        <button class="icon-btn accent roomy" type="button" data-act="drive" aria-label="Drive a rover" title="Drive a rover (G)">${icon.wheel}<span class="btn-label">Drive</span></button>
        <button class="icon-btn roomy" type="button" data-act="land" aria-label="Land Starship" title="Land Starship">${icon.land}<span class="btn-label">Land</span></button>
        <button class="icon-btn roomy" type="button" data-act="tour" aria-label="Guided tour" title="Guided tour in arrival order (T)">${icon.route}<span class="btn-label">Tour</span></button>
        <button class="icon-btn roomy" type="button" data-act="photo" aria-label="Photo mode" title="Photo mode (P)">${icon.camera}</button>
        <button class="icon-btn" type="button" data-act="updates" aria-expanded="false" aria-controls="panel-updates" title="Moon Base updates (U)">
          ${icon.bell}<span class="badge-count" data-unread hidden></span>
        </button>
        <button class="icon-btn" type="button" data-act="layers" aria-expanded="false" aria-controls="menu" aria-label="Layers and settings" title="Layers and settings">${icon.layers}</button>
      </div>
    </header>`;
}

function menu(): string {
  const toggle = (layer: string, title: string, key: string) =>
    `<button class="menu-row" type="button" data-layer="${layer}" role="switch" aria-checked="false"><span>${title}</span><kbd>${key}</kbd><i class="switch"></i></button>`;
  const action = (act: string, glyph: string, label: string, key = '', extra = '', attrs = '') =>
    `<button class="menu-row ${extra}" type="button" data-act="${act}" ${attrs}>${glyph}<span>${label}</span>${key ? `<kbd>${key}</kbd>` : ''}</button>`;
  const quality = QUALITY_SETTINGS.map(
    (q) => `<button type="button" data-quality="${q}" aria-pressed="false">${QUALITY_LABEL[q]}</button>`,
  ).join('');
  return `
    <div class="popover panel" id="menu" data-layers role="dialog" aria-label="Layers and settings">
      <div class="menu-section">
        ${toggle('labels', 'Asset labels', 'L')}
        ${toggle('grid', 'Contours and 100 m grid', 'C')}
        ${toggle('holograms', 'Future assets as holograms', 'O')}
      </div>
      <div class="menu-section">
        <h3>Graphics <small data-quality-readout></small></h3>
        <div class="seg wide" role="group" aria-label="Graphics quality">${quality}</div>
      </div>
      <div class="menu-section only-compact">
        <h3>Playback</h3>
        <div class="menu-inline">
          <button class="tl-chip" type="button" data-act="speed">Speed <span data-speed>1×</span></button>
          <button class="tl-chip" type="button" data-act="loop" aria-pressed="false">Loop</button>
        </div>
      </div>
      <div class="menu-section">
        ${action('drive', icon.wheel, 'Drive a rover', 'G', 'only-compact')}
        ${action('land', icon.land, 'Land Starship', '', 'only-compact')}
        ${action('tour', icon.route, 'Guided tour', 'T')}
        ${action('photo', icon.camera, 'Photo mode', 'P')}
        ${action('measure', icon.ruler, 'Measure a distance', 'M', '', 'aria-pressed="false"')}
        ${action('intro', icon.film, 'Replay the intro')}
        ${action('share', icon.link, 'Copy link to this view')}
        ${action('help', icon.help, 'Controls', '?')}
        <a class="menu-row" href="${esc(data.meta.sourceCode)}" target="_blank" rel="noopener noreferrer">${icon.external}<span>Source code on GitHub</span></a>
        <p class="fine-print menu-note"><a href="${esc(data.meta.sourceCode)}" target="_blank" rel="noopener noreferrer">Moon Base Explorer by PonyXCNB, MIT</a><br />Fan-made. Not affiliated with or endorsed by NASA.</p>
      </div>
    </div>`;
}

function mapTools(): string {
  return `
    <div class="map-tools">
      <div class="scale-bar" aria-hidden="true"><span data-scale-text></span><i data-scale-line></i></div>
      <div class="zoom-stack">
        <button class="icon-btn" type="button" data-act="north" aria-label="Reset north" title="Reset north (N)">${icon.compass}</button>
        <button class="icon-btn" type="button" data-act="home" aria-label="Home: return to the overview" title="Home (0)">${icon.home}</button>
        <div class="zoom-pair">
          <button class="icon-btn" type="button" data-act="zoom-in" aria-label="Zoom in" title="Zoom in (+)">${icon.plus}</button>
          <button class="icon-btn" type="button" data-act="zoom-out" aria-label="Zoom out" title="Zoom out (−)">${icon.minus}</button>
        </div>
        <button class="icon-btn accent fab" type="button" data-act="drive" aria-label="Drive a rover">${icon.wheel}</button>
      </div>
    </div>`;
}

/** Static HUD markup. State is painted on top of it by the classes that own each part. */
export function hudMarkup(): string {
  return `
    ${topbar()}
    ${directoryMarkup()}
    <button class="disclaimer panel float" type="button" data-act="disclaimer" aria-expanded="false">
      ${icon.info}<span class="short">Fan-made, not affiliated with NASA</span><span class="full">${esc(data.meta.disclaimer)} Data refreshed ${esc(formatDate(data.lastUpdated))}.</span>
    </button>
    ${mapTools()}
    ${inspectorMarkup()}
    ${updatesMarkup()}
    ${menu()}
    <div class="hint panel float gone" data-hint aria-hidden="true">
      <span><b>Drag</b> to orbit</span>
      <span class="hide-touch"><b>Right-drag</b> to pan</span>
      <span class="hide-touch"><b>Scroll</b> to zoom</span>
      <span class="hide-touch"><b>Click a label</b> for details</span>
      <span class="only-touch"><b>Two fingers</b> to pan and zoom</span>
    </div>
    ${tourMarkup()}
    <div class="tour-bar measure-bar panel float" data-measure hidden role="group" aria-label="Measuring">
      <div class="tour-text" title="Terrain is compressed for viewing."><span data-measure-prompt></span><span data-measure-result role="status"></span></div>
      <button class="btn" type="button" data-act="measure" title="Stop measuring (Esc)">Done</button>
    </div>
    ${playbillMarkup()}
    ${timelineMarkup()}
    <div class="toast panel float" data-toast role="status"></div>
    ${photoMarkup()}
    <div class="modal-backdrop" data-modal hidden></div>`;
}
