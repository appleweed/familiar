// The characters of the other people in a room (see server/room.ts): each stands in this window
// under its person's name, walks when its own copy says it has walked, and shows what its agent
// says in a speech bubble. They are shown with the characters this copy has: no model crosses a
// room, so a visitor whose character is not here appears as the default one.
import * as THREE from 'three';
import { DEFAULT_CHARACTER, type Listed } from './characters';
import type { Company } from './company';

/** Where visitors stand, in metres from the main character: right, left, then further back. */
const SLOTS: ReadonlyArray<readonly [number, number]> = [
  [1.5, -0.5], [-1.5, -0.5], [2.3, -1.4], [-2.3, -1.4], [0.8, -2], [-0.8, -2], [3.1, -0.7], [-3.1, -0.7],
];
/** How far a visitor strays from its spot, however far its own copy says it walked. */
const ROAM = 2.5;
/** How close a visitor comes to the main character, in metres. */
const PERSONAL = 0.9;
const BUBBLE_CHARS = 240;
/** How big a label is drawn on screen, in screen pixels per pixel of label: the same from near and far. */
const ON_SCREEN = 0.6;
/** But no bigger in the world than this many metres per pixel of label, so a close-up is not filled with one. */
const MAX_SCALE = 0.0022;
const FONT = '600 30px system-ui, "Segoe UI", sans-serif';

/**
 * A piece of text that floats in the scene facing the camera. A name tag; a bubble, which is what
 * an agent said and sits plainly above its character with no pointer; or a thought, which is what
 * a helper (a sub-agent) said, and trails circles down to its character so the two are told apart.
 */
class Label {
  readonly sprite = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false }));
  private pixels = { w: 1, h: 1 };

  constructor(private readonly kind: 'tag' | 'bubble' | 'thought') {
    this.sprite.center.set(0.5, 0);
    this.sprite.renderOrder = kind === 'tag' ? 11 : 12;
    this.sprite.visible = false;
  }

  set(text: string): void {
    const canvas = document.createElement('canvas');
    const c = canvas.getContext('2d')!;
    c.font = FONT;
    const bubble = this.kind !== 'tag';
    const thought = this.kind === 'thought';
    // Words wrapped to a width that reads as a bubble, not a banner.
    const rows: string[] = [];
    for (const paragraph of text.split('\n')) {
      let row = '';
      for (const word of paragraph.split(' ')) {
        const next = row ? `${row} ${word}` : word;
        if (row && c.measureText(next).width > (bubble ? 460 : 520)) {
          rows.push(row);
          row = word;
        } else row = next;
      }
      rows.push(row);
    }
    const pad = bubble ? 22 : 14;
    const line = 38;
    // Room under a thought for its trail of circles; a bubble has nothing under it.
    const tail = thought ? 72 : 0;
    const w = Math.ceil(Math.max(...rows.map((r) => c.measureText(r).width), 40)) + pad * 2;
    const h = rows.length * line + pad * 2 - 8;
    canvas.width = w + 6;
    canvas.height = h + tail + 6;
    c.font = FONT;
    c.textBaseline = 'middle';
    c.textAlign = 'center';
    c.beginPath();
    c.roundRect(3, 3, w, h, bubble ? 24 : h / 2);
    if (thought) {
      // Three circles, each smaller, leading down to the head.
      for (const [dx, dy, r] of [[-16, 20, 13], [-2, 44, 9], [8, 62, 6]]) {
        c.moveTo(3 + w / 2 + dx + r, 3 + h + dy);
        c.arc(3 + w / 2 + dx, 3 + h + dy, r, 0, Math.PI * 2);
      }
    }
    c.fillStyle = bubble ? 'rgb(255 255 255 / 96%)' : 'rgb(14 17 26 / 72%)';
    c.fill();
    c.lineWidth = 3;
    c.strokeStyle = bubble ? 'rgb(40 50 80 / 45%)' : 'rgb(255 255 255 / 22%)';
    if (!bubble) c.stroke();
    c.fillStyle = bubble ? '#1b2233' : '#f2f4f8';
    rows.forEach((r, i) => c.fillText(r, 3 + w / 2, 3 + pad - 4 + line * (i + 0.5)));
    const material = this.sprite.material;
    material.map?.dispose();
    material.map = new THREE.CanvasTexture(canvas);
    material.map.colorSpace = THREE.SRGBColorSpace;
    material.needsUpdate = true;
    this.pixels = { w: canvas.width, h: canvas.height };
  }

  /** Puts it with its bottom middle above a point, at `k` metres per pixel of label. Returns how tall it is. */
  place(at: THREE.Vector3, lift: number, k: number, opacity = 1): number {
    this.sprite.scale.set(this.pixels.w * k, this.pixels.h * k, 1);
    this.sprite.position.set(at.x, at.y + lift, at.z);
    this.sprite.material.opacity = opacity;
    this.sprite.visible = opacity > 0.01;
    return this.pixels.h * k;
  }

  dispose(): void {
    this.sprite.removeFromParent();
    this.sprite.material.map?.dispose();
    this.sprite.material.dispose();
  }
}

interface Visitor {
  id: string;
  name: string;
  /** The character it is shown as here. */
  character: string;
  slot: number;
  /** Its spot in this room. */
  base: { x: number; z: number };
  /** Where its own copy last said it was. */
  x: number;
  z: number;
  tag: Label;
  bubble: Label;
  /** When its bubble goes, in clock seconds; 0 for none. */
  until: number;
}

export interface VisitorNews {
  id: string;
  name: string;
  character: string;
  looks: string[];
  x: number;
  z: number;
}

export class Visitors {
  private readonly all = new Map<string, Visitor>();
  /** The bubble over this copy's own character, for what its agent said to the room. */
  private readonly mine = new Label('bubble');
  private mineUntil = 0;
  /** Bubbles over helpers: characters the agent brought in for its sub-agents, by character id. */
  private readonly helpers = new Map<string, { bubble: Label; until: number }>();
  private now = 0;
  private readonly head = new THREE.Vector3();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly company: Company,
    private readonly how: {
      characters: () => Listed[];
      /** Where the main character stands, which visitors gather round. */
      origin: () => { x: number; z: number };
      /** Someone has come in or gone: worth showing the room. */
      onChange: () => void;
      problem: (message: string) => void;
    },
  ) {
    scene.add(this.mine.sprite);
  }

  private key = (id: string) => `visitor:${id}`;

  get count(): number {
    return this.all.size;
  }

  /** Someone has come into the room, or changed the character they are shown as. */
  async show(news: VisitorNews): Promise<void> {
    const list = this.how.characters();
    const character = list.find((c) => c.id === news.character) ?? list.find((c) => c.id === DEFAULT_CHARACTER) ?? list[0];
    if (!character) return;
    let one = this.all.get(news.id);
    if (!one) {
      const taken = new Set([...this.all.values()].map((v) => v.slot));
      const slot = SLOTS.findIndex((_, i) => !taken.has(i));
      if (slot < 0) return;
      const origin = this.how.origin();
      one = {
        id: news.id, name: news.name, character: '', slot,
        base: { x: origin.x + SLOTS[slot][0], z: origin.z + SLOTS[slot][1] },
        x: news.x, z: news.z, tag: new Label('tag'), bubble: new Label('bubble'), until: 0,
      };
      one.tag.set(news.name);
      this.scene.add(one.tag.sprite, one.bubble.sprite);
      this.all.set(news.id, one);
    }
    const key = this.key(news.id);
    if (one.character !== character.id) {
      // A different character: the old one walks out as the new one walks in.
      if (one.character) this.company.dismiss(key);
      one.character = character.id;
      let body;
      try {
        body = await this.company.bring(character, SLOTS[one.slot][0] < 0 ? -1 : 1, key);
      } catch (err) {
        this.how.problem(`Could not show ${news.name}: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
      // It may have left, or changed again, while its model was loading.
      if (this.all.get(news.id) !== one || one.character !== character.id) {
        if (body && !this.all.has(news.id)) this.company.dismiss(key);
        return;
      }
      this.how.onChange();
    }
    const body = this.company.get(key);
    for (const look of news.looks) body?.avatar.looks.choose(look);
    this.walk(one);
  }

  private walk(one: Visitor): void {
    const far = Math.hypot(one.x, one.z);
    const k = far > ROAM ? ROAM / far : 1;
    // Half of how far it went: enough to see it move, without it crossing the room.
    let x = one.base.x + one.x * k * 0.5;
    let z = one.base.z + one.z * k * 0.5;
    // Not onto the main character: a step short of it, on the side the visitor comes from.
    const main = this.how.origin();
    const near = Math.hypot(x - main.x, z - main.z);
    if (near < PERSONAL) {
      const from = near > 0.05 ? { x: (x - main.x) / near, z: (z - main.z) / near } : { x: Math.sign(SLOTS[one.slot][0]) || 1, z: 0 };
      x = main.x + from.x * PERSONAL;
      z = main.z + from.z * PERSONAL;
    }
    this.company.get(this.key(one.id))?.walkTo(x, z);
  }

  move(id: string, x: number, z: number): void {
    const one = this.all.get(id);
    if (!one) return;
    one.x = x;
    one.z = z;
    this.walk(one);
  }

  /** Shows what someone's agent said to the room over their character; "me" is this copy's own. */
  say(id: string, text: string): void {
    const words = text.length > BUBBLE_CHARS ? `${text.slice(0, BUBBLE_CHARS).trimEnd()}…` : text;
    const seconds = Math.min(14, 4 + words.length / 16);
    if (id === 'me') {
      this.mine.set(words);
      this.mineUntil = this.now + seconds;
      return;
    }
    const one = this.all.get(id);
    if (!one) return;
    one.bubble.set(words);
    one.until = this.now + seconds;
  }

  /** Shows what a helper said to its agent over its character. Only this window sees it. */
  helperSay(id: string, text: string): void {
    if (!this.company.get(id)) return;
    let one = this.helpers.get(id);
    if (!one) {
      one = { bubble: new Label('thought'), until: 0 };
      this.scene.add(one.bubble.sprite);
      this.helpers.set(id, one);
    }
    const words = text.length > BUBBLE_CHARS ? `${text.slice(0, BUBBLE_CHARS).trimEnd()}…` : text;
    one.bubble.set(words);
    one.until = this.now + Math.min(14, 4 + words.length / 16);
  }

  leave(id: string): void {
    const one = this.all.get(id);
    if (!one) return;
    this.all.delete(id);
    one.tag.dispose();
    one.bubble.dispose();
    this.company.dismiss(this.key(id));
    this.how.onChange();
  }

  /** The room is over: everyone goes. */
  clear(): void {
    for (const id of [...this.all.keys()]) this.leave(id);
    this.mineUntil = 0;
  }

  /** Keeps only the visitors named, for when the page hears who is in the room. */
  keep(ids: Set<string>): void {
    for (const id of [...this.all.keys()]) if (!ids.has(id)) this.leave(id);
  }

  private static fade(until: number, now: number): number {
    return until ? THREE.MathUtils.clamp((until - now) / 0.4, 0, 1) : 0;
  }

  /** Each frame, after the characters have moved: `me` is the main character's head and height. */
  update(time: number, camera: THREE.PerspectiveCamera, viewHeight: number, me?: { head: THREE.Vector3; height: number }): void {
    this.now = time;
    // Metres per label pixel at a distance, for text of a steady size on screen.
    const perMetre = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * ON_SCREEN) / Math.max(200, viewHeight);
    const scaleAt = (p: THREE.Vector3) => Math.min(MAX_SCALE, camera.position.distanceTo(p) * perMetre);
    for (const one of this.all.values()) {
      const body = this.company.get(this.key(one.id));
      if (!body) {
        one.tag.sprite.visible = one.bubble.sprite.visible = false;
        continue;
      }
      const { avatar } = body;
      const head = avatar.headPosition(this.head);
      const k = scaleAt(head);
      const tall = one.tag.place(head, avatar.height * 0.13, k);
      one.bubble.place(head, avatar.height * 0.15 + tall, k, Visitors.fade(one.until, time));
    }
    for (const [id, one] of this.helpers) {
      const body = this.company.get(id);
      // Gone, or its bubble has faded: nothing is kept for a helper that is not talking.
      if (!body || time > one.until) {
        one.bubble.dispose();
        this.helpers.delete(id);
        continue;
      }
      const head = body.avatar.headPosition(this.head);
      one.bubble.place(head, body.avatar.height * 0.14, scaleAt(head), Visitors.fade(one.until, time));
    }
    if (me) this.mine.place(me.head, me.height * 0.13, scaleAt(me.head), Visitors.fade(this.mineUntil, time));
    else this.mine.sprite.visible = false;
  }
}
