import * as THREE from 'three';
import { createLtvVehicle } from '../scene/models/ltv';
import type { DrivableVehicle } from '../scene/models/vehicle';
import type { Terrain } from '../scene/terrain';
import { SUN_GATE_GLSL, type SunGateUniforms } from '../scene/terrain/sun-gate';

/** Half-width (m) of the ground whose terrain shadow is known at a time, and when to move it on. */
const GATE_HALF = 26;
const GATE_MARGIN = 14;

/**
 * The crewed rover, prepared for driving: terrain shadows fall on it line by line through a sun gate
 * that travels along. Its lamps only glow; `Headlights` lights the ground.
 */
export class RoverModel {
  readonly vehicle: DrivableVehicle;
  private readonly gate: SunGateUniforms;
  private readonly roll = [0, 0, 0, 0];
  private readonly travel = [0, 0, 0, 0];

  /**
   * @param environment reflections for metal and glass, as on the rest of the hardware
   * @param fill share of the light from all around; the intro film takes less for a rover against the Sun
   */
  constructor(lowPower: boolean, private readonly terrain: Terrain, environment: THREE.Texture, private readonly fill = 1) {
    this.gate = terrain.gates.allocate();
    this.vehicle = createLtvVehicle(lowPower);
    this.vehicle.object.name = 'drive-rover';
    this.lightLikeAssets(environment);
  }

  get object() {
    return this.vehicle.object;
  }

  pose(
    position: THREE.Vector3,
    quaternion: THREE.Quaternion,
    wheels: readonly { roll: number }[],
    travelOf: (index: number) => number,
    steerFront: number,
    steerRear: number,
  ) {
    this.object.position.copy(position);
    this.object.quaternion.copy(quaternion);
    for (let i = 0; i < wheels.length; i++) {
      this.roll[i] = wheels[i].roll;
      this.travel[i] = travelOf(i);
    }
    this.moveGate(position);
    this.vehicle.setPose(this.roll, this.travel, steerFront, steerRear);
  }

  /** Re-bakes the terrain shadow around the rover before it drives out of the known patch. */
  private moveGate({ x, y, z }: THREE.Vector3) {
    const area = this.gate.uGateArea.value;
    if (area.z > 0 && Math.max(Math.abs(x - area.x), Math.abs(z - area.y)) < GATE_MARGIN) return;
    this.terrain.gates.bake(this.gate, x, z, GATE_HALF, y);
  }

  /** Same reflections and terrain shadow as the assets, without their build and search effects. */
  private lightLikeAssets(environment: THREE.Texture) {
    const seen = new Set<THREE.Material>();
    this.object.traverse((o) => {
      const material = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (!material?.isMeshStandardMaterial || seen.has(material)) return;
      seen.add(material);
      material.envMap ??= environment;
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, this.gate);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>\n${SUN_GATE_GLSL}`)
          .replace(
            '#include <lights_fragment_end>',
            `#include <lights_fragment_end>
{
  float roverSun = sunGate(((vec4(-vViewPosition, 1.0) - viewMatrix[3]) * viewMatrix).xyz);
  reflectedLight.directDiffuse *= roverSun;
  reflectedLight.directSpecular = min(reflectedLight.directSpecular * roverSun, vec3(7.0));
  reflectedLight.indirectDiffuse *= ${this.fill.toFixed(2)} * mix(0.55, 1.0, roverSun);
  reflectedLight.indirectSpecular *= ${this.fill.toFixed(2)} * mix(0.4, 1.0, roverSun);
}`,
          );
      };
    });
  }
}
