// Keeps the picture smooth on a slower graphics chip by drawing fewer pixels.
//
// The scene is drawn at the screen's own sharpness to begin with (up to 2x). When the frame rate
// stays low, the sharpness is stepped down, and at the bottom the shadow is made coarser. It only
// ever steps down: a computer that was too slow a minute ago is not faster now, and going back up
// would make the picture pulse between sharp and soft.

/** One step to take, or nothing. */
export type QualityStep = { pixelRatio: number } | { shadowSize: number } | null;

const SLOW_FPS = 40;
/** How long the rate must stay low before a step, so one hitch (a model loading) changes nothing. */
const WINDOW_SECONDS = 3;
/** Nothing is judged for this long after the page opens: loading stutters. */
const SETTLE_SECONDS = 8;
const RATIO_STEP = 0.25;
const COARSE_SHADOW = 1024;

export class Quality {
  private time = 0;
  private frames = 0;
  private span = 0;
  private shadowCoarse = false;

  constructor(private pixelRatio: number) {}

  /** Call once a frame with the time since the last one. Returns the step to take now, if any. */
  sample(dt: number): QualityStep {
    // A long gap is the window having been hidden or the computer asleep, not a slow frame.
    if (dt <= 0 || dt > 0.25) {
      this.frames = 0;
      this.span = 0;
      return null;
    }
    this.time += dt;
    if (this.time < SETTLE_SECONDS) return null;
    this.frames++;
    this.span += dt;
    if (this.span < WINDOW_SECONDS) return null;
    const fps = this.frames / this.span;
    this.frames = 0;
    this.span = 0;
    if (fps >= SLOW_FPS) return null;
    if (this.pixelRatio > 1) {
      this.pixelRatio = Math.max(1, this.pixelRatio - RATIO_STEP);
      return { pixelRatio: this.pixelRatio };
    }
    if (!this.shadowCoarse) {
      this.shadowCoarse = true;
      return { shadowSize: COARSE_SHADOW };
    }
    return null;
  }
}
