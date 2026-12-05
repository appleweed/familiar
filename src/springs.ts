// Loose parts that should swing on their own: a ponytail, a strand of hair.
// Any chain of bones whose names say so is taken out of the animation and moved
// by a small simulation instead: each bone's tip has weight, is pulled back
// toward where it was modelled, and cannot pass through the head.
import * as THREE from 'three';

interface Feel {
  /** Pull back toward the modelled direction. Higher holds its shape; lower hangs. */
  stiffness: number;
  /** Pull straight down. */
  gravity: number;
  /** How quickly a swing dies out, 0..1. */
  drag: number;
  /** Thickness of the hair around the bone, in metres, for keeping it off the head. */
  radius: number;
}

/** Bone names that swing, and how. The first match wins. */
const SWINGING: Array<[RegExp, Feel]> = [
  [/ponytail\d/i, { stiffness: 0.5, gravity: 1.1, drag: 0.35, radius: 0.035 }],
  [/strand\d/i, { stiffness: 2.2, gravity: 0.35, drag: 0.45, radius: 0 }],
];

interface Joint {
  bone: THREE.Object3D;
  rest: THREE.Quaternion;
  /** Direction to the next bone, in this bone's own axes. */
  axis: THREE.Vector3;
  length: number;
  tail: THREE.Vector3;
  prev: THREE.Vector3;
  feel: Feel;
}

const DOWN = new THREE.Vector3(0, -1, 0);

export class Springs {
  private readonly joints: Joint[] = [];
  private head?: THREE.Object3D;
  private headTop?: THREE.Object3D;
  private settled = false;

  // Scratch values, so nothing is allocated per frame.
  private readonly at = new THREE.Vector3();
  private readonly parentTurn = new THREE.Quaternion();
  private readonly restTurn = new THREE.Quaternion();
  private readonly restDir = new THREE.Vector3();
  private readonly next = new THREE.Vector3();
  private readonly move = new THREE.Vector3();
  private readonly centre = new THREE.Vector3();
  private readonly top = new THREE.Vector3();
  private readonly aim = new THREE.Quaternion();

  constructor(root: THREE.Object3D) {
    root.updateWorldMatrix(true, true);
    // Parents come before children in a traversal, which is the order the chain must be solved in.
    root.traverse((bone) => {
      const feel = SWINGING.find(([pattern]) => pattern.test(bone.name))?.[1];
      const child = bone.children.find((c) => (c as THREE.Bone).isBone);
      if (!feel || !child || !bone.parent) return;
      const tail = child.getWorldPosition(new THREE.Vector3());
      this.joints.push({
        bone,
        rest: bone.quaternion.clone(),
        axis: child.position.clone().normalize(),
        length: tail.distanceTo(bone.getWorldPosition(new THREE.Vector3())),
        tail,
        prev: tail.clone(),
        feel,
      });
    });
    root.traverse((bone) => {
      if (/^(mixamorig:?)?head$/i.test(bone.name)) this.head = bone;
      if (/headtop_end$/i.test(bone.name)) this.headTop = bone;
    });
  }

  /** The bones this moves; nothing else should pose them. */
  get bones(): THREE.Object3D[] {
    return this.joints.map((j) => j.bone);
  }

  update(dt: number): void {
    if (!this.joints.length) return;
    if (!this.settled) {
      // Start hanging where it will come to rest, not falling from the modelled pose.
      this.settled = true;
      for (let i = 0; i < 90; i++) this.step(1 / 60);
      for (const j of this.joints) j.prev.copy(j.tail);
      return;
    }
    this.step(Math.min(dt, 1 / 30));
  }

  private step(dt: number): void {
    // The head as a ball: from the neck joint to the crown.
    let radius = 0;
    if (this.head && this.headTop) {
      this.head.updateWorldMatrix(true, true);
      this.head.getWorldPosition(this.centre);
      this.headTop.getWorldPosition(this.top);
      radius = this.centre.distanceTo(this.top) / 2;
      this.centre.lerp(this.top, 0.5);
    }
    for (const j of this.joints) {
      const { bone, feel } = j;
      bone.quaternion.copy(j.rest);
      bone.parent!.updateWorldMatrix(true, false);
      bone.updateWorldMatrix(false, false);
      bone.getWorldPosition(this.at);
      bone.parent!.getWorldQuaternion(this.parentTurn);
      this.restTurn.copy(this.parentTurn).multiply(j.rest);
      this.restDir.copy(j.axis).applyQuaternion(this.restTurn);

      this.next
        .copy(j.tail)
        .addScaledVector(this.move.copy(j.tail).sub(j.prev), 1 - feel.drag)
        .addScaledVector(this.restDir, feel.stiffness * dt)
        .addScaledVector(DOWN, feel.gravity * dt);
      this.next.sub(this.at).setLength(j.length).add(this.at);
      if (radius && feel.radius) {
        const keep = radius + feel.radius;
        this.move.copy(this.next).sub(this.centre);
        if (this.move.lengthSq() < keep * keep) {
          this.next.copy(this.centre).addScaledVector(this.move.normalize(), keep);
          this.next.sub(this.at).setLength(j.length).add(this.at);
        }
      }
      j.prev.copy(j.tail);
      j.tail.copy(this.next);

      this.aim.setFromUnitVectors(this.restDir, this.move.copy(this.next).sub(this.at).normalize());
      bone.quaternion.copy(this.parentTurn).invert().multiply(this.aim).multiply(this.restTurn);
    }
  }
}
