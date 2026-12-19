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

  walkTo(x: number, z: number, finalYaw = 0, via: ReadonlyArray<readonly [number, number]> = []): void {
    this.destination.set(x, this.root.position.y, z);
    this.finalYaw = finalYaw;
    const y = this.root.position.y;
    if (this.route) {
      // In a place with walls, the way is worked out for us: leg by leg through any points asked for.
      const points: THREE.Vector3[] = [];
      let from: readonly [number, number] = [this.root.position.x, this.root.position.z];
      for (const to of [...via, [x, z] as const]) {
        const leg = this.route(from[0], from[1], to[0], to[1]);
        if (!leg?.length) continue;
        for (const [px, pz] of leg) points.push(new THREE.Vector3(px, y, pz));
        from = leg[leg.length - 1];
      }
      // It ends where the floor lets it: the nearest open spot to what was asked for.
      const last = points.pop();
      if (last) this.destination.copy(last);
      else this.destination.copy(this.root.position);
      this.via = points;
      return;
    }
    this.via = this.around(via.map(([vx, vz]) => new THREE.Vector3(vx, y, vz)));
  }

  /** Plans the way across a scene with walls in it, when there is one; set by whoever knows the scene. */
  route: ((fromX: number, fromZ: number, toX: number, toZ: number) => Array<[number, number]> | undefined) | undefined;

  /** Puts the character somewhere at once, standing still. */
  place(x: number, z: number, yaw = 0): void {
    this.root.position.x = x;
    this.root.position.z = z;
    this.destination.set(x, this.root.position.y, z);
    this.via = [];
    this.yaw = this.finalYaw = yaw;
    this.root.rotation.y = yaw;
    this.weight = 0;
  }

  /** Reports what is standing on the floor; set by whoever knows the scene. */
  obstacles: () => Array<{ x: number; z: number; radius: number }> = () => [];

  /**
   * Adds points to the route so that no stretch of it cuts through something standing on the
   * floor. Each thing is a circle; a stretch that crosses one is bent round its nearer side.
   * A circle the route starts or ends inside (the seat being walked to) is left alone.
   */
  private around(via: THREE.Vector3[]): THREE.Vector3[] {
    const BODY = 0.28;
    const things = this.obstacles();
    const y = this.root.position.y;
    const points = [this.root.position.clone(), ...via, this.destination.clone()];
    const way = this.wayIn(points[points.length - 2], this.destination, things, BODY);
    if (way) points.splice(points.length - 1, 0, way);
    for (let pass = 0; pass < 6; pass++) {
      let changed = false;
      for (let i = 0; i + 1 < points.length && !changed; i++) {
        const a = points[i];
        const b = points[i + 1];
        const abx = b.x - a.x;
        const abz = b.z - a.z;
        const len2 = abx * abx + abz * abz;
        if (len2 < 1e-4) continue;
        for (const thing of things) {
          const keep = thing.radius + BODY;
          if (Math.hypot(a.x - thing.x, a.z - thing.z) < keep || Math.hypot(b.x - thing.x, b.z - thing.z) < keep) continue;
          const t = Math.max(0, Math.min(1, ((thing.x - a.x) * abx + (thing.z - a.z) * abz) / len2));
          const px = a.x + abx * t;
          const pz = a.z + abz * t;
          let ox = px - thing.x;
          let oz = pz - thing.z;
          const gap = Math.hypot(ox, oz);
          if (gap >= keep) continue;
          // Straight through the middle: either side will do.
          if (gap < 1e-3) {
            const n = Math.sqrt(len2);
            ox = -abz / n;
            oz = abx / n;
          } else {
            ox /= gap;
            oz /= gap;
          }
          points.splice(i + 1, 0, new THREE.Vector3(thing.x + ox * keep * 1.15, y, thing.z + oz * keep * 1.15));
          changed = true;
          break;
        }
      }
      if (!changed) break;
    }
    return points.slice(1, -1);
  }

  /**
   * A place to stand that is close up against something (the spot in front of a chair drawn up to a
   * desk) is left alone by the rule above, so a straight walk to it could go through the desk. This
   * finds where to come at it from: the nearest clear ground on its open side, from which the last
   * step in touches nothing.
   */
  private wayIn(from: THREE.Vector3, to: THREE.Vector3, things: Array<{ x: number; z: number; radius: number }>, body: number): THREE.Vector3 | undefined {
    const near = things.filter((t) => Math.hypot(to.x - t.x, to.z - t.z) < t.radius + body);
    if (!near.length || near.some((t) => Math.hypot(from.x - t.x, from.z - t.z) < t.radius + body)) return undefined;
    // Only when the straight way in goes through the body of one of them, not past its edge.
    const abx = to.x - from.x;
    const abz = to.z - from.z;
    const len2 = abx * abx + abz * abz || 1e-9;
    const through = near.some((t) => {
      const k = Math.max(0, Math.min(1, ((t.x - from.x) * abx + (t.z - from.z) * abz) / len2));
      const along = Math.hypot(from.x + abx * k - t.x, from.z + abz * k - t.z);
      return k < 0.98 && along < t.radius * 0.8;
    });
    if (!through) return undefined;
    // Away from everything it is up against. Between two things, that is out through the gap.
    let dx = 0;
    let dz = 0;
    for (const t of near) {
      const d = Math.hypot(to.x - t.x, to.z - t.z) || 1e-9;
      dx += (to.x - t.x) / d;
      dz += (to.z - t.z) / d;
    }
    if (Math.hypot(dx, dz) < 0.35 && near.length > 1) {
      const gx = -(near[1].z - near[0].z);
      const gz = near[1].x - near[0].x;
      // The side the walk is coming from; level with it, the side nearer the viewer.
      const toward = gx * (from.x - to.x) + gz * (from.z - to.z);
      const sign = (Math.abs(toward) > 0.05 ? toward : gz) >= 0 ? 1 : -1;
      dx = gx * sign;
      dz = gz * sign;
    }
    const n = Math.hypot(dx, dz);
    if (n < 1e-6) return undefined;
    for (let d = 0.2; d <= 3; d += 0.1) {
      const x = to.x + (dx / n) * d;
      const z = to.z + (dz / n) * d;
      if (things.every((t) => Math.hypot(x - t.x, z - t.z) >= (t.radius + body) * 1.05)) return new THREE.Vector3(x, to.y, z);
    }
    return undefined;
  }

  /** Points to pass through on the way, in order: a way round something standing in the path. */
  private via: THREE.Vector3[] = [];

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
    // A point on the way is passed without stopping: close is close enough.
    while (this.via.length && Math.hypot(this.via[0].x - pos.x, this.via[0].z - pos.z) < 0.12) this.via.shift();
    const aim = this.via[0] ?? this.destination;
    const dx = aim.x - pos.x;
    const dz = aim.z - pos.z;
    const distance = Math.hypot(dx, dz);
    this.walking = distance > ARRIVE;

    let facing = this.finalYaw;
    if (this.walking) {
      facing = Math.atan2(dx, dz);
      // Ease off over the last stretch so the stop is not abrupt.
      const want = this.via.length ? 1 : Math.min(1, 0.35 + distance / 0.5);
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
