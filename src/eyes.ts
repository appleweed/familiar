// The camera: where the person is, what their face is doing, and what their hands say.
// Everything is worked out on this machine by MediaPipe's face and hand trackers. No
// picture leaves the page unless the agent asks for one with the look tool.
//
// Hand signs (thumbs up, open palm, peace) come from MediaPipe's trained classifier. Which
// way a finger points and whether a hand is waving are worked out here from the tracked joints.
import * as THREE from 'three';
import type { FrameResult } from './eyes-worker';

export interface EyesHandlers {
  /**
   * Something worth telling the agent, as words that follow "the person": "smiled", "gave a thumbs up".
   * `answer` marks a deliberate signal that can stand in for a spoken reply.
   */
  onEvent(text: string, answer: boolean): void;
  /** The person pointed toward one side of the screen. */
  onPoint(side: 'left' | 'right'): void;
  /** A raised open hand: the usual sign for "hold on". */
  onPalm(): void;
  onStatus(on: boolean, message?: string): void;
}

type Point = { x: number; y: number };

/** Counts back-and-forth movement of one value: the heart of spotting a nod, a head shake or a wave. */
class Swings {
  private extreme = Number.NaN;
  private direction = 0;
  private turns: number[] = [];

  constructor(
    private readonly threshold: number,
    private readonly windowMs: number,
  ) {}

  /** Returns how many times the value has turned around within the window. */
  push(value: number, at: number): number {
    if (Number.isNaN(this.extreme)) this.extreme = value;
    const moved = value - this.extreme;
    if (this.direction === 0) {
      if (Math.abs(moved) > this.threshold) {
        this.direction = Math.sign(moved);
        this.extreme = value;
      }
    } else if (moved * this.direction > 0) {
      this.extreme = value;
    } else if (Math.abs(moved) > this.threshold) {
      this.direction = -this.direction;
      this.extreme = value;
      this.turns.push(at);
    }
    this.turns = this.turns.filter((t) => at - t < this.windowMs);
    // Stillness ends a movement: the next one starts from scratch.
    if (!this.turns.length && this.direction !== 0 && Math.abs(moved) < this.threshold / 4) this.idle++;
    else this.idle = 0;
    if (this.idle > 12) this.reset();
    return this.turns.length;
  }

  private idle = 0;

  reset(): void {
    this.extreme = Number.NaN;
    this.direction = 0;
    this.turns = [];
    this.idle = 0;
  }
}

/** A sign that must be held for a moment to count, and let go before it counts again. */
class Held {
  private since = 0;
  private fired = false;
  private lastSeen = 0;

  constructor(private readonly holdMs: number) {}

  /** True once, when the sign has been held long enough. */
  check(showing: boolean, at: number): boolean {
    if (showing) {
      if (!this.since) this.since = at;
      this.lastSeen = at;
      if (!this.fired && at - this.since >= this.holdMs) {
        this.fired = true;
        return true;
      }
    } else if (at - this.lastSeen > 700) {
      // A dropped frame or two is not letting go.
      this.since = 0;
      this.fired = false;
    }
    return false;
  }
}

/** How often a frame is sent to be looked at. Hands are looked for on every second one. */
const LOOK_EVERY_MS = 70;
/** How long the face may be lost before the person counts as gone. */
const GONE_AFTER_MS = 5000;
const SMILE_AGAIN_MS = 30_000;
/** A wrist lower than this in the picture (0 top, 1 bottom) belongs to a hand at rest. */
const RESTING_BELOW = 0.72;

export class Eyes {
  private video: HTMLVideoElement | undefined;
  private stream: MediaStream | undefined;
  private worker: Worker | undefined;
  private starting = false;
  /** True while the worker has a frame it has not answered yet. */
  private busy = false;
  private lastLookAt = 0;
  private frames = 0;

  // Face
  private seenAt = 0;
  private there: boolean | undefined;
  private x = 0;
  private y = 0;
  private smiling = 0;
  private jaw = 0;
  private mouthMovedAt = 0;
  private readonly smileHeld = new Held(600);
  private smiledAt = -SMILE_AGAIN_MS;
  private readonly nod = new Swings(THREE.MathUtils.degToRad(4.5), 1300);
  private readonly shake = new Swings(THREE.MathUtils.degToRad(7), 1300);
  private headGestureAt = 0;
  private turnedFrom = 0;
  private turnedAt = 0;
  private readonly matrix = new THREE.Matrix4();
  private readonly euler = new THREE.Euler();

  // Hands
  private readonly wave = new Swings(0.035, 1500);
  private wavedAt = 0;
  private openHandAt = 0;
  private handSeenAt = 0;
  private readonly signs = {
    thumbsUp: new Held(700),
    thumbsDown: new Held(700),
    peace: new Held(500),
    horns: new Held(550),
    finger: new Held(550),
    palm: new Held(600),
    point: new Held(650),
  };
  private pointing = '';

  constructor(private readonly handlers: EyesHandlers) {}

  get on(): boolean {
    return this.stream !== undefined;
  }

  /** Whether a face is in view. Undefined until the camera has had a moment to look. */
  get present(): boolean | undefined {
    return this.on ? this.there : undefined;
  }

  /** Where the person's head is as they see the screen: -1 far left to 1 far right. */
  get viewerX(): number {
    return this.there ? this.x : 0;
  }

  /** -1 low to 1 high. */
  get viewerY(): number {
    return this.there ? this.y : 0;
  }

  /** 0..1: how much the person is smiling. */
  get smile(): number {
    return this.there ? this.smiling : 0;
  }

  /** True when the face is in view and the mouth has stayed shut for a while: whoever is talking, it is not them. */
  lipsStill(withinMs: number): boolean {
    const now = performance.now();
    return this.there === true && now - this.seenAt < 500 && now - this.mouthMovedAt > withinMs;
  }

  /** True when the face is in view and the mouth moved within the given time: the person at the screen is talking. */
  lipsMoving(withinMs: number): boolean {
    const now = performance.now();
    return this.there === true && now - this.seenAt < 500 && now - this.mouthMovedAt < withinMs;
  }

  /** Must come from a click the first time: the browser asks for camera permission. */
  async start(): Promise<void> {
    if (this.on || this.starting) return;
    this.starting = true;
    try {
      this.worker ??= await this.startWorker();
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, frameRate: 30 }, audio: false });
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      await video.play();
      this.video = video;
      this.stream = stream;
      this.there = undefined;
      this.seenAt = performance.now();
      this.handlers.onStatus(true);
    } catch (err) {
      const denied = err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'NotFoundError');
      this.handlers.onStatus(false, denied ? 'No camera is available, or permission was refused.' : `The camera could not start: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.starting = false;
    }
  }

  /** Loads the trackers on their own thread; resolves once they are ready to be sent frames. */
  private startWorker(): Promise<Worker> {
    const worker = new Worker(new URL('./eyes-worker.ts', import.meta.url), { type: 'module' });
    return new Promise<Worker>((resolve, reject) => {
      worker.onerror = (ev) => reject(new Error(ev.message || 'The tracking thread failed to load.'));
      worker.onmessage = (ev: MessageEvent<{ type: string; message?: string } | FrameResult>) => {
        const msg = ev.data;
        if (msg.type === 'ready') resolve(worker);
        else if (msg.type === 'error') reject(new Error((msg as { message?: string }).message));
        else if (msg.type === 'result') {
          this.busy = false;
          if (!this.on) return;
          const result = msg as FrameResult;
          const now = performance.now();
          this.readFace(result.face, now);
          if (result.hands) this.readHands(result.hands, result.aspect, now);
        }
      };
      worker.postMessage({ type: 'init', cpu: new URLSearchParams(location.search).get('vision') === 'cpu' });
    });
  }

  stop(): void {
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = undefined;
    this.video = undefined;
    this.there = undefined;
    this.handlers.onStatus(false);
  }

  /** The live picture, for a small preview so the person can see what the camera sees. */
  get preview(): MediaStream | undefined {
    return this.stream;
  }

  /** One frame as a JPEG (base64, no prefix), for the agent to look at. */
  snapshot(width = 640): string | undefined {
    const video = this.video;
    if (!video?.videoWidth) return undefined;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = Math.round((width * video.videoHeight) / video.videoWidth);
    canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
  }

  /** Call every frame; it looks only as often as it needs to. */
  update(): void {
    const video = this.video;
    const worker = this.worker;
    if (!video || !worker || this.busy || video.readyState < 2) return;
    const now = performance.now();
    if (now - this.lastLookAt < LOOK_EVERY_MS) return;
    this.lastLookAt = now;
    this.busy = true;
    // Every second frame is enough to notice a hand; once one is up, every frame, to follow a wave.
    const hands = this.frames++ % 2 === 0 || now - this.handSeenAt < 1000;
    createImageBitmap(video).then(
      (bitmap) => worker.postMessage({ type: 'frame', bitmap, at: now, hands }, [bitmap]),
      () => (this.busy = false),
    );
  }

  private readFace(seen: FrameResult['face'], now: number): void {
    if (!seen) {
      if (this.there !== false && now - this.seenAt > GONE_AFTER_MS) {
        // Not being there when the camera comes on is not news; leaving is.
        if (this.there === true) this.handlers.onEvent("left the camera's view", false);
        this.there = false;
      }
      return;
    }
    if (this.there === false) this.handlers.onEvent('came back into view', false);
    this.there = true;
    this.seenAt = now;

    // The camera's picture is not mirrored: the person's right is on its left. Flip it
    // so that x is where they are as they look at the screen.
    this.x += ((0.5 - seen.x) * 2 - this.x) * 0.35;
    this.y += ((0.5 - seen.y) * 2 - this.y) * 0.35;

    this.smiling += (seen.smile - this.smiling) * 0.4;
    if (this.smileHeld.check(this.smiling > 0.5, now) && now - this.smiledAt > SMILE_AGAIN_MS) {
      this.smiledAt = now;
      this.handlers.onEvent('smiled', false);
    }
    if (Math.abs(seen.jaw - this.jaw) > 0.035) this.mouthMovedAt = now;
    this.jaw = seen.jaw;

    if (now - this.handSeenAt < 1500) {
      // With a hand up the head is following it (looking where it points), not answering.
      this.nod.reset();
      this.shake.reset();
    } else if (seen.pose && now - this.headGestureAt > 2500) {
      this.euler.setFromRotationMatrix(this.matrix.fromArray(seen.pose), 'YXZ');
      // Turning the head tips it a little too, so a turn is not the start of a nod.
      if (Math.abs(this.euler.y - this.turnedFrom) > THREE.MathUtils.degToRad(8)) {
        this.turnedFrom = this.euler.y;
        this.turnedAt = now;
        this.nod.reset();
      }
      const turning = now - this.turnedAt < 900;
      const nods = turning ? 0 : this.nod.push(this.euler.x, now);
      const shakes = this.shake.push(this.euler.y, now);
      if (nods >= 2 && shakes === 0) this.headGesture('nodded', now);
      // One look to the side and back is two turns; a head shake has more.
      else if (shakes >= 3 && nods <= 1) this.headGesture('shook their head', now);
    }
  }

  private headGesture(what: string, now: number): void {
    this.headGestureAt = now;
    this.nod.reset();
    this.shake.reset();
    this.handlers.onEvent(what, true);
  }

  private readHands(found: NonNullable<FrameResult['hands']>, aspect: number, now: number): void {
    let thumbsUp = false;
    let thumbsDown = false;
    let peace = false;
    let horns = false;
    let rude = false;
    let palm = false;
    let point = '';
    let waveX: number | undefined;

    for (const { marks, finger, sign, sure } of found) {
      const hand = marks.map(([x, y]) => ({ x, y }));
      // Hands at the bottom of the picture are resting in a lap or on a desk. A loosely closed
      // hand lying there is easily taken for a thumbs up, so nothing down there counts as a sign.
      if (hand[0].y > RESTING_BELOW) continue;
      // Only a raised hand counts as "a hand is up", which also quiets the nod and head-shake reading.
      this.handSeenAt = now;
      const known = sure >= 0.65 ? sign : 'None';
      // A moving hand blurs and the classifier stops calling it an open palm, so a wave is
      // followed from the joints: fingers out, and the fingertips going side to side. The
      // fingertips, not the palm, because many people wave from the wrist.
      if (waveX === undefined && openHand(hand, aspect)) waveX = hand[12].x;
      // Read from the joints first: the classifier does not know these two and may call them something else.
      const shape = fingersUp(hand, aspect);
      if (shape === 'horns') horns = true;
      else if (shape === 'middle') rude = true;
      else if (known === 'Thumb_Up') thumbsUp = true;
      else if (known === 'Thumb_Down') thumbsDown = true;
      else if (known === 'Victory') peace = true;
      else if (known === 'Open_Palm') palm = true;
      else if (known === 'None' || known === 'Pointing_Up') {
        // The classifier only knows a finger pointing up; any other direction it calls nothing.
        point = pointing(hand, finger, aspect) ?? '';
      }
    }

    if (this.signs.thumbsUp.check(thumbsUp, now)) this.handlers.onEvent('gave a thumbs up', true);
    if (this.signs.thumbsDown.check(thumbsDown, now)) this.handlers.onEvent('gave a thumbs down', true);
    if (this.signs.peace.check(peace, now)) this.handlers.onEvent('held up a peace sign', true);
    if (this.signs.horns.check(horns, now)) this.handlers.onEvent('threw the horns (rock on)', true);
    if (this.signs.finger.check(rude, now)) this.handlers.onEvent('gave you the middle finger', true);

    // An open hand: moving side to side it is a wave, held still it means "hold on".
    let swings = 0;
    if (waveX !== undefined) {
      this.openHandAt = now;
      swings = this.wave.push(waveX, now);
      if (swings >= 2 && now - this.wavedAt > 3000) {
        this.wavedAt = now;
        this.wave.reset();
        this.handlers.onEvent('waved', true);
      }
    } else if (now - this.openHandAt > 600) this.wave.reset();
    const still = palm && swings === 0 && now - this.wavedAt > 2000;
    if (this.signs.palm.check(still, now)) this.handlers.onPalm();

    // The direction has to hold steady for the point to count.
    if (point && point !== this.pointing) this.signs.point.check(false, now + 10_000);
    this.pointing = point || this.pointing;
    if (this.signs.point.check(point !== '', now)) {
      this.handlers.onEvent(`pointed ${point}`, true);
      if (point.includes('left')) this.handlers.onPoint('left');
      else if (point.includes('right')) this.handlers.onPoint('right');
    }
  }
}

const dist = (a: Point, b: Point, aspect: number) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);

/**
 * Two signs the classifier does not know, read from which fingers stand up: index and little
 * finger with the middle two folded (the horns), and the middle finger alone. The hand must be
 * upright, fingers above the wrist, so a hand lying sideways is not misread.
 */
function fingersUp(hand: Point[], aspect: number): 'horns' | 'middle' | undefined {
  const wrist = hand[0];
  const size = dist(wrist, hand[9], aspect);
  if (size < 0.02) return undefined;
  const reach = (tip: number, pip: number) => dist(hand[tip], wrist, aspect) / Math.max(1e-6, dist(hand[pip], wrist, aspect));
  const out = (tip: number, pip: number) => reach(tip, pip) > 1.25 && wrist.y - hand[tip].y > size * 0.9;
  const folded = (tip: number, pip: number) => reach(tip, pip) < 1.08;
  if (out(8, 6) && out(20, 18) && folded(12, 10) && folded(16, 14)) return 'horns';
  if (out(12, 10) && folded(8, 6) && folded(16, 14) && folded(20, 18)) return 'middle';
  return undefined;
}

/** At least three of the four fingers out: open enough to be a waving hand. */
function openHand(hand: Point[], aspect: number): boolean {
  const wrist = hand[0];
  if (dist(wrist, hand[9], aspect) < 0.02) return false;
  const out = (tip: number, pip: number) => dist(hand[tip], wrist, aspect) > dist(hand[pip], wrist, aspect) * 1.18;
  // Fingers up, as a waving hand is: a hand being lifted or lowered moves sideways too, but hangs or lies flat.
  if (hand[0].y - hand[12].y < dist(wrist, hand[9], aspect) * 0.9) return false;
  return [out(8, 6), out(12, 10), out(16, 14), out(20, 18)].filter(Boolean).length >= 3;
}

/**
 * Where a hand is pointing, or undefined when it is not: the index finger out and the other
 * three folded. Joints: 0 wrist; 5-8 index; 9-12 middle; 13-16 ring; 17-20 little finger.
 */
function pointing(hand: Point[], finger: [number, number, number] | undefined, aspect: number): string | undefined {
  const wrist = hand[0];
  const size = dist(wrist, hand[9], aspect);
  if (size < 0.02) return undefined;
  // A finger is out when its tip is clearly further from the wrist than its middle joint.
  const out = (tip: number, pip: number) => dist(hand[tip], wrist, aspect) > dist(hand[pip], wrist, aspect) * 1.18;
  // Depth comes from the tracker's own 3D estimate; a finger aimed at the camera looks short and so not "out".
  const forward = finger ? -finger[2] / Math.max(1e-6, Math.hypot(...finger)) : 0;
  if (out(12, 10) || out(16, 14) || out(20, 18)) return undefined;
  if (!out(8, 6) && forward < 0.72) return undefined;
  // Which way the finger runs, knuckle to tip, flipped to be as the person sees the screen.
  const dx = -(hand[8].x - hand[5].x) * aspect;
  const dy = -(hand[8].y - hand[5].y);
  if (forward > 0.72 || Math.hypot(dx, dy) < size * 0.45) {
    // Straight at the screen: all that can be said is which part of the picture the hand is in.
    const where = hand[8].x < 0.38 ? ', toward the right side' : hand[8].x > 0.62 ? ', toward the left side' : '';
    return `at the screen${where}`;
  }
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'to the right' : 'to the left';
  return dy > 0 ? 'up' : 'down';
}
