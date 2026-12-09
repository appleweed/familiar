// Fits an animation clip made on one skeleton onto another with the same bone
// names (Mixamo's naming). Mixamo clips downloaded "without skin" come on a
// stock skeleton whose proportions and bone rest angles differ from the
// character's, so the keyframes cannot be copied across as they are.
//
// The method: both skeletons rest in a T-pose. For each frame, take how far
// each source bone has turned from its rest in world space, and turn the
// matching target bone from its own rest by the same amount.
import * as THREE from 'three';

export const boneKey = (name: string) => name.replace(/^mixamorig:?/i, '').toLowerCase();

/** Bone names used by clips from other skeleton families (the Unreal-style one), as this project's keys. */
const OTHER_NAMES: Record<string, string> = {
  pelvis: 'hips', spine_01: 'spine', spine_02: 'spine1', spine_03: 'spine2', neck_01: 'neck', head: 'head', head_leaf: 'headtop_end',
};
for (const [side, word] of [['l', 'left'], ['r', 'right']] as const) {
  const limbs = { clavicle: 'shoulder', upperarm: 'arm', lowerarm: 'forearm', hand: 'hand', thigh: 'upleg', calf: 'leg', foot: 'foot', ball: 'toebase', ball_leaf: 'toe_end' };
  for (const [theirs, ours] of Object.entries(limbs)) OTHER_NAMES[`${theirs}_${side}`] = `${word}${ours}`;
  for (const finger of ['thumb', 'index', 'middle', 'ring', 'pinky']) {
    for (let i = 1; i <= 4; i++) OTHER_NAMES[`${finger}_0${i}${i === 4 ? '_leaf' : ''}_${side}`] = `${word}hand${finger}${i}`;
  }
}
/** The key for a bone in a clip, whichever family its skeleton is from. */
const sourceKey = (name: string): string => {
  const key = boneKey(name);
  return OTHER_NAMES[key] ?? key;
};

/** The child a bone points at, for bones with several: the one that carries on the limb. */
const ALONG: Record<string, string> = { lefthand: 'lefthandmiddle1', righthand: 'righthandmiddle1' };
/**
 * Bones whose direction is not compared between skeletons. The trunk and neck: how a spine is cut
 * into bones is a rigger's choice, and the head is posed from the neck by other code, so a neck
 * turned to match would tip the head. Also bones that end in a marker placed by taste.
 */
const NO_AIM = /^(hips|spine\d?|neck|head|.*toebase|.*hand(thumb|index|middle|ring|pinky)3)$/;

export interface TargetRest {
  /** Every node's local and world rotation in the T-pose, with the model unrotated at the origin. */
  local: Map<THREE.Object3D, THREE.Quaternion>;
  world: Map<THREE.Object3D, THREE.Quaternion>;
}

const SAMPLE_RATE = 30;
/** How much of the end of a looping clip is bent to meet its start. */
const SEAM_SECONDS = 0.5;

export interface FittedClip {
  clip: THREE.AnimationClip;
  /** Ground speed a walk cycle implies, in metres per second. */
  speed: number;
  /**
   * For a walk measured on the character it was fitted to: the ground speed at evenly spaced
   * moments through the cycle, in metres per second. The foot on the floor does not sweep back
   * at a steady rate, so a body moved at one speed has its feet slide under it.
   */
  pace?: number[];
  /** Where the midpoint of the feet is at the first and last frame, on the floor, relative to the character's root. */
  feetStart: THREE.Vector3;
  feetEnd: THREE.Vector3;
  /** How far the hips sit from their standing spot at the first and last frame, on the floor plane. */
  hipsStart: THREE.Vector3;
  hipsEnd: THREE.Vector3;
}

/**
 * Slides a fitted clip across the floor, so it starts or ends where another clip leaves the feet.
 * @param offset metres, relative to the character's root; only x and z are used
 */
export function shiftClip(fitted: FittedClip, hips: THREE.Object3D, rest: TargetRest, offset: THREE.Vector3): void {
  const track = fitted.clip.tracks.find((t) => t.name === `${hips.uuid}.position`);
  if (!track) return;
  const flat = new THREE.Vector3(offset.x, 0, offset.z);
  const local = flat.clone().applyQuaternion(rest.world.get(hips.parent!)!.clone().invert());
  for (let i = 0; i < track.values.length; i += 3) {
    track.values[i] += local.x;
    track.values[i + 1] += local.y;
    track.values[i + 2] += local.z;
  }
  for (const v of [fitted.feetStart, fitted.feetEnd, fitted.hipsStart, fitted.hipsEnd]) v.add(flat);
}

export function retargetClip(
  name: string,
  sourceRoot: THREE.Object3D,
  sourceClip: THREE.AnimationClip,
  targetRoot: THREE.Object3D,
  rest: TargetRest,
  /** A cycle that stays on the spot (a walk). False for a move that really travels, such as sitting down. */
  loop: boolean,
): FittedClip {
  sourceRoot.updateWorldMatrix(true, true);
  const sources = new Map<string, { node: THREE.Object3D; restWorldInv: THREE.Quaternion }>();
  sourceRoot.traverse((node) => {
    if (!(node as THREE.Bone).isBone) return;
    sources.set(sourceKey(node.name), { node, restWorldInv: node.getWorldQuaternion(new THREE.Quaternion()).invert() });
  });
  // Skeletons rest differently (arms straight out on one, lowered on another). For each bone, find
  // the turn between the two rest directions, so that the limb ends up pointing where the clip's
  // limb points and not merely turned by the same amount from a different start.
  const aim = new Map<THREE.Object3D, THREE.Quaternion>();
  const targetByKey = new Map<string, THREE.Object3D>();
  targetRoot.traverse((node) => {
    if ((node as THREE.Bone).isBone) targetByKey.set(boneKey(node.name), node);
  });
  for (const [key, source] of sources) {
    const target = targetByKey.get(key);
    if (!target || NO_AIM.test(key)) continue;
    const kids = target.children.filter((c) => (c as THREE.Bone).isBone && sources.has(boneKey(c.name)));
    const next = ALONG[key] ? kids.find((c) => boneKey(c.name) === ALONG[key]) : kids.length === 1 ? kids[0] : undefined;
    const theirs = next && sources.get(boneKey(next.name))?.node;
    if (!next || !theirs) continue;
    const from = next.position.clone().normalize().applyQuaternion(rest.world.get(target)!);
    const to = theirs.getWorldPosition(new THREE.Vector3()).sub(source.node.getWorldPosition(new THREE.Vector3())).normalize();
    if (from.lengthSq() < 0.5 || to.lengthSq() < 0.5) continue;
    aim.set(target, new THREE.Quaternion().setFromUnitVectors(from, to));
  }

  // Target bones, parents before children, each paired with its source if there is one.
  const bones: Array<{ node: THREE.Object3D; source?: { node: THREE.Object3D; restWorldInv: THREE.Quaternion }; values: number[] }> = [];
  targetRoot.traverse((node) => {
    if ((node as THREE.Bone).isBone) bones.push({ node, source: sources.get(boneKey(node.name)), values: [] });
  });
  const hips = bones.find((b) => boneKey(b.node.name) === 'hips' && b.source);
  if (!hips) throw new Error('The clip and the character share no hip bone, so the clip cannot be fitted.');

  // Hip travel is scaled by leg length, so a taller source does not make the character float or sink.
  // Measured in the world, because the two skeletons' hips need not hang from parents that face the same way.
  const sourceHipsRest = hips.source!.node.getWorldPosition(new THREE.Vector3());
  const targetHipsRest = hips.node.position.clone();
  const hipsParentInv = (rest.world.get(hips.node.parent!) ?? new THREE.Quaternion()).clone().invert();
  const hipValues: number[] = [];

  const feet = ['leftfoot', 'rightfoot'].map((k) => sources.get(k)?.node).filter((n): n is THREE.Object3D => Boolean(n));
  const footTravel = feet.map(() => ({ min: Infinity, max: -Infinity }));
  const feetMid: THREE.Vector3[] = [];
  const sourceHeight = hips.source!.node.getWorldPosition(new THREE.Vector3()).y;
  const targetHeight = hips.node.getWorldPosition(new THREE.Vector3()).y;
  // World metres to the units of the hips' parent (some models are stored a hundred times too big and scaled down).
  const parentSize = hips.node.parent!.getWorldScale(new THREE.Vector3()).x || 1;
  const scale = targetHeight / Math.max(1e-6, sourceHeight) / parentSize;

  const mixer = new THREE.AnimationMixer(sourceRoot);
  mixer.clipAction(sourceClip).play();
  const frames = Math.max(2, Math.round(sourceClip.duration * SAMPLE_RATE) + 1);
  const times: number[] = [];
  const worldNow = new Map<THREE.Object3D, THREE.Quaternion>();
  const q = new THREE.Quaternion();
  const v4 = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const hipsWorld = new THREE.Vector3();

  for (let f = 0; f < frames; f++) {
    const t = Math.min(sourceClip.duration, f / SAMPLE_RATE);
    times.push(t);
    // Just short of the end: asked for the very end, a repeating action wraps round to its first frame.
    mixer.setTime(Math.min(t, sourceClip.duration - 1e-4));
    sourceRoot.updateWorldMatrix(true, true);
    for (const bone of bones) {
      const parent = bone.node.parent!;
      const parentWorld = worldNow.get(parent) ?? rest.world.get(parent) ?? new THREE.Quaternion();
      let world = worldNow.get(bone.node);
      if (!world) worldNow.set(bone.node, (world = new THREE.Quaternion()));
      if (bone.source) {
        // world = (source now) x (source rest)^-1 x (target rest)
        bone.source.node.getWorldQuaternion(world).multiply(bone.source.restWorldInv);
        const turn = aim.get(bone.node);
        if (turn) world.multiply(turn);
        world.multiply(rest.world.get(bone.node)!);
      } else {
        // A bone the clip does not know (a tail, a prop): it keeps its rest angle.
        world.copy(parentWorld).multiply(rest.local.get(bone.node)!);
      }
      q.copy(parentWorld).invert().multiply(world);
      bone.values.push(q.x, q.y, q.z, q.w);
    }
    hips.source!.node.getWorldPosition(v).sub(sourceHipsRest).multiplyScalar(scale).applyQuaternion(hipsParentInv).add(targetHipsRest);
    hipValues.push(v.x, v.y, v.z);

    hips.source!.node.getWorldPosition(hipsWorld);
    const mid = new THREE.Vector3();
    for (const foot of feet) mid.add(foot.getWorldPosition(v));
    feetMid.push(mid.multiplyScalar(1 / Math.max(1, feet.length)).setY(0));
    feet.forEach((foot, i) => {
      const forward = foot.getWorldPosition(v).z - hipsWorld.z;
      footTravel[i].min = Math.min(footTravel[i].min, forward);
      footTravel[i].max = Math.max(footTravel[i].max, forward);
    });
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(sourceRoot);

  // A cycle meant to stay in place can still drift a little; take any steady drift out of the hips.
  const last = (frames - 1) * 3;
  if (loop) {
    for (let axis = 0; axis < 3; axis++) {
      const drift = hipValues[last + axis] - hipValues[axis];
      for (let f = 0; f < frames; f++) hipValues[f * 3 + axis] -= (drift * f) / (frames - 1);
    }
  }

  if (loop) {
    // Close the loop: if the last frame is not quite the first, the cycle hitches every time round.
    // Bend the final stretch so that it arrives exactly on the first frame.
    const tail = Math.min(frames - 1, Math.round(SEAM_SECONDS * SAMPLE_RATE));
    const first = new THREE.Quaternion();
    const end = new THREE.Quaternion();
    const fix = new THREE.Quaternion();
    const identity = new THREE.Quaternion();
    for (const bone of bones) {
      if (!bone.source) continue;
      first.fromArray(bone.values, 0);
      end.fromArray(bone.values, (frames - 1) * 4);
      // The turn that takes the last frame onto the first, in the bone's own frame.
      fix.copy(end).invert().multiply(first);
      for (let f = frames - tail; f < frames; f++) {
        const s = (f - (frames - 1 - tail)) / tail;
        const eased = s * s * (3 - 2 * s);
        q.fromArray(bone.values, f * 4).multiply(v4.copy(identity).slerp(fix, eased)).toArray(bone.values, f * 4);
      }
    }
    for (let axis = 0; axis < 3; axis++) {
      const gap = hipValues[axis] - hipValues[last + axis];
      for (let f = frames - tail; f < frames; f++) {
        const s = (f - (frames - 1 - tail)) / tail;
        hipValues[f * 3 + axis] += gap * s * s * (3 - 2 * s);
      }
    }
  }

  const tracks: THREE.KeyframeTrack[] = bones
    .filter((b) => b.source)
    .map((b) => new THREE.QuaternionKeyframeTrack(`${b.node.uuid}.quaternion`, times, b.values));
  tracks.push(new THREE.VectorKeyframeTrack(`${hips.node.uuid}.position`, times, hipValues));
  const clip = new THREE.AnimationClip(name, sourceClip.duration, tracks);

  // Ground speed of a walk: each foot sweeps back under the hips once per cycle.
  const sweep = footTravel.reduce((sum, r) => sum + (Number.isFinite(r.min) ? r.max - r.min : 0), 0);
  const ratio = targetHeight / Math.max(1e-6, sourceHeight);
  const parentWorld = rest.world.get(hips.node.parent!)!;
  const hipsAt = (frame: number) =>
    new THREE.Vector3(hipValues[frame * 3], hipValues[frame * 3 + 1], hipValues[frame * 3 + 2]).sub(targetHipsRest).applyQuaternion(parentWorld).setY(0);
  return {
    clip,
    speed: (sweep / sourceClip.duration) * ratio,
    feetStart: feetMid[0].clone().multiplyScalar(ratio),
    feetEnd: feetMid[frames - 1].clone().multiplyScalar(ratio),
    hipsStart: hipsAt(0),
    hipsEnd: hipsAt(frames - 1),
  };
}
