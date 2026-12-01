// Sitting down and standing up. Three clips do the work (sit down, a seated
// idle, stand up); this lines them up, walks the character to the seat, and
// cross-fades from one to the next.
import * as THREE from 'three';
import type { Avatar } from './avatar';
import type { Locomotion } from './locomotion';
import { T } from './tuning';

type State = 'standing' | 'approaching' | 'sitting-down' | 'seated' | 'standing-up' | 'recovering';

const ease = (dt: number, rate: number) => 1 - Math.exp(-dt * rate);

export class Posture {
  private state: State = 'standing';
  /** 0..1: how much the sitting clips show over the standing pose. */
  private weight = 0;
  private ready = false;
  /** Where the hips end up relative to the standing spot once seated: the character sits down backwards onto the seat. */
  private readonly seatOffset = new THREE.Vector3();
  /** Run once standing again: a walk that was asked for while seated. */
  private afterStanding: (() => void) | undefined;
  private risingFor = 0;
  /** 0..1, eased: how settled in the seat the character is. */
  settled = 0;

  constructor(
    private readonly avatar: Avatar,
    private readonly walker: Locomotion,
  ) {}

  /** Loads the three clips and slides the idle and the stand-up so their feet start where sitting down left them. */
  async load(renderer: THREE.WebGLRenderer, dir: string): Promise<void> {
    const [down, idle, up] = await Promise.all([
      this.avatar.loadClip('sit_down', `${dir}/sit_down.glb`, renderer, false),
      this.avatar.loadClip('sit_idle', `${dir}/sit_idle.glb`, renderer, true),
      this.avatar.loadClip('stand_up', `${dir}/stand_up.glb`, renderer, false),
    ]);
    this.avatar.shiftClip('sit_idle', down.feetEnd.clone().sub(idle.feetStart));
    this.avatar.shiftClip('stand_up', down.feetEnd.clone().sub(up.feetStart));
    this.seatOffset.copy(idle.hipsStart);
    this.ready = true;
  }

  get canSit(): boolean {
    return this.ready;
  }

  /** True from the moment a sit is asked for until standing again. */
  get active(): boolean {
    return this.state !== 'standing';
  }

  get seated(): boolean {
    return this.state === 'seated';
  }

  /** True while getting into or out of the seat: worth a wider shot. */
  get transitioning(): boolean {
    return this.state === 'sitting-down' || this.state === 'standing-up' || this.state === 'recovering';
  }

  /**
   * Walks to a seat and sits on it.
   * @param x,z  the middle of the seat on the floor
   * @param turn which way the seat faces, in radians; 0 faces the viewer
   */
  sit(x: number, z: number, turn: number): void {
    if (!this.ready || this.state !== 'standing') return;
    // Stand in front of the seat, facing away from it, so that sitting back lands the hips on it.
    const offset = this.seatOffset.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), turn);
    this.walker.walkTo(x - offset.x, z - offset.z, turn);
    this.state = 'approaching';
  }

  /** Stands up, then does `then` (for example, walk somewhere). */
  stand(then?: () => void): void {
    if (this.state === 'standing') {
      then?.();
      return;
    }
    this.afterStanding = then;
    if (this.state === 'approaching') {
      this.state = 'standing';
      this.finish();
    } else if (this.state === 'seated' || this.state === 'sitting-down') {
      this.state = 'standing-up';
      this.risingFor = 0;
      // A slow cross-fade: the stand-up clip starts higher than the seated idle sits, and the fade is the first push up.
      this.avatar.setClip('stand_up', this.weight, true, T.idle_to_stand_fade_seconds);
    }
  }

  private finish(): void {
    const then = this.afterStanding;
    this.afterStanding = undefined;
    then?.();
  }

  /** While getting up to walk away: how much of the stand-up pose is still showing, for the walk to fade in over. */
  get fading(): number {
    return this.state === 'recovering' ? this.weight : 0;
  }

  /** @returns true while the sitting clips are in charge of the body, so the walk clip should not be set */
  update(dt: number): boolean {
    this.settled += ((this.state === 'seated' ? 1 : 0) - this.settled) * ease(dt, this.state === 'seated' ? 2.5 : 5);
    switch (this.state) {
      case 'standing':
        return false;
      case 'approaching':
        if (this.walker.arrived) {
          this.state = 'sitting-down';
          this.avatar.setClip('sit_down', 0, true);
        }
        return false;
      case 'sitting-down':
        this.weight += (1 - this.weight) * ease(dt, 9);
        this.avatar.setClip('sit_down', this.weight, true);
        // Hand over to the idle a little before the end, so the two settle into each other.
        if (this.avatar.clipRemaining() < T.sit_to_idle_fade_seconds) {
          this.state = 'seated';
          this.avatar.setClip('sit_idle', this.weight, false, T.sit_to_idle_fade_seconds);
        }
        return true;
      case 'seated':
        this.weight += (1 - this.weight) * ease(dt, 9);
        this.avatar.setClip('sit_idle', this.weight);
        return true;
      case 'standing-up':
        this.avatar.setClip('stand_up', this.weight, true);
        // Stand-up clips tend to end with seconds of standing about; move on once upright.
        this.risingFor += dt;
        if (this.avatar.clipRemaining() < 0.05 || (this.risingFor > 1 && this.avatar.hipsNearStanding)) {
          this.state = 'recovering';
          // Set off straight away if a walk is waiting: the first steps blend in over the end of the stand-up.
          this.finish();
        }
        return true;
      case 'recovering':
        // Standing in the clip's last frame: ease gently into the ordinary standing pose, or into the walk.
        this.weight -= this.weight * ease(dt, 2.2);
        if (this.weight < 0.01) {
          this.weight = 0;
          this.state = 'standing';
          return false;
        }
        if (this.walker.moving) return false;
        this.avatar.setClip('stand_up', this.weight, true);
        return true;
    }
  }
}
