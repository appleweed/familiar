// Procedural body language for a full-body character: breathing, a slow weight
// shift, and arm gestures that follow the voice. No animation clips involved.
//
// All rotations are expressed about world axes (x right, y up, z toward the
// camera) and converted per bone, so they work whatever the rig's bone axes are.
import * as THREE from 'three';
import type { Gesture } from './gestures';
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

/** How far below level each upper arm hangs at rest, in radians. */
const ARM_REST_ANGLE = 1.3;

const FINGERS = ['index', 'middle', 'ring', 'pinky'];

/** Bend at each joint of the index, middle, ring and pinky fingers, in radians. */
const HAND_SHAPES = {
  relaxed: [0.25, 0.3, 0.35, 0.4],
  open: [0.03, 0.03, 0.06, 0.1],
  point: [0.03, 0.95, 1.0, 1.0],
  fist: [1.0, 1.1, 1.15, 1.15],
} as const;
type HandShape = keyof typeof HAND_SHAPES;

/**
 * Arm shapes, as how far a fully raised arm turns from rest, for the left arm (the right
 * mirrors it): [upper arm forward, upper arm outward, elbow bend, forearm inward,
 * forearm twist (positive turns the palm up), wrist bent back].
 * The values were set by eye on the character. Twist stays under about 1.5: past that the wrist
 * turns further than a person's can. Hands are kept off the head and out of the chest.
 */
const ARM_FORMS = {
  rest: [0.4, 0.1, 1.0, 0.25, 0.5, 0],
  up: [0.45, 0.15, 1.4, 0.3, 0.7, 0.1],
  // Outward is kept small: with the shoulders lifting too, more reads as a T-pose and leaves the picture.
  wide: [0.45, 0.15, 1.25, 0.1, 1.35, 0.2],
  reach: [0.9, 0.1, 0.6, 0.1, 0.3, 0],
  chest: [0.3, 0, 1.5, 1.1, 0, 0],
  // Hands over a keyboard: forearms level and a little inward, palms down.
  type: [0.42, 0.05, 1.2, 0.22, -1.2, 0.1],
  high: [0.5, 0.25, 2.1, -0.1, -0.5, 0],
  shrug: [0.2, 0.1, 1.45, 0.15, 1.5, 0.25],
  // Both fists tucked under the chin: delight.
  clasp: [0.3, -0.1, 2.05, 0.7, 0, 0],
  // Palm toward the viewer, fingers up: "whoa", "hold on".
  stop: [0.35, 0.1, 2.0, 0, -1.1, 0.4],
  // Palm up and out to the side: presenting, offering, "what about this?".
  offer: [0.35, 0.1, 1.35, 0.4, 1.4, 0],
  // A flat hand on the chest: "me?", sincerity.
  heart: [0.25, 0, 1.75, 0.95, 0.2, 0.1],
  // Fingers at the chin: thinking it over.
  chin: [0.35, -0.05, 2.25, 0.6, 0.3, 0],
  // A raised hand, for waving.
  hello: [0.4, 0.15, 1.65, 0, -1.4, 0.1],
} as const;
type ArmForm = keyof typeof ARM_FORMS;

/**
 * A gesture as a whole-body idea, the way an animator would pose it: what the leading arm does,
 * what the other one does, and how the shoulders, spine and head join in. Angles in radians.
 */
interface Act {
  lead: ArmForm;
  /** The other arm; left out, it stays low. `both` makes it mirror the lead. */
  other?: ArmForm;
  both?: boolean;
  hand: HandShape;
  otherHand?: HandShape;
  /** Shoulders lifted toward the ears. */
  shoulders?: number;
  /** Spine: positive leans in, negative rears back. */
  lean?: number;
  /** Head tipped toward the leading side. */
  tilt?: number;
  /** Chin lifted (negative) or tucked (positive). */
  chin?: number;
  /** The forearm swings side to side, as in a wave. */
  wave?: boolean;
}

const ACTS = {
  beat: { lead: 'up', hand: 'open' },
  beatBoth: { lead: 'up', both: true, hand: 'open', lean: 0.03 },
  point: { lead: 'reach', hand: 'point', lean: 0.05 },
  wide: { lead: 'wide', both: true, hand: 'open', shoulders: 0.06, lean: -0.02, chin: -0.05 },
  present: { lead: 'offer', hand: 'open', tilt: 0.12, lean: 0.02 },
  presentBoth: { lead: 'offer', both: true, hand: 'open', shoulders: 0.05, chin: -0.04 },
  shrug: { lead: 'shrug', both: true, hand: 'open', shoulders: 0.2, tilt: 0.16, chin: 0.03 },
  excited: { lead: 'clasp', both: true, hand: 'fist', shoulders: 0.22, lean: 0.05, tilt: 0.1, chin: -0.06 },
  cheer: { lead: 'high', both: true, hand: 'fist', shoulders: 0.1, lean: -0.04, chin: -0.1 },
  heart: { lead: 'heart', hand: 'open', shoulders: 0.08, tilt: 0.14, lean: 0.03 },
  whoa: { lead: 'stop', both: true, hand: 'open', shoulders: 0.14, lean: -0.09, chin: -0.04 },
  halt: { lead: 'stop', hand: 'open', lean: -0.04 },
  think: { lead: 'chin', other: 'chest', hand: 'point', otherHand: 'relaxed', tilt: 0.15, chin: -0.05 },
  wave: { lead: 'hello', hand: 'open', tilt: 0.1, shoulders: 0.05, wave: true },
} satisfies Record<string, Act>;
type ActName = keyof typeof ACTS;


export type Mood = 'neutral' | 'happy' | 'surprised' | 'concerned' | 'curious' | 'thinking';

/** What the hands tend to do in each mood when a stressed word calls for a gesture. Repeats weigh the choice. */
const VOCABULARY: Record<Mood, ActName[]> = {
  neutral: ['beat', 'beat', 'present', 'present', 'beatBoth', 'point', 'wide', 'presentBoth'],
  happy: ['excited', 'wide', 'wide', 'presentBoth', 'present', 'cheer', 'beatBoth', 'heart'],
  surprised: ['whoa', 'whoa', 'wide', 'heart', 'halt'],
  concerned: ['heart', 'heart', 'shrug', 'present', 'beat', 'halt'],
  curious: ['present', 'present', 'shrug', 'think', 'point', 'beat'],
  thinking: ['think', 'present', 'beat', 'shrug'],
};

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

const ease = (dt: number, rate: number) => 1 - Math.exp(-dt * rate);

export class Body {
  /** The pose tables, reachable from the console for adjusting by eye. */
  readonly tables = { forms: ARM_FORMS, acts: ACTS };
  private readonly joints = new Map<JointName, Joint>();
  private readonly turn = new THREE.Quaternion();
  private readonly step = new THREE.Quaternion();

  // One gesture level per arm, 0 (hanging) to 1 (raised). Each follows its target on a spring,
  // so an arm arrives a little past its pose and settles, instead of gliding to a stop.
  private gestureL = 0;
  private gestureR = 0;
  private speedL = 0;
  private speedR = 0;
  private targetL = 0;
  private targetR = 0;
  private wasStressed = false;
  private formNameL: ArmForm = 'rest';
  private formNameR: ArmForm = 'rest';
  private readonly formL: number[] = [...ARM_FORMS.rest];
  private readonly formR: number[] = [...ARM_FORMS.rest];

  private readonly fingers: Array<{ left: boolean; finger: number; joint: Joint; axis: THREE.Vector3 }> = [];
  private shapeL: HandShape = 'relaxed';
  private shapeR: HandShape = 'relaxed';
  /** The head as a ball, for keeping the hands out of it: its bone, the ball's height above the bone and its radius. */
  private headBone?: THREE.Object3D;
  private headRise = 0;
  private headRadius = 0;
  /** How far each forearm is swung away right now to keep its hand clear of the head, in radians. */
  private clearL = 0;
  private clearR = 0;
  private readonly headAt = new THREE.Vector3();
  private readonly handAt = new THREE.Vector3();
  private readonly curlL = [...HAND_SHAPES.relaxed];
  private readonly curlR = [...HAND_SHAPES.relaxed];
  private holdUntil = 0;

  // The gesture being acted, and how the rest of the body joins in.
  private mood: Mood = 'neutral';
  private lastAct: ActName | undefined;
  private requested: { name: ActName; seconds: number } | undefined;
  /** A requested gesture is held until then, talking or not. */
  private actUntil = 0;
  /** The arm that follows starts a beat after the one that leads. */
  private followAt = 0;
  private followTarget = 0;
  private followLeft = false;
  private waving = 0;
  private waveLeft = true;
  private readonly accent = { shoulders: 0, lean: 0, tilt: 0, chin: 0 };
  private readonly accentTarget = { shoulders: 0, lean: 0, tilt: 0, chin: 0 };
  private thinking = false;
  private thinkingSince = 0;
  private nextPonder = 0;

  /** Sets the feeling behind the words, which decides what kind of gestures come with them. */
  setMood(mood: Mood): void {
    this.mood = mood;
  }

  /** Plays one named gesture now and holds it a moment. */
  act(name: Gesture, seconds = 1.7): void {
    this.requested = { name, seconds };
  }

  /** While the agent works on an answer, a hand drifts to the chin now and then. */
  setThinking(thinking: boolean, long = false): void {
    this.thinking = thinking;
    // Known to be a long wait: the hand goes to the chin straight away.
    if (thinking && long && !this.longThought) this.nextPonder = Math.min(this.nextPonder, 0);
    this.longThought = thinking && long;
  }
  private longThought = false;

  /** Hands held over a keyboard, fingers tapping, for as long as it is on. Talking and named gestures still come first. */
  setTyping(typing: boolean): void {
    this.typing = typing;
  }
  private typing = false;
  /** 0..1, eased: how much of the typing is showing. */
  private typingNow = 0;
  private readonly tipAt = new THREE.Vector3();

  /** 0..1: how much of the typing pose is showing. */
  get typingAmount(): number {
    return this.typingNow;
  }

  /** Where a shoulder is in the world. */
  shoulder(left: boolean, out: THREE.Vector3): THREE.Vector3 | undefined {
    return this.joints.get(left ? 'armL' : 'armR')?.bone.getWorldPosition(out);
  }

  /** Where the bottom of the spine is in the world: a little above the hip joints. */
  waist(out: THREE.Vector3): THREE.Vector3 | undefined {
    return this.joints.get('spine')?.bone.getWorldPosition(out);
  }

  private knuckles: [THREE.Object3D | undefined, THREE.Object3D | undefined] | undefined;
  /** The middle knuckle of a hand, or the wrist of a hand with no finger bones: the part of it that is steered. */
  private knuckle(left: boolean): THREE.Object3D | undefined {
    this.knuckles ??= [true, false].map(
      (side) => this.fingers.find((f) => f.left === side && f.finger === 1 && /1$|_01_/.test(f.joint.bone.name))?.joint.bone ?? this.joints.get(side ? 'handL' : 'handR')?.bone,
    ) as [THREE.Object3D | undefined, THREE.Object3D | undefined];
    return this.knuckles[left ? 0 : 1];
  }

  private readonly reachFrom = new THREE.Vector3();
  private readonly reachAt = new THREE.Vector3();
  private readonly reachTo = new THREE.Vector3();
  private readonly reachTurn = new THREE.Quaternion();
  private readonly reachWas = [new THREE.Quaternion(), new THREE.Quaternion()];

  /**
   * Brings a hand's knuckles to a point in the world by turning the upper arm and the forearm,
   * a little at a time, each toward where it would put the hand there. Called once the pose for
   * the frame is otherwise done; `weight` is how much of the correction to keep.
   */
  reach(left: boolean, target: THREE.Vector3, weight: number): void {
    const arm = this.joints.get(left ? 'armL' : 'armR')?.bone;
    const fore = this.joints.get(left ? 'foreL' : 'foreR')?.bone;
    const end = this.knuckle(left);
    if (!arm || !fore || !end || weight <= 0) return;
    this.reachWas[0].copy(arm.quaternion);
    this.reachWas[1].copy(fore.quaternion);
    for (let i = 0; i < 6; i++) {
      for (const bone of [fore, arm]) {
        bone.getWorldPosition(this.reachFrom);
        end.getWorldPosition(this.reachAt).sub(this.reachFrom).normalize();
        this.reachTo.copy(target).sub(this.reachFrom).normalize();
        this.rotateWorld(bone, this.reachTurn.setFromUnitVectors(this.reachAt, this.reachTo));
      }
    }
    if (weight < 1) {
      arm.quaternion.copy(this.reachWas[0].slerp(arm.quaternion, weight));
      fore.quaternion.copy(this.reachWas[1].slerp(fore.quaternion, weight));
    }
  }

  /**
   * How far to swing a forearm away so its hand stays out of the head: more while any part of the hand is inside the
   * head's ball (as posed last frame), easing back once it is clear. (Swinging the upper arm outward instead was tried:
   * with the elbow bent it carries the hand into the face.)
   */
  private clearOfHead(left: boolean, now: number, dt: number): number {
    if (!this.headBone) return 0;
    // A hand that is meant to be at the face (a finger at the cheek, fists under the chin) is left where it is put.
    const form = left ? this.formNameL : this.formNameR;
    if (form === 'chin' || form === 'clasp') return now - now * Math.min(1, 1.2 * dt);
    this.headBone.getWorldPosition(this.headAt);
    this.headAt.y += this.headRise;
    const reach = this.headRadius + 0.02;
    let inside = 0;
    const measure = (bone?: THREE.Object3D) => {
      if (bone) inside = Math.max(inside, reach - bone.getWorldPosition(this.handAt).distanceTo(this.headAt));
    };
    measure(this.joints.get(left ? 'handL' : 'handR')?.bone);
    for (const f of this.fingers) if (f.left === left) measure(f.joint.bone.children[0] ?? f.joint.bone);
    const next = inside > 0 ? now + inside * 40 * dt : now - now * Math.min(1, 1.2 * dt);
    return THREE.MathUtils.clamp(next, 0, 0.8);
  }

  /** How far below its knuckles a hand's lowest fingertip hangs, as posed now. */
  fingerDrop(left: boolean): number {
    const end = this.knuckle(left);
    const tip = this.fingertips(left, this.reachAt);
    return end && tip ? end.getWorldPosition(this.reachFrom).y - tip.y : 0;
  }

  /** The lowest point of a hand's fingers as posed last frame, in the world; undefined for a hand with no finger bones. */
  fingertips(left: boolean, out: THREE.Vector3): THREE.Vector3 | undefined {
    let found = false;
    for (const f of this.fingers) {
      if (f.left !== left) continue;
      // The last joint's own length is past its bone: reach to the end of it.
      const end = f.joint.bone.children[0] ?? f.joint.bone;
      end.getWorldPosition(this.tipAt);
      if (!found || this.tipAt.y < out.y) out.copy(this.tipAt);
      found = true;
    }
    return found ? out : undefined;
  }


  /** How far the gesture tips the head sideways and lifts the chin, for whoever poses the head. */
  get headTilt(): number {
    return this.accent.tilt;
  }
  get headPitch(): number {
    return this.accent.chin;
  }

  /**
   * A hand is up by the face: positive when it is the character's left hand, negative for the right,
   * growing to 1 as the hand arrives. The head must not turn into it.
   */
  get handAtFace(): number {
    const near = (form: ArmForm, amount: number) => (form === 'chin' || form === 'clasp' ? Math.min(1, amount / 0.55) : 0);
    return near(this.formNameL, this.gestureL) - near(this.formNameR, this.gestureR);
  }

  private begin(name: ActName, size: number, time: number, hold: number): void {
    const act: Act = ACTS[name];
    this.lastAct = name;
    // Which arm leads is a coin toss, so the same gesture does not always come from one side.
    const left = Math.random() < 0.5;
    const lead = size;
    const follow = act.both ? size * (0.88 + Math.random() * 0.12) : act.other ? size * 0.9 : size * 0.16;
    const otherForm: ArmForm = act.both ? act.lead : (act.other ?? 'rest');
    const otherShape: HandShape = act.both ? act.hand : (act.otherHand ?? 'relaxed');
    if (left) {
      this.formNameL = act.lead;
      this.formNameR = otherForm;
      this.shapeL = act.hand;
      this.shapeR = otherShape;
      this.targetL = lead;
    } else {
      this.formNameR = act.lead;
      this.formNameL = otherForm;
      this.shapeR = act.hand;
      this.shapeL = otherShape;
      this.targetR = lead;
    }
    this.followLeft = !left;
    this.followTarget = follow;
    this.followAt = time + 0.07 + Math.random() * 0.06;
    const side = left ? 1 : -1;
    this.accentTarget.shoulders = (act.shoulders ?? 0) * size;
    this.accentTarget.lean = (act.lean ?? 0) * size;
    this.accentTarget.tilt = (act.tilt ?? 0) * size * side;
    this.accentTarget.chin = (act.chin ?? 0) * size;
    this.waving = act.wave ? 1 : 0;
    this.waveLeft = left;
    this.holdUntil = time + hold;
  }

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
    // Not every character is modelled with its arms straight out: some arrive with them half
    // lowered already. Each arm is turned by what is left to reach the hanging angle.
    const droop = (arm?: THREE.Object3D, fore?: THREE.Object3D) => {
      if (!arm || !fore) return 0;
      const along = fore.getWorldPosition(new THREE.Vector3()).sub(arm.getWorldPosition(new THREE.Vector3()));
      return Math.atan2(-along.y, Math.abs(along.x));
    };
    this.rotateNow(bones.get('armL'), Z, -(ARM_REST_ANGLE - droop(bones.get('armL'), bones.get('foreL'))));
    this.rotateNow(bones.get('armR'), Z, ARM_REST_ANGLE - droop(bones.get('armR'), bones.get('foreR')));
    root.updateWorldMatrix(true, true);
    // Some characters are modelled with the elbows already bent, which would leave the forearms
    // poking forward once the arms hang. Each forearm is laid along its upper arm, so every
    // character starts from the same straight, hanging arm and the gestures mean the same on all.
    for (const side of ['L', 'R'] as const) {
      const arm = bones.get(`arm${side}`);
      const fore = bones.get(`fore${side}`);
      const hand = bones.get(`hand${side}`);
      if (!arm || !fore || !hand) continue;
      const at = (b: THREE.Object3D) => b.getWorldPosition(new THREE.Vector3());
      const upper = at(fore).sub(at(arm)).normalize();
      const lower = at(hand).sub(at(fore)).normalize();
      this.rotateWorld(fore, new THREE.Quaternion().setFromUnitVectors(lower, upper));
      root.updateWorldMatrix(true, true);
    }

    // Fingers are recorded flat, as modelled, and curled every frame (see HAND_SHAPES).
    // With the arms down the palms face the thighs, so curling is roughly a turn about z. That is only the fallback:
    // each joint's own hinge is worked out below from the way its finger points and the way the palm faces.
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
        axis: new THREE.Vector3(0, 0, left ? -1 : 1),
      });
    });
    // A hand is rarely modelled square to the body: it is turned a little at the wrist and its fingers are spread. Curled
    // about z, such fingers bend sideways. So each joint curls about its own hinge: across the finger, in the palm's plane.
    for (const side of [true, false]) {
      const hand = this.fingers.filter((f) => f.left === side);
      const knuckle = (finger: number) => hand.find((f) => f.finger === finger && /1$|_01_/.test(f.joint.bone.name))?.joint.bone;
      const index = knuckle(0);
      const pinky = knuckle(3);
      if (!index || !pinky) continue;
      const at = (b: THREE.Object3D) => b.getWorldPosition(new THREE.Vector3());
      const across = at(pinky).sub(at(index));
      const along = new THREE.Vector3();
      const points = new Map<THREE.Object3D, THREE.Vector3>();
      for (const f of hand) {
        const next = f.joint.bone.children.find((c) => (c as THREE.Bone).isBone);
        // The last joint has nothing after it to point at: it points the way the joint before it does.
        const from = next ? f.joint.bone : f.joint.bone.parent!;
        const to = next ?? f.joint.bone;
        const point = at(to).sub(at(from));
        if (point.lengthSq() < 1e-10) continue;
        along.add(point.normalize());
        points.set(f.joint.bone, point);
      }
      if (along.lengthSq() < 1e-10 || across.lengthSq() < 1e-10) continue;
      // Out of the palm: the thumb is on the index side, so the two hands turn opposite ways.
      const palm = side ? across.clone().cross(along) : along.clone().cross(across);
      if (palm.lengthSq() < 1e-10) continue;
      palm.normalize();
      for (const f of hand) {
        const hinge = points.get(f.joint.bone)?.clone().cross(palm);
        if (hinge && hinge.lengthSq() > 1e-6) f.axis.copy(hinge.normalize());
      }
    }

    // The head, measured once: from its bone to the top of the character. Arm shapes are set by eye on one character, and
    // on another with a bigger head or shorter arms the same shape puts a raised hand inside the head.
    root.traverse((obj) => {
      if ((obj as THREE.Bone).isBone && /^(?:mixamorig:?)?head$/i.test(obj.name)) this.headBone ??= obj;
    });
    if (this.headBone) {
      const tall = new THREE.Box3().setFromObject(root).max.y - this.headBone.getWorldPosition(this.headAt).y;
      if (tall > 0 && Number.isFinite(tall)) {
        this.headRise = 0.5 * tall;
        this.headRadius = 0.5 * tall;
      } else this.headBone = undefined;
    }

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

  /** Turns a bone by a rotation given in world space. */
  private rotateWorld(bone: THREE.Object3D, turn: THREE.Quaternion): void {
    if (!bone.parent) return;
    const parentWorld = bone.parent.getWorldQuaternion(new THREE.Quaternion());
    bone.quaternion.premultiply(parentWorld.clone().invert().multiply(turn).multiply(parentWorld));
  }

  /** Poses one joint: its rest pose plus world-axis rotations, applied twist, then x, then y, then z. */
  private pose(name: JointName, x: number, y: number, z: number, twist = 0): void {
    const joint = this.joints.get(name);
    if (!joint) return;
    this.turn.setFromAxisAngle(Z, z);
    this.turn.multiply(this.step.setFromAxisAngle(Y, y));
    this.turn.multiply(this.step.setFromAxisAngle(X, x));
    // A twist about the limb's own length (it hangs along y at rest), before it is swung anywhere.
    if (twist) this.turn.multiply(this.step.setFromAxisAngle(Y, twist));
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
    const step = Math.min(dt, 1 / 30);

    if (this.requested) {
      // Asked for by name: played at full size and held, whatever the voice is doing.
      const { name, seconds } = this.requested;
      this.requested = undefined;
      this.begin(name, Math.min(1.3, 1.05 * T.gesture_size), time, seconds);
      this.actUntil = time + seconds;
    }
    const acting = time < this.actUntil;

    // A stressed syllable starts a new gesture, chosen from what suits the mood.
    const stressed = emphasis > 0.32;
    if (talking && stressed && !this.wasStressed && time >= this.holdUntil && !acting) {
      const words = VOCABULARY[this.mood];
      let name = words[Math.floor(Math.random() * words.length)];
      // The same gesture twice running reads as a tic.
      if (name === this.lastAct) name = words[Math.floor(Math.random() * words.length)];
      const size = Math.min(1.4, (0.75 + Math.random() * 0.35) * T.gesture_size);
      this.begin(name, size, time, 0.55 + Math.random() * 0.7);
    }
    this.wasStressed = stressed;

    // Waiting on an answer: now and then a hand goes to the chin, and comes down again.
    if (this.thinking && !talking && !acting) {
      if (!this.thinkingSince) {
        this.thinkingSince = time;
        this.nextPonder = this.longThought ? time + 0.15 : time + 1.2;
      }
      if (time >= this.nextPonder) {
        const seconds = 4 + Math.random() * 4;
        this.begin('think', 0.95 * Math.min(1.2, T.gesture_size), time, seconds);
        this.actUntil = time + seconds;
        this.nextPonder = this.actUntil + 6 + Math.random() * 8;
      }
    } else if (!this.thinking) {
      if (this.thinkingSince && !talking && this.lastAct === 'think') this.actUntil = 0;
      this.thinkingSince = 0;
    }

    if (time >= this.followAt && this.followAt > 0) {
      if (this.followLeft) this.targetL = this.followTarget;
      else this.targetR = this.followTarget;
      this.followAt = 0;
    }
    const held = time < this.actUntil;
    if (!talking && !held) {
      this.targetL = this.targetR = 0;
      this.followTarget = 0;
      this.shapeL = this.shapeR = 'relaxed';
      this.accentTarget.shoulders = this.accentTarget.lean = this.accentTarget.tilt = this.accentTarget.chin = 0;
      this.waving = 0;
      if (this.typing) {
        this.formNameL = this.formNameR = 'type';
        this.targetL = this.targetR = 1;
        this.shapeL = this.shapeR = 'relaxed';
      }
    }
    this.typingNow += ((this.typing && !talking && !held ? 1 : 0) - this.typingNow) * ease(dt, 5);
    if (talking) {
      this.targetL = Math.max(this.targetL, 0.14);
      this.targetR = Math.max(this.targetR, 0.14);
    }
    if (talking && !held && time >= this.holdUntil + 1.2) {
      // Held long enough: relax to a low talking position until the next stress.
      const fade = 1 - ease(dt, 1.5);
      this.targetL *= fade;
      this.targetR *= fade;
      for (const key of ['shoulders', 'lean', 'tilt', 'chin'] as const) this.accentTarget[key] *= fade;
    }
    // Up fast with a little overshoot, down slow and soft.
    const rise = (x: number, v: number, target: number): [number, number] => {
      const up = target > x;
      const k = up ? 95 : 26;
      const c = up ? 12.5 : 9.5;
      const speed = v + (k * (target - x) - c * v) * step;
      return [x + speed * step, speed];
    };
    [this.gestureL, this.speedL] = rise(this.gestureL, this.speedL, this.targetL);
    [this.gestureR, this.speedR] = rise(this.gestureR, this.speedR, this.targetR);
    const ka = ease(dt, 6);
    for (const key of ['shoulders', 'lean', 'tilt', 'chin'] as const) {
      this.accent[key] += (this.accentTarget[key] - this.accent[key]) * ka;
    }

    const kf = ease(dt, 8);
    for (let i = 0; i < 6; i++) {
      this.formL[i] += (ARM_FORMS[this.formNameL][i] - this.formL[i]) * kf;
      this.formR[i] += (ARM_FORMS[this.formNameR][i] - this.formR[i]) * kf;
    }
    const fl = this.formL;
    const fr = this.formR;

    const breath = Math.sin(time * 1.5);
    const shift = Math.sin(time * 0.31);
    // A steady lean in while talking. No per-word dip: that read as lunging.
    // At a keyboard the back is never still: leaning in to read, sitting back, a slow shift of weight.
    const work = this.typingNow;
    const lean = (talking ? 0.045 * energy : 0) + this.accent.lean + work * (0.05 + 0.045 * Math.sin(time * 0.19) + 0.02 * Math.sin(time * 0.53 + 1));
    const lift = this.accent.shoulders;

    // Torso: breathing, a slow weight shift, a slight lean in while talking, and whatever the gesture asks.
    const turnY = 0.05 * Math.sin(time * 0.23) + 0.13 * energy * Math.sin(time * 1.1) + work * 0.05 * Math.sin(time * 0.37 + 2);
    const tiltZ = 0.03 * shift + 0.08 * energy * Math.sin(time * 0.83 + 1) + this.accent.tilt * 0.25;
    this.pose('spine', lean + 0.012 * Math.sin(time * 0.47), turnY, tiltZ);
    this.pose('chest', -0.018 * breath + lean * 0.6 - lift * 0.15, turnY * 0.6 + 0.07 * (this.gestureL - this.gestureR), tiltZ * 0.5);
    this.pose('shoulderL', 0, 0, 0.02 * breath + 0.2 * this.gestureL + lift);
    this.pose('shoulderR', 0, 0, -0.02 * breath - 0.2 * this.gestureR - lift);

    // Arms. Negative x swings forward; positive z moves the left arm outward.
    const beat = (rate: number, phase: number) => Math.sin(time * rate + phase);
    const gl = this.gestureL;
    const gr = this.gestureR;
    // Idle arms swing a touch with the weight shift, so they never hang dead still.
    const swingL = 0.035 * Math.sin(time * 0.53) + 0.02 * Math.sin(time * 1.31);
    const swingR = 0.035 * Math.sin(time * 0.47 + 2) + 0.02 * Math.sin(time * 1.13 + 1);
    // The hand trails the arm: bent back on the way up, catching up as the arm settles.
    const dragL = THREE.MathUtils.clamp(this.speedL * 0.07, -0.35, 0.35);
    const dragR = THREE.MathUtils.clamp(this.speedR * 0.07, -0.35, 0.35);
    const wag = this.waving * 0.38 * Math.sin(time * 9.5);
    const wagL = this.waveLeft ? wag * gl : 0;
    const wagR = this.waveLeft ? 0 : wag * gr;
    // Typing: the arms hold still but for the hands drifting along the keys, and the fingers do the work.
    const ty = this.typingNow;
    const calm = 1 - 0.85 * ty;
    // Side to side along the rows, and a little toward the far keys and back.
    const reachL = ty * (0.07 * Math.sin(time * 0.9) + 0.035 * Math.sin(time * 2.9 + 1));
    const reachR = ty * (0.07 * Math.sin(time * 1.1 + 2) + 0.035 * Math.sin(time * 2.5));
    const farL = ty * (0.04 * Math.sin(time * 0.63 + 0.5) + 0.02 * Math.sin(time * 1.7));
    const farR = ty * (0.04 * Math.sin(time * 0.71 + 2.4) + 0.02 * Math.sin(time * 1.9 + 1));
    this.clearL = this.clearOfHead(true, this.clearL, dt);
    this.clearR = this.clearOfHead(false, this.clearR, dt);
    this.pose('armL', -0.08 - fl[0] * gl + swingL - farL, 0, 0.04 + fl[1] * gl + 0.02 * breath);
    this.pose('armR', -0.08 - fr[0] * gr + swingR - farR, 0, -0.04 - fr[1] * gr - 0.02 * breath);
    this.pose('foreL', -0.26 + swingL - fl[2] * gl - 0.12 * calm * gl * beat(3.1, 0), -fl[3] * gl + wagL + reachL, 0.1 * calm * gl * beat(2.3, 1) - this.clearL, fl[4] * gl * 0.6);
    this.pose('foreR', -0.26 + swingR - fr[2] * gr - 0.12 * calm * gr * beat(2.8, 2), fr[3] * gr + wagR + reachR, 0.1 * calm * gr * beat(2.6, 3) + this.clearR, -fr[4] * gr * 0.6);
    this.pose('handL', -0.2 * gl * (0.5 + emphasis), 0, 0.12 * calm * gl * beat(2.9, 0.5) + fl[5] * gl - dragL, fl[4] * gl * 0.4);
    this.pose('handR', -0.2 * gr * (0.5 + emphasis), 0, 0.12 * calm * gr * beat(2.5, 2.5) - fr[5] * gr + dragR, -fr[4] * gr * 0.4);

    // Fingers ease toward the current hand shape, with a slight flutter so they are never frozen.
    const k = ease(dt, 7);
    for (let i = 0; i < 4; i++) {
      this.curlL[i] += (HAND_SHAPES[this.shapeL][i] - this.curlL[i]) * k;
      this.curlR[i] += (HAND_SHAPES[this.shapeR][i] - this.curlR[i]) * k;
    }
    for (const { left, finger, joint, axis } of this.fingers) {
      // Typing, each finger taps in its own time: quick dips, not a wave.
      const tap = ty * 0.2 * Math.max(0, Math.sin(time * (9 + finger * 1.7 + (left ? 0 : 0.9)) + finger * 2.1 + (left ? 0 : 1.3))) ** 3;
      const curl = (left ? this.curlL : this.curlR)[finger] + 0.04 * Math.sin(time * 1.7 + finger * 1.3 + (left ? 0 : 2)) + tap;
      this.turn.setFromAxisAngle(axis, curl);
      joint.bone.quaternion.copy(joint.parentWorldInv).multiply(this.turn).multiply(joint.parentWorld).multiply(joint.rest);
    }
  }
}
