// Follow the real Career steps with a folded dock or a phone sheet.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { CameraController } from '../../src/interaction/camera-controller';
import { TargetLock, ViewMode } from '../../src/types';
import { fixture } from './command-fixture.mjs';

// The button in the corner is the phone's only direct map/globe switch.
const panel = readFileSync('src/ui/StatsPanel.svelte', 'utf8');
const script = panel.split('<script lang="ts">')[1].split('</script>')[0].replace(/^  import .*$/gm, '');
const toggle = panel.split('class="mode-toggle"')[1].split('</button>')[0];
const attr = (name: string) => toggle.match(new RegExp(name + '=\\{([^}]+)\\}'))?.[1] ?? 'undefined';
const button = transformSync(`${script}
  ({ label: ${attr('aria-label')}, disabled: ${attr('disabled')}, click: ${attr('onclick')} });
`, { loader: 'ts', target: 'es2022' }).code;
const failures: string[] = [];

for (const mobile of [true, false]) {
  const f = fixture(mobile);
  const { ui, career, page } = f;
  const point = (id: string) => f.STEPS.find(step => step.id === id).point();
  const check = (condition: boolean, msg: string) => {
    if (!condition) failures.push((mobile ? 'phone ' : 'desktop ') + msg);
  };
  const sky = {}, globe = {}, map = {}, more = {}, sats = { textContent: 'Sats' };
  const expand = {}, follow = { textContent: 'Follow' }, track = { textContent: 'Track' };
  let folded = false, expanded = false;
  const tools = { 'Sky view': sky, 'Back to Earth': globe, '2D / 3D': map, 'Selection': sats };
  page.document.querySelector = (sel: string) => {
    if (sel === '.mode-toggle') return mobile ? map : null;
    if (sel === '.dock .more[aria-expanded="false"]') return folded ? more : null;
    if (sel.includes('.expand-btn')) return expanded ? null : expand;
    const label = sel.match(/^\.dock button\[aria-label\^="(.+)"\]$/)?.[1];
    return !folded && label ? tools[label] ?? null : null;
  };
  const selection = {
    querySelector: () => ({ textContent: 'Selection' }),
    querySelectorAll: () => expanded ? [follow, track] : [],
  };
  page.document.querySelectorAll = (sel: string) => {
    if (sel === '.mobile-nav .nav-tab') return [sats];
    if (sel === '.draggable-window') return [selection];
    if (sel.includes('Satellites')) return selection.querySelectorAll();
    return [];
  };
  // Sky is the last Spotter step. Time comes next, then Map, still in Sky.
  career.start();
  career.guide('sky', false);
  ui.viewMode = ViewMode.VIEW_SKY;
  f.tickIntervals(1000);
  f.runTimeouts(1600);
  assert.equal(career.guiding, 'time');
  f.clock.multiplier = 64;
  f.tickIntervals(1000);
  f.runTimeouts(1600);
  assert.equal(career.guiding, 'map');
  if (mobile) {
    ui.onToggleSkyView = () => ui.viewMode = ViewMode.VIEW_3D;
    ui.onNavigateTo = id => { assert.equal(id, 'earth'); ui.orreryMode = false; };
    ui.onToggleViewMode = () => {
      if (ui.viewMode !== ViewMode.VIEW_SKY && !ui.orreryMode)
        ui.viewMode = ui.viewMode === ViewMode.VIEW_3D ? ViewMode.VIEW_2D : ViewMode.VIEW_3D;
    };
    const press = (name: string) => {
      const target = runInNewContext(button, {
        uiStore: ui, ViewMode, sourcesStore: { enabledSources: [] },
        $derived: Object.assign(value => value, { by: fn => fn() }),
      });
      check(!target.disabled && target.label === name, name);
      if (!target.disabled) target.click();
    };
    check(point('map') === map, 'guide points at corner switch');
    press('Show the globe');
    check(ui.viewMode === ViewMode.VIEW_3D, 'Sky to globe');
    ui.viewMode = ViewMode.VIEW_3D;
    press('Show the map');
    check(ui.viewMode === ViewMode.VIEW_2D, 'globe to map');
    press('Show the globe');
    check(ui.viewMode === ViewMode.VIEW_3D, 'map to globe');
    ui.orreryMode = true;
    press('Show the globe');
    check(!ui.orreryMode, 'Solar System to globe');
    ui.orreryMode = false;
  } else {
    folded = true;
    check(point('map') === more, 'reveal the dock first');
    folded = false;
    check(point('map') === sky, 'exit Sky before enabling the map');
    ui.viewMode = ViewMode.VIEW_3D;
    check(point('map') === map, 'map now enabled');
    ui.orreryMode = true;
    check(point('map') === globe, 'return from Solar System before enabling the map');
    ui.orreryMode = false;
  }
  ui.selectedSatData = [{ noradId: 25544 }];
  ui.satScreenPos = () => null;
  check(point('follow') === sats, 'hidden satellite still has a Follow path');
  ui.satScreenPos = () => ({ x: 90, y: 70 });
  page.document.elementFromPoint = () => ({ tagName: 'BUTTON' });
  check(point('follow') === sats, 'covered satellite still has a Follow path');
  page.document.elementFromPoint = () => ({ tagName: 'CANVAS' });
  check(point('follow')?.x === 76, 'visible satellite keeps the double-click shortcut');
  if (mobile) ui.openMobileSheet('selection');
  else ui.selectionWindowOpen = true;
  check(point('follow') === expand, 'expand before Follow');
  check(point('beam') === expand, 'expand before Track');
  expanded = true;
  check(point('follow') === follow, 'Follow the camera');
  check(point('beam') === track, 'Track the beam');
  f.destroy();
}
assert.deepEqual(failures, []);

// The first hint moves from the Sats tab to the search field. Both have
// sheet content immediately above them, including after a rotation.
{
  const guide = readFileSync('src/ui/GuideRing.svelte', 'utf8')
    .split('<script lang="ts">')[1].split('</script>')[0].replace(/^  import .*$/gm, '');
  const code = transformSync(guide + '\n(() => box)', { loader: 'ts', target: 'es2022' }).code;
  let top = 507;
  class Control {
    isConnected = true;
    matches() { return false; }
    contains(other: unknown) { return this === other; }
    getBoundingClientRect() { return { left: 75, width: 56, height: 44, top, bottom: top + 44, right: 131 }; }
  }
  const target = new Control();
  const uiStore = { isMobile: true, mobileSheetHeight: 327 };
  let frame!: (time: number) => void;
  const screen = {
    innerWidth: 320, innerHeight: 568, uiStore, Element: Control,
    document: { elementFromPoint: () => target }, addEventListener() {},
    careerStore: { guiding: 'find-iss' }, gameStore: { phase: 'off' },
    STEPS: [{ id: 'find-iss', point: () => target }],
    requestAnimationFrame(fn: typeof frame) { frame = fn; return 1; },
    $derived: { by: (fn: () => unknown) => fn() }, $state: (v: unknown) => v, $effect: (fn: () => void) => fn(),
  };
  const box = runInNewContext(code, screen);
  frame(0);
  assert.equal(box().sheet, 327, 'guide clears Career rows');
  assert.equal(box().y, top - 4, 'the ring stays on the tab');
  top = 390;
  uiStore.mobileSheetHeight = 234;
  frame(300);
  assert.equal(box().sheet, 234, 'guide clears the Satellites title');
  assert.match(box().cue, /25544/);
  screen.innerHeight = 320;
  top = 124;
  uiStore.mobileSheetHeight = 266;
  frame(600);
  assert.equal(box().cue, '', 'leave the toolbar clear when the sheet fills the screen');
  assert.equal(box().y, top - 4, 'the field remains ringed');
  uiStore.mobileSheetHeight = 0;
  frame(900);
  assert.equal(box().sheet, 0, 'normal placement returns when the sheet closes');
  assert.match(box().cue, /25544/);
}

// The Solar System can also be opened directly from Sky. The camera and the
// ground overlay must both leave Sky before the orbital transition starts.
const app = readFileSync('src/app.ts', 'utf8');
const callback = app.slice(app.indexOf('setViewMode3D:'), app.indexOf('setActiveLock: (lock)'));
const exit = app.slice(app.indexOf('private exitSkyView()'), app.indexOf('private toggleSkyView()'));
const entry = transformSync(`class Entry {
  ${exit}
  callbacks = { ${callback} };
} new Entry()`, { loader: 'ts', target: 'es2022' }).code;
let matched = 0;
for (const [innerWidth, innerHeight] of [[358, 760], [1366, 768]]) {
  Object.assign(globalThis, { window: { innerWidth, innerHeight } });
  const lens = new PerspectiveCamera(52, innerWidth / innerHeight);
  const camera = new CameraController(lens, new OrthographicCamera());
  const baseline = lens.clone(), direct = new CameraController(baseline, new OrthographicCamera());
  const uiStore = { viewMode: ViewMode.VIEW_SKY };
  const scene = Object.assign(runInNewContext(entry, { uiStore, ViewMode, TargetLock }), {
    camera, viewMode: ViewMode.VIEW_SKY, input: { interrupt() {} },
    ground: true, setSkyViewVisible(on: boolean) { this.ground = on; },
    skyGridRenderer: { visible: true, setVisible(on: boolean) { this.visible = on; } },
  });
  camera.enterSkyView(new Vector3(6, 0, 0), new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1));
  camera.updateFrame(1 / 60, 0, false);
  scene.callbacks.setViewMode3D();
  assert.equal(uiStore.viewMode, ViewMode.VIEW_3D);
  for (const c of [camera, direct]) {
    c.setTarget3dXYZ(2, 0, 0);
    c.setTargetDistance(180);
    c.setTargetAngles(0, 0.3);
  }
  for (let i = 0; i < 30; i++) {
    camera.updateFrame(1 / 60, 0, true);
    direct.updateFrame(1 / 60, 0, true);
    if (lens.position.equals(baseline.position) && lens.quaternion.equals(baseline.quaternion) && lens.fov === baseline.fov) matched++;
  }
  if (camera.isSkyView || scene.ground || scene.skyGridRenderer.visible) failures.push('Sky remained active at ' + innerWidth);
}
console.log('Solar System camera frames matching direct entry:', matched, '/ 60');
assert.deepEqual(failures, []);
assert.equal(matched, 60);
console.log('Career guide follows available globe, map, satellite and beam controls on phone and desktop.');
