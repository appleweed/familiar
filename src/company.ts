// Other characters in the room with the one that talks: a helper the agent has put to work, a
// guest. They walk in, stand or sit where they are sent, can be shown typing, and walk out again.
// They do not speak or listen; the character the person chose is still the only voice.
import * as THREE from 'three';
import { Avatar } from './avatar';
import type { Listed } from './characters';
import { Locomotion } from './locomotion';
import { Posture } from './posture';
import { T } from './tuning';

/** Where a character waits before walking in, and goes to when it leaves: off the side of the picture. */
const OFFSTAGE = 4.2;
/** Seconds a character stands by its seat before walking out. */
const LEAVE_BEAT = 1.1;

export type Activity = 'idle' | 'typing';

/**
 * Small looks that cross a face while someone works alone: nothing acted, only enough that the
 * face is not a mask. Each is a few ARKit shapes at low strength.
 */
const LOOKS: ReadonlyArray<Record<string, number>> = [
  // Concentrating.
  { browDownLeft: 0.35, browDownRight: 0.35, eyeSquintLeft: 0.25, eyeSquintRight: 0.25 },
  // Pleased with something.
  { mouthSmileLeft: 0.3, mouthSmileRight: 0.3, cheekSquintLeft: 0.2, cheekSquintRight: 0.2 },
  // Not sure about that.
  { browInnerUp: 0.4, browOuterUpLeft: 0.3, mouthPucker: 0.2, mouthLeft: 0.15 },
  // Lips pressed, thinking.
  { mouthPressLeft: 0.45, mouthPressRight: 0.45, browDownLeft: 0.15, browDownRight: 0.15 },
  // Brows up: oh.
  { browInnerUp: 0.3, browOuterUpLeft: 0.3, browOuterUpRight: 0.3, eyeWideLeft: 0.2, eyeWideRight: 0.2 },
  // Half a smile.
  { mouthSmileRight: 0.3, mouthDimpleRight: 0.2 },
  // Nothing in particular.
  {},
  {},
];

/** The idle life of a face and head: a look that comes and goes, and glances between screen and keys. */
class Musing {
  readonly weights = new Map<string, number>();
  /** How far the head is nodded down and turned, for the avatar's head motion. */
  nod = 0;
  yaw = 0;
  private look: Record<string, number> = {};
  private nextLook = 1 + Math.random() * 3;
  private nodTo = 0;
  private yawTo = 0;
  private nextGlance = 2 + Math.random() * 3;

  update(time: number, dt: number, working: boolean): Map<string, number> {
    if (time >= this.nextLook) {
      this.look = LOOKS[Math.floor(Math.random() * LOOKS.length)];
      this.nextLook = time + 2.5 + Math.random() * 4.5;
    }
    if (time >= this.nextGlance) {
      // Working: mostly at the screen, now and then down at the keys. Otherwise a slow look about.
      const down = working && Math.random() < 0.4;
      this.nodTo = down ? 3 + Math.random() * 1.5 : (Math.random() - 0.4) * 1.2;
      this.yawTo = (Math.random() - 0.5) * (working ? 0.14 : 0.3);
      this.nextGlance = time + (down ? 0.9 + Math.random() * 1.3 : 2 + Math.random() * 4);
    }
    const k = 1 - Math.exp(-dt * 3.5);
    this.nod += (this.nodTo - this.nod) * k;
    this.yaw += (this.yawTo - this.yaw) * k;
    const slow = 1 - Math.exp(-dt * 2.2);
    for (const name of new Set([...this.weights.keys(), ...Object.keys(this.look)])) {
      const next = (this.weights.get(name) ?? 0) + ((this.look[name] ?? 0) - (this.weights.get(name) ?? 0)) * slow;
      if (next < 0.002 && !(name in this.look)) this.weights.delete(name);
      else this.weights.set(name, next);
    }
    // The eyes go down to the keys with the head, and a little ahead of it.
    const eyesDown = THREE.MathUtils.clamp(this.nodTo / 4, 0, 0.7);
    for (const eye of ['eyeLookDownLeft', 'eyeLookDownRight']) this.weights.set(eye, (this.weights.get(eye) ?? 0) + (eyesDown - (this.weights.get(eye) ?? 0)) * k);
    return this.weights;
  }
}

export class Companion {
  readonly walker: Locomotion;
  readonly posture: Posture;
  activity: Activity = 'idle';
  /** Set once it has been sent away: it is taken out of the room when it has walked off. */
  leaving = false;
  private walkSpeed = 1;
  private readonly side: number;
  private readonly musing = new Musing();
  private frame = 0;
  /** Reports the height of whatever object is under a point; set by whoever knows the scene. */
  surfaceUnder: (point: THREE.Vector3) => number | undefined = () => undefined;

  private constructor(
    readonly character: Listed,
    readonly avatar: Avatar,
    side: number,
  ) {
    this.side = side;
    avatar.root.position.set(side * OFFSTAGE, 0, 0);
    this.walker = new Locomotion(avatar.root);
    this.posture = new Posture(avatar, this.walker);
  }

  /** Loads a character and its clips, standing off the side it will come in from. */
  static async load(character: Listed, renderer: THREE.WebGLRenderer, side: number): Promise<Companion> {
    const avatar = await Avatar.load(character.model, renderer);
    const one = new Companion(character, avatar, side);
    const clips = character.clips ?? '/animations';
    const walk = (character.walk ? character.walk === 'male' : /(^|[^e])male/i.test(character.file)) ? 'walk_male.glb' : 'walk_female.glb';
    await Promise.all([
      one.posture.load(renderer, clips).catch((err) => console.warn('[sit]', err)),
      avatar
        .loadClip('walk', `${clips}/${walk}`, renderer)
        .then((fitted) => {
          if (fitted.speed > 0.2) one.walkSpeed = fitted.speed;
        })
        .catch((err) => console.warn('[walk]', err)),
    ]);
    return one;
  }

  /** Walks to a spot on the floor, getting up first if seated. */
  walkTo(x: number, z: number): void {
    const go = () => this.walker.walkTo(x, z);
    if (this.posture.active) this.posture.stand(go);
    else go();
  }

  /** Walks to a seat and sits on it. Returns false when the character has no sitting clips. */
  sit(seat: { x: number; z: number; turn: number }): boolean {
    if (!this.posture.canSit) return false;
    if (this.posture.active) this.posture.stand(() => this.posture.sit(seat.x, seat.z, seat.turn));
    else this.posture.sit(seat.x, seat.z, seat.turn);
    return true;
  }

  /** Sends it out of the room, the way it came. */
  leave(): void {
    this.leaving = true;
    this.activity = 'idle';
    const go = () => {
      this.setOff = undefined;
      this.walkedOut = true;
      if (this.door) this.walker.walkTo(this.door.x, this.door.z);
      else this.walker.walkTo(this.side * OFFSTAGE, this.avatar.root.position.z);
    };
    // From a seat: up first, then a beat on its feet, so the furniture can be cleared away before it walks.
    this.go = go;
    if (this.posture.active) this.posture.stand(() => undefined);
    else go();
  }

  /** True while it is still getting up from its seat to leave: not the moment to take the seat away. */
  get gettingUp(): boolean {
    return this.leaving && !this.walkedOut && this.posture.active;
  }

  private go: (() => void) | undefined;
  /** When to start walking out, once standing. */
  private setOff: number | undefined;
  private walkedOut = false;

  /** In a scene with walls there is no side of the picture to walk off: the way in and out, if any. */
  door: { x: number; z: number } | undefined;

  /** True once it has walked out and can be taken away. */
  get gone(): boolean {
    if (!this.leaving || !this.walkedOut) return false;
    const at = this.avatar.root.position;
    if (this.door) return !this.posture.active && !this.walker.moving && Math.hypot(at.x - this.walker.target.x, at.z - this.walker.target.z) < 0.2;
    return Math.abs(at.x) > OFFSTAGE - 0.3;
  }

  /** True while it is somewhere the picture should take in. */
  get inRoom(): boolean {
    return !this.leaving;
  }

  update(time: number, dt: number): void {
    const { avatar, walker, posture } = this;
    if (this.leaving && !this.walkedOut && !posture.active) {
      if (this.setOff === undefined) this.setOff = time + LEAVE_BEAT;
      else if (time >= this.setOff) this.go?.();
    }
    walker.update(dt, (avatar.clipPace('walk') || this.walkSpeed) * T.walk_speed_scale);
    const sitting = posture.update(dt);
    if (!sitting) avatar.setClip('walk', Math.max(walker.weight, posture.fading), false, T.stand_to_walk_fade_seconds);
    // Typing waits until the character is where it was sent: at the seat, or standing still.
    const still = posture.active ? posture.seated : !walker.moving;
    const typing = this.activity === 'typing' && still;
    avatar.body.setTyping(typing);
    // Seated, the clip rests the hands in the lap; typing takes the arms off it.
    avatar.setForearmLift(typing ? 0 : THREE.MathUtils.degToRad(T.seated_forearm_lift_degrees) * posture.settled);
    avatar.setArmFreedom(sitting && typing, typing);
    // A face and a head that are alive, standing about or at work.
    avatar.setLayer('face', this.musing.update(time, dt, typing));
    // No voice energy: that is what tells the body it is talking, and its hands would leave the keys.
    avatar.setHeadMotion(0, this.musing.nod, this.musing.yaw);
    avatar.update(time, dt);
    this.sitUp(dt);
    this.reachForKeys(typing, dt);
  }

  /** How far the character is raised off the floor, so that a short one sits on the seat, not in it. */
  private rise = 0;
  private seatTop: number | undefined;

  /**
   * The sitting clips put the hips at a height that suits the character's own legs. On a seat
   * taller than that, lifts the whole character until it rests on top, feet off the floor.
   */
  private sitUp(dt: number): void {
    const { body, root } = this.avatar;
    let want = 0;
    const waist = this.posture.seated ? body.waist(this.at) : undefined;
    if (waist) {
      if (this.seatTop === undefined || this.frame % 30 === 0) this.seatTop = this.surfaceUnder(this.probe.copy(waist).setY(waist.y - this.rise + 0.3)) ?? this.seatTop;
      if (this.seatTop !== undefined) want = Math.max(0, this.seatTop + 0.04 * this.avatar.height - (waist.y - this.rise));
    } else this.seatTop = undefined;
    this.rise += (want - this.rise) * Math.min(1, dt * 4);
    if (this.rise < 0.001 && !want) this.rise = 0;
    root.position.y = this.rise;
    if (this.rise) root.updateMatrixWorld(true);
  }

  private readonly at = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly probe = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  /** Where the hands work: a spot on the nearest surface in front (a keyboard, a desk top), or none found. */
  private keys: { x: number; z: number; y: number } | undefined;
  /** The height of what is under each hand, left then right. */
  private readonly under = [0, 0];
  /** How high each hand's knuckles are held above that, eased so the fingertips just rest on it. */
  private readonly hold = [0.04, 0.04];

  /**
   * With the pose for the frame done, steers the typing hands onto whatever they are typing on:
   * looks for a surface at desk height in front of the sitter, and brings each hand down to it
   * (or up out of it), drifting along the rows as it works. With nothing there, the hands type in
   * the air where the pose left them.
   */
  private reachForKeys(typing: boolean, dt: number): void {
    const { body, root } = this.avatar;
    const amount = body.typingAmount;
    if (!typing || amount < 0.02) {
      this.keys = undefined;
      return;
    }
    const size = this.avatar.height / 1.7;
    const l = body.shoulder(true, this.at);
    const r = l && body.shoulder(false, this.right);
    if (!l || !r) return;
    const mid = this.probe.copy(l).add(r).multiplyScalar(0.5).clone();
    const across = r.clone().sub(l).setY(0).normalize();
    const ahead = new THREE.Vector3(Math.sin(root.rotation.y), 0, Math.cos(root.rotation.y));
    const look = this.frame++ % 6 === 0;
    if (look && (!this.keys || this.frame % 60 === 1)) {
      // Out from the body until something at working height turns up: its near edge.
      // No lower than the waist: below that is the sitter's own seat, not something to work at.
      const waist = body.waist(this.target);
      // Nor anywhere near what the sitter is sitting on: a short character's waist is not far above it.
      const seat = waist ? this.surfaceUnder(waist) : undefined;
      const low = Math.max(mid.y - 0.45 * size, (waist?.y ?? mid.y - 0.4 * size) - 0.02 * size, (seat ?? 0) + 0.13 * size);
      // Up to a little over shoulder height: a small sitter at a tall desk reaches up to it.
      const high = mid.y + 0.16 * size;
      const heightAt = (d: number, side = 0) => {
        const h = this.surfaceUnder(this.probe.copy(mid).addScaledVector(ahead, d).addScaledVector(across, side).setY(high - 0.25));
        return h !== undefined && h >= low && h <= high ? h : undefined;
      };
      this.keys = undefined;
      for (let d = 0.12 * size; d < 0.8 * size; d += 0.025) {
        const edge = heightAt(d);
        if (edge === undefined) continue;
        // A hand's length onto it, unless something taller (the computer itself) starts there.
        let reach = d + 0.03 * size;
        for (const more of [0.06, 0.09]) {
          const h = heightAt(d + more * size);
          if (h !== undefined && h < edge + 0.06) reach = d + more * size;
          else break;
        }
        const spot = mid.clone().addScaledVector(ahead, reach);
        this.keys = { x: spot.x, z: spot.z, y: heightAt(reach) ?? edge };
        this.under[0] = this.under[1] = this.keys.y;
        break;
      }
    }
    if (!this.keys) return;
    for (const left of [true, false]) {
      const i = left ? 0 : 1;
      const side = (left ? -1 : 1) * 0.085 * size;
      // Along the rows and across them, each hand in its own time.
      const t = performance.now() / 1000 + i * 1.7;
      const drift = 0.022 * size * Math.sin(t * 0.83) + 0.01 * size * Math.sin(t * 2.3);
      const far = 0.016 * size * Math.sin(t * 0.61 + 1) + 0.007 * size * Math.sin(t * 1.9);
      this.target.set(this.keys.x, 0, this.keys.z).addScaledVector(across, side + drift).addScaledVector(ahead, far);
      if (look) {
        const h = this.surfaceUnder(this.probe.copy(this.target).setY(this.keys.y));
        // Off the edge of the keys, or onto something tall beside them: keep the height of the keys.
        this.under[i] = h !== undefined && Math.abs(h - this.keys.y) < 0.06 ? h : this.keys.y;
      }
      // The bones run down the middle of the fingers: a finger's thickness and a little air is
      // kept under the lowest of them, and the taps come down the rest of the way.
      this.target.y = this.under[i] + this.hold[i];
      body.reach(left, this.target, amount);
      // Where the lowest fingertip ended up says how much higher or lower the knuckles should
      // ride: it depends on the hand, and on how the reach has tipped it.
      const tip = body.fingertips(left, this.probe);
      if (tip && amount > 0.9) this.hold[i] = THREE.MathUtils.clamp(this.hold[i] + (0.02 * size - (tip.y - this.under[i])) * Math.min(1, dt * 4), 0, 0.15);
    }
  }
}

/** Everyone in the room besides the main character, by character id, or by another key for a visitor. */
export class Company {
  private readonly all = new Map<string, Companion>();
  private readonly loading = new Set<string>();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly renderer: THREE.WebGLRenderer,
    private readonly obstacles: () => Array<{ x: number; z: number; radius: number }>,
    private readonly surfaceUnder: (point: THREE.Vector3) => number | undefined = () => undefined,
  ) {}

  private route: Locomotion['route'];
  private door: { x: number; z: number; turn: number } | undefined;

  /**
   * Tells everyone about the scene they are in: how to find a way across it, and where its way in
   * is. Both undefined puts back the open room, where characters come and go by the sides.
   */
  setScene(route: Locomotion['route'], door: { x: number; z: number; turn: number } | undefined): void {
    this.route = route;
    this.door = door;
    for (const one of this.all.values()) {
      one.walker.route = route;
      one.door = door;
    }
  }

  get(id: string): Companion | undefined {
    const one = this.all.get(id);
    return one && !one.leaving ? one : undefined;
  }

  /** Those in the room, for framing a shot of everything. */
  get present(): Companion[] {
    return [...this.all.values()].filter((c) => c.inRoom);
  }

  /**
   * Brings a character in from the side, or returns it if it is here already. `key` is what it is
   * known by in the room: its own id, unless the same character may be here more than once.
   */
  async bring(character: Listed, side: number, key = character.id): Promise<Companion | undefined> {
    const here = this.all.get(key);
    if (here && !here.leaving) return here;
    if (this.loading.has(key)) return undefined;
    this.loading.add(key);
    try {
      const one = await Companion.load(character, this.renderer, side);
      // One that was on its way out is replaced by the one coming in.
      const old = this.all.get(key);
      if (old) this.scene.remove(old.avatar.root);
      one.walker.obstacles = this.obstacles;
      one.walker.route = this.route;
      one.surfaceUnder = this.surfaceUnder;
      if (this.door) {
        one.door = this.door;
        one.walker.place(this.door.x, this.door.z, this.door.turn);
      }
      this.all.set(key, one);
      this.scene.add(one.avatar.root);
      return one;
    } finally {
      this.loading.delete(key);
    }
  }

  /** True while someone is getting up to leave. */
  get gettingUp(): boolean {
    for (const one of this.all.values()) if (one.gettingUp) return true;
    return false;
  }

  /** Sends one away, or everyone. Returns who was sent. */
  dismiss(id: string | 'all'): string[] {
    const sent: string[] = [];
    for (const [key, one] of this.all) {
      if ((id === 'all' || key === id) && !one.leaving) {
        one.leave();
        sent.push(key);
      }
    }
    return sent;
  }

  update(time: number, dt: number): void {
    for (const [key, one] of this.all) {
      one.update(time, dt);
      if (one.gone) {
        this.scene.remove(one.avatar.root);
        this.all.delete(key);
      }
    }
  }
}
