import { Quaternion } from 'three';
import type { CameraRig } from '../scene/camera';
import { loadSetting, saveSetting } from '../storage';

/** Seconds after which the hint goes in any case. */
const PATIENCE = 12;
/** Turning the view this far (rad), or zooming it this far (log-distance), counts as knowing how. */
const TURNED = 0.15;
const ZOOMED = 0.2;

/** The line that tells how to move the view. A visitor sees it once, until they have both turned and zoomed the view. */
export class ControlHint {
  private isOpen = false;
  private age = 0;
  private turned = false;
  private zoomed = false;
  private readonly facing = new Quaternion();
  private distance = 1;

  /** @param onLayout the hint came or went */
  constructor(
    private readonly node: HTMLElement,
    private readonly rig: CameraRig,
    private readonly onLayout: () => void,
  ) {}

  show() {
    if (loadSetting('hint-seen', false)) return;
    this.mark();
    this.setOpen(true);
  }

  /** Call a few times a second. `isBusy`: the visitor has opened something, or is in another mode. */
  watch(dt: number, isBusy: boolean) {
    if (!this.isOpen) return;
    const { rig } = this;
    this.age += dt;
    // What a flight does to the view is not the visitor's doing.
    if (rig.isFlying) this.mark();
    this.turned ||= rig.camera.quaternion.angleTo(this.facing) > TURNED;
    this.zoomed ||= Math.abs(Math.log(rig.distance / this.distance)) > ZOOMED;
    if (!isBusy && this.age < PATIENCE && !(this.turned && this.zoomed)) return;
    saveSetting('hint-seen', true);
    this.setOpen(false);
  }

  private mark() {
    this.facing.copy(this.rig.camera.quaternion);
    this.distance = this.rig.distance;
  }

  private setOpen(open: boolean) {
    this.isOpen = open;
    this.node.classList.toggle('gone', !open);
    this.onLayout();
  }
}
