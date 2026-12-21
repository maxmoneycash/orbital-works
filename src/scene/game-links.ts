/**
 * Command on the globe: what the mission is doing, drawn the way the tracker
 * draws a telemetry downlink. A line from your station to LOOKOUT-1 while it
 * is in contact, with packets running down it (and up it when orders go up);
 * a red line from a jammer that is blocking the uplink; a flash from the
 * satellite to a site when it takes a picture; rings on the satellite when it
 * burns, docks or is dazzled; a red halo while the inspector is close enough
 * to dazzle it, and a red dashed line from it while it closes in; a dashed
 * line to the satellite a rendezvous is closing on.
 *
 * Everything is placed in the scene's own frame each frame: ground points
 * from latitude and longitude turned with the Earth, satellites from their
 * catalogue positions. Flashes run on wall-clock time, so they read the same
 * at any clock speed.
 */
import * as THREE from 'three';
import { latLonToSurface } from '../astro/coordinates';
import type { Sim, Place } from '../game/sim';
import { dotTexture, ringTexture } from './telemetry-layer';

const STATION = new THREE.Color('#66aaff');
const JAM = new THREE.Color('#ff6666');
const HOME = new THREE.Color('#44ff44');
const SHOT = new THREE.Color('#ffffff');
const BURN = new THREE.Color('#ffb347');
const PACKETS = 10;
const SHOT_PACKETS = 7;
const SHOT_MS = 1800;
/** A rendezvous line is drawn while the target is this close along the orbit: past it the chord would cut through the Earth. */
const RV_LINE_DEG = 40;
/** The inspector's line shows inside this range: past it the chord would cut through the Earth. */
const THREAT_KM = 4000;

interface Pulse { at: 'sat' | Place; color: THREE.Color; born: number; dur: number; size: number }
interface Burst { color: THREE.Color; up: boolean; born: number; dur: number }

export class GameLinksLayer {
  readonly group = new THREE.Group();
  private dot = dotTexture();
  private ring = ringTexture();
  private contactLine: THREE.Line;
  private jamLine: THREE.Line;
  private shotLine: THREE.Line;
  private rvLine: THREE.Line;
  private threatLine: THREE.Line;
  private packets: THREE.Points;
  private shotPackets: THREE.Points;
  private shotGlow: THREE.Sprite;
  private stationRing: THREE.Sprite;
  private jamRing: THREE.Sprite;
  private halo: THREE.Sprite;
  private pulseSprites: THREE.Sprite[] = [];
  private pulses: Pulse[] = [];
  private burst: Burst | null = null;
  private shot: { site: Place; born: number } | null = null;
  // What the sim looked like last frame, to see what just happened.
  private last: { sim: Sim | null; hits: number; home: number; dv: number; imaging: string; rvIdx: number; evades: number; dry: boolean } =
    { sim: null, hits: 0, home: 0, dv: 0, imaging: '', rvIdx: 0, evades: 0, dry: false };
  private sat = new THREE.Vector3();
  private stn = new THREE.Vector3();
  private v = new THREE.Vector3();

  constructor() {
    this.group.visible = false;
    this.group.renderOrder = 5;
    const line = (color: THREE.Color, dashed = false) => {
      const m = dashed
        ? new THREE.LineDashedMaterial({ color, dashSize: 0.03, gapSize: 0.025, transparent: true, depthWrite: false })
        : new THREE.LineBasicMaterial({ color, transparent: true, depthWrite: false });
      const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, 1e-3)]), m);
      l.frustumCulled = false;
      l.visible = false;
      return l;
    };
    this.contactLine = line(STATION);
    this.jamLine = line(JAM, true);
    this.shotLine = line(SHOT);
    this.rvLine = line(SHOT, true);
    this.threatLine = line(JAM, true);
    const sprite = (map: THREE.Texture, color: THREE.Color) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, color: color.clone(), transparent: true, depthWrite: false }));
      s.visible = false;
      return s;
    };
    this.stationRing = sprite(this.ring, STATION);
    this.jamRing = sprite(this.ring, JAM);
    this.halo = sprite(this.ring, JAM);
    for (let i = 0; i < 6; i++) this.pulseSprites.push(sprite(this.ring, SHOT));
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PACKETS * 3), 3));
    this.packets = new THREE.Points(pg, new THREE.PointsMaterial({ map: this.dot, color: STATION.clone(), size: 8, sizeAttenuation: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.packets.frustumCulled = false;
    this.packets.visible = false;
    // A picture: a flash of light on the site, and the image climbing to the satellite.
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SHOT_PACKETS * 3), 3));
    this.shotPackets = new THREE.Points(sg, new THREE.PointsMaterial({ map: this.dot, color: SHOT.clone(), size: 9, sizeAttenuation: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.shotPackets.frustumCulled = false;
    this.shotPackets.visible = false;
    this.shotGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.dot, color: SHOT.clone(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.shotGlow.visible = false;
    this.group.add(this.contactLine, this.jamLine, this.shotLine, this.rvLine, this.threatLine, this.packets, this.shotPackets, this.shotGlow, this.stationRing, this.jamRing, this.halo, ...this.pulseSprites);
  }

  private ground(p: Place, gmstDeg: number, offsetDeg: number, out: THREE.Vector3) {
    return out.copy(latLonToSurface(p.lat, p.lon, gmstDeg, offsetDeg)).multiplyScalar(1.002);
  }

  private setLine(l: THREE.Line, a: THREE.Vector3, b: THREE.Vector3, opacity: number) {
    const pos = l.geometry.getAttribute('position') as THREE.BufferAttribute;
    pos.setXYZ(0, a.x, a.y, a.z);
    pos.setXYZ(1, b.x, b.y, b.z);
    pos.needsUpdate = true;
    if (l.material instanceof THREE.LineDashedMaterial) l.computeLineDistances();
    (l.material as THREE.LineBasicMaterial).opacity = opacity;
    l.visible = opacity > 0.01;
  }

  private pulse(at: Pulse['at'], color: THREE.Color, dur = 1400, size = 26) {
    this.pulses.push({ at, color, born: performance.now(), dur, size });
    if (this.pulses.length > this.pulseSprites.length) this.pulses.shift();
  }

  /** What changed in the sim since the last frame, as flashes. */
  private events(sim: Sim) {
    const l = this.last, rv = sim.rv, dry = sim.inspector.mode === 'dry';
    const imaging = sim.imaging ? `${sim.imaging.id}@${sim.imagingUntil}` : '';
    if (l.sim !== sim) {
      Object.assign(l, { sim, hits: sim.hits, home: sim.home, dv: sim.dv, imaging, rvIdx: rv?.idx ?? 0, evades: rv?.evades ?? 0, dry });
      this.burst = null;
      this.shot = null;
      this.pulses = [];
      return;
    }
    const now = performance.now();
    if (sim.dv < l.dv - 0.01) {
      // A burn went up: packets climb the link and the engine lights.
      this.pulse('sat', BURN, 1300, 22);
      if (sim.contact) this.burst = { color: BURN, up: true, born: now, dur: 1500 };
    }
    if (sim.home > l.home && sim.contact) {
      this.burst = { color: HOME, up: false, born: now, dur: 1800 };
      this.pulse(sim.contact, HOME, 1800, 30);
    }
    if (imaging && imaging !== l.imaging && sim.imaging) {
      this.shot = { site: sim.imaging, born: now };
      this.pulse(sim.imaging, SHOT, SHOT_MS, 40);
    }
    if (sim.hits > l.hits) { this.pulse('sat', JAM, 1700, 34); this.pulse('sat', JAM, 2300, 48); }
    if (rv && rv.idx > l.rvIdx) { this.pulse('sat', HOME, 1800, 34); this.pulse('sat', HOME, 2400, 50); }
    if (rv && rv.evades < l.evades) this.pulse('sat', JAM, 1500, 30);
    if (dry && !l.dry) this.pulse('sat', HOME, 1600, 30);
    Object.assign(l, { hits: sim.hits, home: sim.home, dv: sim.dv, imaging, rvIdx: rv?.idx ?? 0, evades: rv?.evades ?? 0, dry });
  }

  /**
   * `sat`, `ins` and `tgt` are LOOKOUT-1, the inspector and the rendezvous
   * target in scene units, or null where there is none.
   */
  update(sim: Sim | null, show: boolean, sat: THREE.Vector3 | null, ins: THREE.Vector3 | null, tgt: THREE.Vector3 | null, gmstDeg: number, offsetDeg: number, camera: THREE.Camera) {
    if (!sim || !show || !sat || sat.lengthSq() === 0) {
      this.group.visible = false;
      if (!sim) this.last.sim = null;
      return;
    }
    this.group.visible = true;
    this.events(sim);
    this.sat.copy(sat);
    const now = performance.now();
    const px = camera.position.length() * 0.0016;
    const over = !!sim.outcome;

    // In contact: the link, its packets, a ring on the station.
    const contact = over ? null : sim.contact;
    if (contact) {
      this.ground(contact, gmstDeg, offsetDeg, this.stn);
      this.setLine(this.contactLine, this.stn, this.sat, 0.8);
      const k = ((now / 1800) % 1);
      this.stationRing.visible = true;
      this.stationRing.position.copy(this.stn);
      this.stationRing.scale.setScalar(px * (6 + 18 * k));
      (this.stationRing.material as THREE.SpriteMaterial).opacity = 0.8 * (1 - k);
    } else {
      this.contactLine.visible = false;
      this.stationRing.visible = false;
    }

    // Packets: a slow trickle down while in contact; a burst up or down when something goes over the link.
    const b = this.burst && now - this.burst.born < this.burst.dur && contact ? this.burst : null;
    if (!b) this.burst = null;
    if (contact) {
      const n = b ? PACKETS : 4, period = b ? 700 : 2400;
      const arr = (this.packets.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
      for (let i = 0; i < n; i++) {
        const u = ((now / period) + i / n) % 1, f = b?.up ? u : 1 - u;
        // f: 0 at the station, 1 at the satellite.
        arr[i * 3] = this.stn.x + (this.sat.x - this.stn.x) * f;
        arr[i * 3 + 1] = this.stn.y + (this.sat.y - this.stn.y) * f;
        arr[i * 3 + 2] = this.stn.z + (this.sat.z - this.stn.z) * f;
      }
      this.packets.geometry.setDrawRange(0, n);
      this.packets.geometry.getAttribute('position').needsUpdate = true;
      const m = this.packets.material as THREE.PointsMaterial;
      m.color.copy(b ? b.color : STATION);
      m.size = b ? 10 : 7;
      m.opacity = b ? 1 : 0.85;
      this.packets.visible = true;
    } else {
      this.packets.visible = false;
    }

    // A jammer that sees the satellite while a station does: the uplink is blocked.
    const jam = !over && contact && sim.jammedBy ? sim.jammedBy : null;
    if (jam) {
      this.ground(jam, gmstDeg, offsetDeg, this.v);
      this.setLine(this.jamLine, this.v, this.sat, 0.85);
      const k = ((now / 900) % 1);
      this.jamRing.visible = true;
      this.jamRing.position.copy(this.v);
      this.jamRing.scale.setScalar(px * (6 + 16 * k));
      (this.jamRing.material as THREE.SpriteMaterial).opacity = 0.9 * (1 - k);
    } else {
      this.jamLine.visible = false;
      this.jamRing.visible = false;
    }

    // A picture: a flash of light on the site, the line of sight to it, and the image climbing up it.
    if (this.shot) {
      const k = (now - this.shot.born) / SHOT_MS;
      if (k >= 1) { this.shot = null; }
      else {
        const site = this.ground(this.shot.site, gmstDeg, offsetDeg, this.v);
        this.setLine(this.shotLine, this.sat, site, 0.95 * (1 - k) * (1 - k));
        const flash = Math.min(1, k / 0.12) * (1 - k) * (1 - k);
        this.shotGlow.visible = true;
        this.shotGlow.position.copy(site);
        this.shotGlow.scale.setScalar(px * (14 + 26 * Math.min(1, k * 3)));
        (this.shotGlow.material as THREE.SpriteMaterial).opacity = flash;
        const arr = (this.shotPackets.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
        for (let i = 0; i < SHOT_PACKETS; i++) {
          // Packets leave the site one after another and rise to the satellite.
          const f = Math.min(1, Math.max(0, (k * 1.6 - i * 0.09)));
          arr[i * 3] = site.x + (this.sat.x - site.x) * f;
          arr[i * 3 + 1] = site.y + (this.sat.y - site.y) * f;
          arr[i * 3 + 2] = site.z + (this.sat.z - site.z) * f;
        }
        this.shotPackets.geometry.getAttribute('position').needsUpdate = true;
        (this.shotPackets.material as THREE.PointsMaterial).opacity = Math.min(1, (1 - k) * 2);
        this.shotPackets.visible = true;
      }
    }
    if (!this.shot) { this.shotLine.visible = false; this.shotGlow.visible = false; this.shotPackets.visible = false; }

    // The inspector close enough to dazzle the camera: a red halo that breathes.
    const ir = sim.inspector;
    const danger = !over && !sim.rv && ins && ir.mode !== 'dormant' && ir.mode !== 'dry' && ir.rangeKm <= sim.r.dazzleKm;
    if (danger) {
      const k = 0.5 + 0.5 * Math.sin(now / 260);
      this.halo.visible = true;
      this.halo.position.copy(this.sat);
      this.halo.scale.setScalar(px * (15 + 3 * k));
      (this.halo.material as THREE.SpriteMaterial).opacity = 0.45 + 0.35 * k;
    } else this.halo.visible = false;

    // The inspector on its way: a red dashed line from it, brighter as it closes.
    const hunting = !over && !sim.rv && ins && ins.lengthSq() > 0 && (ir.mode === 'chase' || ir.mode === 'shadow') && ir.rangeKm < THREAT_KM;
    if (hunting) this.setLine(this.threatLine, ins!, this.sat, 0.3 + 0.55 * (1 - ir.rangeKm / THREAT_KM));
    else this.threatLine.visible = false;

    // A rendezvous closing in: a dashed line to the satellite it is flying to.
    const gap = sim.rv ? Math.abs(sim.rv.gapDeg) : Infinity;
    if (!over && tgt && tgt.lengthSq() > 0 && gap < RV_LINE_DEG) this.setLine(this.rvLine, this.sat, tgt, 0.25 + 0.45 * (1 - gap / RV_LINE_DEG));
    else this.rvLine.visible = false;

    // Rings: burns, dockings, dazzles, pictures, downlinks.
    this.pulses = this.pulses.filter((p) => now - p.born < p.dur);
    this.pulseSprites.forEach((s, i) => {
      const p = this.pulses[i];
      if (!p) { s.visible = false; return; }
      const k = (now - p.born) / p.dur;
      s.visible = true;
      if (p.at === 'sat') s.position.copy(this.sat); else this.ground(p.at, gmstDeg, offsetDeg, s.position);
      s.scale.setScalar(px * (5 + p.size * (1 - (1 - k) * (1 - k))));
      const m = s.material as THREE.SpriteMaterial;
      m.color.copy(p.color);
      m.opacity = 0.95 * (1 - k);
    });
  }
}
