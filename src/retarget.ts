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

export interface TargetRest {
  /** Every node's local and world rotation in the T-pose, with the model unrotated at the origin. */
  local: Map<THREE.Object3D, THREE.Quaternion>;
  world: Map<THREE.Object3D, THREE.Quaternion>;
}

const SAMPLE_RATE = 30;

export function retargetClip(
  name: string,
  sourceRoot: THREE.Object3D,
  sourceClip: THREE.AnimationClip,
  targetRoot: THREE.Object3D,
  rest: TargetRest,
): { clip: THREE.AnimationClip; speed: number } {
  sourceRoot.updateWorldMatrix(true, true);
  const sources = new Map<string, { node: THREE.Object3D; restWorldInv: THREE.Quaternion }>();
  sourceRoot.traverse((node) => {
    if (!(node as THREE.Bone).isBone) return;
    sources.set(boneKey(node.name), { node, restWorldInv: node.getWorldQuaternion(new THREE.Quaternion()).invert() });
  });

  // Target bones, parents before children, each paired with its source if there is one.
  const bones: Array<{ node: THREE.Object3D; source?: { node: THREE.Object3D; restWorldInv: THREE.Quaternion }; values: number[] }> = [];
  targetRoot.traverse((node) => {
    if ((node as THREE.Bone).isBone) bones.push({ node, source: sources.get(boneKey(node.name)), values: [] });
  });
  const hips = bones.find((b) => boneKey(b.node.name) === 'hips' && b.source);
  if (!hips) throw new Error('The clip and the character share no hip bone, so the clip cannot be fitted.');

  // Hip travel is scaled by leg length, so a taller source does not make the character float or sink.
  const sourceHipsRest = hips.source!.node.position.clone();
  const targetHipsRest = hips.node.position.clone();
  const scale = targetHipsRest.length() / Math.max(1e-6, sourceHipsRest.length());
  const hipValues: number[] = [];

  const feet = ['leftfoot', 'rightfoot'].map((k) => sources.get(k)?.node).filter((n): n is THREE.Object3D => Boolean(n));
  const footTravel = feet.map(() => ({ min: Infinity, max: -Infinity }));
  const sourceHeight = hips.source!.node.getWorldPosition(new THREE.Vector3()).y;
  const targetHeight = hips.node.getWorldPosition(new THREE.Vector3()).y;

  const mixer = new THREE.AnimationMixer(sourceRoot);
  mixer.clipAction(sourceClip).play();
  const frames = Math.max(2, Math.round(sourceClip.duration * SAMPLE_RATE) + 1);
  const times: number[] = [];
  const worldNow = new Map<THREE.Object3D, THREE.Quaternion>();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const hipsWorld = new THREE.Vector3();

  for (let f = 0; f < frames; f++) {
    const t = Math.min(sourceClip.duration, f / SAMPLE_RATE);
    times.push(t);
    mixer.setTime(t);
    sourceRoot.updateWorldMatrix(true, true);
    for (const bone of bones) {
      const parent = bone.node.parent!;
      const parentWorld = worldNow.get(parent) ?? rest.world.get(parent) ?? new THREE.Quaternion();
      let world = worldNow.get(bone.node);
      if (!world) worldNow.set(bone.node, (world = new THREE.Quaternion()));
      if (bone.source) {
        // world = (source now) x (source rest)^-1 x (target rest)
        bone.source.node.getWorldQuaternion(world).multiply(bone.source.restWorldInv).multiply(rest.world.get(bone.node)!);
      } else {
        // A bone the clip does not know (a tail, a prop): it keeps its rest angle.
        world.copy(parentWorld).multiply(rest.local.get(bone.node)!);
      }
      q.copy(parentWorld).invert().multiply(world);
      bone.values.push(q.x, q.y, q.z, q.w);
    }
    v.copy(hips.source!.node.position).sub(sourceHipsRest).multiplyScalar(scale).add(targetHipsRest);
    hipValues.push(v.x, v.y, v.z);

    hips.source!.node.getWorldPosition(hipsWorld);
    feet.forEach((foot, i) => {
      const forward = foot.getWorldPosition(v).z - hipsWorld.z;
      footTravel[i].min = Math.min(footTravel[i].min, forward);
      footTravel[i].max = Math.max(footTravel[i].max, forward);
    });
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(sourceRoot);

  // A clip meant to stay in place can still drift a little; take any steady drift out of the hips.
  const last = (frames - 1) * 3;
  for (let axis = 0; axis < 3; axis++) {
    const drift = hipValues[last + axis] - hipValues[axis];
    for (let f = 0; f < frames; f++) hipValues[f * 3 + axis] -= (drift * f) / (frames - 1);
  }

  const tracks: THREE.KeyframeTrack[] = bones
    .filter((b) => b.source)
    .map((b) => new THREE.QuaternionKeyframeTrack(`${b.node.uuid}.quaternion`, times, b.values));
  tracks.push(new THREE.VectorKeyframeTrack(`${hips.node.uuid}.position`, times, hipValues));
  const clip = new THREE.AnimationClip(name, sourceClip.duration, tracks);

  // Ground speed of a walk: each foot sweeps back under the hips once per cycle.
  const sweep = footTravel.reduce((sum, r) => sum + (Number.isFinite(r.min) ? r.max - r.min : 0), 0);
  return { clip, speed: (sweep / sourceClip.duration) * (targetHeight / Math.max(1e-6, sourceHeight)) };
}
