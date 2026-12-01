// Walks the character around the floor: turn toward the destination, walk
// there, turn back to face the viewer. The walk cycle itself is an animation
// clip; this decides where the character is and how much of the clip shows.
import * as THREE from 'three';

const ease = (dt: number, rate: number) => 1 - Math.exp(-dt * rate);
const ARRIVE = 0.03;

export class Locomotion {
  /** 0 standing to 1 in full stride: how much of the walk clip to blend in. */
  weight = 0;
  private readonly destination = new THREE.Vector3();
  private yaw = 0;
  private walking = false;
  private stillFor = 10;
  /** Which way to face once arrived, in radians; 0 faces the viewer. */
  private finalYaw = 0;

  constructor(private readonly root: THREE.Object3D) {
    this.destination.copy(root.position);
  }

  walkTo(x: number, z: number, finalYaw = 0): void {
    this.destination.set(x, this.root.position.y, z);
    this.finalYaw = finalYaw;
  }

  /** True once standing still at the destination, facing the way asked. */
  get arrived(): boolean {
    const off = Math.atan2(Math.sin(this.finalYaw - this.yaw), Math.cos(this.finalYaw - this.yaw));
    return !this.walking && this.weight < 0.05 && Math.abs(off) < 0.05;
  }

  /** Where the character is heading; its own position when standing. */
  get target(): THREE.Vector3 {
    return this.destination;
  }

  /** True while walking or turning. */
  get moving(): boolean {
    const off = Math.atan2(Math.sin(this.finalYaw - this.yaw), Math.cos(this.finalYaw - this.yaw));
    return this.walking || this.weight > 0.08 || Math.abs(off) > 0.12;
  }

  /** Seconds since the character last moved. */
  get settledFor(): number {
    return this.stillFor;
  }

  /** @param speed metres per second at full stride */
  update(dt: number, speed: number): void {
    const pos = this.root.position;
    const dx = this.destination.x - pos.x;
    const dz = this.destination.z - pos.z;
    const distance = Math.hypot(dx, dz);
    this.walking = distance > ARRIVE;

    let facing = this.finalYaw;
    if (this.walking) {
      facing = Math.atan2(dx, dz);
      // Ease off over the last stretch so the stop is not abrupt.
      const want = Math.min(1, 0.35 + distance / 0.5);
      this.weight += (want - this.weight) * ease(dt, 6);
      // Stepping starts once mostly turned, so the character does not slide sideways.
      const aligned = Math.max(0, Math.cos(facing - this.yaw));
      const step = Math.min(distance, speed * this.weight * aligned * aligned * dt);
      pos.x += (dx / distance) * step;
      pos.z += (dz / distance) * step;
    } else {
      pos.x = this.destination.x;
      pos.z = this.destination.z;
      this.weight += (0 - this.weight) * ease(dt, 7);
      if (this.weight < 0.002) this.weight = 0;
    }
    // Turn the short way round.
    const turn = Math.atan2(Math.sin(facing - this.yaw), Math.cos(facing - this.yaw));
    this.yaw += turn * ease(dt, this.walking ? 8 : 5);
    this.root.rotation.y = this.yaw;
    this.stillFor = this.moving ? 0 : this.stillFor + dt;
  }
}
