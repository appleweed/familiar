// Numbers that shape the animation and can be changed while the page runs,
// so a pose or a blend can be adjusted by eye without a reload. The server
// keeps the changes and hands them back to the page: those about how a character
// moves are kept with that character and change when it does (see CHARACTER_KEYS);
// the rest, about the camera and the stage, are kept once for the app.
//
// Shared by the page and the server: keep this file free of browser APIs.

/** Named settings and their defaults. */
export const TUNING_DEFAULTS = {
  /** How far the forearms are raised while seated, so hands resting on the knees do not sink into them. */
  seated_forearm_lift_degrees: 8.3,
  /** Multiplies the walking speed read off the walk clip. */
  walk_speed_scale: 1,
  /** Multiplies how big the arm gestures are while talking. */
  gesture_size: 1,
  /** Multiplies the idle drift of the head. */
  head_sway: 1,
  /** How gently the head dips on a stressed syllable. 1 follows the stress at once; above 1 eases into it. */
  stress_nod_softness: 1,
  /** How smoothly the head moves as a whole. 1 goes straight to each nod, tilt and turn; above 1 it eases into and out of them, and its liveliness follows the speech and not each syllable. A realistic face needs about 2. */
  head_motion_softness: 1,
  /** Multiplies how strongly the face takes an expression (a smile, a frown). Faces differ: one that rests in a pout needs more to smile. */
  expression_strength: 1,
  /** Multiplies how far the brows move, the eyes widen and narrow, and the cheeks lift under them, in expressions and in idle life. Blinks and gaze are not changed. A face with small or narrow eyes needs more than one with large eyes for the same look. */
  upper_face_strength: 1,
  /** Multiplies how much the eyes act while talking: narrowing, widening and lowering through a line, and dropping away at the end of a phrase. 0 keeps them as the expression set them. */
  eye_acting: 1,
  /** Extra bend at every finger joint of a hand at rest, in radians. For a character modelled with dead straight fingers, whose relaxed hand would otherwise look flat; about 0.2 to 0.3. */
  relaxed_finger_curl: 0,
  /** Multiplies how long the mouth takes to glide into and out of each speech shape. Above 1 is softer; a realistic face needs more than a cartoon one. */
  lip_sync_softness: 1,
  /** Multiplies how far the mouth moves for speech. */
  mouth_size: 1,
  /** How much weight the mouth has while talking. At 1 the jaw trails a little and settles, the lips are lighter and a closure is quick; above 1 all of it is heavier and slower. 0 turns it off: every shape goes straight to where speech puts it. */
  mouth_inertia: 1,
  /** Seconds to cross-fade from the end of sitting down into the seated idle. */
  sit_to_idle_fade_seconds: 0.45,
  /** Seconds to cross-fade from the seated idle into standing up. */
  idle_to_stand_fade_seconds: 0.55,
  /** Seconds for the first steps of a walk to fade in over the end of standing up. */
  stand_to_walk_fade_seconds: 0.7,
  /** How briskly the camera pulls back to a wide shot (higher is faster). */
  camera_pull_back_rate: 3.2,
  /** How briskly the camera moves in to the close-up. */
  camera_push_in_rate: 2.1,
  /** How long to wait for more when a phrase stops mid-sentence, before taking it as finished. 0 turns the wait off. */
  unfinished_phrase_wait_seconds: 1.3,
  /** Multiplies the main light on the character: warm, high and to one side, and the one that casts shadows. */
  key_light: 1,
  /** Multiplies the dim cool light that fills the shadows from the other side. */
  fill_light: 1,
  /** Multiplies the two lights behind the character that brighten its edges. */
  rim_light: 1,
  /** Multiplies the soft, even light from all round. More of it flattens the shading. */
  room_light: 1,
  /** Multiplies the brightness of the whole picture. */
  exposure: 1,
  /** How far past full size an object swells as it pops in (0.18 is 18%). */
  pop_overshoot: 0.18,
  /** How long an object's pop-in takes. */
  pop_seconds: 0.69,
};

export type TuningKey = keyof typeof TUNING_DEFAULTS;

/**
 * The named settings that belong to a character, since bodies differ: what suits one is wrong
 * for the next. Every bone correction belongs to a character too.
 */
export const CHARACTER_KEYS: ReadonlySet<string> = new Set<TuningKey>([
  'seated_forearm_lift_degrees',
  'walk_speed_scale',
  'gesture_size',
  'head_sway',
  'stress_nod_softness',
  'head_motion_softness',
  'expression_strength',
  'upper_face_strength',
  'eye_acting',
  'relaxed_finger_curl',
  'lip_sync_softness',
  'mouth_size',
  'mouth_inertia',
  'sit_to_idle_fade_seconds',
  'idle_to_stand_fade_seconds',
  'stand_to_walk_fade_seconds',
]);

/** True for a setting kept with the character, false for one kept for the whole app. */
export const isCharacterKey = (key: string): boolean => CHARACTER_KEYS.has(key) || BONE_KEY.test(key);

/** The live values. Code reads these every frame. */
export const T: Record<TuningKey, number> = { ...TUNING_DEFAULTS };

/**
 * A pose correction on one bone: "bone.<Name>.<when>.<axis>", in degrees.
 * when: always, standing, walking or seated. Axes are the character's own:
 * x is its side-to-side axis (negative swings a hanging limb forward and up),
 * y is vertical (a twist), z points the way it faces (a sideways lean).
 */
export const BONE_KEY = /^bone\.([A-Za-z0-9_]+)\.(always|standing|walking|seated)\.([xyz])$/;

export type PoseState = 'always' | 'standing' | 'walking' | 'seated';

export interface BoneOffset {
  bone: string;
  when: PoseState;
  x: number;
  y: number;
  z: number;
}

/** Bone corrections in force, by "Name.when". */
export const boneOffsets = new Map<string, BoneOffset>();

export function isTuningKey(key: string): boolean {
  return key in TUNING_DEFAULTS || BONE_KEY.test(key);
}

/** Puts every value back to its default: done before another character's values are applied. */
export function resetTuning(): void {
  Object.assign(T, TUNING_DEFAULTS);
  boneOffsets.clear();
}

/** Sets one value; null puts back the default. Returns false for an unknown key. */
export function applyTune(key: string, value: number | null): boolean {
  if (key in TUNING_DEFAULTS) {
    const k = key as TuningKey;
    T[k] = value ?? TUNING_DEFAULTS[k];
    return true;
  }
  const m = BONE_KEY.exec(key);
  if (!m) return false;
  const id = `${m[1]}.${m[2]}`;
  let entry = boneOffsets.get(id);
  if (!entry) boneOffsets.set(id, (entry = { bone: m[1], when: m[2] as PoseState, x: 0, y: 0, z: 0 }));
  entry[m[3] as 'x' | 'y' | 'z'] = value ?? 0;
  if (entry.x === 0 && entry.y === 0 && entry.z === 0) boneOffsets.delete(id);
  return true;
}
