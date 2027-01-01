// A whole place to walk around in: one model laid out in a 3D tool (rooms, corridors, furniture,
// lights), loaded as it is, where it is. Nothing about where to walk comes with the file: the
// floor and what stands on it are read off the geometry, and walks are planned over that.
//
// What the file can say, by naming things:
//   an empty called "start"            where the main character stands when the scene opens
//   an empty called "place: <name>"    somewhere to walk to by name, facing the way the empty faces
//   an empty called "entrance"         where other characters come in and go out
// Lights in the file light the scene. Leave ceilings out: the camera looks in from above head height.
import * as THREE from 'three';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface Spot {
  x: number;
  z: number;
  /** Which way to face there, in radians; 0 faces the viewer. */
  turn: number;
}

/** Below this, something on the floor is stepped over (a rug, a threshold); above the other, it is walked under. */
const STEP_OVER = 0.35;
const HEAD_ROOM = 1.75;
/** How far a body keeps from walls and furniture, in metres. */
const BODY = 0.3;
const MAX_CELLS = 420;
/**
 * Lamps arrive in real-world units, thousands of times brighter than the lighting the characters
 * are tuned under. This brings them to the same footing: a 100 W point lamp in Blender comes out
 * as a stand of candles that lights the wall behind it.
 */
const LAMP = 1 / 800;

/** Metres: a mesh that ends below this is low furniture, looked over and not hidden. */
const LOW_TOP = 1.3;

export class Scenery {
  readonly root: THREE.Object3D;
  readonly places = new Map<string, Spot>();
  /** Metres across and deep. */
  readonly size: { width: number; depth: number };
  private readonly cell: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly minX: number;
  private readonly minZ: number;
  /** 1 where a character may stand. */
  private readonly open: Uint8Array;
  private readonly meshes: THREE.Mesh[] = [];
  private readonly lights: THREE.Light[] = [];
  private readonly hidden = new Map<THREE.Object3D, number>();
  /** The room each mesh takes up, with a margin: for telling when the camera is inside one. */
  private readonly boxes: Array<[THREE.Mesh, THREE.Box3]> = [];
  /** Meshes whose top is below standing eye height: furniture and what lies on it. A look toward someone never hides these. */
  private readonly low = new Set<THREE.Object3D>();

  static async load(loader: GLTFLoader, url: string, light = 1): Promise<Scenery> {
    const gltf = await loader.loadAsync(url);
    return new Scenery(gltf.scene, light);
  }

  private constructor(root: THREE.Object3D, light: number) {
    this.root = root;
    root.updateWorldMatrix(true, true);
    const forward = new THREE.Vector3();
    const at = new THREE.Vector3();
    const turn = new THREE.Quaternion();
    root.traverse((node) => {
      const mesh = node as THREE.Mesh;
      const lamp = node as THREE.Light;
      if (mesh.isMesh) {
        mesh.receiveShadow = true;
        this.meshes.push(mesh);
      } else if (lamp.isLight) {
        lamp.intensity *= light * LAMP;
        this.lights.push(lamp);
      }
      const named = /^(?:place|at)\s*[:_ -]\s*(.+?)(?:\.\d+)?$/i.exec(node.name) ?? /^(start|entrance)(?:\.\d+)?$/i.exec(node.name);
      if (named && !mesh.isMesh) {
        node.getWorldPosition(at);
        // An empty's front (-Y in Blender) comes out as +Z here.
        forward.set(0, 0, 1).applyQuaternion(node.getWorldQuaternion(turn));
        this.places.set(named[1].trim().toLowerCase().replace(/_/g, ' '), { x: at.x, z: at.z, turn: Math.atan2(forward.x, forward.z) });
      }
    });
    const box = new THREE.Box3();
    for (const mesh of this.meshes) {
      const own = new THREE.Box3().setFromObject(mesh);
      box.union(own);
      // Not the floor: a camera is never under it, and a flat thing has no inside.
      if (own.max.y < LOW_TOP) this.low.add(mesh);
      if (own.max.y - own.min.y > 0.5) this.boxes.push([mesh, own.expandByScalar(0.4)]);
    }
    if (box.isEmpty()) throw new Error('There is nothing to see in that scene file.');
    const width = box.max.x - box.min.x;
    const depth = box.max.z - box.min.z;
    this.size = { width, depth };
    this.cell = Math.max(0.2, Math.max(width, depth) / MAX_CELLS);
    this.minX = box.min.x;
    this.minZ = box.min.z;
    this.cols = Math.max(1, Math.ceil(width / this.cell));
    this.rows = Math.max(1, Math.ceil(depth / this.cell));
    this.open = this.survey();
  }

  /** Reads the floor and what stands on it off every triangle in the scene. */
  private survey(): Uint8Array {
    const { cols, rows, cell } = this;
    const floor = new Uint8Array(cols * rows);
    const blocked = new Uint8Array(cols * rows);
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const reach = cell * 0.75;
    // Marks the cells a flat shape (seen from above) covers or comes within most of a cell of.
    const mark = (into: Uint8Array, shape: Array<[number, number]>) => {
      let x0 = Infinity;
      let x1 = -Infinity;
      let z0 = Infinity;
      let z1 = -Infinity;
      for (const [x, z] of shape) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        z0 = Math.min(z0, z);
        z1 = Math.max(z1, z);
      }
      const c0 = Math.max(0, Math.floor((x0 - reach - this.minX) / cell));
      const c1 = Math.min(cols - 1, Math.floor((x1 + reach - this.minX) / cell));
      const r0 = Math.max(0, Math.floor((z0 - reach - this.minZ) / cell));
      const r1 = Math.min(rows - 1, Math.floor((z1 + reach - this.minZ) / cell));
      for (let r = r0; r <= r1; r++) {
        for (let col = c0; col <= c1; col++) {
          const px = this.minX + (col + 0.5) * cell;
          const pz = this.minZ + (r + 0.5) * cell;
          if (near(px, pz, shape, reach)) into[r * cols + col] = 1;
        }
      }
    };
    for (const mesh of this.meshes) {
      const position = mesh.geometry.getAttribute('position');
      if (!position) continue;
      const index = mesh.geometry.getIndex();
      const count = index ? index.count : position.count;
      for (let i = 0; i + 2 < count; i += 3) {
        a.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(mesh.matrixWorld);
        b.fromBufferAttribute(position, index ? index.getX(i + 1) : i + 1).applyMatrix4(mesh.matrixWorld);
        c.fromBufferAttribute(position, index ? index.getX(i + 2) : i + 2).applyMatrix4(mesh.matrixWorld);
        const low = Math.min(a.y, b.y, c.y);
        const high = Math.max(a.y, b.y, c.y);
        if (high > STEP_OVER && low < HEAD_ROOM) {
          // Only the part of it at body height is in the way: an arch is walked under.
          const part = slice([a, b, c], STEP_OVER, HEAD_ROOM);
          if (part.length) mark(blocked, part);
        } else if (high <= STEP_OVER && low > -0.6) {
          normal.subVectors(b, a).cross(c.clone().sub(a));
          const area = normal.length();
          if (area > 1e-9 && Math.abs(normal.y) / area > 0.6) mark(floor, [[a.x, a.z], [b.x, b.z], [c.x, c.z]]);
        }
      }
    }
    // A body needs room: nowhere within its own width of a wall, a table or the edge of the floor.
    const open = new Uint8Array(cols * rows);
    const keep = Math.ceil(BODY / cell);
    for (let r = 0; r < rows; r++) {
      for (let col = 0; col < cols; col++) {
        let clear = floor[r * cols + col] === 1 && blocked[r * cols + col] === 0;
        for (let dr = -keep; dr <= keep && clear; dr++) {
          for (let dc = -keep; dc <= keep && clear; dc++) {
            if (dr * dr + dc * dc > keep * keep) continue;
            const rr = r + dr;
            const cc = col + dc;
            if (rr < 0 || cc < 0 || rr >= rows || cc >= cols || blocked[rr * cols + cc] === 1 || floor[rr * cols + cc] === 0) clear = false;
          }
        }
        open[r * cols + col] = clear ? 1 : 0;
      }
    }
    return open;
  }

  private cellOf(x: number, z: number): [number, number] {
    return [Math.floor((x - this.minX) / this.cell), Math.floor((z - this.minZ) / this.cell)];
  }

  private isOpen(col: number, row: number): boolean {
    return col >= 0 && row >= 0 && col < this.cols && row < this.rows && this.open[row * this.cols + col] === 1;
  }

  /** True where a character may stand. */
  walkable(x: number, z: number): boolean {
    const [col, row] = this.cellOf(x, z);
    return this.isOpen(col, row);
  }

  /** The nearest place to stand to a point, or nothing in a scene with no floor. */
  nearest(x: number, z: number): [number, number] | undefined {
    const [col, row] = this.cellOf(x, z);
    if (this.isOpen(col, row)) return [x, z];
    const far = Math.max(this.cols, this.rows);
    for (let ring = 1; ring <= far; ring++) {
      let best: [number, number] | undefined;
      let least = Infinity;
      for (let dr = -ring; dr <= ring; dr++) {
        for (let dc = -ring; dc <= ring; dc++) {
          if (Math.max(Math.abs(dr), Math.abs(dc)) !== ring || !this.isOpen(col + dc, row + dr)) continue;
          const d = dr * dr + dc * dc;
          if (d < least) {
            least = d;
            best = [this.minX + (col + dc + 0.5) * this.cell, this.minZ + (row + dr + 0.5) * this.cell];
          }
        }
      }
      if (best) return best;
    }
    return undefined;
  }

  /** True when the straight line between two points stays on open floor. */
  private clear(ax: number, az: number, bx: number, bz: number): boolean {
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / (this.cell * 0.5)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (!this.walkable(ax + (bx - ax) * t, az + (bz - az) * t)) return false;
    }
    return true;
  }

  /**
   * The way from one point to another over open floor: the points to pass through, ending where
   * the walk can actually end (the nearest open floor to what was asked for). Nothing when there
   * is no way.
   */
  route(fromX: number, fromZ: number, toX: number, toZ: number): Array<[number, number]> | undefined {
    const start = this.nearest(fromX, fromZ);
    const end = this.nearest(toX, toZ);
    if (!start || !end) return undefined;
    if (this.clear(start[0], start[1], end[0], end[1])) return [end];
    const { cols, rows } = this;
    const [sc, sr] = this.cellOf(start[0], start[1]);
    const [ec, er] = this.cellOf(end[0], end[1]);
    const from = sr * cols + sc;
    const goal = er * cols + ec;
    const cost = new Float32Array(cols * rows).fill(Infinity);
    const came = new Int32Array(cols * rows).fill(-1);
    const done = new Uint8Array(cols * rows);
    // A small binary heap of [estimate, cell].
    const heap: Array<[number, number]> = [];
    const push = (item: [number, number]) => {
      heap.push(item);
      let i = heap.length - 1;
      while (i > 0) {
        const up = (i - 1) >> 1;
        if (heap[up][0] <= heap[i][0]) break;
        [heap[up], heap[i]] = [heap[i], heap[up]];
        i = up;
      }
    };
    const pop = (): [number, number] => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = i * 2 + 1;
          const r = l + 1;
          let least = i;
          if (l < heap.length && heap[l][0] < heap[least][0]) least = l;
          if (r < heap.length && heap[r][0] < heap[least][0]) least = r;
          if (least === i) break;
          [heap[least], heap[i]] = [heap[i], heap[least]];
          i = least;
        }
      }
      return top;
    };
    const guess = (cell: number) => Math.hypot((cell % cols) - ec, Math.floor(cell / cols) - er);
    cost[from] = 0;
    push([guess(from), from]);
    let found = false;
    while (heap.length) {
      const [, cell] = pop();
      if (done[cell]) continue;
      done[cell] = 1;
      if (cell === goal) {
        found = true;
        break;
      }
      const col = cell % cols;
      const row = Math.floor(cell / cols);
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (!dr && !dc) continue;
          const nc = col + dc;
          const nr = row + dr;
          if (!this.isOpen(nc, nr)) continue;
          // No squeezing diagonally past a corner.
          if (dr && dc && (!this.isOpen(col + dc, row) || !this.isOpen(col, row + dr))) continue;
          const next = nr * cols + nc;
          const g = cost[cell] + (dr && dc ? Math.SQRT2 : 1);
          if (g < cost[next]) {
            cost[next] = g;
            came[next] = cell;
            push([g + guess(next), next]);
          }
        }
      }
    }
    if (!found) return undefined;
    const cells: Array<[number, number]> = [];
    for (let cell = goal; cell !== -1 && cell !== from; cell = came[cell]) {
      cells.push([this.minX + ((cell % cols) + 0.5) * this.cell, this.minZ + (Math.floor(cell / cols) + 0.5) * this.cell]);
    }
    cells.reverse();
    cells[cells.length - 1] = end;
    // Straighten: from each point, go for the furthest one that can be walked to directly.
    const out: Array<[number, number]> = [];
    let at = start;
    let i = 0;
    while (i < cells.length) {
      let far = i;
      for (let j = cells.length - 1; j > i; j--) {
        if (this.clear(at[0], at[1], cells[j][0], cells[j][1])) {
          far = j;
          break;
        }
      }
      out.push(cells[far]);
      at = cells[far];
      i = far + 1;
    }
    return out;
  }

  private readonly ray = new THREE.Raycaster();
  private readonly toward = new THREE.Vector3();
  private frame = 0;

  /**
   * Keeps the camera's view of some points clear: whatever in the scene stands between the camera
   * and one of them is hidden, and shown again a moment after it is out of the way.
   */
  reveal(camera: THREE.Vector3, points: THREE.Vector3[], time: number): void {
    if (this.frame++ % 3 === 0) {
      for (const point of points) {
        this.toward.subVectors(point, camera);
        const far = this.toward.length() - 0.35;
        if (far <= 0.1) continue;
        this.ray.set(camera, this.toward.normalize());
        this.ray.far = far;
        // What is hidden already still counts, or it would flicker back every other look.
        for (const mesh of this.hidden.keys()) mesh.visible = true;
        const hits = this.ray.intersectObjects(this.meshes, false);
        for (const mesh of this.hidden.keys()) mesh.visible = false;
        // Only what stands as tall as a person can block a view: a wall, a shelf, a pillar. What is on a table is looked over.
        for (const hit of hits) if (!this.low.has(hit.object)) this.hidden.set(hit.object, time + 0.4);
      }
      // And whatever the camera itself has backed into: a table, a wall, a pillar.
      // One that also holds who is being looked at is a room they are both in, not something in the way.
      for (const [mesh, box] of this.boxes) {
        if (box.containsPoint(camera) && !points.some((p) => box.containsPoint(p))) this.hidden.set(mesh, time + 0.4);
      }
    }
    for (const [mesh, until] of this.hidden) {
      if (time > until) {
        mesh.visible = true;
        this.hidden.delete(mesh);
      } else mesh.visible = false;
    }
  }

  /** The height of the scene's own surface under a point (a table top), if there is one close below. */
  surfaceUnder(point: THREE.Vector3): number | undefined {
    this.ray.set(this.toward.copy(point).setY(point.y + 0.25), DOWN);
    this.ray.far = 0.6;
    const hit = this.ray.intersectObjects(this.meshes, false)[0];
    return hit?.point.y;
  }

  /** A picture of the walk map, one character a cell, for checking a layout. */
  map(): string {
    const lines: string[] = [];
    for (let r = 0; r < this.rows; r++) {
      let line = '';
      for (let c = 0; c < this.cols; c++) line += this.open[r * this.cols + c] ? '.' : '#';
      lines.push(line);
    }
    return lines.join('\n');
  }

  /**
   * Builds the place up around a point rather than have it appear all at once: each piece
   * rises out of the floor and swells to size, the nearest first, and the lamps come up with it.
   */
  arrive(x: number, z: number, time = Infinity): void {
    const at = new THREE.Vector3();
    this.rising = [];
    for (const mesh of this.meshes) {
      mesh.getWorldPosition(at);
      const delay = Math.min(2.2, Math.hypot(at.x - x, at.z - z) * 0.08);
      this.rising.push({ mesh, delay, scale: mesh.scale.clone(), y: mesh.position.y });
      mesh.scale.setScalar(0.0001);
    }
    this.lamps = [];
    this.root.traverse((node) => {
      const lamp = node as THREE.Light;
      if (lamp.isLight) {
        this.lamps.push([lamp, lamp.intensity]);
        lamp.intensity = 0;
      }
    });
    this.arrived = time;
  }

  /** Starts the arrival moving, for one set up without a time: once the loading is done and the picture is running again. */
  begin(time: number): void {
    if (this.arrived === Infinity) this.arrived = time;
  }

  /** Moves the arrival on; call every frame. */
  update(time: number): void {
    if (this.arrived === undefined) return;
    let busy = false;
    for (const piece of this.rising) {
      const t = THREE.MathUtils.clamp((time - this.arrived - piece.delay) / 0.7, 0, 1);
      if (t < 1) busy = true;
      // Out a little past full size, then back: the same spring as a single object appearing.
      const s = t >= 1 ? 1 : 1 - Math.exp(-5 * t) * Math.cos(2.5 * Math.PI * t);
      piece.mesh.scale.copy(piece.scale).multiplyScalar(Math.max(0.0001, s));
      piece.mesh.position.y = piece.y - (1 - Math.min(1, s)) * 0.8;
    }
    const glow = THREE.MathUtils.smoothstep(time - this.arrived, 0.3, 2.6);
    for (const [lamp, full] of this.lamps) lamp.intensity = full * glow;
    if (!busy && glow >= 1) {
      for (const piece of this.rising) {
        piece.mesh.scale.copy(piece.scale);
        piece.mesh.position.y = piece.y;
      }
      this.rising = [];
      this.lamps = [];
      this.arrived = undefined;
    }
  }

  private rising: Array<{ mesh: THREE.Mesh; delay: number; scale: THREE.Vector3; y: number }> = [];
  private lamps: Array<[THREE.Light, number]> = [];
  private arrived: number | undefined;

  dispose(): void {
    this.root.removeFromParent();
    for (const mesh of this.meshes) mesh.geometry.dispose();
  }
}

const DOWN = new THREE.Vector3(0, -1, 0);

/** The part of a triangle between two heights, seen from above. */
function slice(points: THREE.Vector3[], low: number, high: number): Array<[number, number]> {
  let shape = points.map((p) => p.clone());
  for (const [height, keepAbove] of [[low, true], [high, false]] as const) {
    const next: THREE.Vector3[] = [];
    for (let i = 0; i < shape.length; i++) {
      const p = shape[i];
      const q = shape[(i + 1) % shape.length];
      const pin = keepAbove ? p.y >= height : p.y <= height;
      const qin = keepAbove ? q.y >= height : q.y <= height;
      if (pin) next.push(p);
      if (pin !== qin) next.push(p.clone().lerp(q, (height - p.y) / (q.y - p.y)));
    }
    shape = next;
    if (!shape.length) break;
  }
  return shape.map((p) => [p.x, p.z]);
}

/** True when a point is inside a convex shape or within `reach` of its edge. */
function near(px: number, pz: number, shape: Array<[number, number]>, reach: number): boolean {
  let sign = 0;
  let inside = shape.length > 2;
  for (let i = 0; i < shape.length; i++) {
    const [ax, az] = shape[i];
    const [bx, bz] = shape[(i + 1) % shape.length];
    const abx = bx - ax;
    const abz = bz - az;
    const len2 = abx * abx + abz * abz;
    const t = len2 > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / len2)) : 0;
    if (Math.hypot(px - (ax + abx * t), pz - (az + abz * t)) <= reach) return true;
    const side = abx * (pz - az) - abz * (px - ax);
    if (Math.abs(side) > 1e-12) {
      if (sign === 0) sign = Math.sign(side);
      else if (Math.sign(side) !== sign) inside = false;
    }
  }
  return inside && sign !== 0;
}
