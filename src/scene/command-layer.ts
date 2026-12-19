/**
 * Command, the game, on the globe: your satellite and its orbit, the ground
 * it will pass over next, your stations and their reach, the sites to
 * photograph, and the other side's inspector.
 *
 * Orbits and satellites are placed in the inertial frame; stations, sites and
 * the ground track sit in a group that turns with the Earth.
 */
import * as THREE from 'three';
import { DEG2RAD, DRAW_SCALE, EARTH_RADIUS_KM } from '../constants';
import { latLonToSurface } from '../astro/coordinates';
import { createDiamondTexture } from './marker-manager';
import { HOSTILE_STATIONS, RULES, SITES, STATIONS, orbitPos, type Orbit, type Place, type Vec } from '../game/sim';
import type { gameStore as GameStore } from '../stores/game.svelte';

const INK = '#f2f1ec';
const DANGER = '#ff6666';
const RING_PTS = 180;
const TRACK_PTS = 120;

function dotTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.3, 'rgba(255,255,255,0.92)');
  grd.addColorStop(0.62, 'rgba(255,255,255,0.16)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function ringTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.strokeStyle = '#fff';
  g.lineWidth = 9;
  g.beginPath();
  g.arc(64, 64, 50, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#fff';
  g.beginPath();
  g.arc(64, 64, 16, 0, Math.PI * 2);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Inertial kilometres to scene units: the scene's up is the pole. */
const toScene = (v: Vec, out: THREE.Vector3) => out.set(v.x, v.z, -v.y).divideScalar(DRAW_SCALE);

interface Chip { el: HTMLDivElement; text: string; tone: string }
/** A chip's box on screen, px. */
interface Rect { l: number; t: number; r: number; b: number }

export class CommandLayer {
  readonly group = new THREE.Group();
  private fixed = new THREE.Group();
  private live = new THREE.Color('#44ff44');
  private liveCss = '#44ff44';

  private dot = dotTexture();
  private ringTex = ringTexture();
  private diamond = createDiamondTexture();

  private ring: THREE.LineLoop;
  private ringKey = '';
  private insRing: THREE.LineLoop;
  private insRingKey = '';
  private track: THREE.Line;
  private trackAt = -1;
  private sat: THREE.Sprite;
  private ins: THREE.Sprite;
  private link: THREE.Line;
  private shot: THREE.Line;
  private threat: THREE.Line;
  private stationMarks = new Map<string, { mark: THREE.Sprite; reach: THREE.LineLoop; reachKey: string }>();
  private hostileMarks = new Map<string, THREE.Sprite>();
  private siteMarks = new Map<string, THREE.Sprite>();

  private host: HTMLDivElement;
  private chips = new Map<string, Chip>();
  private v = new THREE.Vector3();
  private w = new THREE.Vector3();
  private p: Vec = { x: 0, y: 0, z: 0 };

  constructor(uiRoot: HTMLElement) {
    this.group.visible = false;
    this.group.renderOrder = 6;
    this.group.add(this.fixed);

    const line = (color: THREE.ColorRepresentation, opacity: number) =>
      new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
    const sprite = (map: THREE.Texture, color: THREE.ColorRepresentation) =>
      new THREE.Sprite(new THREE.SpriteMaterial({ map, color, transparent: true, depthWrite: false, sizeAttenuation: true }));
    const loop = (n: number, mat: THREE.LineBasicMaterial) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      const l = new THREE.LineLoop(g, mat);
      l.frustumCulled = false;
      return l;
    };

    this.ring = loop(RING_PTS, line(INK, 0.8));
    this.insRing = loop(RING_PTS, line(DANGER, 0.45));
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRACK_PTS * 3), 3));
    tg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRACK_PTS * 3), 3));
    this.track = new THREE.Line(tg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
    this.track.frustumCulled = false;
    const seg = (mat: THREE.LineBasicMaterial) => {
      const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), mat);
      l.frustumCulled = false;
      l.visible = false;
      return l;
    };
    this.link = seg(line(this.live, 0.9));
    this.shot = seg(line(INK, 0.85));
    this.threat = seg(line(DANGER, 0.8));
    this.sat = sprite(this.dot, INK);
    this.ins = sprite(this.dot, DANGER);
    this.group.add(this.ring, this.insRing, this.link, this.shot, this.threat, this.sat, this.ins);
    this.fixed.add(this.track);

    for (const s of STATIONS) {
      const mark = sprite(this.ringTex, INK);
      mark.position.copy(latLonToSurface(s.lat, s.lon, 0, 0)).multiplyScalar(1.003);
      const reach = loop(96, line(this.live, 0.35));
      this.fixed.add(mark, reach);
      this.stationMarks.set(s.id, { mark, reach, reachKey: '' });
    }
    for (const s of HOSTILE_STATIONS) {
      const mark = sprite(this.ringTex, DANGER);
      mark.position.copy(latLonToSurface(s.lat, s.lon, 0, 0)).multiplyScalar(1.003);
      this.fixed.add(mark);
      this.hostileMarks.set(s.id, mark);
    }
    for (const s of SITES) {
      const mark = sprite(this.diamond, INK);
      mark.position.copy(latLonToSurface(s.lat, s.lon, 0, 0)).multiplyScalar(1.004);
      this.fixed.add(mark);
      this.siteMarks.set(s.id, mark);
    }

    // Name chips, in the telemetry layer's style: ink on a scrim with a rule in the object's colour.
    this.host = document.createElement('div');
    this.host.className = 'command-labels';
    Object.assign(this.host.style, { position: 'absolute', inset: '0', pointerEvents: 'none', overflow: 'hidden', display: 'none', zIndex: '40' });
    uiRoot.prepend(this.host);
  }

  setColor(css: string) {
    if (css === this.liveCss) return;
    this.liveCss = css;
    this.live.set(css);
    (this.link.material as THREE.LineBasicMaterial).color.set(css);
    for (const m of this.stationMarks.values()) (m.reach.material as THREE.LineBasicMaterial).color.set(css);
  }

  private chip(id: string, text: string, tone: 'ink' | 'dim' | 'live' | 'danger'): HTMLDivElement {
    let c = this.chips.get(id);
    if (!c) {
      const el = document.createElement('div');
      Object.assign(el.style, {
        position: 'absolute', left: '0', top: '0', whiteSpace: 'nowrap', font: '500 11px/15px "Overpass Mono", ui-monospace, monospace',
        background: 'rgba(0,0,0,0.72)', padding: '2px 7px 2px 6px', borderLeft: '1px solid', letterSpacing: '0.01em', willChange: 'transform',
      } satisfies Partial<CSSStyleDeclaration>);
      this.host.append(el);
      c = { el, text: '', tone: '' };
      this.chips.set(id, c);
    }
    if (c.text !== text) { c.text = text; c.el.textContent = text; }
    if (c.tone !== tone) {
      c.tone = tone;
      c.el.style.color = tone === 'dim' ? 'rgba(242,241,236,0.55)' : tone === 'danger' ? '#ffb3b3' : INK;
      c.el.style.borderLeftColor = tone === 'live' ? 'var(--live)' : tone === 'danger' ? DANGER : 'rgba(242,241,236,0.4)';
    }
    return c.el;
  }

  private hideChip(id: string) { const c = this.chips.get(id); if (c) c.el.style.display = 'none'; }

  /**
   * Put a chip beside a world point; hide it behind the Earth, off screen, under
   * the HUD, or over a chip placed earlier this frame (callers place the most
   * important names first). `collide: false` skips that last test, for the two
   * satellites' chips, which stack on purpose.
   */
  private place(el: HTMLDivElement, world: THREE.Vector3, camera: THREE.Camera, onSurface: boolean, dx = 12, dy = -8, collide = true, under: Rect | null = null): Rect | null {
    const toCam = this.w.copy(camera.position).sub(world);
    let hidden = onSurface ? world.dot(toCam) <= 0 : false;
    if (!onSurface) {
      const d = toCam.length(), dir = toCam.divideScalar(d);
      const tca = -world.dot(dir), r = EARTH_RADIUS_KM / DRAW_SCALE;
      hidden = tca > 0 && tca < d && world.lengthSq() - tca * tca < r * r;
    }
    const s = this.v.copy(world).project(camera);
    const W = this.host.clientWidth, H = this.host.clientHeight;
    const x = (s.x + 1) / 2 * W, y = (1 - s.y) / 2 * H;
    if (hidden || s.z > 1 || x < 0 || x > W || y < 56 || y > H - 10) { el.style.display = 'none'; return null; }
    // Near the right edge a name reads leftward from its point, so it stays on screen.
    const w = el.textContent!.length * 7 + 14;
    let l = x + dx, t = y + dy;
    if (l + w > W - 8) l = x - Math.abs(dx) - w;
    // A name that would land on `under` (your satellite's) stacks beneath it instead.
    if (under && l < under.r + 4 && l + w > under.l - 4 && t < under.b + 2 && t + 19 > under.t - 2) { l = under.l; t = under.b + 2; }
    const r = l + w, b = t + 19;
    if (l < 8) { el.style.display = 'none'; return null; }
    // Never draw a name over the panel, the timeline or the clock, or over another name.
    for (const a of this.avoid) if (l < a.right + 6 && r > a.left - 6 && t < a.bottom + 4 && b > a.top - 4) { el.style.display = 'none'; return null; }
    if (collide) for (const p of this.placed) if (l < p.r + 4 && r > p.l - 4 && t < p.b + 2 && b > p.t - 2) { el.style.display = 'none'; return null; }
    const rect = { l, t, r, b };
    this.placed.push(rect);
    el.style.display = '';
    el.style.transform = `translate(${Math.round(l)}px, ${Math.round(t)}px)`;
    return rect;
  }
  private placed: Rect[] = [];

  private fillRing(l: THREE.LineLoop, o: Orbit) {
    const arr = (l.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    const circle: Orbit = { ...o, u0Deg: 0, t0: 0 };
    for (let i = 0; i < RING_PTS; i++) {
      circle.u0Deg = (i / RING_PTS) * 360;
      toScene(orbitPos(circle, 0, this.p), this.v);
      arr[i * 3] = this.v.x; arr[i * 3 + 1] = this.v.y; arr[i * 3 + 2] = this.v.z;
    }
    l.geometry.getAttribute('position').needsUpdate = true;
  }

  /** How far around the Earth a station can see a satellite at this height, radians. */
  private reachAngle(altKm: number) {
    const e = RULES.maskDeg * DEG2RAD;
    return Math.acos((EARTH_RADIUS_KM / (EARTH_RADIUS_KM + altKm)) * Math.cos(e)) - e;
  }

  private fillReach(l: THREE.LineLoop, s: Place, altKm: number) {
    const arr = (l.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    const c = this.v.copy(latLonToSurface(s.lat, s.lon, 0, 0)).normalize().clone();
    const east = new THREE.Vector3(0, 1, 0).cross(c);
    if (east.lengthSq() < 1e-6) east.set(1, 0, 0);
    east.normalize();
    const north = c.clone().cross(east);
    const a = this.reachAngle(altKm), r = (EARTH_RADIUS_KM / DRAW_SCALE) * 1.002;
    const n = arr.length / 3;
    for (let i = 0; i < n; i++) {
      const th = (i / n) * Math.PI * 2;
      const x = c.x * Math.cos(a) + (east.x * Math.cos(th) + north.x * Math.sin(th)) * Math.sin(a);
      const y = c.y * Math.cos(a) + (east.y * Math.cos(th) + north.y * Math.sin(th)) * Math.sin(a);
      const z = c.z * Math.cos(a) + (east.z * Math.cos(th) + north.z * Math.sin(th)) * Math.sin(a);
      arr[i * 3] = x * r; arr[i * 3 + 1] = y * r; arr[i * 3 + 2] = z * r;
    }
    l.geometry.getAttribute('position').needsUpdate = true;
  }

  /** The ground the satellite passes over in the next orbit and a bit, drawn on the turning Earth. */
  private fillTrack(o: Orbit, t: number, gmst: (unix: number) => number, offsetDeg: number) {
    const pos = (this.track.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    const col = (this.track.geometry.getAttribute('color') as THREE.BufferAttribute).array as Float32Array;
    const span = 105 * 60, r = (EARTH_RADIUS_KM / DRAW_SCALE) * 1.0025;
    const ink = new THREE.Color(INK);
    for (let i = 0; i < TRACK_PTS; i++) {
      const ti = t + (i / (TRACK_PTS - 1)) * span;
      toScene(orbitPos(o, ti, this.p), this.v);
      // Undo the Earth's turn at that moment; the group applies the turn now.
      this.v.applyAxisAngle(THREE.Object3D.DEFAULT_UP, -(gmst(ti) + offsetDeg * DEG2RAD)).setLength(r);
      pos[i * 3] = this.v.x; pos[i * 3 + 1] = this.v.y; pos[i * 3 + 2] = this.v.z;
      const k = 0.75 * Math.pow(1 - i / (TRACK_PTS - 1), 1.4) + 0.06;
      col[i * 3] = ink.r * k; col[i * 3 + 1] = ink.g * k; col[i * 3 + 2] = ink.b * k;
    }
    this.track.geometry.getAttribute('position').needsUpdate = true;
    this.track.geometry.getAttribute('color').needsUpdate = true;
  }

  update(game: typeof GameStore, gmst: (unix: number) => number, gmstDeg: number, offsetDeg: number, camera: THREE.Camera, show: boolean) {
    const sim = game.sim;
    const building = game.phase === 'build';
    if (!show || (!sim && !building)) { this.group.visible = false; this.host.style.display = 'none'; return; }
    this.group.visible = true;
    this.host.style.display = '';
    this.fixed.rotation.y = (gmstDeg + offsetDeg) * DEG2RAD;
    this.fixed.updateMatrixWorld();

    const now = performance.now();
    if (now - this.avoidAt > 400) {
      this.avoidAt = now;
      this.avoid = [...document.querySelectorAll('.command-game .panel, .command-game .timeline, .command-game .clock, .command-game .top .ghost')].map((e) => e.getBoundingClientRect());
    }
    this.placed.length = 0;
    const px = camera.position.length() * 0.0016;
    const orbit = sim ? sim.orbit : game.previewOrbit!;
    const chosen = sim ? sim.stations.map((s) => s.id) : game.stations;

    // Your orbit.
    const key = `${orbit.altKm}|${orbit.incDeg}|${orbit.raanDeg.toFixed(3)}`;
    if (key !== this.ringKey) { this.ringKey = key; this.fillRing(this.ring, orbit); }

    // The two satellites' names go down first, so they win any overlap; the inspector's sits under yours.
    const satPos = sim ? toScene(orbitPos(sim.orbit, sim.t, this.p), new THREE.Vector3()) : null;
    const insPos = sim?.inspectorActive ? toScene(orbitPos(sim.inspector.orbit, sim.t, this.p), new THREE.Vector3()) : null;
    const satRect = sim && satPos ? this.place(this.chip('sat', 'Lookout-1', 'ink'), satPos, camera, false, 14, -9, false) : null;
    if (sim && insPos) this.place(this.chip('ins', sim.inspector.mode === 'dry' ? 'Inspector · drifting' : 'Inspector', 'danger'), insPos, camera, false, 14, 10, false, satRect);

    // Stations: the ones you lease carry their reach; the rest are offered faintly while building.
    for (const s of STATIONS) {
      const m = this.stationMarks.get(s.id)!;
      const on = chosen.includes(s.id);
      m.mark.visible = on || building;
      m.reach.visible = on;
      m.mark.scale.setScalar(px * (on ? 9 : 6));
      (m.mark.material as THREE.SpriteMaterial).opacity = on ? 1 : 0.4;
      (m.mark.material as THREE.SpriteMaterial).color.set(on ? this.liveCss : INK);
      if (on) {
        const rk = `${orbit.altKm}`;
        if (rk !== m.reachKey) { m.reachKey = rk; this.fillReach(m.reach, s, orbit.altKm); }
        const inContact = sim?.contact?.id === s.id;
        (m.reach.material as THREE.LineBasicMaterial).opacity = inContact ? 0.9 : 0.35;
      }
    }
    // Names: your stations, then the sites, then the stations on offer.
    const stationChip = (s: Place) => {
      const m = this.stationMarks.get(s.id)!;
      if (m.mark.visible) this.place(this.chip('st-' + s.id, s.name, chosen.includes(s.id) ? 'live' : 'dim'), m.mark.getWorldPosition(this.v).clone(), camera, true, 12, 4);
      else this.hideChip('st-' + s.id);
    };
    for (const s of STATIONS) if (chosen.includes(s.id)) stationChip(s);

    // Sites.
    for (const s of SITES) {
      const m = this.siteMarks.get(s.id)!;
      const state = sim ? sim.sites[s.id] : 'open';
      const missed = building && game.forecast ? game.forecast.missed.some((x) => x.id === s.id) : false;
      m.scale.setScalar(px * (state === 'open' ? 8 : 7));
      const mat = m.material as THREE.SpriteMaterial;
      mat.color.set(state === 'home' ? this.liveCss : INK);
      mat.opacity = state === 'home' ? 0.9 : missed ? 0.35 : 1;
      const text = state === 'home' ? `${s.name} · home` : state === 'stored' ? `${s.name} · on board` : s.name;
      this.place(this.chip('si-' + s.id, text, state === 'home' ? 'live' : missed ? 'dim' : 'ink'), m.getWorldPosition(this.v).clone(), camera, true, 12, -8);
    }
    for (const s of STATIONS) if (!chosen.includes(s.id)) stationChip(s);

    if (!sim || !satPos) {
      this.sat.visible = this.ins.visible = this.insRing.visible = this.link.visible = this.shot.visible = this.threat.visible = this.track.visible = false;
      for (const m of this.hostileMarks.values()) m.visible = false;
      for (const h of HOSTILE_STATIONS) this.hideChip('ho-' + h.id);
      this.hideChip('sat'); this.hideChip('ins');
      return;
    }

    // Your satellite, and the ground ahead of it.
    this.sat.visible = true;
    this.sat.position.copy(satPos);
    this.sat.scale.setScalar(px * 13);
    this.track.visible = true;
    if (Math.abs(sim.t - this.trackAt) > 45 || this.trackKey !== key) { this.trackAt = sim.t; this.trackKey = key; this.fillTrack(sim.orbit, sim.t, gmst, offsetDeg); }

    // The link to a station in view, and the camera's line to a site being photographed.
    const setSeg = (l: THREE.Line, a: THREE.Vector3, b: THREE.Vector3) => {
      const arr = (l.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
      arr[0] = a.x; arr[1] = a.y; arr[2] = a.z; arr[3] = b.x; arr[4] = b.y; arr[5] = b.z;
      l.geometry.getAttribute('position').needsUpdate = true;
      l.visible = true;
    };
    if (sim.contact) setSeg(this.link, satPos, this.w.copy(latLonToSurface(sim.contact.lat, sim.contact.lon, gmstDeg, offsetDeg)).clone());
    else this.link.visible = false;
    if (sim.imaging) setSeg(this.shot, satPos, this.w.copy(latLonToSurface(sim.imaging.lat, sim.imaging.lon, gmstDeg, offsetDeg)).clone());
    else this.shot.visible = false;

    // The inspector, once it has shown itself, and its control ships.
    const active = sim.inspectorActive;
    this.ins.visible = this.insRing.visible = active;
    for (const h of HOSTILE_STATIONS) {
      const m = this.hostileMarks.get(h.id)!;
      m.visible = active && sim.inspector.mode !== 'dry';
      if (m.visible) {
        m.scale.setScalar(px * 7);
        (m.material as THREE.SpriteMaterial).opacity = sim.inspector.contact?.id === h.id ? 1 : 0.6;
        this.place(this.chip('ho-' + h.id, h.name, 'danger'), m.getWorldPosition(this.v).clone(), camera, true, 12, 4);
      } else this.hideChip('ho-' + h.id);
    }
    if (active && insPos) {
      const io = sim.inspector.orbit;
      const ik = `${io.altKm}|${io.incDeg}|${io.raanDeg.toFixed(3)}`;
      if (ik !== this.insRingKey) { this.insRingKey = ik; this.fillRing(this.insRing, io); }
      this.ins.position.copy(insPos);
      this.ins.scale.setScalar(px * 11);
      const near = sim.inspector.rangeKm < 600 && sim.inspector.mode !== 'dry';
      if (near) setSeg(this.threat, satPos, insPos); else this.threat.visible = false;
    } else {
      this.threat.visible = false;
      this.hideChip('ins');
    }
  }
  private trackKey = '';
  private avoid: DOMRect[] = [];
  private avoidAt = 0;
}
