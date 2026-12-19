// Everything the face does besides lip-sync: a held expression chosen by the
// agent, brow and eye emphasis that follows the voice, and small eye darts.
// Output is ARKit blendshape weights, layered on top of the mouth shapes.

import { T } from './tuning';

export const EXPRESSIONS = ['neutral', 'happy', 'surprised', 'concerned', 'curious', 'thinking'] as const;
export type Expression = (typeof EXPRESSIONS)[number];

type Weights = Record<string, number>;
const both = (name: string, w: number): Weights => ({ [`${name}Left`]: w, [`${name}Right`]: w });

/** Starting values; tune per character. Mouth weights are kept low so they do not fight the lip-sync. */
const PRESETS: Record<Expression, Weights> = {
  // Not blank: a resting face with no smile at all reads as stern, most of all while talking.
  neutral: { ...both('mouthSmile', 0.2), ...both('cheekSquint', 0.06) },
  happy: { ...both('mouthSmile', 0.4), ...both('cheekSquint', 0.35), ...both('eyeSquint', 0.2), ...both('browOuterUp', 0.12) },
  surprised: { browInnerUp: 0.6, ...both('browOuterUp', 0.6), ...both('eyeWide', 0.5) },
  concerned: { browInnerUp: 0.55, ...both('browDown', 0.2), ...both('mouthFrown', 0.25), ...both('eyeSquint', 0.1) },
  curious: { browOuterUpLeft: 0.55, browDownRight: 0.3, browInnerUp: 0.15, ...both('mouthSmile', 0.1) },
  thinking: {
    ...both('eyeLookUp', 0.35),
    eyeLookOutLeft: 0.25,
    eyeLookInRight: 0.25,
    browInnerUp: 0.3,
    ...both('mouthPress', 0.2),
  },
};

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** Frame-rate independent easing factor. */
const ease = (dt: number, rate: number) => 1 - Math.exp(-dt * rate);

export class Face {
  private overrides: Partial<Record<Expression, Weights>> = {};

  /** Per-character replacements for the default presets (see rigs.ts). */
  setOverrides(overrides: Partial<Record<Expression, Weights>> | undefined, opensMouth: string[] = []): void {
    this.overrides = overrides ?? {};
    this.opensMouth = new Set(opensMouth);
  }

  /** Expression shapes that hold the mouth open, and how much of them is let through while talking. */
  private opensMouth = new Set<string>();
  private static readonly OPEN_WHILE_TALKING = 0.35;

  private expression: Expression = 'neutral';
  private readonly held = new Map<string, number>();
  private readonly out = new Map<string, number>();

  // Voice emphasis
  private levelAvg = 0;
  private emphasis = 0;
  private energy = 0;

  // Eye darts
  private gazeX = 0;
  private gazeY = 0;
  private gazeTargetX = 0;
  private gazeTargetY = 0;
  /** True while the eyes mean to be on the person, not glancing away. */
  private onViewer = true;
  private holding = 1;
  private driftYaw = 0;
  private driftPitch = 0;
  /** Eye-look shape needed to cancel a radian of head turn. */
  private static readonly EYE_PER_RADIAN = 1.6;

  /** How far the head has drifted off the person this frame (radians; positive yaw is the viewer's right, positive pitch is down). */
  setHeadDrift(yaw: number, pitch: number): void {
    // A big deliberate head move (a nod, a look up in thought) is not chased with the eyes.
    this.driftYaw = Math.max(-0.2, Math.min(0.2, yaw));
    this.driftPitch = Math.max(-0.2, Math.min(0.2, pitch));
  }
  private nextDart = 1;

  // Attention on the information panels beside the character.
  private panels = { left: false, right: false };
  private lookSide = 0;
  private lookUntil = 0;
  private lookRequest: 'left' | 'right' | null = null;
  private nextGlance = 0;
  private yaw = 0;

  // The person in front of the screen, when a camera can see them.
  private viewer = { x: 0, y: 0, smile: 0 };
  private viewerX = 0;
  private viewerY = 0;
  private warmth = 0;

  /** Where the person's head is (-1..1, right and up positive, as they see the screen) and how much they smile. */
  setViewer(x: number, y: number, smile: number): void {
    this.viewer = { x, y, smile };
  }

  /** Turn to a panel on the viewer's left or right for a moment, as it opens. */
  lookToward(side: 'left' | 'right'): void {
    this.lookRequest = side;
  }

  /** Which panels are showing; the character glances back at them now and then. */
  setPanels(open: { left: boolean; right: boolean }): void {
    this.panels = { ...open };
  }

  /** Radians: how far the head is turned toward a panel. Positive is the viewer's right. */
  get headYaw(): number {
    return this.yaw;
  }

  setExpression(expression: Expression): void {
    this.expression = expression;
  }

  /** 0..1: how animated the head should be right now. */
  get headEnergy(): number {
    return this.energy;
  }

  /** 0..1: a brief pulse on stressed syllables, for a nod. */
  get headNod(): number {
    return this.emphasis;
  }

  /**
   * @param time     seconds since start
   * @param dt       seconds since last frame
   * @param speaking whether the voice is playing
   * @param level    loudness of the voice right now (RMS, roughly 0..0.3)
   * @param thinking whether the agent is working on a reply
   */
  update(time: number, dt: number, speaking: boolean, level: number, thinking: boolean): Map<string, number> {
    // Held expression: ease every shape toward the active preset.
    const active: Expression = thinking && !speaking ? 'thinking' : this.expression;
    const preset = this.overrides[active] ?? PRESETS[active];
    const k = ease(dt, 6);
    for (const name of new Set([...this.held.keys(), ...Object.keys(preset)])) {
      const current = this.held.get(name) ?? 0;
      const want = Math.min(1, (preset[name] ?? 0) * T.expression_strength) * (speaking && this.opensMouth.has(name) ? Face.OPEN_WHILE_TALKING : 1);
      const next = current + (want - current) * k;
      if (next < 0.001 && !(name in preset)) this.held.delete(name);
      else this.held.set(name, next);
    }

    // Emphasis: how far the voice is above its own recent average. Stressed
    // syllables lift the brows and open the eyes a touch.
    this.levelAvg += (level - this.levelAvg) * ease(dt, 1.5);
    const spike = speaking ? clamp01((level - this.levelAvg * 1.1) / (this.levelAvg + 0.02)) : 0;
    this.emphasis += (spike - this.emphasis) * ease(dt, spike > this.emphasis ? 18 : 4);
    this.energy += ((speaking ? clamp01(0.45 + level * 4) : 0) - this.energy) * ease(dt, 3);

    // Panels: a long look as one opens, then short glances back while it stays up.
    if (this.lookRequest) {
      this.lookSide = this.lookRequest === 'right' ? 1 : -1;
      this.lookUntil = time + 1.7;
      this.nextGlance = time + 5 + Math.random() * 4;
      this.lookRequest = null;
    } else if ((this.panels.left || this.panels.right) && time >= this.nextGlance && time >= this.lookUntil) {
      const right = this.panels.right && (!this.panels.left || Math.random() < 0.5);
      this.lookSide = right ? 1 : -1;
      this.lookUntil = time + 0.7 + Math.random() * 0.5;
      this.nextGlance = time + 4 + Math.random() * 5;
    }
    const looking = time < this.lookUntil;
    // Follow the person as they move: mostly with the eyes, a little with the head.
    this.viewerX += (this.viewer.x - this.viewerX) * ease(dt, 5);
    this.viewerY += (this.viewer.y - this.viewerY) * ease(dt, 5);
    this.warmth += (this.viewer.smile - this.warmth) * ease(dt, 3);
    this.yaw += ((looking ? this.lookSide * 0.42 : this.viewerX * 0.16) - this.yaw) * ease(dt, looking ? 7 : 4);

    // Eye darts: quick small glances, returning to the viewer most of the time.
    if (looking) {
      // Eyes lead the head toward the panel. Positive gaze is the viewer's right.
      this.gazeTargetX = this.lookSide * 0.55;
      this.gazeTargetY = -0.05;
      this.nextDart = this.lookUntil;
    } else if (time >= this.nextDart) {
      // Talking is to someone: the eyes stay on the person for longer stretches, with only the
      // odd glance away. Listening and idling wander more.
      const away = Math.random() < (thinking ? 0.2 : speaking ? 0.2 : 0.4);
      this.onViewer = !away;
      this.gazeTargetX = away ? (Math.random() * 2 - 1) * 0.22 : this.viewerX * 0.3;
      this.gazeTargetY = away ? (Math.random() * 2 - 1) * 0.12 : this.viewerY * 0.18;
      this.nextDart = time + (away ? 0.4 + Math.random() * 0.8 : speaking ? 2.5 + Math.random() * 3.5 : 1.2 + Math.random() * 2.5);
    }
    // While the eyes are on the person they turn against the head's drift, so the gaze holds
    // as the head moves with the words.
    const hold = !looking && this.onViewer ? 1 : 0;
    this.holding += (hold - this.holding) * ease(dt, 8);
    const g = ease(dt, 22);
    this.gazeX += (this.gazeTargetX - this.driftYaw * Face.EYE_PER_RADIAN * this.holding - this.gazeX) * g;
    this.gazeY += (this.gazeTargetY + this.driftPitch * Face.EYE_PER_RADIAN * this.holding - this.gazeY) * g;

    this.out.clear();
    for (const [name, value] of this.held) this.out.set(name, value);
    const add = (name: string, value: number) => {
      if (value > 0) this.out.set(name, (this.out.get(name) ?? 0) + value);
    };

    add('browInnerUp', this.emphasis * 0.6);
    add('browOuterUpLeft', this.emphasis * 0.5);
    add('browOuterUpRight', this.emphasis * 0.5);
    add('eyeWideLeft', this.emphasis * 0.15);
    add('eyeWideRight', this.emphasis * 0.15);
    // A little warmth while talking, so the face is not flat between stresses.
    add('mouthSmileLeft', this.energy * 0.14);
    add('mouthSmileRight', this.energy * 0.14);
    // A smile from the person gets one back.
    add('mouthSmileLeft', this.warmth * 0.3);
    add('mouthSmileRight', this.warmth * 0.3);
    add('cheekSquintLeft', this.warmth * 0.2);
    add('cheekSquintRight', this.warmth * 0.2);

    // Positive x looks toward the character's left.
    add('eyeLookOutLeft', this.gazeX);
    add('eyeLookInRight', this.gazeX);
    add('eyeLookInLeft', -this.gazeX);
    add('eyeLookOutRight', -this.gazeX);
    add('eyeLookUpLeft', this.gazeY);
    add('eyeLookUpRight', this.gazeY);
    add('eyeLookDownLeft', -this.gazeY);
    add('eyeLookDownRight', -this.gazeY);

    return this.out;
  }
}
