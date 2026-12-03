// A thought bubble above the character's head while the agent is thinking or working, so the
// person can see it is busy and not waiting for them. Drawn on a small canvas every frame it shows.
import * as THREE from 'three';

const SIZE = 256;

export class ThoughtBubble {
  readonly sprite: THREE.Sprite;
  private readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;
  /** 0 hidden, 1 fully shown. */
  private shown = 0;
  private wanted = false;
  private wantedSince = 0;

  constructor() {
    this.canvas.width = this.canvas.height = SIZE;
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.SpriteMaterial({ map: this.texture, transparent: true, depthTest: false, depthWrite: false });
    this.sprite = new THREE.Sprite(material);
    // Anchored at its bottom-left, so the trail of small circles starts beside the head.
    this.sprite.center.set(0.1, 0.05);
    this.sprite.renderOrder = 10;
    this.sprite.visible = false;
  }

  /**
   * @param thinking whether the agent is busy
   * @param long     whether the wait is known to be a long one
   * @param head     where the head is, in the world
   * @param height   the character's height, which sets the bubble's size
   */
  update(time: number, dt: number, thinking: boolean, long: boolean, head: THREE.Vector3, height: number): void {
    if (thinking !== this.wanted) {
      this.wanted = thinking;
      this.wantedSince = time;
    }
    // Only for longer thinking or work. When the agent has said it is going off to do something,
    // the wait is known to be long and the bubble comes up at once, with the body language. An
    // ordinary pause before a reply gets none unless it drags on.
    const target = this.wanted && (long || time - this.wantedSince > 2.5) ? 1 : 0;
    this.shown += (target - this.shown) * (1 - Math.exp(-dt * (target ? 9 : 14)));
    if (this.shown < 0.01) {
      this.sprite.visible = false;
      return;
    }
    this.sprite.visible = true;
    const size = height * 0.17 * (0.6 + 0.4 * this.shown);
    this.sprite.scale.set(size, size, 1);
    this.sprite.position.set(head.x + height * 0.07, head.y + height * 0.06 + Math.sin(time * 1.6) * height * 0.004, head.z);
    (this.sprite.material as THREE.SpriteMaterial).opacity = this.shown * 0.95;
    this.draw(time);
  }

  private draw(time: number): void {
    const c = this.ctx;
    c.clearRect(0, 0, SIZE, SIZE);
    c.fillStyle = '#ffffff';
    c.strokeStyle = 'rgba(40, 50, 80, 0.55)';
    c.lineWidth = 5;
    const blob = (x: number, y: number, r: number) => {
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
      c.stroke();
    };
    // The trail from the head, then the cloud: overlapping circles, outlined together.
    blob(30, 236, 9);
    blob(58, 206, 14);
    const cloud: Array<[number, number, number]> = [
      [100, 120, 44], [150, 96, 52], [200, 122, 42], [176, 150, 44], [120, 152, 40],
    ];
    c.beginPath();
    for (const [x, y, r] of cloud) {
      c.moveTo(x + r, y);
      c.arc(x, y, r, 0, Math.PI * 2);
    }
    c.stroke();
    c.fill();
    // Three dots, each swelling in turn.
    for (let i = 0; i < 3; i++) {
      const pulse = Math.max(0, Math.sin(time * 4.2 - i * 0.9));
      c.fillStyle = `rgba(60, 75, 120, ${0.45 + 0.55 * pulse})`;
      c.beginPath();
      c.arc(112 + i * 38, 126 - pulse * 7, 10 + pulse * 4, 0, Math.PI * 2);
      c.fill();
    }
    c.fillStyle = '#ffffff';
    this.texture.needsUpdate = true;
  }
}
