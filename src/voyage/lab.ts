/** A bench for the pictures-into-places renderer. Development only: /voyage-lab.html */
import * as THREE from 'three';
import { Gas } from './gas';
import { loadPlace } from './load';
import { Sky } from './stars';

const q = new URLSearchParams(location.search), id = q.get('place') ?? 'carina';
const canvas = document.querySelector('canvas')!, r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
r.autoClear = false; r.outputColorSpace = THREE.LinearSRGBColorSpace;
const cam = new THREE.PerspectiveCamera(50, 1, 0.002, 60), gas = new Gas(+(q.get('steps') ?? 96));
const scene = new THREE.Scene();
const show = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, uniforms: { t: gas.light },
  vertexShader: 'in vec3 position; out vec2 v; void main(){ v=position.xy*.5+.5; gl_Position=vec4(position.xy,1.,1.); }',
  fragmentShader: 'precision highp float; in vec2 v; out vec4 o; uniform sampler2D t; void main(){ vec3 c=texture(t,v).rgb; o=vec4(sqrt(c),1.); }' }));
show.frustumCulled = false; scene.add(show);
const w = window as unknown as Record<string, unknown>;
if (!q.get('fly')) (async () => {
  const p = await loadPlace(id, r); gas.use(p); const sky = new Sky(p, gas); 
  w.lab = {
    size(cw: number, ch: number, k = 0.5) { r.setPixelRatio(1); r.setSize(cw, ch, false); canvas.style.width = cw + 'px'; canvas.style.height = ch + 'px'; gas.size(cw, ch, k); cam.aspect = cw / ch; sky.size(cw, ch); },
    u: gas.mat.uniforms, cam, sky,
    /** Look from a point toward a point; both x, y in half heights. */
    look(px: number, py: number, pz: number, tx: number, ty: number, tz: number, fov = 50) {
      cam.fov = fov; cam.up.set(0, 1, 0); cam.position.set(px, py, pz); cam.lookAt(tx, ty, tz); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
      gas.draw(r, cam); r.clear(); r.render(scene, cam); sky.draw(r, cam); const gl = r.getContext(); return canvas.toDataURL('image/jpeg', 0.88);
    },
    time(n = 10) { const gl = r.getContext() as WebGL2RenderingContext, px = new Uint8Array(4), a = performance.now(); for (let i = 0; i < n; i++) { gas.draw(r, cam); r.clear(); r.render(scene, cam); sky.draw(r, cam); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); } return (performance.now() - a) / n; },
  };
  document.title = 'ready ' + id;
})().catch((e) => { document.title = 'failed ' + e; console.error(e); });

// The place itself, stepped by hand: /voyage-lab.html?fly=carina
import { Voyage } from './engine';
import { placeById } from './places';
if (q.get('fly')) (async () => {
  const c = document.createElement('canvas'); document.body.prepend(c); canvas.remove();
  const v = new Voyage(c, q.has('lite')); w.voy = v;
  const fit = () => { v.size(innerWidth, innerHeight, +(q.get('dpr') ?? 1)); c.style.width = innerWidth + 'px'; c.style.height = innerHeight + 'px'; }; fit(); w.fit = fit;
  await v.enter(placeById(q.get('fly')!)!); w.run = (s: number, dt = 1 / 30) => { for (let t = 0; t < s - 1e-6; t += dt) v.frame(dt, false); for (let i = 0; i < 40; i++) v.frame(0.0001); return [v.stage, v.chosen?.id, [...v.found].join(), JSON.stringify(v.view)].join(' | '); };
  /** Look from an angle: seconds to run first, then round, up, distance. */
  w.shot = (t: number, az?: number, el?: number, d?: number) => { const o = v as unknown as { now: Record<string, number>; want: Record<string, number> }; if (az != null) for (const x of [o.now, o.want]) { x.az = az; x.el = el!; x.d = d!; } const say = (w.run as (s: number) => string)(t); return [say, c.toDataURL('image/jpeg', 0.88)]; };
  /** One lap by itself: along the way with a steady hand, or (late: seconds, shake: 0 to 1) the way a person does, from ring to ring. every: a picture each so many seconds. */
  w.lap = (o: { late?: number; shake?: number; boost?: boolean; ring?: number; every?: number; most?: number; dt?: number; keen?: number; look?: number; /** Pictures of this size, not of the screen; and none before so many seconds. */ card?: [number, number]; from?: number } = {}) => {
    const e = v as unknown as Record<string, any>, way = v.way!, dt = o.dt ?? 1 / 60, late = o.late ?? 0, pics: string[] = [], news: string[] = [], held: { x: number; y: number; b: boolean }[] = [], floor: number[] = []; let end: { t: number } | null = null, k = 0, s = 7, wob = [0, 0], fast = 0, all = 0; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
    if (e.stage === 'picture' || e.stage === 'arriving') { v.hurry(); (w.run as (s: number) => string)(5); } const was = v.onLap; v.onLap = (n) => { news.push(`${n.what}${n.n}@${n.t.toFixed(1)}${n.gap == null ? '' : `(${n.gap.toFixed(1)})`}`); if (n.what === 'done') end = n; was(n); }; v.race(o.ring ?? 0); k = way.beside(e.pos)[0];
    for (let t = 0, next = 0; t < (o.most ?? 120) && !end; t += dt) {
      [k] = way.beside(e.pos, k, 6, 60); const g = e.gate, f = e.dir().clone(), to = late ? g.p : way.point(k + ((o.look ?? 0.13) + 0.34 * e.speed) * way.per), [x, y] = e.toward(to), bend = Math.max(...[0.12, 0.24, 0.36, 0.48].map((d) => f.angleTo(way.along(k + d * way.per)))), off = g ? g.p.clone().sub(e.pos).angleTo(f) : 0;
      wob = wob.map((q) => q * 0.96 + rnd() * 0.5 * (o.shake ?? 0)); const b = o.boost === false ? false : late ? off < (o.keen ?? 0.42) : bend < (o.keen ?? 0.85); held.push({ x: Math.max(-1, Math.min(1, (late ? 1.25 : 1.6) * x + wob[0])), y: Math.max(-1, Math.min(1, (late ? 1.25 : 1.6) * y + wob[1])), b }); const h = held[Math.max(0, held.length - 1 - Math.round(late / dt))]; v.steer = { x: h.x, y: h.y, boost: h.b, active: true }; fast += h.b ? 1 : 0; all++;
      const shoot = !!o.every && t >= next; if (shoot) { if (o.card) { v.frame(dt); if (t > (o.from ?? 0)) pics.push(v.photo(...o.card).toDataURL('image/jpeg', 0.9)); } else { for (let i = 0; i < 12; i++) v.frame(1e-5); v.frame(dt); pics.push(c.toDataURL('image/jpeg', 0.86)); } next += o.every!; } else v.frame(dt, false); floor.push(e.pos.z);
    }
    v.onLap = was; const L = v.lap!; return { time: end ? (end as { t: number }).t : null, missed: L.missed, rings: way.gates.length, long: +way.long.toFixed(2), boosted: +(fast / all).toFixed(2), code: end ? L.code(1) : '', news: news.join(' '), pics };
  };
  document.title = 'ready to fly';
})().catch((e) => { document.title = 'failed ' + e; console.error(e); });
