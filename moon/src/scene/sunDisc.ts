import * as THREE from 'three';
import { FAR_DEPTH_GLSL, SKY_DISTANCE } from './stars';

/** The Sun's real angular radius (0.533 degrees across), enlarged by an eighth so it holds up as a disc. */
const DISC_RADIUS = THREE.MathUtils.degToRad(0.3);
/** Far past white for any exposure; the bloom pass clamps it. */
const DISC_RADIANCE = 12;
/** Half-width of the glare image. */
const GLARE_RADIUS = THREE.MathUtils.degToRad(8);
/** Seconds for the glare to follow the Sun slipping behind a rim or a hull. */
const GLARE_RESPONSE = 0.09;

const DISC_VERT = /* glsl */ `
varying vec2 vDisc;
${FAR_DEPTH_GLSL}
void main() {
  vDisc = position.xy * 1.2;
  gl_Position = atFarPlane(projectionMatrix * modelViewMatrix * vec4(position, 1.0));
}`;

const DISC_FRAG = /* glsl */ `
varying vec2 vDisc;
void main() {
  float r = length(vDisc);
  float pixel = length(vec2(dFdx(vDisc.x), dFdy(vDisc.x)));
  float inside = clamp((1.0 - r) / pixel + 0.5, 0.0, 1.0);
  gl_FragColor = vec4(vec3(1.0, 0.98, 0.94) * ${DISC_RADIANCE.toFixed(1)}, 1.0) * inside;
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const GLARE_VERT = /* glsl */ `
uniform float uHalfSize;
varying vec2 vOffset;
void main() {
  vOffset = position.xy;
  vec4 view = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  view.xy += position.xy * uHalfSize;
  gl_Position = projectionMatrix * view;
}`;

/**
 * What a clean lens does to a point far brighter than white: a tight core falling off with the
 * square of distance, and thin diffraction spikes from a six-bladed iris. No veil, no colour.
 */
const GLARE_FRAG = /* glsl */ `
uniform float uVisible;
varying vec2 vOffset;
float spikes(float angle, float sharpness) { return pow(abs(cos(angle * 3.0)), sharpness); }
void main() {
  float r = length(vOffset);
  float angle = atan(vOffset.y, vOffset.x);
  float edge = 1.0 - smoothstep(0.35, 1.0, r);
  float core = 0.0022 / (r * r + 0.0022);
  float glare = 0.5 * core * sqrt(core);
  glare += 0.028 / (r + 0.03) * spikes(angle + 0.26, 260.0 * (r + 0.12)) * exp(-r * 4.5);
  glare += 0.006 / (r + 0.03) * spikes(angle * 3.0 + 1.1, 30.0) * exp(-r * 9.0);
  gl_FragColor = vec4(vec3(1.0, 0.985, 0.96) * glare * edge * uVisible, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const PROBE_VERT = /* glsl */ `
uniform vec2 uCell;
${FAR_DEPTH_GLSL}
void main() {
  gl_Position = atFarPlane(projectionMatrix * modelViewMatrix * vec4(position.xy * 0.3 + uCell, 0.0, 1.0));
}`;

/** Points across the disc that the probe tests in turn: the centre and a ring. */
const PROBE_CELLS = [0, 1, 2, 3, 4, 5, 6].map((i) =>
  i === 0 ? new THREE.Vector2() : new THREE.Vector2(Math.cos((i * Math.PI) / 3), Math.sin((i * Math.PI) / 3)).multiplyScalar(0.62),
);

/**
 * Measures how much of the Sun the camera can see, whatever is in the way. Each frame draws one
 * invisible patch of the disc against the depth buffer inside a GPU occlusion query. Every patch has
 * its own query, so a new one starts each frame while earlier answers are still on their way.
 */
class SunProbe {
  readonly mesh: THREE.Mesh;
  private gl: WebGL2RenderingContext | null = null;
  private queries: (WebGLQuery | null)[] = PROBE_CELLS.map(() => null);
  private pending = PROBE_CELLS.map(() => false);
  private seen = PROBE_CELLS.map(() => 0);
  private cell = 0;
  private drawing = false;

  constructor() {
    const material = new THREE.ShaderMaterial({
      vertexShader: PROBE_VERT,
      fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }',
      uniforms: { uCell: { value: new THREE.Vector2() } },
      colorWrite: false,
      depthWrite: false,
      transparent: true,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    this.mesh.name = 'sun-probe';
    this.mesh.onBeforeRender = (renderer) => {
      if (this.pending[this.cell]) return;
      this.gl = renderer.getContext() as WebGL2RenderingContext;
      const query = (this.queries[this.cell] ??= this.gl.createQuery());
      if (!query) return;
      (material.uniforms.uCell.value as THREE.Vector2).copy(PROBE_CELLS[this.cell]);
      material.uniformsNeedUpdate = true;
      this.gl.beginQuery(this.gl.ANY_SAMPLES_PASSED, query);
      this.drawing = true;
    };
    this.mesh.onAfterRender = () => {
      if (!this.drawing || !this.gl) return;
      this.gl.endQuery(this.gl.ANY_SAMPLES_PASSED);
      this.drawing = false;
      this.pending[this.cell] = true;
      this.cell = (this.cell + 1) % PROBE_CELLS.length;
    };
  }

  /** Collects the answers that have arrived and returns the visible fraction of the disc. */
  read(): number {
    let sum = 0;
    for (let i = 0; i < PROBE_CELLS.length; i++) {
      const query = this.queries[i];
      if (this.pending[i] && this.gl && query && this.gl.getQueryParameter(query, this.gl.QUERY_RESULT_AVAILABLE)) {
        this.seen[i] = this.gl.getQueryParameter(query, this.gl.QUERY_RESULT) ? 1 : 0;
        this.pending[i] = false;
      }
      sum += this.seen[i];
    }
    return sum / PROBE_CELLS.length;
  }
}

/** The Sun: a small hard disc that terrain and hardware can cover, and a camera glare that fades with it. */
export class SunDisc {
  readonly group = new THREE.Group();
  private glare: THREE.Mesh;
  private glareMaterial: THREE.ShaderMaterial;
  private probe = new SunProbe();
  private visible = 0;

  constructor(sunDir: THREE.Vector3) {
    const position = sunDir.clone().normalize().multiplyScalar(SKY_DISTANCE);
    const discSize = SKY_DISTANCE * Math.tan(DISC_RADIUS);
    const quad = new THREE.PlaneGeometry(2, 2);

    const disc = new THREE.Mesh(
      quad,
      new THREE.ShaderMaterial({
        vertexShader: DISC_VERT,
        fragmentShader: DISC_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    disc.name = 'sun';
    disc.scale.setScalar(discSize * 1.2);
    this.probe.mesh.scale.setScalar(discSize);
    for (const mesh of [disc, this.probe.mesh]) {
      mesh.position.copy(position);
      mesh.lookAt(0, 0, 0);
    }

    const glareSize = SKY_DISTANCE * Math.tan(GLARE_RADIUS);
    this.glareMaterial = new THREE.ShaderMaterial({
      vertexShader: GLARE_VERT,
      fragmentShader: GLARE_FRAG,
      uniforms: { uVisible: { value: 0 }, uHalfSize: { value: glareSize } },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.glare = new THREE.Mesh(quad, this.glareMaterial);
    this.glare.name = 'sun-glare';
    this.glare.position.copy(position);
    this.glare.scale.setScalar(glareSize);
    this.glare.renderOrder = 1000;
    this.group.add(disc, this.probe.mesh, this.glare);
  }

  update(dt: number) {
    this.visible += (this.probe.read() - this.visible) * Math.min(1, dt / GLARE_RESPONSE);
    this.glareMaterial.uniforms.uVisible.value = this.visible;
    this.glare.visible = this.visible > 0.004;
  }
}
