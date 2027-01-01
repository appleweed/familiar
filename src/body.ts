// Procedural body language for a full-body character: breathing, a slow weight
// shift, and arm gestures timed to the words. No animation clips involved.
//
// A gesture has the parts a person's has: the hand sets off before the stressed word, arrives on
// it, and is held; the next gesture starts from there, and the hands come down only when the
// talk gives them time to.
//
// All rotations are expressed about world axes (x right, y up, z toward the
// camera) and converted per bone, so they work whatever the rig's bone axes are.
import * as THREE from 'three';
import type { Gesture } from './gestures';
import type { Cue } from './prosody';
import type { Expression } from './face';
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


export type Mood = Expression;

/** What the hands tend to do in each mood when a stressed word calls for a gesture. Repeats weigh the choice. */
const VOCABULARY: Record<Mood, ActName[]> = {
  neutral: ['beat', 'beat', 'present', 'present', 'beatBoth', 'point', 'wide', 'presentBoth'],
  happy: ['excited', 'wide', 'wide', 'presentBoth', 'present', 'cheer', 'beatBoth', 'heart'],
  surprised: ['whoa', 'whoa', 'wide', 'heart', 'halt'],
  concerned: ['heart', 'heart', 'shrug', 'present', 'beat', 'halt'],
  curious: ['present', 'present', 'shrug', 'think', 'point', 'beat'],
  thinking: ['think', 'present', 'beat', 'shrug'],
  angry: ['point', 'point', 'beatBoth', 'beatBoth', 'wide', 'halt', 'cheer'],
  sad: ['heart', 'heart', 'shrug', 'present'],
  disgusted: ['halt', 'halt', 'whoa', 'shrug'],
  scared: ['whoa', 'whoa', 'halt', 'heart'],
  excited: ['excited', 'excited', 'cheer', 'cheer', 'wide', 'presentBoth', 'beatBoth'],
  smug: ['present', 'shrug', 'point', 'heart'],
  embarrassed: ['heart', 'shrug', 'think', 'halt'],
  bored: ['shrug', 'present', 'beat'],
  sly: ['point', 'think', 'present', 'beat'],
  pleading: ['excited', 'heart', 'presentBoth', 'presentBoth'],
  tired: ['shrug', 'beat', 'present'],
};

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

const ease = (dt: number, rate: number) => 1 - Math.exp(-dt * rate);

/** A smooth wander between -1 and 1 that never repeats, for motion that should not tick like a clock. */
const wander = (x: number, seed: number): number => {
  const at = (n: number) => {
    const v = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  const a = at(i);
  return (a + (at(i + 1) - a) * u) * 2 - 1;
};

const LEGS = {
  hips: /^(mixamorig:?)?hips$|^pelvis$/i,
  upL: /^(mixamorig:?)?leftupleg$|^thigh_l$/i,
  upR: /^(mixamorig:?)?rightupleg$|^thigh_r$/i,
  shinL: /^(mixamorig:?)?leftleg$|^calf_l$/i,
  shinR: /^(mixamorig:?)?rightleg$|^calf_r$/i,
  footL: /^(mixamorig:?)?leftfoot$|^foot_l$/i,
  footR: /^(mixamorig:?)?rightfoot$|^foot_r$/i,
} as const;

/**
 * The standing lower body. The pelvis is moved and turned, and each leg is then bent so that its foot stays where it
 * stood: the way a person shifts their weight. Without this the legs are a post and only the top half is alive.
 */
class Stance {
  readonly bones: THREE.Object3D[];
  /** Half the distance between the hip joints, and the length of a leg, in metres. */
  readonly halfWidth: number;
  readonly leg: number;
  private readonly hips: Joint;
  private readonly restAt: THREE.Vector3;
  /** Turns a distance in the character's space into the space the hips bone is placed in. */
  private readonly toLocal = new THREE.Matrix3();
  private readonly legs: Array<{
    up: Joint;
    shin: Joint;
    foot: Joint;
    /** Hip joint and ankle at rest, from the hips bone. */
    hip: THREE.Vector3;
    ankle: THREE.Vector3;
    thigh: number;
    calf: number;
    thighWay: THREE.Vector3;
    calfWay: THREE.Vector3;
  }> = [];
  private readonly r = new THREE.Quaternion();
  private readonly rInv = new THREE.Quaternion();
  private readonly q1 = new THREE.Quaternion();
  private readonly q2 = new THREE.Quaternion();
  private readonly q = new THREE.Quaternion();
  private readonly move = new THREE.Vector3();
  private readonly h = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly u1 = new THREE.Vector3();
  private readonly u2 = new THREE.Vector3();

  static find(root: THREE.Object3D): Stance | undefined {
    const bone = (pattern: RegExp) => {
      let found: THREE.Object3D | undefined;
      root.traverse((obj) => {
        if (!found && (obj as THREE.Bone).isBone && pattern.test(obj.name)) found = obj;
      });
      return found?.parent ? found : undefined;
    };
    const b = { hips: bone(LEGS.hips), upL: bone(LEGS.upL), upR: bone(LEGS.upR), shinL: bone(LEGS.shinL), shinR: bone(LEGS.shinR), footL: bone(LEGS.footL), footR: bone(LEGS.footR) };
    if (!b.hips || !b.upL || !b.upR || !b.shinL || !b.shinR || !b.footL || !b.footR) return undefined;
    const stance = new Stance(b.hips, [
      [b.upL, b.shinL, b.footL],
      [b.upR, b.shinR, b.footR],
    ]);
    return stance.leg > 0.05 && Number.isFinite(stance.leg) ? stance : undefined;
  }

  private constructor(hips: THREE.Object3D, legs: THREE.Object3D[][]) {
    const joint = (bone: THREE.Object3D): Joint => {
      const parentWorld = bone.parent!.getWorldQuaternion(new THREE.Quaternion());
      return { bone, rest: bone.quaternion.clone(), parentWorld, parentWorldInv: parentWorld.clone().invert() };
    };
    const at = (b: THREE.Object3D) => b.getWorldPosition(new THREE.Vector3());
    this.hips = joint(hips);
    this.restAt = hips.position.clone();
    this.toLocal.setFromMatrix4(hips.parent!.matrixWorld).invert();
    const origin = at(hips);
    for (const [up, shin, foot] of legs) {
      const thigh = at(shin).sub(at(up));
      const calf = at(foot).sub(at(shin));
      this.legs.push({
        up: joint(up),
        shin: joint(shin),
        foot: joint(foot),
        hip: at(up).sub(origin),
        ankle: at(foot).sub(origin),
        thigh: thigh.length(),
        calf: calf.length(),
        thighWay: thigh.clone().normalize(),
        calfWay: calf.clone().normalize(),
      });
    }
    this.halfWidth = Math.abs(this.legs[0].hip.x - this.legs[1].hip.x) / 2;
    this.leg = this.legs[0].thigh + this.legs[0].calf;
    this.bones = [hips, ...legs.flat()];
  }

  /** Moves the pelvis by x, y, z metres from where it rests, turns it by `yaw` and tips it by `tilt`, and keeps the feet where they were. */
  apply(x: number, y: number, z: number, yaw: number, tilt: number): void {
    this.r.setFromAxisAngle(Z, tilt).multiply(this.q.setFromAxisAngle(Y, yaw));
    this.rInv.copy(this.r).invert();
    this.move.set(x, y, z);
    this.hips.bone.quaternion.copy(this.hips.parentWorldInv).multiply(this.r).multiply(this.hips.parentWorld).multiply(this.hips.rest);
    this.hips.bone.position.copy(this.v.copy(this.move).applyMatrix3(this.toLocal)).add(this.restAt);
    for (const leg of this.legs) {
      // Where the hip joint is now, and from it the way to the ankle. A leg cannot be longer than it is.
      this.h.copy(leg.hip).applyQuaternion(this.r).add(this.move);
      this.v.copy(leg.ankle).sub(this.h);
      const reach = Math.min(this.v.length(), (leg.thigh + leg.calf) * 0.99995);
      this.v.normalize();
      const cos = THREE.MathUtils.clamp((leg.thigh * leg.thigh + reach * reach - leg.calf * leg.calf) / (2 * leg.thigh * reach), -1, 1);
      // The knee goes forward.
      this.n.copy(Z).addScaledVector(this.v, -this.v.z).normalize();
      this.u1.copy(this.v).multiplyScalar(cos).addScaledVector(this.n, Math.sqrt(1 - cos * cos));
      this.u2.copy(this.v).multiplyScalar(reach).addScaledVector(this.u1, -leg.thigh).normalize();
      this.q1.setFromUnitVectors(leg.thighWay, this.u1);
      this.q2.setFromUnitVectors(leg.calfWay, this.u2);
      // Each bone's turn is given in the world; its parent has turned too, so that is taken off first.
      this.q.copy(this.rInv).multiply(this.q1);
      leg.up.bone.quaternion.copy(leg.up.parentWorldInv).multiply(this.q).multiply(leg.up.parentWorld).multiply(leg.up.rest);
      this.q.copy(this.q1).invert().multiply(this.q2);
      leg.shin.bone.quaternion.copy(leg.shin.parentWorldInv).multiply(this.q).multiply(leg.shin.parentWorld).multiply(leg.shin.rest);
      // The foot stays flat on the floor.
      this.q.copy(this.q2).invert();
      leg.foot.bone.quaternion.copy(leg.foot.parentWorldInv).multiply(this.q).multiply(leg.foot.parentWorld).multiply(leg.foot.rest);
    }
  }
}

/**
 * One angle, moved the way a limb moves: from wherever it is, at whatever speed it has, to a new
 * value in a set time, starting gently, fastest in the middle and arriving gently (the path with
 * the least jerk). A move can be asked for ahead of time, and a new one takes over from a move
 * still under way without a corner.
 */
class Glide {
  x: number;
  v = 0;
  a = 0;
  /** Where the last move asked for ends. */
  to: number;
  private readonly c = [0, 0, 0, 0, 0, 0];
  private from = 0;
  private dur = 0;
  private last = 0;
  private readonly queue: Array<{ to: number; start: number; dur: number }> = [];

  constructor(x = 0) {
    this.x = this.to = this.c[0] = x;
  }

  /** Move to `to`, setting off at `start` and taking `dur` seconds. `after` adds it behind moves already asked for. */
  go(to: number, start: number, dur: number, after = false): void {
    if (!after) this.queue.length = 0;
    this.queue.push({ to, start, dur: Math.max(0.05, dur) });
    this.to = to;
  }

  tick(time: number): void {
    while (this.queue.length && time >= this.queue[0].start) {
      const q = this.queue.shift()!;
      // A move asked for late sets off from now, not from a moment already shown.
      const start = Math.max(q.start, this.last);
      this.read(start);
      const d = q.dur;
      const dx = q.to - this.x;
      const c = this.c;
      c[0] = this.x;
      c[1] = this.v;
      c[2] = this.a / 2;
      c[3] = (20 * dx - 12 * this.v * d - 3 * this.a * d * d) / (2 * d ** 3);
      c[4] = (-30 * dx + 16 * this.v * d + 3 * this.a * d * d) / (2 * d ** 4);
      c[5] = (12 * dx - 6 * this.v * d - this.a * d * d) / (2 * d ** 5);
      this.from = start;
      this.dur = d;
      this.end = q.to;
    }
    this.read(time);
    this.last = time;
  }
  private end = 0;

  private read(time: number): void {
    const u = time - this.from;
    if (u >= this.dur) {
      this.x = this.dur > 0 ? this.end : this.x;
      this.v = this.a = 0;
      return;
    }
    const c = this.c;
    this.x = c[0] + u * (c[1] + u * (c[2] + u * (c[3] + u * (c[4] + u * c[5]))));
    this.v = c[1] + u * (2 * c[2] + u * (3 * c[3] + u * (4 * c[4] + u * 5 * c[5])));
    this.a = 2 * c[2] + u * (6 * c[3] + u * (12 * c[4] + u * 20 * c[5]));
  }
}

/**
 * An arm does not move as one piece. The upper arm sets off first, the forearm a moment later and
 * the wrist last, each this fraction of the move behind the one before, so the hand is the last to arrive.
 */
const LAG = 0.1;
/** The most the elbow bends for a gesture, in radians beyond its small resting bend. */
const MAX_ELBOW = 2.3;
/** Which part each of an arm shape's six angles belongs to: 0 upper arm, 1 forearm, 2 wrist. */
const PART = [0, 0, 1, 1, 2, 2];
/** Shapes that put the hand at the face or on the chest: no accent is struck with these. */
const AT_BODY: ReadonlySet<string> = new Set(['chin', 'clasp', 'heart', 'chest', 'hello', 'type']);

/** Everything one arm is doing. */
class Arm {
  /** The arm shape's six angles as they are now: the shape times how far the arm is raised. */
  readonly a = [0, 1, 2, 3, 4, 5].map(() => new Glide());
  /** How far the arm is raised, 0 (hanging) to 1. */
  readonly g = new Glide();
  /** A small down-stroke of the forearm on a stressed word, on top of the shape. */
  readonly beat = new Glide();
  form: ArmForm = 'rest';
  shape: HandShape = 'relaxed';
  /** The hand shape to take once the wrist sets off. */
  shapeNext: HandShape = 'relaxed';
  shapeAt = 0;
  readonly curl: number[] = [...HAND_SHAPES.relaxed];
  readonly curlSpeed = [0, 0, 0, 0];
  /** How far the forearm is swung away right now to keep the hand clear of the head, in radians. */
  clear = 0;
  /** The hand hangs from the wrist: it is left behind as the arm sets off and swings on a little as the arm stops. */
  sway = 0;
  swaySpeed = 0;
  constructor(readonly left: boolean) {}

  tick(time: number, step: number): void {
    for (const glide of this.a) glide.tick(time);
    this.g.tick(time);
    this.beat.tick(time);
    if (time >= this.shapeAt) this.shape = this.shapeNext;
    // The forearm speeding up or slowing down is what swings the hand.
    const push = this.a[0].a + this.a[2].a - 0.5 * this.beat.a;
    const w = 13;
    this.swaySpeed += (-w * w * this.sway - 2 * 0.5 * w * this.swaySpeed + 0.9 * push) * step;
    this.sway = THREE.MathUtils.clamp(this.sway + this.swaySpeed * step, -0.4, 0.4);
    // Fingers follow their shape as light things do: a soft start and a soft landing.
    const f = 16;
    for (let i = 0; i < 4; i++) {
      const want = HAND_SHAPES[this.shape][i] + (this.shape === 'relaxed' ? T.relaxed_finger_curl : 0);
      const k = 1 + 2 * step * f;
      const hww = step * f * f;
      const det = 1 / (k + step * hww);
      const x = (k * this.curl[i] + step * this.curlSpeed[i] + step * hww * want) * det;
      this.curlSpeed[i] = (this.curlSpeed[i] + hww * (want - this.curl[i])) * det;
      this.curl[i] = x;
    }
  }
}

export class Body {
  /** The pose tables, reachable from the console for adjusting by eye. */
  readonly tables = { forms: ARM_FORMS, acts: ACTS };
  private readonly joints = new Map<JointName, Joint>();
  private readonly turn = new THREE.Quaternion();
  private readonly step = new THREE.Quaternion();

  private readonly L = new Arm(true);
  private readonly R = new Arm(false);
  /** The legs and pelvis, when the character has them. */
  private stance?: Stance;
  /** Which foot the weight is on: -1 the character's right, 1 its left. */
  private readonly weight = new Glide(0);
  private nextShift = 3 + Math.random() * 5;
  private lastShift = 0;
  private breathAt = 0;
  private wasStressed = false;

  private readonly fingers: Array<{ left: boolean; finger: number; joint: Joint; axis: THREE.Vector3 }> = [];
  /** The head as a ball, for keeping the hands out of it: its bone, the ball's height above the bone and its radius. */
  private headBone?: THREE.Object3D;
  private headRise = 0;
  private headRadius = 0;
  private readonly headAt = new THREE.Vector3();
  private readonly handAt = new THREE.Vector3();
  /** The hand stays in its pose at least until then. */
  private holdUntil = 0;
  /** When the hand of the gesture under way arrives, or arrived. */
  private landAt = -10;
  /** No new gesture lands before then: gestures need room between them. */
  private freeAt = 0;
  private beatFree = 0;
  /** Nothing is held up that still has to be let down. */
  private relaxed = true;
  private mode: 'down' | 'type' | 'talk' | 'act' = 'down';
  /** The arm that leads. People keep to a side for a while; it changes now and then, not at every gesture. */
  private leadLeft = Math.random() < 0.5;
  /** The stressed words coming up, and the time on their clock now. */
  private cues: readonly Cue[] = [];
  private cueClock = 0;
  /** The gesture chosen for a stressed word that is on its way, until it is time to set off. */
  private pending: { cue: Cue; name: ActName; size: number; left: boolean; need: number } | undefined;

  // The gesture being acted, and how the rest of the body joins in.
  private mood: Mood = 'neutral';
  private lastAct: ActName | undefined;
  private requested: { name: ActName; seconds: number } | undefined;
  /** A requested gesture is held until then, talking or not. */
  private actUntil = 0;
  private waving = 0;
  private wavingNow = 0;
  private waveLeft = true;
  private readonly accent = { shoulders: new Glide(), lean: new Glide(), tilt: new Glide(), chin: new Glide() };
  private thinking = false;
  private thinkingSince = 0;
  private nextPonder = 0;

  /**
   * The stressed words coming up in what is being said, so a hand can set off early and arrive on the word.
   * @param clock the time now on the clock the cues are timed on
   */
  setCues(cues: readonly Cue[], clock: number): void {
    this.cues = cues;
    this.cueClock = clock;
  }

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
    const form = (left ? this.L : this.R).form;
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
    return this.accent.tilt.x;
  }
  get headPitch(): number {
    return this.accent.chin.x;
  }

  /**
   * A hand is up by the face: positive when it is the character's left hand, negative for the right,
   * growing to 1 as the hand arrives. The head must not turn into it.
   */
  get handAtFace(): number {
    const near = (form: ArmForm, amount: number) => (form === 'chin' || form === 'clasp' ? Math.min(1, amount / 0.55) : 0);
    return near(this.L.form, this.L.g.x) - near(this.R.form, this.R.g.x);
  }

  /** How long an arm takes to reach a pose from where it is: a longer way takes longer, though not in proportion. */
  private span(arm: Arm, form: ArmForm, level: number): number {
    let far = 0;
    for (let i = 0; i < 6; i++) far = Math.max(far, Math.abs(ARM_FORMS[form][i] * level - arm.a[i].x));
    return THREE.MathUtils.clamp(0.28 + 0.2 * far, 0.3, 0.7);
  }

  /** Sends an arm to a pose: the upper arm first, then the forearm, then the wrist. The hand arrives `dur * (1 + 2 * LAG)` after `start`. */
  private aim(arm: Arm, form: ArmForm, level: number, shape: HandShape, start: number, dur: number, vary = false): void {
    arm.form = form;
    arm.g.go(level, start, dur);
    // No two gestures put the arm in quite the same place: the elbow a little nearer the body or further, the forearm a
    // little more or less across. Not for a hand placed on the body, which has to arrive where it is put.
    const loose = vary && !AT_BODY.has(form) ? level : 0;
    // The shoulder lifting carries the whole arm outward with it. Most of that is taken back out of the upper arm, or
    // every raised arm holds its elbow well away from the body, which is not how people hold their arms to talk.
    const tuck = loose * (Math.random() * 0.16 - 0.1) - 0.16 * level * (AT_BODY.has(form) ? 0.3 : 1);
    const across = loose * (Math.random() * 0.2 - 0.1);
    for (let i = 0; i < 6; i++) {
      let to = ARM_FORMS[form][i] * level;
      if (i === 1) to += tuck;
      // An elbow closes only so far: past this the forearm is driven into the upper arm.
      if (i === 2) to = Math.min(to * (loose ? 0.94 + Math.random() * 0.12 : 1), MAX_ELBOW);
      if (i === 3) to += across;
      arm.a[i].go(to, start + PART[i] * LAG * dur, dur);
    }
    arm.shapeNext = shape;
    arm.shapeAt = start + 2 * LAG * dur;
  }

  /** The stroke: the forearm lifts a touch, comes down on the word, and returns. */
  private strike(arm: Arm, at: number, amount: number): void {
    if (AT_BODY.has(arm.form) || arm.g.to < 0.3) return;
    // Small and unhurried: a quick one on every stressed word reads as a twitch.
    const down = 0.085 * amount;
    arm.beat.go(-0.4 * down, at - 0.44, 0.22);
    arm.beat.go(down, at - 0.22, 0.22, true);
    arm.beat.go(0, at, 0.5, true);
  }

  /** Lets the rest of the body go back to neutral. */
  private settle(time: number, seconds: number): void {
    for (const key of ['shoulders', 'lean', 'tilt', 'chin'] as const) this.accent[key].go(0, time, seconds);
    this.waving = 0;
  }

  /** Both arms to one pose, each taking the time its own way needs. */
  private both(form: ArmForm, level: number, time: number, slow: number): void {
    for (const arm of [this.L, this.R]) this.aim(arm, form, level, 'relaxed', time, this.span(arm, form, level) * slow);
  }

  /**
   * Starts a gesture.
   * @param landAt when the hand should arrive (the stressed word); left out, it sets off now
   * @returns when the hand does arrive
   */
  private begin(name: ActName, size: number, time: number, hold: number, landAt?: number, left = this.leadLeft): number {
    const act: Act = ACTS[name];
    this.lastAct = name;
    this.leadLeft = left;
    const lead = left ? this.L : this.R;
    const other = left ? this.R : this.L;
    const follow = act.both ? size * (0.88 + Math.random() * 0.12) : act.other ? size * 0.9 : size * 0.16;
    const otherForm: ArmForm = act.both ? act.lead : (act.other ?? 'rest');
    const otherShape: HandShape = act.both ? act.hand : (act.otherHand ?? 'relaxed');
    const whole = 1 + 2 * LAG;
    let dur = this.span(lead, act.lead, size);
    let land = landAt ?? time + dur * whole;
    if (land - time < dur * whole) {
      // Not enough warning (the first word of a line): a quicker move, and as little late as can be.
      dur = Math.max(0.2, (land - time) / whole);
      land = time + dur * whole;
    }
    const start = land - dur * whole;
    this.aim(lead, act.lead, size, act.hand, start, dur, true);
    // The other arm comes along a moment behind, never in step.
    this.aim(other, otherForm, follow, otherShape, start + 0.04 + Math.random() * 0.06, Math.max(dur, 0.8 * this.span(other, otherForm, follow)), true);
    // The body joins in first: shoulders, spine and head are under way before the hand is.
    const side = left ? 1 : -1;
    this.accent.shoulders.go((act.shoulders ?? 0) * size, start, dur);
    this.accent.lean.go((act.lean ?? 0) * size, start, dur);
    this.accent.tilt.go((act.tilt ?? 0) * size * side, start, dur);
    this.accent.chin.go((act.chin ?? 0) * size, start, dur);
    this.waving = act.wave ? 1 : 0;
    this.waveLeft = left;
    this.strike(lead, land, 0.5 * size);
    if (act.both) this.strike(other, land + 0.03, 0.4 * size);
    this.landAt = land;
    this.holdUntil = land + hold;
    this.relaxed = false;
    return land;
  }

  /** A stressed word worth a gesture is coming within this long: the hands stay up for it. */
  private moreComing(time: number, within: number): boolean {
    const off = time - this.cueClock;
    return this.cues.some((cue) => !cue.done && cue.weight >= 0.45 && cue.at + off > time && cue.at + off < time + within);
  }

  private choose(): ActName {
    const words = VOCABULARY[this.mood];
    let name = words[Math.floor(Math.random() * words.length)];
    // The same gesture twice running reads as a tic.
    if (name === this.lastAct) name = words[Math.floor(Math.random() * words.length)];
    return name;
  }

  /**
   * Decides what the hands do with the words. Where the stressed words are known ahead, a gesture is
   * chosen for the ones that matter and set off early enough to arrive on the word; smaller stresses
   * in between get a beat of the hand that is already up. Without that knowledge, a gesture starts
   * when the voice is heard to stress something.
   */
  private plan(time: number, talking: boolean, acting: boolean, emphasis: number): void {
    const stressed = emphasis > 0.32;
    const heard = stressed && !this.wasStressed;
    this.wasStressed = stressed;
    if (this.pending && (acting || !this.cues.includes(this.pending.cue))) this.pending = undefined;
    if (acting) return;
    if (this.cues.length === 0) {
      if (talking && heard && time >= this.freeAt) {
        const size = Math.min(1.4, (0.75 + Math.random() * 0.35) * T.gesture_size);
        const land = this.begin(this.choose(), size, time, 0.55 + Math.random() * 0.7);
        this.freeAt = land + 0.55 + Math.random() * 0.7;
      }
      return;
    }
    const off = time - this.cueClock;
    for (const cue of this.cues) {
      if (cue.done) continue;
      const at = cue.at + off;
      if (at < time - 0.05) {
        cue.done = true;
        continue;
      }
      if (at - time > 0.95) break;
      if (!this.pending && cue.weight >= 0.45 && at >= this.freeAt) {
        // People keep to a hand for a stretch of talk.
        const left = Math.random() < 0.25 ? !this.leadLeft : this.leadLeft;
        const name = this.choose();
        const size = Math.min(1.25, (0.75 + 0.3 * cue.weight) * (0.94 + Math.random() * 0.12) * T.gesture_size);
        const need = this.span(left ? this.L : this.R, ACTS[name].lead, size) * (1 + 2 * LAG);
        this.pending = { cue, name, size, left, need };
      }
      if (this.pending?.cue === cue) {
        if (at - time <= this.pending.need + 0.02) {
          const { name, size, left } = this.pending;
          this.pending = undefined;
          cue.done = true;
          const land = this.begin(name, size, time, 0.5 + Math.random() * 0.5, at, left);
          this.freeAt = land + 0.9 + Math.random() * 0.9;
        }
        continue;
      }
      if (at - time <= 0.45) {
        cue.done = true;
        // A smaller stress while a hand is up and still: it marks the word with a beat.
        if (cue.weight >= 0.3 && at >= this.beatFree && at >= this.landAt + 0.5) {
          const amount = (0.5 + 0.6 * cue.weight) * Math.min(1.3, T.gesture_size);
          this.strike(this.leadLeft ? this.L : this.R, at, amount);
          this.strike(this.leadLeft ? this.R : this.L, at + 0.03, 0.7 * amount);
          this.beatFree = at + 0.6;
        }
      }
    }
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

    this.stance = Stance.find(root);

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
    return [...this.joints.values()].map((j) => j.bone).concat(this.fingers.map((f) => f.joint.bone), this.stanceBones);
  }

  /** The pelvis and legs, posed here while standing and handed over whole to a clip that walks or sits. */
  get stanceBones(): THREE.Object3D[] {
    return this.stance?.bones ?? [];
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
      this.actUntil = this.begin(name, Math.min(1.3, 1.05 * T.gesture_size), time, seconds) + seconds;
    }
    const acting = time < this.actUntil;

    this.plan(time, talking, acting, emphasis);

    // Waiting on an answer: now and then a hand goes to the chin, and comes down again.
    if (this.thinking && !talking && !acting) {
      if (!this.thinkingSince) {
        this.thinkingSince = time;
        this.nextPonder = this.longThought ? time + 0.15 : time + 1.2;
      }
      if (time >= this.nextPonder) {
        const seconds = 4 + Math.random() * 4;
        this.actUntil = this.begin('think', 0.95 * Math.min(1.2, T.gesture_size), time, seconds) + seconds;
        this.nextPonder = this.actUntil + 6 + Math.random() * 8;
      }
    } else if (!this.thinking) {
      if (this.thinkingSince && !talking && this.lastAct === 'think') this.actUntil = 0;
      this.thinkingSince = 0;
    }

    // What the arms are for right now. A change of that is what lowers them, lifts them to the keys, or readies them to talk.
    const held = time < this.actUntil;
    // A gesture set off for a word that is about to be said counts as talking, though no sound has come yet.
    const mode = held ? 'act' : talking || time < this.landAt + 0.4 ? 'talk' : this.typing ? 'type' : 'down';
    if (mode !== this.mode) {
      if (mode === 'down') {
        // Let down slowly and softly, the opposite of how they came up.
        this.both('rest', 0, time, 2);
        this.settle(time, 0.8);
        this.relaxed = true;
      } else if (mode === 'type') {
        this.both('type', 1, time, 1.3);
        this.settle(time, 0.8);
        this.relaxed = true;
      } else if (mode === 'talk' && this.mode !== 'act' && Math.max(this.L.g.to, this.R.g.to) < 0.14) {
        // Talking, the hands come off the thighs a little even before the first gesture.
        this.both('rest', 0.14, time, 1.5);
      }
      this.mode = mode;
    }
    this.typingNow += ((mode === 'type' ? 1 : 0) - this.typingNow) * ease(dt, 5);
    // Hands that are up stay up between gestures that follow closely: dropping them after every one reads as
    // nervous. They come down to a low talking position only when nothing worth a gesture is coming for a while.
    if (mode === 'talk' && !this.relaxed && time >= this.holdUntil + 0.6 && !this.pending && !this.moreComing(time, 1.6)) {
      this.both('rest', 0.22, time, 1.8);
      this.settle(time, 0.9);
      this.relaxed = true;
    }

    this.L.tick(time, step);
    this.R.tick(time, step);
    for (const key of ['shoulders', 'lean', 'tilt', 'chin'] as const) this.accent[key].tick(time);
    this.wavingNow += (this.waving - this.wavingNow) * ease(dt, 6);
    const fl = this.L.a;
    const fr = this.R.a;

    // Breathing is not a metronome: its pace and depth wander, and breathing in is quicker than breathing out.
    this.breathAt += Math.min(dt, 0.1) * 1.5 * (1 + 0.2 * wander(time * 0.11, 1));
    const breath = Math.sin(this.breathAt + 0.4 * Math.sin(this.breathAt)) * (1 + 0.2 * wander(time * 0.07, 2));

    // Standing, the weight is on one foot or the other, and moves across now and then: at the end of a phrase while
    // talking, and at no fixed time otherwise.
    let pelvisTilt = 0;
    let pelvisYaw = 0;
    const stance = this.stance;
    if (stance) {
      const off = time - this.cueClock;
      const phraseEnd = talking && time >= this.lastShift + 5 && this.cues.some((c) => c.last && Math.abs(c.at + off + 0.25 - time) < 0.15);
      if (time >= this.nextShift || phraseEnd) {
        const now = this.weight.to;
        const side = now > 0.1 ? -1 : now < -0.1 ? 1 : Math.random() < 0.5 ? -1 : 1;
        // Mostly onto the other foot; sometimes back to both.
        const to = Math.random() < 0.18 && Math.abs(now) > 0.3 ? (Math.random() - 0.5) * 0.3 : side * (0.55 + 0.45 * Math.random());
        this.weight.go(to, time, 1.3 + 0.6 * Math.abs(to - now) + 0.6 * Math.random());
        this.lastShift = time;
        this.nextShift = time + 9 + 16 * Math.random() ** 1.5;
      }
      this.weight.tick(time);
      const s = this.weight.x;
      // The hip over the standing leg rides up and the other drops, which bends that knee. Squared, so that the pelvis
      // passes through level gently and neither knee snaps straight on the way across.
      pelvisTilt = 0.04 * s * Math.abs(s);
      pelvisYaw = 0.03 * s + 0.008 * wander(time * 0.1, 11);
      // No one stands quite still: the body is balanced, a few millimetres this way and that.
      const driftX = stance.leg * (0.004 * wander(time * 0.13, 3) + 0.0015 * wander(time * 0.37, 4));
      const driftZ = stance.leg * 0.004 * wander(time * 0.11, 5);
      stance.apply(0.32 * stance.halfWidth * s + driftX, -(0.0015 * stance.leg + stance.halfWidth * Math.abs(pelvisTilt)), driftZ, pelvisYaw, pelvisTilt);
    }
    // A steady lean in while talking. No per-word dip: that read as lunging.
    // At a keyboard the back is never still: leaning in to read, sitting back, a slow shift of weight.
    const work = this.typingNow;
    const lean = (talking ? 0.045 * energy : 0) + this.accent.lean.x + work * (0.05 + 0.045 * Math.sin(time * 0.19) + 0.02 * Math.sin(time * 0.53 + 1));
    const lift = this.accent.shoulders.x;

    // Torso: breathing, a slow weight shift, a slight lean in while talking, and whatever the gesture asks.
    // The spine leans back against the pelvis, so the shoulders end up tipped a little the other way from the hips.
    const turnY = 0.035 * wander(time * 0.08, 7) + 0.015 * wander(time * 0.21, 8) - 0.45 * pelvisYaw + 0.13 * energy * Math.sin(time * 1.1) + work * 0.05 * Math.sin(time * 0.37 + 2);
    const settle = stance ? -0.75 * pelvisTilt + 0.008 * wander(time * 0.09, 6) : 0.03 * Math.sin(time * 0.31);
    const tiltZ = settle + 0.08 * energy * Math.sin(time * 0.83 + 1) + this.accent.tilt.x * 0.25;
    this.pose('spine', lean + 0.012 * Math.sin(time * 0.47), turnY, tiltZ);
    this.pose('chest', -0.018 * breath + lean * 0.6 - lift * 0.15, turnY * 0.6 + 0.07 * (this.L.g.x - this.R.g.x), tiltZ * 0.5);
    // The shoulder is part of the arm: it lifts as the arm does, about a third of the way, and comes forward with a reach.
    // It moves with the upper arm, so it is under way before the hand.
    const forwardL = 0.22 * Math.max(0, fl[0].x - 0.45);
    const forwardR = 0.22 * Math.max(0, fr[0].x - 0.45);
    this.pose('shoulderL', 0, -forwardL, 0.006 * breath + 0.2 * this.L.g.x + lift);
    this.pose('shoulderR', 0, forwardR, -0.006 * breath - 0.2 * this.R.g.x - lift);

    // Arms. Negative x swings forward; positive z moves the left arm outward.
    const beat = (rate: number, phase: number) => Math.sin(time * rate + phase);
    const gl = this.L.g.x;
    const gr = this.R.g.x;
    // Idle arms swing a touch with the weight shift, so they never hang dead still.
    const swingL = 0.014 * wander(time * 0.17, 9) + 0.006 * wander(time * 0.45, 10);
    const swingR = 0.014 * wander(time * 0.15, 12) + 0.006 * wander(time * 0.41, 13);
    // A hanging arm hangs straight down whatever the body under it does: it does not tip over with the torso or pump
    // with the breath. It trails a little behind a shift of weight. An arm that is raised is held, and goes with the body.
    const lean0 = pelvisTilt + 1.5 * tiltZ;
    const trail = -0.008 * this.weight.v;
    const hangL = (1 - Math.min(1, gl * 4)) * (trail - lean0) - 0.006 * breath;
    const hangR = (1 - Math.min(1, gr * 4)) * (trail - lean0) + 0.006 * breath;
    // The hand trails the arm: bent back as the arm sets off, swinging on a little as it stops.
    const dragL = this.L.sway;
    const dragR = this.R.sway;
    const wag = this.wavingNow * 0.38 * Math.sin(time * 9.5);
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
    this.L.clear = this.clearOfHead(true, this.L.clear, dt);
    this.R.clear = this.clearOfHead(false, this.R.clear, dt);
    // A held hand is held: it drifts only slightly, so it is not frozen. The words move it with a beat (see strike()).
    const drift = 0.45 * calm;
    const hitL = this.L.beat.x;
    const hitR = this.R.beat.x;
    this.pose('armL', -0.08 - fl[0].x + swingL - farL, 0, 0.04 + fl[1].x + hangL);
    this.pose('armR', -0.08 - fr[0].x + swingR - farR, 0, -0.04 - fr[1].x + hangR);
    this.pose('foreL', -0.26 + swingL - fl[2].x + hitL - 0.12 * drift * gl * beat(3.1, 0), -fl[3].x + wagL + reachL, 0.1 * drift * gl * beat(2.3, 1) - this.L.clear, fl[4].x * 0.6);
    this.pose('foreR', -0.26 + swingR - fr[2].x + hitR - 0.12 * drift * gr * beat(2.8, 2), fr[3].x + wagR + reachR, 0.1 * drift * gr * beat(2.6, 3) + this.R.clear, -fr[4].x * 0.6);
    this.pose('handL', -0.12 * gl, 0, 0.12 * drift * gl * beat(2.9, 0.5) + fl[5].x - dragL, fl[4].x * 0.4);
    this.pose('handR', -0.12 * gr, 0, 0.12 * drift * gr * beat(2.5, 2.5) - fr[5].x + dragR, -fr[4].x * 0.4);

    // Fingers follow the current hand shape (see Arm), with a slight flutter so they are never frozen.
    for (const { left, finger, joint, axis } of this.fingers) {
      // Typing, each finger taps in its own time: quick dips, not a wave.
      const tap = ty * 0.2 * Math.max(0, Math.sin(time * (9 + finger * 1.7 + (left ? 0 : 0.9)) + finger * 2.1 + (left ? 0 : 1.3))) ** 3;
      const curl = (left ? this.L : this.R).curl[finger] + 0.04 * Math.sin(time * 1.7 + finger * 1.3 + (left ? 0 : 2)) + tap;
      this.turn.setFromAxisAngle(axis, curl);
      joint.bone.quaternion.copy(joint.parentWorldInv).multiply(this.turn).multiply(joint.parentWorld).multiply(joint.rest);
    }
  }
}
