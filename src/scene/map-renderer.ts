import * as THREE from 'three';
import type { Satellite, Marker } from '../types';
import type { AppConfig, MarkerGroup } from '../types';
import { parseHexColor } from '../config';
import { MAP_W, MAP_H, TWO_PI, FP_RINGS, FP_PTS, DEG2RAD, MOON_RADIUS_KM } from '../constants';
import { satColorGl } from '../constants';
import { FP_VERTICES, FP_INDICES, computeFootprintGrid, writeFootprintIndices } from '../astro/footprint';
import { getMapCoordinates } from '../astro/coordinates';
import { calculatePosition } from '../astro/propagator';
import { epochToGmst } from '../astro/epoch';
import { sunDirectionECI } from '../astro/sun-core';
import { earthShadowFactor, isSolarEclipsed, solarEclipsePossible } from '../astro/eclipse';
import { moonPositionECI } from '../astro/moon-observer';
import { calculateSunPosition } from '../astro/sun';
import { calculateMoonPosition } from '../astro/moon';
import { computeApsis2D } from '../astro/apsis';
import { uiStore } from '../stores/ui.svelte';
import { createPinTexture, createDiamondTexture } from './marker-manager';
import { getSpriteIndex } from './sprite-config';
import { uploadVertices } from './upload-vertices';

const _yAxis = new THREE.Vector3(0, 1, 0);
const MAX_HIGHLIGHTS = 20;
const MAX_TRACK_SEGMENTS = 4000;
const FILL_VERTICES = FP_VERTICES * 3; // Three map copies
const BORDER_VERTICES = FP_PTS * 2 * 3;

/** Reserve only what the first visible highlight needs, then grow geometrically.
 * Keep the allocation between hovers. Three can't resize an uploaded attribute,
 * so dispose of the old geometry with both attributes still attached. */
function highlightBuffers(layer: THREE.LineSegments | THREE.Mesh, needed: number, limit: number, indexedFill = false) {
  const capacity = layer.geometry.getAttribute('position')?.count ?? 0;
  if (needed > capacity) {
    const count = Math.min(limit, Math.max(needed, capacity * 2));
    const geometry = new THREE.BufferGeometry();
    for (const name of ['position', 'color']) {
      const attr = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
      geometry.setAttribute(name, attr.setUsage(THREE.DynamicDrawUsage));
    }
    if (indexedFill) {
      const Index = count > 65535 ? Uint32Array : Uint16Array;
      const indices = new Index(count / FP_VERTICES * FP_INDICES);
      geometry.setIndex(new THREE.BufferAttribute(indices, 1).setUsage(THREE.DynamicDrawUsage));
    }
    layer.geometry.dispose();
    layer.geometry = geometry;
  }
  return layer.geometry.attributes as { position: THREE.BufferAttribute; color: THREE.BufferAttribute };
}

export interface MapRendererInit {
  dayTex: THREE.Texture;
  nightTex: THREE.Texture;
  satTex: THREE.Texture;
  spriteCount: number;
  markerGroups: MarkerGroup[];
  overlay: HTMLElement;
  cfg: AppConfig;
}

export interface MapUpdateParams {
  epoch: number;
  gmstDeg: number;
  cfg: AppConfig;
  satellites: Satellite[];
  hoveredSat: Satellite | null;
  selectedSats: Set<Satellite>;
  cam2dZoom: number;
  camera2d: THREE.OrthographicCamera;
}

export class MapRenderer {
  private _tmpPos = new THREE.Vector3();
  private mapPoint = { x: 0, y: 0 };
  private trackPoints: { x: number; y: number; dim: number }[] = [];
  private highlights: (Satellite | null)[] = [];
  private highlightPositions: THREE.Vector3[] = [];
  private highlightEpoch = NaN;
  private highlightGmst = NaN;
  private highlightOffset = NaN;
  private highlightOrbits = NaN;
  private highlightColor = '';
  // 2D scene objects
  mapPlane!: THREE.Mesh;
  mapMaterial!: THREE.ShaderMaterial;
  // Pre-allocated 2D buffers
  private satPoints2d!: THREE.Points;
  private satPosBuffer2d!: THREE.BufferAttribute;
  private satColorBuffer2d!: THREE.BufferAttribute;
  private satSpriteBuffer2d!: THREE.BufferAttribute;
  private maxSatVerts2d = 25000 * 3; // 3 offsets per sat
  private hlTrack2d!: THREE.LineSegments;
  private footprint2dMesh!: THREE.Mesh;
  private footprint2dBorder!: THREE.LineSegments;
  // 2D markers
  private markerPoints2d!: THREE.Points;
  private markerPosBuffer2d!: THREE.BufferAttribute;
  private markerColorBuffer2d!: THREE.BufferAttribute;
  private markerLabels2d: { div: HTMLDivElement; groupId: string; mapX: number; mapY: number }[] = [];
  private markerData2d: { groupId: string; mapX: number; mapY: number; color: THREE.Color }[] = [];
  // 2D apsis
  private apsisPoints2d!: THREE.Points;
  private apsisPosBuffer2d!: THREE.BufferAttribute;
  private apsisColorBuffer2d!: THREE.BufferAttribute;

  constructor(scene2d: THREE.Scene, init: MapRendererInit) {
    const { dayTex, nightTex, satTex, spriteCount, markerGroups, overlay, cfg } = init;

    // 2D map plane
    this.mapMaterial = new THREE.ShaderMaterial({
      uniforms: {
        dayTexture: { value: dayTex },
        nightTexture: { value: nightTex },
        sunDir: { value: new THREE.Vector3(1, 0, 0) },
        moonPos: { value: new THREE.Vector3(0, 0, 0) },
        moonRadius: { value: MOON_RADIUS_KM },
        showNight: { value: 1.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D dayTexture;
        uniform sampler2D nightTexture;
        uniform vec3 sunDir;
        uniform vec3 moonPos;
        uniform float moonRadius;
        uniform float showNight;
        varying vec2 vUv;
        const float EARTH_R = 6371.0;
        const float SUN_ANG_R = 0.00465;
        void main() {
          vec4 day = texture2D(dayTexture, vUv);
          float theta = (vUv.x - 0.5) * 6.28318530718;
          float phi = vUv.y * 3.14159265359;
          vec3 normal = vec3(cos(theta)*sin(phi), cos(phi), -sin(theta)*sin(phi));

          // Solar eclipse shadow
          float eclipseFactor = 1.0;
          float rawIntensity = dot(normal, sunDir);
          if (rawIntensity > -0.15) {
            vec3 surfPos = normal * EARTH_R;
            vec3 toMoon = moonPos - surfPos;
            float moonDist = length(toMoon);
            float sep = acos(clamp(dot(toMoon / moonDist, sunDir), -1.0, 1.0));
            float moonAngR = atan(moonRadius / moonDist);
            eclipseFactor = smoothstep(abs(moonAngR - SUN_ANG_R), moonAngR + SUN_ANG_R, sep);
          }

          // Sunset scattering: 2-stop gradient (deep red → warm orange)
          float scatterMult = smoothstep(-0.15, 0.25, rawIntensity) * smoothstep(0.25, -0.15, rawIntensity);
          vec3 sunsetDeep = vec3(0.85, 0.2, 0.08);
          vec3 sunsetWarm = vec3(1.0, 0.55, 0.2);
          float gradPos = smoothstep(-0.12, 0.12, rawIntensity);
          vec3 sunsetColor = mix(sunsetDeep, sunsetWarm, gradPos);
          vec3 scatteredDay = mix(day.rgb, day.rgb * sunsetColor * 1.5, scatterMult * 0.5);

          if (showNight < 0.5) {
            gl_FragColor = vec4(scatteredDay * eclipseFactor, day.a);
            return;
          }
          vec4 night = texture2D(nightTexture, vUv);
          float blend = smoothstep(-0.15, 0.15, rawIntensity);
          vec4 dayColor = mix(night, vec4(scatteredDay, day.a), eclipseFactor);
          gl_FragColor = mix(night, dayColor, blend);
        }
      `,
      side: THREE.DoubleSide,
    });

    const planeGeo = new THREE.PlaneGeometry(MAP_W, MAP_H);
    // Flip V coords to compensate for flipY=false on textures
    const planeUv = planeGeo.getAttribute('uv') as THREE.BufferAttribute;
    const planeUvArr = planeUv.array as Float32Array;
    for (let i = 1; i < planeUvArr.length; i += 2) {
      planeUvArr[i] = 1.0 - planeUvArr[i];
    }
    planeUv.needsUpdate = true;
    this.mapPlane = new THREE.Mesh(planeGeo, this.mapMaterial);
    scene2d.add(this.mapPlane);

    // Pre-allocate 2D satellite points buffer
    const satGeo2d = new THREE.BufferGeometry();
    this.satPosBuffer2d = new THREE.BufferAttribute(new Float32Array(this.maxSatVerts2d * 3), 3);
    this.satPosBuffer2d.setUsage(THREE.DynamicDrawUsage);
    this.satColorBuffer2d = new THREE.BufferAttribute(new Float32Array(this.maxSatVerts2d * 3), 3);
    this.satColorBuffer2d.setUsage(THREE.DynamicDrawUsage);
    this.satSpriteBuffer2d = new THREE.BufferAttribute(new Float32Array(this.maxSatVerts2d), 1);
    this.satSpriteBuffer2d.setUsage(THREE.DynamicDrawUsage);
    satGeo2d.setAttribute('position', this.satPosBuffer2d);
    satGeo2d.setAttribute('color', this.satColorBuffer2d);
    satGeo2d.setAttribute('spriteIndex', this.satSpriteBuffer2d);
    satGeo2d.setDrawRange(0, 0);
    this.satPoints2d = new THREE.Points(satGeo2d, new THREE.ShaderMaterial({
      uniforms: {
        pointTexture: { value: satTex },
        dpr: { value: window.devicePixelRatio },
        spriteCount: { value: spriteCount },
      },
      vertexShader: /* glsl */ `
        attribute float spriteIndex;
        uniform float dpr;
        varying vec3 vColor;
        varying float vSpriteIndex;
        void main() {
          vColor = color;
          vSpriteIndex = spriteIndex;
          gl_PointSize = 20.0 * dpr;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D pointTexture;
        uniform float spriteCount;
        varying vec3 vColor;
        varying float vSpriteIndex;

        // Sample sprite atlas at local UV (0-1 within sprite cell), clamped to prevent bleed
        float sampleAlpha(vec2 uv) {
          if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
          return texture2D(pointTexture, vec2((vSpriteIndex + uv.x) / spriteCount, uv.y)).a;
        }

        void main() {
          vec2 uv = gl_PointCoord;
          vec2 atlasUV = vec2((vSpriteIndex + uv.x) / spriteCount, uv.y);
          vec4 texel = texture2D(pointTexture, atlasUV);
          if (texel.a > 0.3) {
            gl_FragColor = vec4(vColor * texel.rgb, texel.a);
            return;
          }
          float na = 0.0;
          for (float s = 0.035; s <= 0.07; s += 0.035) {
            na = max(na, max(
              max(sampleAlpha(uv + vec2(s, 0.0)),
                  sampleAlpha(uv - vec2(s, 0.0))),
              max(sampleAlpha(uv + vec2(0.0, s)),
                  sampleAlpha(uv - vec2(0.0, s)))
            ));
            na = max(na, max(
              max(sampleAlpha(uv + vec2(s, s) * 0.707),
                  sampleAlpha(uv - vec2(s, s) * 0.707)),
              max(sampleAlpha(uv + vec2(s, -s) * 0.707),
                  sampleAlpha(uv - vec2(s, -s) * 0.707))
            ));
          }
          if (na > 0.3) {
            gl_FragColor = vec4(0.0, 0.0, 0.0, 0.9);
            return;
          }
          discard;
        }
      `,
      transparent: true, depthTest: false, vertexColors: true,
    }));
    this.satPoints2d.frustumCulled = false;
    scene2d.add(this.satPoints2d);

    // The tracker starts in 3D. No map tracks or footprints until a visible selection or hover.
    this.hlTrack2d = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ transparent: true, vertexColors: true }));
    this.hlTrack2d.visible = false;
    this.hlTrack2d.frustumCulled = false;
    scene2d.add(this.hlTrack2d);

    // 2D footprint mesh (dynamic triangle fill + border, per-vertex color)
    const cFpFill = parseHexColor(cfg.footprintBg);
    this.footprint2dMesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true, opacity: cFpFill.a, side: THREE.DoubleSide, depthWrite: false,
    }));
    this.footprint2dMesh.visible = false;
    this.footprint2dMesh.frustumCulled = false;
    scene2d.add(this.footprint2dMesh);

    const cFpBorder = parseHexColor(cfg.footprintBorder);
    this.footprint2dBorder = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true, opacity: cFpBorder.a,
    }));
    this.footprint2dBorder.visible = false;
    this.footprint2dBorder.frustumCulled = false;
    scene2d.add(this.footprint2dBorder);

    // 2D markers (pre-compute map positions from lat/lon)
    const allMarkers: { groupId: string; mapX: number; mapY: number; color: THREE.Color }[] = [];
    for (const group of markerGroups) {
      const color = new THREE.Color(group.color);
      for (const m of group.markers) {
        const mapX = (m.lon / 360.0) * MAP_W;
        const mapY = (m.lat / 180.0) * MAP_H;
        allMarkers.push({ groupId: group.id, mapX, mapY, color });

        const label = document.createElement('div');
        label.style.cssText = `position:absolute;font-size:11px;color:${group.color};pointer-events:none;white-space:nowrap;display:none;text-shadow:-1px -1px 0 var(--scene-shadow),1px -1px 0 var(--scene-shadow),-1px 1px 0 var(--scene-shadow),1px 1px 0 var(--scene-shadow);`;
        label.textContent = m.name;
        overlay.appendChild(label);
        this.markerLabels2d.push({ div: label, groupId: group.id, mapX, mapY });
      }
    }
    this.markerData2d = allMarkers;

    const maxMarkerVerts = (allMarkers.length + 4) * 3; // 3 offsets per marker + headroom
    const mGeo2d = new THREE.BufferGeometry();
    this.markerPosBuffer2d = new THREE.BufferAttribute(new Float32Array(maxMarkerVerts * 3), 3);
    this.markerPosBuffer2d.setUsage(THREE.DynamicDrawUsage);
    this.markerColorBuffer2d = new THREE.BufferAttribute(new Float32Array(maxMarkerVerts * 3), 3);
    this.markerColorBuffer2d.setUsage(THREE.DynamicDrawUsage);
    mGeo2d.setAttribute('position', this.markerPosBuffer2d);
    mGeo2d.setAttribute('color', this.markerColorBuffer2d);
    mGeo2d.setDrawRange(0, 0);
    const pinTex = createPinTexture();
    this.markerPoints2d = new THREE.Points(mGeo2d, new THREE.PointsMaterial({
      size: 20, sizeAttenuation: false, vertexColors: true, transparent: true, depthTest: false,
      map: pinTex, alphaTest: 0.1,
    }));
    this.markerPoints2d.frustumCulled = false;
    scene2d.add(this.markerPoints2d);

    // 2D apsis points (peri/apo markers on map)
    const maxApsisVerts = MAX_HIGHLIGHTS * 2 * 3; // 20 sats × 2 apsis × 3 offsets
    const apsisGeo2d = new THREE.BufferGeometry();
    this.apsisPosBuffer2d = new THREE.BufferAttribute(new Float32Array(maxApsisVerts * 3), 3);
    this.apsisPosBuffer2d.setUsage(THREE.DynamicDrawUsage);
    this.apsisColorBuffer2d = new THREE.BufferAttribute(new Float32Array(maxApsisVerts * 3), 3);
    this.apsisColorBuffer2d.setUsage(THREE.DynamicDrawUsage);
    apsisGeo2d.setAttribute('position', this.apsisPosBuffer2d);
    apsisGeo2d.setAttribute('color', this.apsisColorBuffer2d);
    apsisGeo2d.setDrawRange(0, 0);
    const diamondTex = createDiamondTexture();
    this.apsisPoints2d = new THREE.Points(apsisGeo2d, new THREE.PointsMaterial({
      size: 12, sizeAttenuation: false, vertexColors: true, transparent: true, depthTest: false,
      map: diamondTex, alphaTest: 0.1,
    }));
    this.apsisPoints2d.frustumCulled = false;
    scene2d.add(this.apsisPoints2d);
  }

  hideMarkerLabels() {
    for (const ml of this.markerLabels2d) ml.div.style.display = 'none';
  }

  updateGroupMarkers(groupId: string, markers: Marker[], color: string, overlay: HTMLElement) {
    // Remove old entries for this group
    for (let i = this.markerLabels2d.length - 1; i >= 0; i--) {
      if (this.markerLabels2d[i].groupId === groupId) {
        this.markerLabels2d[i].div.remove();
        this.markerLabels2d.splice(i, 1);
      }
    }
    this.markerData2d = this.markerData2d.filter(d => d.groupId !== groupId);

    // Add new entries
    const c = new THREE.Color(color);
    for (const m of markers) {
      const mapX = (m.lon / 360.0) * MAP_W;
      const mapY = (m.lat / 180.0) * MAP_H;
      this.markerData2d.push({ groupId, mapX, mapY, color: c });

      const label = document.createElement('div');
      label.style.cssText = `position:absolute;font-size:11px;color:${color};pointer-events:none;white-space:nowrap;display:none;text-shadow:-1px -1px 0 var(--scene-shadow),1px -1px 0 var(--scene-shadow),-1px 1px 0 var(--scene-shadow),1px 1px 0 var(--scene-shadow);`;
      label.textContent = m.name;
      overlay.appendChild(label);
      this.markerLabels2d.push({ div: label, groupId, mapX, mapY });
    }

    // Reallocate buffers if needed
    const needed = this.markerData2d.length * 3 * 3;
    if (needed > (this.markerPosBuffer2d.array as Float32Array).length) {
      const geo = this.markerPoints2d.geometry;
      this.markerPosBuffer2d = new THREE.BufferAttribute(new Float32Array(needed + 12), 3);
      this.markerPosBuffer2d.setUsage(THREE.DynamicDrawUsage);
      this.markerColorBuffer2d = new THREE.BufferAttribute(new Float32Array(needed + 12), 3);
      this.markerColorBuffer2d.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', this.markerPosBuffer2d);
      geo.setAttribute('color', this.markerColorBuffer2d);
    }
  }

  detectHover(
    mousePos: THREE.Vector2,
    camera2d: THREE.OrthographicCamera,
    satellites: Satellite[],
    gmstDeg: number,
    cfg: AppConfig,
    hideUnselected: boolean,
    selectedSats: Set<Satellite>,
    touchCount: number,
  ): Satellite | null {
    // Convert mouse position to world 2D coords (screen Y is inverted vs Three.js Y)
    const mouseWorldX = camera2d.left + (mousePos.x / window.innerWidth) * (camera2d.right - camera2d.left);
    const mouseWorldY = camera2d.top + (mousePos.y / window.innerHeight) * (camera2d.bottom - camera2d.top);

    // The zoom is already in the visible frustum. Express the radius in
    // CSS pixels so rotating a phone doesn't shrink the same tap target.
    const radiusPx = touchCount > 0 || 'ontouchstart' in window ? 24 : 12;
    const worldPerPx = (camera2d.top - camera2d.bottom) / window.innerHeight;
    let closestSq = (radiusPx * worldPerPx) ** 2;
    let hoveredSat: Satellite | null = null;

    for (const sat of satellites) {
      if (sat.decayed) continue;
      if (hideUnselected && selectedSats.size > 0 && !selectedSats.has(sat)) continue;

      const mc = getMapCoordinates(sat.currentPos, gmstDeg, cfg.earthRotationOffset, this.mapPoint);
      // Check all 3 x-offsets for wrap-around
      const dy = -mc.y - mouseWorldY;
      if (dy * dy >= closestSq) continue;
      for (let off = -MAP_W; off <= MAP_W; off += MAP_W) {
        const dx = mc.x + off - mouseWorldX;
        const distSq = dx * dx + dy * dy;
        if (distSq < closestSq) {
          closestSq = distSq;
          hoveredSat = sat;
        }
      }
    }

    return hoveredSat;
  }

  /** Tracks, footprints and apsides are in map coordinates. Panning or
   * zooming a paused map only changes the camera, even across a 3D visit. */
  private updateHighlights({ epoch, gmstDeg, cfg, selectedSats, hoveredSat }: MapUpdateParams) {
    const hlSats = this.highlights;
    const hiddenIds = uiStore.hiddenSelectedSats;
    let changed = epoch !== this.highlightEpoch || gmstDeg !== this.highlightGmst ||
      cfg.earthRotationOffset !== this.highlightOffset || cfg.orbitsToDraw !== this.highlightOrbits ||
      cfg.orbitHighlighted !== this.highlightColor;
    let count = 0, visibleCount = 0;
    const add = (sat: Satellite) => {
      // Hidden entries retain their palette slot. A catalogue refresh replaces
      // the satellite object, while normal propagation mutates its position.
      const visible = hiddenIds.has(sat.noradId) ? null : sat;
      if (hlSats[count] !== visible) changed = true;
      if (visible) {
        const prev = this.highlightPositions[count] ??= new THREE.Vector3();
        if (!prev.equals(sat.currentPos)) changed = true;
        prev.copy(sat.currentPos);
        visibleCount++;
      }
      hlSats[count++] = visible;
    };
    for (const sat of selectedSats) {
      if (count === MAX_HIGHLIGHTS) break;
      add(sat);
    }
    if (hoveredSat && !selectedSats.has(hoveredSat) && count < MAX_HIGHLIGHTS) add(hoveredSat);
    if (!changed && hlSats.length === count) return;
    hlSats.length = count;
    this.highlightEpoch = epoch;
    this.highlightGmst = gmstDeg;
    this.highlightOffset = cfg.earthRotationOffset;
    this.highlightOrbits = cfg.orbitsToDraw;
    this.highlightColor = cfg.orbitHighlighted;

    // Ground tracks for all highlighted sats (rainbow colors, eclipse-dimmed)
    if (visibleCount && Number.isFinite(cfg.orbitsToDraw)) {
      const cHL = parseHexColor(cfg.orbitHighlighted);
      const segments = Math.min(MAX_TRACK_SEGMENTS, Math.max(50, Math.floor(400 * cfg.orbitsToDraw)));
      const track = highlightBuffers(this.hlTrack2d, visibleCount * segments * 6, MAX_HIGHLIGHTS * MAX_TRACK_SEGMENTS * 6);
      const arr = track.position.array as Float32Array;
      const col = track.color.array as Float32Array;
      let vi = 0;

      // Sun direction + Moon position in render-space for eclipse checks
      const sunEci = sunDirectionECI(epoch);
      const sunRender = { x: sunEci.x, y: sunEci.z, z: -sunEci.y };
      const moonEci = moonPositionECI(epoch);
      const moonRender = { x: moonEci.x, y: moonEci.z, z: -moonEci.y };
      const checkSolarEclipse = solarEclipsePossible(moonRender, sunRender);
      const ECLIPSE_DIM = 0.3;

      for (let si = 0; si < hlSats.length; si++) {
        const sat = hlSats[si];
        if (!sat) continue;
        const [cr, cg, cb] = satColorGl(si);
        const periodDays = TWO_PI / sat.meanMotion / 86400.0;
        const timeStep = (periodDays * cfg.orbitsToDraw) / segments;

        const trackPts = this.trackPoints;
        for (let j = 0; j <= segments; j++) {
          const t = epoch + j * timeStep;
          calculatePosition(sat, t, this._tmpPos);
          const gm = epochToGmst(t);
          const point = trackPts[j] ??= { x: 0, y: 0, dim: 0 };
          getMapCoordinates(this._tmpPos, gm, cfg.earthRotationOffset, point);
          let shadowFactor = earthShadowFactor(this._tmpPos.x, this._tmpPos.y, this._tmpPos.z, sunRender);
          if (shadowFactor >= 1.0 && checkSolarEclipse && isSolarEclipsed(this._tmpPos.x, this._tmpPos.y, this._tmpPos.z, moonRender, sunRender)) shadowFactor = 0.0;
          point.dim = ECLIPSE_DIM + shadowFactor * (1.0 - ECLIPSE_DIM);
        }

        for (let off = -1; off <= 1; off++) {
          const xOff = off * MAP_W;
          for (let j = 1; j <= segments; j++) {
            if (vi + 6 > arr.length) break;
            if (Math.abs(trackPts[j].x - trackPts[j - 1].x) < MAP_W * 0.6) {
              const d0 = trackPts[j - 1].dim, d1 = trackPts[j].dim;
              arr[vi] = trackPts[j - 1].x + xOff; arr[vi+1] = -trackPts[j - 1].y; arr[vi+2] = 0.02;
              col[vi] = cr * d0; col[vi+1] = cg * d0; col[vi+2] = cb * d0;
              vi += 3;
              arr[vi] = trackPts[j].x + xOff; arr[vi+1] = -trackPts[j].y; arr[vi+2] = 0.02;
              col[vi] = cr * d1; col[vi+1] = cg * d1; col[vi+2] = cb * d1;
              vi += 3;
            }
          }
        }
      }

      uploadVertices(track.position, vi / 3);
      uploadVertices(track.color, vi / 3);
      this.hlTrack2d.geometry.setDrawRange(0, vi / 3);
      const mat = this.hlTrack2d.material as THREE.LineBasicMaterial;
      mat.color.setRGB(1, 1, 1); // vertex colors handle tinting
      mat.opacity = cHL.a;
      this.hlTrack2d.visible = vi > 0;
    } else {
      this.hlTrack2d.visible = false;
    }

    // 2D footprints for highlighted sats (per-sat orbit color)
    if (visibleCount) {
      const fill = highlightBuffers(this.footprint2dMesh, visibleCount * FILL_VERTICES, MAX_HIGHLIGHTS * FILL_VERTICES, true);
      const index = this.footprint2dMesh.geometry.index!;
      const indices = index.array as Uint16Array | Uint32Array;
      const border = highlightBuffers(this.footprint2dBorder, visibleCount * BORDER_VERTICES, MAX_HIGHLIGHTS * BORDER_VERTICES);
      const fpArr = fill.position.array as Float32Array;
      const fpCol = fill.color.array as Float32Array;
      const bArr = border.position.array as Float32Array;
      const bCol = border.color.array as Float32Array;
      let fvi = 0, bvi = 0, indexCount = 0;

      for (let si = 0; si < hlSats.length; si++) {
        const sat = hlSats[si];
        if (!sat) continue;
        const [cr, cg, cb] = satColorGl(si);
        const grid2d = computeFootprintGrid(sat.currentPos);
        if (!grid2d) continue;

        // Project in place before duplicating the map. Keep full precision
        // for seam tests, even when a point is within a pixel of the date line.
        for (const ring of grid2d) {
          for (const pt of ring) getMapCoordinates(pt, gmstDeg, cfg.earthRotationOffset, pt);
        }

        for (let off = -1; off <= 1; off++) {
          const xOff = off * MAP_W;
          indexCount = writeFootprintIndices(indices, indexCount, fvi / 3, grid2d);
          for (const ring of grid2d) {
            for (const pt of ring) {
              fpArr[fvi] = pt.x + xOff; fpArr[fvi+1] = -pt.y; fpArr[fvi+2] = 0.01;
              fpCol[fvi] = cr; fpCol[fvi+1] = cg; fpCol[fvi+2] = cb; fvi += 3;
            }
          }

          // Border ring (outermost)
          const outerRing = grid2d[FP_RINGS];
          for (let k = 0; k < FP_PTS; k++) {
            const next = (k + 1) % FP_PTS;
            if (Math.abs(outerRing[k].x - outerRing[next].x) > MAP_W * 0.4) continue;
            if (bvi + 6 > bArr.length) break;
            bArr[bvi] = outerRing[k].x + xOff; bArr[bvi+1] = -outerRing[k].y; bArr[bvi+2] = 0.015;
            bCol[bvi] = cr; bCol[bvi+1] = cg; bCol[bvi+2] = cb; bvi += 3;
            bArr[bvi] = outerRing[next].x + xOff; bArr[bvi+1] = -outerRing[next].y; bArr[bvi+2] = 0.015;
            bCol[bvi] = cr; bCol[bvi+1] = cg; bCol[bvi+2] = cb; bvi += 3;
          }
        }
      }

      uploadVertices(fill.position, fvi / 3);
      uploadVertices(fill.color, fvi / 3);
      uploadVertices(index, indexCount);
      this.footprint2dMesh.geometry.setDrawRange(0, indexCount);
      this.footprint2dMesh.visible = indexCount > 0;

      uploadVertices(border.position, bvi / 3);
      uploadVertices(border.color, bvi / 3);
      this.footprint2dBorder.geometry.setDrawRange(0, bvi / 3);
      this.footprint2dBorder.visible = bvi > 0;
    } else {
      this.footprint2dMesh.visible = false;
      this.footprint2dBorder.visible = false;
    }

    // 2D apsis markers (peri/apo dots on map)
    {
      const aPos = this.apsisPosBuffer2d.array as Float32Array;
      const aCol = this.apsisColorBuffer2d.array as Float32Array;
      let ai = 0;
      const periColor = { r: 0.529, g: 0.808, b: 0.922 }; // #87ceeb
      const apoColor = { r: 1.0, g: 0.647, b: 0.0 };       // #ffa500

      for (const sat of hlSats) {
        if (!sat) continue;
        const peri = computeApsis2D(sat, epoch, false, cfg.earthRotationOffset);
        const apo = computeApsis2D(sat, epoch, true, cfg.earthRotationOffset);

        for (let off = -1; off <= 1; off++) {
          if (ai + 6 > aPos.length) break;
          aPos[ai] = peri.x + off * MAP_W; aPos[ai + 1] = -peri.y; aPos[ai + 2] = 0.03;
          aCol[ai] = periColor.r; aCol[ai + 1] = periColor.g; aCol[ai + 2] = periColor.b;
          ai += 3;
          aPos[ai] = apo.x + off * MAP_W; aPos[ai + 1] = -apo.y; aPos[ai + 2] = 0.03;
          aCol[ai] = apoColor.r; aCol[ai + 1] = apoColor.g; aCol[ai + 2] = apoColor.b;
          ai += 3;
        }
      }

      uploadVertices(this.apsisPosBuffer2d, ai / 3);
      uploadVertices(this.apsisColorBuffer2d, ai / 3);
      this.apsisPoints2d.geometry.setDrawRange(0, ai / 3);
    }
  }

  update(params: MapUpdateParams) {
    const { epoch, gmstDeg, cfg, satellites, hoveredSat, selectedSats, cam2dZoom, camera2d } = params;

    // Update map shader sun + moon direction for terminator and eclipse shadow
    this.mapMaterial.uniforms.showNight.value = cfg.showNightLights ? 1.0 : 0.0;
    const earthRotRad = (gmstDeg + cfg.earthRotationOffset) * DEG2RAD;
    const yAxis = _yAxis;
    this.mapMaterial.uniforms.sunDir.value.copy(calculateSunPosition(epoch)).applyAxisAngle(yAxis, -earthRotRad);
    this.mapMaterial.uniforms.moonPos.value.copy(calculateMoonPosition(epoch)).applyAxisAngle(yAxis, -earthRotRad);

    this.updateHighlights(params);

    // 2D markers (pin-shaped, offset up so tip = actual position)
    {
      const PIN_SIZE = 20;
      const mPos = this.markerPosBuffer2d.array as Float32Array;
      const mCol = this.markerColorBuffer2d.array as Float32Array;
      let mi = 0;

      // Offset point center up by half pin size so tip aligns with position
      const worldPerPx = (camera2d.top - camera2d.bottom) / window.innerHeight;
      const yOff = (PIN_SIZE / 2) * worldPerPx;

      for (const md of this.markerData2d) {
        const visible = uiStore.markerVisibility[md.groupId] ?? false;
        if (!visible) continue;
        for (let off = -1; off <= 1; off++) {
          if (mi + 3 > mPos.length) break;
          mPos[mi] = md.mapX + off * MAP_W; mPos[mi + 1] = md.mapY + yOff; mPos[mi + 2] = 0.04;
          mCol[mi] = md.color.r; mCol[mi + 1] = md.color.g; mCol[mi + 2] = md.color.b;
          mi += 3;
        }
      }

      uploadVertices(this.markerPosBuffer2d, mi / 3);
      uploadVertices(this.markerColorBuffer2d, mi / 3);
      this.markerPoints2d.geometry.setDrawRange(0, mi / 3);

      // Position marker labels
      const showLabels = cam2dZoom > 0.5;
      const camL = camera2d.left, camR = camera2d.right;
      const camT = camera2d.top, camB = camera2d.bottom;
      const vw = window.innerWidth, vh = window.innerHeight;
      for (const ml of this.markerLabels2d) {
        const visible = (uiStore.markerVisibility[ml.groupId] ?? false) && showLabels;
        if (!visible) {
          ml.div.style.display = 'none';
          continue;
        }
        // Find best x-offset for this marker relative to camera center
        const camCenterX = (camL + camR) / 2;
        let bestX = ml.mapX;
        for (const off of [-MAP_W, 0, MAP_W]) {
          if (Math.abs(ml.mapX + off - camCenterX) < Math.abs(bestX - camCenterX)) bestX = ml.mapX + off;
        }
        const nx = (bestX - camL) / (camR - camL);
        const ny = (ml.mapY - camT) / (camB - camT);
        if (nx < -0.1 || nx > 1.1 || ny < -0.1 || ny > 1.1) {
          ml.div.style.display = 'none';
          continue;
        }
        ml.div.style.display = 'block';
        ml.div.style.left = `${nx * vw + 8}px`;
        ml.div.style.top = `${ny * vh - PIN_SIZE}px`;
      }
    }

    // Satellite dots on map (rainbow colors for selected, hover = brighter)
    const hiddenIds = uiStore.hiddenSelectedSats;
    const cNorm = parseHexColor(cfg.satNormal);

    // Build rainbow map for selected sats (index matches orbit color)
    // Hidden sats advance index but get no color entry
    const selColorMap2d = new Map<Satellite, number[]>();
    let selIdx2d = 0;
    for (const s of selectedSats) {
      if (!hiddenIds.has(s.noradId)) {
        selColorMap2d.set(s, satColorGl(selIdx2d) as unknown as number[]);
      }
      selIdx2d++;
    }

    const posArr = this.satPosBuffer2d.array as Float32Array;
    const colArr = this.satColorBuffer2d.array as Float32Array;
    const sprArr = this.satSpriteBuffer2d.array as Float32Array;
    let si = 0;
    for (const sat of satellites) {
      if (si + 9 > this.maxSatVerts2d * 3) break;
      const mc = getMapCoordinates(sat.currentPos, gmstDeg, cfg.earthRotationOffset, this.mapPoint);
      const rainbow = selColorMap2d.get(sat);
      const isHov = sat === hoveredSat;
      let cr: number, cg: number, cb: number;
      if (rainbow) {
        const b = isHov ? 1.5 : 1.0;
        cr = rainbow[0] * b; cg = rainbow[1] * b; cb = rainbow[2] * b;
      } else if (isHov) {
        const rc = satColorGl(selectedSats.size);
        cr = rc[0] * 0.9; cg = rc[1] * 0.9; cb = rc[2] * 0.9;
      } else {
        cr = cNorm.r; cg = cNorm.g; cb = cNorm.b;
      }

      const sprIdx = getSpriteIndex(sat);
      for (let off = -1; off <= 1; off++) {
        posArr[si] = mc.x + off * MAP_W; posArr[si + 1] = -mc.y; posArr[si + 2] = 0.05;
        colArr[si] = cr; colArr[si + 1] = cg; colArr[si + 2] = cb;
        sprArr[si / 3] = sprIdx;
        si += 3;
      }
    }

    uploadVertices(this.satPosBuffer2d, si / 3);
    uploadVertices(this.satColorBuffer2d, si / 3);
    uploadVertices(this.satSpriteBuffer2d, si / 3);
    this.satPoints2d.geometry.setDrawRange(0, si / 3);
  }
}
