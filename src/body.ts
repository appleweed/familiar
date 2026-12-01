// Procedural body language for a full-body character: breathing, a slow weight
// shift, and arm gestures that follow the voice. No animation clips involved.
//
// All rotations are expressed about world axes (x right, y up, z toward the
// camera) and converted per bone, so they work whatever the rig's bone axes are.
import * as THREE from 'three';
import { T } from './tuning';

interface Joint {
  bone: THREE.Object3D;
  rest: THREE.Quaternion;
  /** World orientation of the parent at rest; treated as fixed, since motions are small. */
  parentWorld: THREE.Quaternion;
  parentWorldInv: THREE.Quaternion;
}

const NAMES = {
  spine: /^(mixamorig:?)?spine$|^spine_01$/i,
  chest: /^(mixamorig:?)?spine2$|^spine_04$/i,
  shoulderL: /^(mixamorig:?)?leftshoulder$|^clavicle_l$/i,
  shoulderR: /^(mixamorig:?)?rightshoulder$|^clavicle_r$/i,
  armL: /^(mixamorig:?)?leftarm$|^upperarm_l$/i,
  armR: /^(mixamorig:?)?rightarm$|^upperarm_r$/i,
  foreL: /^(mixamorig:?)?leftforearm$|^lowerarm_l$/i,
  foreR: /^(mixamorig:?)?rightforearm$|^lowerarm_r$/i,
  handL: /^(mixamorig:?)?lefthand$|^hand_l$/i,
  handR: /^(mixamorig:?)?righthand$|^hand_r$/i,
} as const;

type JointName = keyof typeof NAMES;

/** How far each upper arm drops from the T-pose, in radians. */
const ARM_REST_ANGLE = 1.3;

const FINGERS = ['index', 'middle', 'ring', 'pinky'];

/** Bend at each joint of the index, middle, ring and pinky fingers, in radians. */
const HAND_SHAPES = {
  relaxed: [0.25, 0.3, 0.35, 0.4],
  open: [0.03, 0.03, 0.06, 0.1],
  point: [0.03, 0.95, 1.0, 1.0],
  fist: [0.75, 0.85, 0.9, 0.9],
} as const;
type HandShape = keyof typeof HAND_SHAPES;

/**
 * Arm gestures, as how far a fully raised arm turns from rest, for the left arm
 * (the right mirrors it): [upper arm forward, upper arm outward, elbow bend, forearm inward].
 */
const ARM_FORMS = {
  up: [0.6, 0.38, 1.4, 0.35],
  // Outward is kept well under the arm's drop from the T-pose, or this reads as a T-pose again.
  wide: [0.45, 0.55, 0.95, -0.55],
  reach: [1.15, 0.2, 0.35, 0],
  chest: [0.4, 0.1, 1.9, 1.0],
  high: [1.15, 0.4, 1.25, 0.2],
  shrug: [0.15, 0.35, 1.35, -0.5],
} as const;
type ArmForm = keyof typeof ARM_FORMS;
const FORM_NAMES = Object.keys(ARM_FORMS) as ArmForm[];
const randomForm = (): ArmForm => FORM_NAMES[Math.floor(Math.random() * FORM_NAMES.length)];
/** Gestures that read well with both arms doing the same thing. */
const PAIRED: ArmForm[] = ['shrug', 'wide', 'up', 'reach'];

/** Picks what a hand does on a new gesture: mostly open, sometimes pointing. */
function randomShape(): HandShape {
  const r = Math.random();
  return r < 0.45 ? 'open' : r < 0.72 ? 'point' : r < 0.84 ? 'fist' : 'relaxed';
}

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

const ease = (dt: number, rate: number) => 1 - Math.exp(-dt * rate);

export class Body {
  private readonly joints = new Map<JointName, Joint>();
  private readonly turn = new THREE.Quaternion();
  private readonly step = new THREE.Quaternion();

  // One gesture level per arm, 0 (hanging) to 1 (raised), eased toward a target.
  private gestureL = 0;
  private gestureR = 0;
  private targetL = 0;
  private targetR = 0;
  private wasStressed = false;
  private formNameL: ArmForm = 'up';
  private formNameR: ArmForm = 'up';
  private readonly formL: number[] = [...ARM_FORMS.up];
  private readonly formR: number[] = [...ARM_FORMS.up];

  private readonly fingers: Array<{ left: boolean; finger: number; joint: Joint }> = [];
  private shapeL: HandShape = 'relaxed';
  private shapeR: HandShape = 'relaxed';
  private readonly curlL = [...HAND_SHAPES.relaxed];
  private readonly curlR = [...HAND_SHAPES.relaxed];
  private holdUntil = 0;

  constructor(root: THREE.Object3D) {
    const find = (pattern: RegExp) => {
      let found: THREE.Object3D | undefined;
      root.traverse((obj) => {
        if (!found && (obj as THREE.Bone).isBone && pattern.test(obj.name)) found = obj;
      });
      return found;
    };
    const bones = new Map<JointName, THREE.Object3D>();
    for (const key of Object.keys(NAMES) as JointName[]) {
      const bone = find(NAMES[key]);
      if (bone?.parent) bones.set(key, bone);
    }

    // Characters arrive in a T-pose: bring the arms down first, so every rest
    // pose recorded below already has them at the sides.
    root.updateWorldMatrix(true, true);
    this.rotateNow(bones.get('armL'), Z, -ARM_REST_ANGLE);
    this.rotateNow(bones.get('armR'), Z, ARM_REST_ANGLE);
    root.updateWorldMatrix(true, true);

    // Fingers are recorded flat, as modelled, and curled every frame (see HAND_SHAPES).
    // With the arms down the palms face the thighs, so curling is a turn about z.
    root.traverse((obj) => {
      if (!(obj as THREE.Bone).isBone || !obj.parent) return;
      const m = /^(?:mixamorig:?)?(left|right)hand(index|middle|ring|pinky)[123]$/i.exec(obj.name);
      const u = m ? null : /^(index|middle|ring|pinky)_0[123]_([lr])$/i.exec(obj.name);
      if (!m && !u) return;
      const left = m ? m[1].toLowerCase() === 'left' : u![2].toLowerCase() === 'l';
      const finger = FINGERS.indexOf((m ? m[2] : u![1]).toLowerCase());
      const parentWorld = obj.parent.getWorldQuaternion(new THREE.Quaternion());
      this.fingers.push({
        left,
        finger,
        joint: { bone: obj, rest: obj.quaternion.clone(), parentWorld, parentWorldInv: parentWorld.clone().invert() },
      });
    });

    for (const [key, bone] of bones) {
      const parentWorld = bone.parent!.getWorldQuaternion(new THREE.Quaternion());
      this.joints.set(key, {
        bone,
        rest: bone.quaternion.clone(),
        parentWorld,
        parentWorldInv: parentWorld.clone().invert(),
      });
    }
  }

  /** Every bone this class poses each frame. */
  get bones(): THREE.Object3D[] {
    return [...this.joints.values()].map((j) => j.bone).concat(this.fingers.map((f) => f.joint.bone));
  }

  /** True when the model has arms to move. */
  get hasArms(): boolean {
    return this.joints.has('armL') && this.joints.has('armR');
  }

  private rotateNow(bone: THREE.Object3D | undefined, axis: THREE.Vector3, angle: number): void {
    if (!bone?.parent) return;
    const parentWorld = bone.parent.getWorldQuaternion(new THREE.Quaternion());
    const turn = new THREE.Quaternion().setFromAxisAngle(axis, angle);
    bone.quaternion.premultiply(parentWorld.clone().invert().multiply(turn).multiply(parentWorld));
  }

  /** Poses one joint: its rest pose plus world-axis rotations, applied x then y then z. */
  private pose(name: JointName, x: number, y: number, z: number): void {
    const joint = this.joints.get(name);
    if (!joint) return;
    this.turn.setFromAxisAngle(Z, z);
    this.turn.multiply(this.step.setFromAxisAngle(Y, y));
    this.turn.multiply(this.step.setFromAxisAngle(X, x));
    // World-space turn, converted into the parent's frame.
    joint.bone.quaternion.copy(joint.parentWorldInv).multiply(this.turn).multiply(joint.parentWorld).multiply(joint.rest);
  }

  /**
   * @param time     seconds since start
   * @param dt       seconds since last frame
   * @param energy   0..1, how animated the voice is right now (0 when silent)
   * @param emphasis 0..1, a brief pulse on stressed syllables
   */
  update(time: number, dt: number, energy: number, emphasis: number): void {
    if (this.joints.size === 0) return;
    const talking = energy > 0.05;

    // A stressed syllable starts a new gesture: one hand, the other, or both.
    const stressed = emphasis > 0.32;
    if (talking && stressed && !this.wasStressed && time >= this.holdUntil) {
      const pick = Math.random();
      const size = Math.min(1.4, (0.7 + Math.random() * 0.35) * T.gesture_size);
      this.targetL = pick < 0.4 || pick > 0.7 ? size : size * 0.15;
      this.targetR = pick >= 0.4 ? size * (0.8 + Math.random() * 0.2) : size * 0.15;
      if (pick > 0.7) {
        // Both arms together: the same gesture on each side.
        this.formNameL = this.formNameR = PAIRED[Math.floor(Math.random() * PAIRED.length)];
      } else {
        this.formNameL = randomForm();
        this.formNameR = randomForm();
      }
      this.holdUntil = time + 0.45 + Math.random() * 0.6;
      // The hand that leads the gesture takes a new shape; a resting one stays loose.
      this.shapeL = this.targetL > 0.4 ? randomShape() : 'relaxed';
      this.shapeR = this.targetR > 0.4 ? randomShape() : 'relaxed';
    }
    this.wasStressed = stressed;
    if (!talking) {
      this.targetL = this.targetR = 0;
      this.shapeL = this.shapeR = 'relaxed';
    }
    if (talking) {
      this.targetL = Math.max(this.targetL, 0.14);
      this.targetR = Math.max(this.targetR, 0.14);
    }
    // (relaxation below never takes a talking hand under that floor for long)
    if (talking && time >= this.holdUntil + 1.2) {
      // Held long enough: relax to a low talking position until the next stress.
      this.targetL *= 1 - ease(dt, 1.5);
      this.targetR *= 1 - ease(dt, 1.5);
    }
    this.gestureL += (this.targetL - this.gestureL) * ease(dt, this.targetL > this.gestureL ? 4.5 : 1.8);
    this.gestureR += (this.targetR - this.gestureR) * ease(dt, this.targetR > this.gestureR ? 4.5 : 1.8);

    const kf = ease(dt, 5);
    for (let i = 0; i < 4; i++) {
      this.formL[i] += (ARM_FORMS[this.formNameL][i] - this.formL[i]) * kf;
      this.formR[i] += (ARM_FORMS[this.formNameR][i] - this.formR[i]) * kf;
    }
    const fl = this.formL;
    const fr = this.formR;

    const breath = Math.sin(time * 1.5);
    const shift = Math.sin(time * 0.31);
    // A steady lean in while talking. No per-word dip: that read as lunging.
    const lean = talking ? 0.045 * energy : 0;

    // Torso: breathing, a slow weight shift, and a slight lean in while talking.
    const turnY = 0.05 * Math.sin(time * 0.23) + 0.13 * energy * Math.sin(time * 1.1);
    const tiltZ = 0.03 * shift + 0.08 * energy * Math.sin(time * 0.83 + 1);
    this.pose('spine', lean + 0.012 * Math.sin(time * 0.47), turnY, tiltZ);
    this.pose('chest', -0.018 * breath + lean, turnY * 0.6 + 0.07 * (this.gestureL - this.gestureR), tiltZ * 0.5);
    this.pose('shoulderL', 0, 0, 0.02 * breath + 0.22 * this.gestureL);
    this.pose('shoulderR', 0, 0, -0.02 * breath - 0.22 * this.gestureR);

    // Arms. Negative x swings forward; positive z moves the left arm outward.
    const beat = (rate: number, phase: number) => Math.sin(time * rate + phase);
    const gl = this.gestureL;
    const gr = this.gestureR;
    // Idle arms swing a touch with the weight shift, so they never hang dead still.
    const swingL = 0.035 * Math.sin(time * 0.53) + 0.02 * Math.sin(time * 1.31);
    const swingR = 0.035 * Math.sin(time * 0.47 + 2) + 0.02 * Math.sin(time * 1.13 + 1);
    this.pose('armL', -0.08 - fl[0] * gl + swingL, 0, 0.04 + fl[1] * gl + 0.02 * breath);
    this.pose('armR', -0.08 - fr[0] * gr + swingR, 0, -0.04 - fr[1] * gr - 0.02 * breath);
    this.pose('foreL', -0.26 + swingL - fl[2] * gl - 0.2 * gl * beat(3.1, 0), -fl[3] * gl, 0.14 * gl * beat(2.3, 1));
    this.pose('foreR', -0.26 + swingR - fr[2] * gr - 0.2 * gr * beat(2.8, 2), fr[3] * gr, 0.14 * gr * beat(2.6, 3));
    this.pose('handL', -0.25 * gl * (0.5 + emphasis), 0, 0.2 * gl * beat(2.9, 0.5));
    this.pose('handR', -0.25 * gr * (0.5 + emphasis), 0, 0.2 * gr * beat(2.5, 2.5));

    // Fingers ease toward the current hand shape, with a slight flutter so they are never frozen.
    const k = ease(dt, 7);
    for (let i = 0; i < 4; i++) {
      this.curlL[i] += (HAND_SHAPES[this.shapeL][i] - this.curlL[i]) * k;
      this.curlR[i] += (HAND_SHAPES[this.shapeR][i] - this.curlR[i]) * k;
    }
    for (const { left, finger, joint } of this.fingers) {
      const curl = (left ? this.curlL : this.curlR)[finger] + 0.04 * Math.sin(time * 1.7 + finger * 1.3 + (left ? 0 : 2));
      this.turn.setFromAxisAngle(Z, left ? -curl : curl);
      joint.bone.quaternion.copy(joint.parentWorldInv).multiply(this.turn).multiply(joint.parentWorld).multiply(joint.rest);
    }
  }
}
