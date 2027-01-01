// Rig profiles: how to drive a character whose face shapes are not ARKit.
//
// The rest of the app speaks two vocabularies: the 15 visemes (visemes.ts) for
// the mouth, and ARKit shape names for everything else (blink, brows, gaze,
// expressions). A profile translates both into the shapes a model really has.
import type { Expression } from './face';
import type { Viseme } from './visemes';

type Weights = Record<string, number>;

export interface RigProfile {
  /** Shown in the model report. */
  label: string;
  /** Shape names that identify this rig; all must be present. */
  detect: string[];
  /** Each viseme as a mix of the model's own shapes. */
  visemes: Record<Viseme, Weights>;
  /** Shapes that open wider with a louder voice (the role jawOpen plays on ARKit). */
  loudnessShapes: string[];
  /** Shapes that close the lips (the role mouthPress, mouthRoll and mouthClose play on ARKit): the quickest to move, so "b", "m" and "f" land. */
  closureShapes: string[];
  /** ARKit shape name -> the model's shapes. ARKit names with no entry are dropped. */
  arkit: Record<string, Weights>;
  /** Replaces the default (ARKit) preset for these expressions, in the model's own shapes. */
  expressions?: Partial<Record<Expression, Weights>>;
  /**
   * Expression shapes that also hold the mouth open. They are eased most of the way off while
   * the character talks, or it speaks through a mouth stuck wide open.
   */
  opensMouth?: string[];
}

/**
 * Fab "Stylized Fantasy Characters" (female and male share shape names).
 * Viseme meanings were read off renders of each shape:
 *   01 open, teeth showing   02 rounded          03 slightly open
 *   04 lower lip under teeth 05 lips closed      06 wide, teeth
 *   07 wide open             08 open and wide    09 teeth clenched, lips back
 */
const FANTASY: RigProfile = {
  label: 'Stylized Fantasy (custom visemes)',
  detect: ['Viseme_01', 'Viseme_09', 'Left_eye_clip'],
  visemes: {
    PP: { Viseme_05: 1 },
    FF: { Viseme_04: 0.9 },
    TH: { Viseme_03: 0.7 },
    DD: { Viseme_03: 0.6 },
    kk: { Viseme_03: 0.5, Jaw: 0.1 },
    CH: { Viseme_09: 0.35, Viseme_02: 0.35 },
    SS: { Viseme_09: 0.55 },
    nn: { Viseme_03: 0.5 },
    RR: { Viseme_02: 0.4, Viseme_03: 0.2 },
    aa: { Viseme_07: 0.95 },
    E: { Viseme_01: 0.8 },
    I: { Viseme_06: 0.8 },
    O: { Viseme_02: 1 },
    U: { Viseme_02: 0.6 },
  },
  loudnessShapes: ['Viseme_07', 'Viseme_01', 'Viseme_02', 'Jaw'],
  closureShapes: ['Viseme_05', 'Viseme_04'],
  arkit: {
    eyeBlinkLeft: { Left_eye_clip: 1 },
    eyeBlinkRight: { Right_eye_clip: 1 },
    // This asset names eye directions as seen on screen, not from the character's side,
    // so "out" for her left eye is its _right shape. Checked against a head turn.
    eyeLookOutLeft: { EyeL_right: 1 },
    eyeLookInLeft: { EyeL_left: 1 },
    eyeLookUpLeft: { EyeL_up: 1 },
    eyeLookDownLeft: { EyeL_down: 1 },
    eyeLookOutRight: { EyeR_left: 1 },
    eyeLookInRight: { EyeR_right: 1 },
    eyeLookUpRight: { EyeR_up: 1 },
    eyeLookDownRight: { EyeR_down: 1 },
    // Above 1 on purpose: voice emphasis sends small values, and these brows need a bigger push to read.
    browInnerUp: { Left_brow_up: 0.9, Right_brow_up: 0.9 },
    browOuterUpLeft: { Left_brow_up: 1.4 },
    browOuterUpRight: { Right_brow_up: 1.4 },
    browDownLeft: { Left_brow_down: 1 },
    browDownRight: { Right_brow_down: 1 },
    mouthSmileLeft: { Left_side_lip_up: 1 },
    mouthSmileRight: { Right_side_lip_up: 1 },
    mouthFrownLeft: { Left_side_lip_down: 1 },
    mouthFrownRight: { Right_side_lip_down: 1 },
  },
  expressions: {
    // Resting face is already composed; no added smile.
    neutral: {},
    // Smile_02, Confuse_* and Scary_01 open the mouth: see opensMouth below.
    happy: { Smile_01: 0.9, Smile_02: 0.3, Left_brow_up: 0.35, Right_brow_up: 0.35 },
    surprised: { Confuse_02: 0.75, Left_brow_up: 0.8, Right_brow_up: 0.8 },
    concerned: { Confuse_01: 0.9, Left_side_lip_down: 0.4, Right_side_lip_down: 0.4 },
    curious: { Left_brow_up: 1, Right_brow_down: 0.75, Smile_01: 0.3 },
    thinking: {
      EyeL_up: 0.4, EyeR_up: 0.4, EyeL_left: 0.3, EyeR_left: 0.3, // up and to the side
      Left_brow_up: 0.8, Right_brow_down: 0.6, Right_side_lip_up: 0.5,
    },
    // This face has brows, lip corners and a few whole-face shapes, so the stronger feelings are plainer here than on an ARKit face.
    angry: { Left_brow_down: 1, Right_brow_down: 1, Left_side_lip_down: 0.5, Right_side_lip_down: 0.5 },
    sad: { Left_brow_up: 0.6, Right_brow_up: 0.6, Left_side_lip_down: 0.7, Right_side_lip_down: 0.7, EyeL_down: 0.2, EyeR_down: 0.2 },
    disgusted: { Left_brow_down: 0.8, Right_brow_down: 0.8, Left_side_lip_up: 0.5, Right_side_lip_down: 0.4 },
    scared: { Scary_01: 0.8, Left_brow_up: 0.9, Right_brow_up: 0.9 },
    excited: { Smile_01: 1, Smile_02: 0.5, Left_brow_up: 0.7, Right_brow_up: 0.7 },
    smug: { Left_side_lip_up: 0.8, Left_brow_up: 0.6, Right_brow_down: 0.3, Left_eye_clip: 0.15, Right_eye_clip: 0.15 },
    embarrassed: { Smile_01: 0.4, Left_brow_up: 0.5, Right_brow_up: 0.5, EyeL_down: 0.3, EyeR_down: 0.3 },
    bored: { Left_eye_clip: 0.4, Right_eye_clip: 0.4, Left_side_lip_down: 0.25, Right_side_lip_down: 0.25, Left_brow_down: 0.2, Right_brow_down: 0.2 },
    sly: { Right_side_lip_up: 0.8, Left_brow_down: 0.7, Right_brow_up: 0.6 },
    pleading: { Left_brow_up: 1, Right_brow_up: 1, Left_side_lip_down: 0.3, Right_side_lip_down: 0.3, EyeL_up: 0.15, EyeR_up: 0.15 },
    tired: { Left_eye_clip: 0.5, Right_eye_clip: 0.5, Left_brow_down: 0.2, Right_brow_down: 0.2, Left_side_lip_down: 0.2, Right_side_lip_down: 0.2 },
  },
  opensMouth: ['Smile_02', 'Confuse_01', 'Confuse_02', 'Scary_01'],
};

const PROFILES: RigProfile[] = [FANTASY];

/** The profile matching a model's shape names, or undefined for a plain ARKit model. */
export function detectRig(has: (shape: string) => boolean): RigProfile | undefined {
  return PROFILES.find((p) => p.detect.every(has));
}
