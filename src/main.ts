import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ARKIT_SHAPES, Avatar, getLoader } from './avatar';
import { Ears, type EarsHandlers, type Listener } from './ears';
import { Eyes } from './eyes';
import { Locomotion } from './locomotion';
import { Posture } from './posture';
import { Company, type Activity } from './company';
import { Quality } from './quality';
import { ScribeEars } from './ears-scribe';
import { Panels, type Side } from './panels';
import { GameFrame } from './games';
import { EXPRESSIONS, Face, type Expression } from './face';
import { Ghost } from './ghost';
import { GEAR, Settings } from './settings';
import { hasSpecialAsset } from '@extras';
import { ICONS, seenChip } from './icons';
import { DEFAULT_CHARACTER, EXTRAS, type Listed } from './characters';
import { GESTURES, type Gesture } from './gestures';
import { ThoughtBubble } from './thought';
import { ask, cancelAsk, setRoom } from './room';
import { showHistory } from './history';
import { Visitors, type VisitorNews } from './visitors';
import { Speaker } from './speech';
import { T, applyTune, boneOffsets, resetTuning } from './tuning';
import { EFFECTS, PLACES, Stage, type Effect, type Place } from './stage';
import { Scenery, type Spot } from './scenery';
import { openConnect, openConnectOnce } from './connect';

type AvatarState = 'idle' | 'listening' | 'thinking' | 'speaking';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const canvas = $<HTMLCanvasElement>('#stage');
/** The lines shown while no agent is connected. */
const WAITING = 'Waiting for Claude Code to connect.';
const BEFORE_START = 'Press Start, then connect Claude Code.';
const statusEl = $('#status');
const howBtn = $<HTMLButtonElement>('#how');
howBtn.addEventListener('click', openConnect);
const reportEl = $('#report');
const dropHint = $('#drop');
const characterSelect = $('#character') as HTMLSelectElement;
const startBtn = $<HTMLButtonElement>('#start');
const stateEl = $('#state');
const captionEl = $('#caption');
const micEl = $('#mic');
const muteBtn = $<HTMLButtonElement>('#mute');
const cameraBtn = $<HTMLButtonElement>('#camera');
const selfView = $<HTMLVideoElement>('#selfview');

// Transparent canvas: the backdrop gradient is CSS, behind it.
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.shadowMap.enabled = true;
// The ghost look cuts each material at a moving height.
renderer.localClippingEnabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
// The room gives soft, even bounce; the three lights below give the shape.
scene.environmentIntensity = 0.45;

// Lighting. The lamps are aimed at chest height on a standing character.
const AIM = new THREE.Vector3(0, 1.3, 0);
interface Lamp {
  color: string;
  intensity: number;
  /** Degrees round the character from the front, positive toward the viewer's right; and degrees above level. */
  angle: number;
  height: number;
}
/** A lighting setup (see server/lighting.ts, which keeps the named ones). */
interface Lighting {
  key: Lamp;
  fill: Lamp;
  rim: Lamp;
  kicker: Lamp;
  room: number;
  exposure: number;
  softness: number;
  background: string;
}
const LAMPS = ['key', 'fill', 'rim', 'kicker'] as const;
// The studio's portrait light, which the app opens in: bright and even.
// Key: warm, high and to one side, and the only light that casts shadows.
// Fill: cool and dim from the other side, so shadows keep some colour.
// Rim and kicker: bright edges from behind that lift the figure off the backdrop.
const STUDIO: Lighting = {
  key: { color: '#fff0dc', intensity: 2.6, angle: 32, height: 28 },
  fill: { color: '#a9c4ff', intensity: 0.55, angle: -45, height: 2 },
  rim: { color: '#bfd4ff', intensity: 2.4, angle: -145, height: 22 },
  kicker: { color: '#ffd2a8', intensity: 1.4, angle: 137, height: 12 },
  room: 1,
  exposure: 1,
  softness: 1,
  background: '#36425c',
};
const LAMP_DISTANCE = 3.45;
const lampWay = (lamp: Lamp, into: THREE.Vector3) => {
  const a = THREE.MathUtils.degToRad(lamp.angle);
  const h = THREE.MathUtils.degToRad(lamp.height);
  return into.set(Math.sin(a) * Math.cos(h), Math.sin(h), Math.cos(a) * Math.cos(h));
};
const srgb = (hex: string): [number, number, number] => {
  const n = /^#[0-9a-f]{6}$/i.test(hex) ? parseInt(hex.slice(1), 16) : 0x36425c;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
/** The lighting asked for, and the lighting as it is this frame on its way there. */
let lightWant: Lighting = STUDIO;
let lightRate = 2.5;
let lightAt = 0;
const lightNow = {
  lamps: LAMPS.map((k) => ({ lamp: new THREE.DirectionalLight(STUDIO[k].color, STUDIO[k].intensity), color: new THREE.Color(STUDIO[k].color), intensity: STUDIO[k].intensity, way: lampWay(STUDIO[k], new THREE.Vector3()) })),
  room: STUDIO.room,
  exposure: STUDIO.exposure,
  softness: STUDIO.softness,
  background: srgb(STUDIO.background),
  shown: '',
};
const lightColour = new THREE.Color();
const lightWay = new THREE.Vector3();
/** Where the key stands from the character's feet; it travels with the character. */
const KEY_OFFSET = new THREE.Vector3();
/** Changes the lighting, fading to it over `seconds` as when a scene's lights are brought down. */
function setLighting(to: Lighting, seconds: number): void {
  lightWant = to;
  lightRate = 3 / Math.max(0.05, seconds);
}
/** Turns the studio's own lighting up or down: 1 is the portrait light, 0 leaves only a scene's lamps. */
let studioLevel = 1;
function setStudio(level: number): void {
  studioLevel = level;
  applyLighting();
}
/** Sets every light from the lighting in use, the studio level and the lighting settings, which the tune tool changes live. */
function applyLighting(): void {
  const now = performance.now() / 1000;
  const k = lightAt ? 1 - Math.exp(-Math.min(0.1, now - lightAt) * lightRate) : 1;
  lightAt = now;
  const n = lightNow;
  n.lamps.forEach((l, i) => {
    const want = lightWant[LAMPS[i]];
    l.color.lerp(lightColour.set(want.color), k);
    l.intensity += (want.intensity - l.intensity) * k;
    l.way.lerp(lampWay(want, lightWay), k).normalize();
    l.lamp.color.copy(l.color);
    l.lamp.intensity = l.intensity * studioLevel * (i === 0 ? T.key_light : i === 1 ? T.fill_light : T.rim_light);
    l.lamp.position.copy(l.way).multiplyScalar(LAMP_DISTANCE).add(AIM);
    if (i === 0) KEY_OFFSET.copy(l.lamp.position);
  });
  n.room += (lightWant.room - n.room) * k;
  n.exposure += (lightWant.exposure - n.exposure) * k;
  n.softness += (lightWant.softness - n.softness) * k;
  // The room gives soft, even bounce; the lamps give the shape.
  scene.environmentIntensity = 0.45 * n.room * studioLevel * T.room_light;
  renderer.toneMappingExposure = EXPOSURE * n.exposure * T.exposure;
  n.lamps[0].lamp.shadow.radius = 4 * n.softness;
  // The colour behind the character: brightest in the middle, falling away to the edges.
  const want = srgb(lightWant.background);
  n.background = n.background.map((v, i) => v + (want[i] - v) * k) as [number, number, number];
  const tone = (f: number) => `rgb(${n.background.map((v) => Math.round(v * f)).join(' ')})`;
  const ground = `radial-gradient(ellipse at 50% 38%, ${tone(1)} 0%, ${tone(0.57)} 55%, ${tone(0.31)} 100%)`;
  if (ground !== n.shown) document.documentElement.style.setProperty('--ground', (n.shown = ground));
}
for (const l of lightNow.lamps) {
  l.lamp.target.position.copy(AIM);
  scene.add(l.lamp, l.lamp.target);
}
const key = lightNow.lamps[0].lamp;
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.left = key.shadow.camera.bottom = -1.6;
key.shadow.camera.right = key.shadow.camera.top = 1.6;
key.shadow.camera.near = 0.5;
key.shadow.camera.far = 8;
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.02;
key.shadow.radius = 4;
// A floor that shows only the shadows cast on it, so feet look planted in a wide shot.
const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ opacity: 0.32 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const EXPOSURE = renderer.toneMappingExposure;
applyLighting();

// A spotlight that travels: a narrow beam on the face whose lamp moves round the character, so the light rakes across
// the face from one side to the other, like headlights passing a window. For a moment in a scene, not for leaving on.
interface Sweep {
  from: number;
  to: number;
  height: number;
  seconds: number;
  color: string;
  intensity: number;
  width: number;
  /** Stay on at the end, where it stopped, until another sweep or `off`. */
  stay: boolean;
}
const spot = new THREE.SpotLight(0xffffff, 0, 0, 0.2, 0.7, 2);
spot.castShadow = true;
spot.shadow.mapSize.set(1024, 1024);
spot.shadow.bias = -0.0004;
spot.shadow.normalBias = 0.02;
spot.visible = false;
scene.add(spot, spot.target);
let sweep: (Sweep & { began: number; ending: number }) | undefined;
const SPOT_DISTANCE = 3;
/** How far to either side of the face a passing beam starts and ends, in metres. */
const SWEEP_REACH = 0.3;
function startSweep(to: Sweep | undefined): void {
  const now = performance.now() / 1000;
  // Turned off, a light that stayed on fades out instead of vanishing.
  if (!to) return void (sweep && (sweep.ending = sweep.ending || now));
  sweep = { ...to, began: now, ending: 0 };
  spot.color.set(to.color);
  spot.angle = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(to.width, 2, 80) / 2);
  spot.visible = true;
}
const spotWay = new THREE.Vector3();
/** Moves the travelling spotlight. `head` is where the face is and `facing` the way the character is turned. */
function updateSweep(head: THREE.Vector3, facing: number): void {
  if (!sweep) return;
  const now = performance.now() / 1000;
  const t = Math.min(1, (now - sweep.began) / Math.max(0.05, sweep.seconds));
  // Sets off and arrives gently.
  const u = t * t * t * (t * (t * 6 - 15) + 10);
  const a = facing + THREE.MathUtils.degToRad(sweep.from + (sweep.to - sweep.from) * u);
  const h = THREE.MathUtils.degToRad(sweep.height);
  spotWay.set(Math.sin(a) * Math.cos(h), Math.sin(h), Math.cos(a) * Math.cos(h));
  // The beam itself crosses the face: it starts beside the head on the side the lamp starts, and ends beside it on the
  // other, so the face is dark, then lit from one edge, then wholly, then dark again. A lamp that stays put stays on the face.
  const across = Math.sign(sweep.from - sweep.to) * (1 - 2 * u) * SWEEP_REACH;
  spot.target.position.set(head.x + Math.cos(facing) * across, head.y, head.z - Math.sin(facing) * across);
  spot.position.copy(spot.target.position).addScaledVector(spotWay, SPOT_DISTANCE);
  // It comes up as it sets off and, unless it stays, dies away as it arrives.
  const edge = Math.min(1.5, sweep.seconds * 0.2);
  let level = Math.min(1, (now - sweep.began) / edge);
  if (!sweep.stay) level = Math.min(level, (sweep.began + sweep.seconds - now) / edge);
  if (sweep.ending) level = Math.min(level, 1 - (now - sweep.ending) / 0.8);
  // A spotlight's strength falls away with distance; this keeps `intensity` on the same scale as the other lamps'.
  spot.intensity = Math.max(0, level) * sweep.intensity * SPOT_DISTANCE * SPOT_DISTANCE;
  if (level <= 0 && now > sweep.began + edge) {
    sweep = undefined;
    spot.visible = false;
  }
}

const camera = new THREE.PerspectiveCamera(28, 1, 0.01, 1000);

const speaker = new Speaker();
const face = new Face();
let avatar: Avatar | undefined;
let walker: Locomotion | undefined;
const poseWeights = { always: 1, standing: 1, walking: 0, seated: 0 };
let posture: Posture | undefined;
/** Metres per second at full stride, read off the walk clip. */
let walkSpeed = 1;

// Camera: a close-up for talking, pulling back to a full-body shot that keeps
// both the character and the destination in view while walking.
/** The close-up as an offset from the character's feet, and its size. */
const closeOffset = new THREE.Vector3(0, 1.3, 0);
/** The same close-up measured from the head, so it follows the character down into a seat. */
const headOffset = new THREE.Vector3();
const headNow = new THREE.Vector3();
let closeRadius = 0.45;
const view = { center: new THREE.Vector3(0, 1.3, 0), radius: 0.45, yaw: 0, pitch: 0 };
const wanted = { center: new THREE.Vector3(), radius: 0, yaw: 0, pitch: 0 };
/**
 * A shot the agent has composed: what to look at, how tightly, and from where. While one is on it
 * holds, following its subject, until another shot is asked for; close and wide are the two that
 * move by themselves.
 */
interface Composed {
  /** "me", "room", another character's id, an object's name, or "spot" (then `at` says where). */
  on: string;
  /** The spot in the room the shot looks at, when `on` is "spot". */
  at?: THREE.Vector3;
  /** Where the camera stands in the room. With it the camera keeps its place and turns to its subject. */
  from?: THREE.Vector3;
  framing: 'face' | 'close' | 'waist' | 'full';
  /** Radians round the subject from its front, and above level. */
  angle: number;
  tilt: number;
  zoom: number;
  raise: number;
}
let composed: Composed | undefined;
/** Until when a composed shot's subject is waited for, on the render clock; 0 once it has been seen. */
let composedBy = 0;
/** How long the move to the shot now asked for should take, in seconds; 0 leaves it to the usual pace. */
let moveSeconds = 0;
/** A move with a time asked for: when it set off, and the view it set off from. It runs the whole time, starting and stopping gently. */
let moveBegan = 0;
/** How a timed move or a path gathers and loses speed. */
type Ease = 'in-out' | 'in' | 'out' | 'linear';
let moveEase: Ease = 'in-out';
/** How far along a move is, 0 to 1, for the share of its time that has passed. */
function eased(t: number, ease: Ease): number {
  if (ease === 'linear') return t;
  if (ease === 'in') return t * t;
  if (ease === 'out') return 1 - (1 - t) * (1 - t);
  return t * t * t * (t * (t * 6 - 15) + 10);
}
const readEase = (v: unknown): Ease => (['in-out', 'in', 'out', 'linear'] as const).find((e) => e === v) ?? 'in-out';
const moveFrom = { center: new THREE.Vector3(), radius: 0, yaw: 0, pitch: 0 };
const subjectAt = new THREE.Vector3();

/** Where a composed shot looks and how much it takes in, or false when its subject is not there. */
function aimComposed(c: Composed): boolean {
  let facing = 0;
  const who = c.on === 'me' ? avatar : company.get(c.on)?.avatar;
  if (who) {
    const h = who.height;
    const head = who.headPosition(subjectAt);
    facing = who.root.rotation.y;
    if (c.framing === 'face') {
      wanted.center.copy(head).y += 0.055 * h;
      wanted.radius = 0.1 * h;
    } else if (c.framing === 'waist') {
      wanted.center.copy(head).y -= 0.13 * h;
      wanted.radius = 0.3 * h;
    } else if (c.framing === 'full') {
      // Seated or standing: from the floor to the top of the head.
      const top = head.y + 0.13 * h;
      wanted.center.set((head.x + who.root.position.x) / 2, top / 2, (head.z + who.root.position.z) / 2);
      wanted.radius = Math.max(top * 0.6, 0.35 * h);
    } else if (who === avatar) {
      wanted.center.copy(head).add(headOffset);
      wanted.radius = closeRadius;
    } else {
      wanted.center.copy(head).y -= 0.035 * h;
      wanted.radius = 0.17 * h;
    }
  } else if (c.on === 'spot' && c.at) {
    wanted.center.copy(c.at);
    wanted.radius = 0.6;
  } else if (c.on !== 'room') {
    const thing = stage.objectView(c.on);
    if (!thing) return false;
    wanted.center.copy(thing.center);
    wanted.radius = thing.radius * 1.05;
    facing = thing.turn;
  }
  // "room" keeps the wide framing already worked out, seen from another side.
  wanted.center.y += c.raise;
  if (c.from) {
    // A camera with a place of its own: the direction and the width of the picture are whatever that place gives.
    orbitOf(c.from, wanted.center, wanted);
    return true;
  }
  wanted.radius /= c.zoom;
  wanted.yaw = facing + c.angle;
  wanted.pitch = c.tilt;
  return true;
}

type Orbit = { center: THREE.Vector3; radius: number; yaw: number; pitch: number };
/** Where the camera is for a view: out from the middle of the picture, far enough to take `radius` in. */
function eyeOf(v: Orbit, out: THREE.Vector3): THREE.Vector3 {
  const dist = distanceFor(v.radius);
  const level = Math.cos(v.pitch) * dist;
  return out.set(v.center.x + Math.sin(v.yaw) * level, v.center.y + Math.sin(v.pitch) * dist, v.center.z + Math.cos(v.yaw) * level);
}
/** The view that puts the camera at `eye` looking at `center`: the other way round from eyeOf. */
function orbitOf(eye: THREE.Vector3, center: THREE.Vector3, out: Orbit): void {
  const dx = eye.x - center.x;
  const dy = eye.y - center.y;
  const dz = eye.z - center.z;
  const dist = Math.max(0.05, Math.hypot(dx, dy, dz));
  if (out.center !== center) out.center.copy(center);
  out.radius = dist / distanceFor(1);
  out.yaw = Math.hypot(dx, dz) > 1e-4 ? Math.atan2(dx, dz) : out.yaw;
  out.pitch = Math.asin(THREE.MathUtils.clamp(dy / dist, -1, 1));
}

/**
 * A camera path: one continuous move through several shots. The view the move set off from is the stop before the
 * first. Each stop is aimed afresh every frame, so a stop on a character that is walking goes with it.
 */
interface Path {
  stops: Composed[];
  /** Seconds from the stop before to each stop. */
  seconds: number[];
  total: number;
  began: number;
  hold: boolean;
  ease: Ease;
  from: Orbit;
  /** Whether the view it set off from was a shot placed in the room. */
  fromPlaced: boolean;
}
let path: Path | undefined;
const pathViews: Orbit[] = [];
const pathEyes: THREE.Vector3[] = [];
const pathEye = new THREE.Vector3();
const pathCenter = new THREE.Vector3();
/** A smooth curve through b and c, led in from a and out toward d. */
function through4(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, u: number, out: THREE.Vector3): THREE.Vector3 {
  const u2 = u * u;
  const u3 = u2 * u;
  const f = (p0: number, p1: number, p2: number, p3: number) => 0.5 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (3 * p1 - p0 - 3 * p2 + p3) * u3);
  return out.set(f(a.x, b.x, c.x, d.x), f(a.y, b.y, c.y, d.y), f(a.z, b.z, c.z, d.z));
}
/** Moves `view` along the path. False when the path is over, or one of its subjects has gone. */
function followPath(p: Path): boolean {
  const n = p.stops.length;
  // Stop 0 is where the move set off from; the path's own stops follow it.
  while (pathViews.length < n + 1) {
    pathViews.push({ center: new THREE.Vector3(), radius: 1, yaw: 0, pitch: 0 });
    pathEyes.push(new THREE.Vector3());
  }
  const first = pathViews[0];
  first.center.copy(p.from.center);
  first.radius = p.from.radius;
  first.yaw = p.from.yaw;
  first.pitch = p.from.pitch;
  for (let i = 0; i < n; i++) {
    if (!aimComposed(p.stops[i])) return false;
    const v = pathViews[i + 1];
    v.center.copy(wanted.center);
    v.radius = wanted.radius;
    v.yaw = wanted.yaw;
    v.pitch = wanted.pitch;
  }
  for (let i = 0; i <= n; i++) eyeOf(pathViews[i], pathEyes[i]);
  // The whole move eases away at the start and in at the end (or as its ease says), and passes through the stops between without slowing.
  const t = THREE.MathUtils.clamp((performance.now() / 1000 - p.began) / p.total, 0, 1);
  let at = eased(t, p.ease) * p.total;
  let i = 0;
  while (i < n - 1 && at > p.seconds[i]) at -= p.seconds[i++];
  const u = p.seconds[i] > 0 ? Math.min(1, at / p.seconds[i]) : 1;
  const a = pathViews[i];
  const b = pathViews[i + 1];
  // Between two shots round a subject the camera swings round it. Where either has a place in the room it travels there.
  const placed = (i > 0 ? p.stops[i - 1].from !== undefined : p.fromPlaced) || p.stops[i].from !== undefined;
  if (placed) {
    const before = pathEyes[Math.max(0, i - 1)];
    const after = pathEyes[Math.min(n, i + 2)];
    through4(before, pathEyes[i], pathEyes[i + 1], after, u, pathEye);
    const s = u * u * (3 - 2 * u);
    pathCenter.copy(a.center).lerp(b.center, s);
    orbitOf(pathEye, pathCenter, view);
  } else {
    view.center.copy(a.center).lerp(b.center, u);
    view.radius = a.radius * (b.radius / a.radius) ** u;
    view.yaw = a.yaw + Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw)) * u;
    view.pitch = a.pitch + (b.pitch - a.pitch) * u;
  }
  return t < 1;
}
/** The shot the agent asked for: close on the character, or wide on the whole scene. */
let shot: 'close' | 'wide' = 'close';
/** A wide shot is also held until this time (seconds on the render clock) after something is placed in the room. */
let wideUntil = 0;
/** True while this copy is in a room with other people's Familiars. */
let inRoom = false;
/** The last place the room was told this character went. */
let atSent = '';
let now = 0;
/** How long after stopping before the camera moves back in, in seconds. */
const SETTLE = 0.35;

function distanceFor(radius: number): number {
  const vFov = THREE.MathUtils.degToRad(camera.fov);
  // Fit the sphere in whichever of height or width is tighter.
  const fit = Math.min(vFov, 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect));
  return (radius / Math.sin(fit / 2)) * 1.05;
}

function updateCamera(dt: number, snap = false): void {
  if (!avatar) return;
  const pos = avatar.root.position;
  const walking = walker !== undefined && (walker.moving || walker.settledFor < SETTLE || posture?.transitioning === true);
  wanted.yaw = wanted.pitch = 0;
  const roomShot = composed?.on === 'room';
  if (walker && (roomShot || (!composed && (walking || shot === 'wide' || now < wideUntil)))) {
    // Everything that should be in frame: the character, where it is going, and what stands in the room.
    const h = avatar.height;
    // In a scene the walk may be long: the camera goes with the character, looking a little ahead.
    const AHEAD = 2.5;
    const tx = scenery ? THREE.MathUtils.clamp(walker.target.x, pos.x - AHEAD, pos.x + AHEAD) : walker.target.x;
    const tz = scenery ? THREE.MathUtils.clamp(walker.target.z, pos.z - AHEAD, pos.z + AHEAD) : walker.target.z;
    let minX = Math.min(pos.x, tx);
    let maxX = Math.max(pos.x, tx);
    let minZ = Math.min(pos.z, tz);
    let maxZ = Math.max(pos.z, tz);
    let top = h;
    const whole = roomShot || !(walking && shot !== 'wide' && now >= wideUntil);
    const around = { minX: pos.x, maxX: pos.x, minZ: pos.z, maxZ: pos.z, top: h };
    // A scene is too big to take in whole: the wide shot there is the character and who is near.
    const room = whole ? (scenery ? around : (stage.floorExtent() ?? (company.present.length ? around : undefined))) : undefined;
    for (const other of room ? company.present : []) {
      if (scenery && other.avatar.root.position.distanceTo(pos) > 6) continue;
      for (const at of [other.avatar.root.position, other.walker.target]) {
        // Off the side, waiting to walk in, is not part of the picture.
        const x = scenery ? at.x : THREE.MathUtils.clamp(at.x, -3, 3);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minZ = Math.min(minZ, at.z);
        maxZ = Math.max(maxZ, at.z);
      }
      top = Math.max(top, other.avatar.height);
    }
    if (room) {
      minX = Math.min(minX, room.minX);
      maxX = Math.max(maxX, room.maxX);
      minZ = Math.min(minZ, room.minZ);
      maxZ = Math.max(maxZ, room.maxZ);
      top = Math.max(top, room.top);
    }
    wanted.center.set((minX + maxX) / 2, top * 0.52, (minZ + maxZ) / 2);
    wanted.radius = Math.max(top * 0.62, Math.hypot(maxX - minX, maxZ - minZ) / 2 + h * 0.45);
    if (scenery) {
      // From above head height, to see over what is near and down into the room.
      wanted.pitch = 0.5;
      if (shot === 'wide' && !walking) wanted.radius = Math.max(wanted.radius, h * 1.5);
    }
  } else {
    wanted.center.copy(avatar.headPosition(headNow)).add(headOffset);
    wanted.radius = closeRadius;
  }
  // A subject that has gone (a helper sent away, an object removed) gives the camera back.
  // One still on its way in (the scene put back on a page that has just opened) is waited for.
  if (composed) {
    if (aimComposed(composed)) composedBy = 0;
    else if (composedBy && now < composedBy) wanted.yaw = wanted.pitch = 0;
    else composed = undefined;
  }
  if (path && !snap) {
    if (!followPath(path)) {
      // Over: the last stop holds as any composed shot does, or the camera goes back to the close shot.
      composed = path.hold && aimComposed(path.stops[path.stops.length - 1]) ? path.stops[path.stops.length - 1] : undefined;
      if (!composed) shot = 'close';
      composedBy = 0;
      moveSeconds = 0;
      path = undefined;
    }
  } else {
    path = undefined;
    chaseView(dt, snap);
  }
  const dist = distanceFor(view.radius);
  const level = Math.cos(view.pitch) * dist;
  camera.position.set(view.center.x + Math.sin(view.yaw) * level, Math.max(0.05, view.center.y + Math.sin(view.pitch) * dist), view.center.z + Math.cos(view.yaw) * level);
  camera.near = dist / 100;
  camera.far = dist * 100;
  camera.lookAt(view.center);
  camera.updateProjectionMatrix();
  // Walls between the camera and who it is looking at step out of the way.
  scenery?.update(performance.now() / 1000);
  // The view is kept clear of walls up to what the shot is on; the speaking character too, unless the shot is of something else.
  const others = path !== undefined || (composed !== undefined && composed.on !== 'me');
  scenery?.reveal(camera.position, others ? [view.center] : [avatar.headPosition(revealAt), view.center], now);
}

/** Moves `view` toward the shot asked for: at the usual pace, or over the time a move was given. */
function chaseView(dt: number, snap: boolean): void {
  // Pull back briskly so the first step is seen; move in more gently. A move with a time asked
  // for is all but there when the time is up.
  const rate = moveSeconds > 0 ? 3.5 / moveSeconds : wanted.radius > view.radius ? T.camera_pull_back_rate : T.camera_push_in_rate;
  const k = snap ? 1 : 1 - Math.exp(-dt * rate);
  const through = moveSeconds > 0.1 && !snap ? (performance.now() / 1000 - moveBegan) / moveSeconds : 1;
  if (through < 1) {
    // A timed move is a camera move in a film: it takes the whole time, easing away from where it was and easing in
    // to where it is going. Chasing the new shot instead covers most of the way in the first moments and reads as a cut.
    const u = eased(through, moveEase);
    view.center.copy(moveFrom.center).lerp(wanted.center, u);
    // The size of the picture changes by the same proportion each moment, which is what a steady move in looks like.
    view.radius = moveFrom.radius * (wanted.radius / moveFrom.radius) ** u;
    view.yaw = moveFrom.yaw + Math.atan2(Math.sin(wanted.yaw - moveFrom.yaw), Math.cos(wanted.yaw - moveFrom.yaw)) * u;
    view.pitch = moveFrom.pitch + (wanted.pitch - moveFrom.pitch) * u;
  } else {
    view.center.lerp(wanted.center, k);
    view.radius += (wanted.radius - view.radius) * k;
    // Round the short way.
    view.yaw += Math.atan2(Math.sin(wanted.yaw - view.yaw), Math.cos(wanted.yaw - view.yaw)) * k;
    view.pitch += (wanted.pitch - view.pitch) * k;
  }
}
const revealAt = new THREE.Vector3();

/** A composed shot as the server sends it. */
function readComposed(c: Record<string, unknown>): Composed {
  const rad = THREE.MathUtils.degToRad;
  const str = (v: unknown, fallback: string) => (typeof v === 'string' ? v : fallback);
  const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const spot = (v: unknown): THREE.Vector3 | undefined => {
    const s = v as Record<string, unknown> | undefined;
    return s && typeof s === 'object' ? new THREE.Vector3(num(s.x, 0), Math.max(0, num(s.height, 1.3)), num(s.z, 0)) : undefined;
  };
  return {
    on: str(c.on, 'me'),
    at: spot(c.at),
    from: spot(c.from),
    framing: (['face', 'close', 'waist', 'full'] as const).find((f) => f === c.framing) ?? 'close',
    angle: rad(THREE.MathUtils.clamp(num(c.angle, 0), -180, 180)),
    tilt: rad(THREE.MathUtils.clamp(num(c.tilt, 0), -60, 80)),
    zoom: THREE.MathUtils.clamp(num(c.zoom, 1), 0.2, 8),
    raise: THREE.MathUtils.clamp(num(c.raise, 0), -2, 2),
  };
}

/** Tells the stage where the home close-up is, so places beside the character can be laid out in it. */
function setHome(): void {
  const center = closeOffset.clone();
  stage.setHome(center, center.clone().add(new THREE.Vector3(0, 0, distanceFor(closeRadius))), camera.aspect);
}

const WALK_PLACES: Record<string, [number, number]> = { center: [0, 0], left: [-1.4, 0], right: [1.4, 0], back: [0, -1.8] };

/** The place the characters are in, when one has been loaded: rooms and walls to find a way through. */
/** Objects asked to go while someone was still getting up from them. */
const removals: string[] = [];
let scenery: Scenery | undefined;
let sceneryUrl = '';
/** Counts scene loads, so that one overtaken by a later one is dropped. */
let sceneLoads = 0;

/**
 * Somewhere in the scene, by the name it was given there or as "x, z" in metres. The room's own
 * names (center, left, right, back) are measured from the scene's start.
 */
function sceneSpot(place: string): Spot | undefined {
  if (!scenery) return undefined;
  const name = place.trim().toLowerCase().replace(/_/g, ' ');
  const named = scenery.places.get(name);
  if (named) return named;
  const at = /^(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)$/.exec(name);
  if (at) return { x: Number(at[1]), z: Number(at[2]), turn: 0 };
  const room = WALK_PLACES[name];
  const start = scenery.places.get('start') ?? { x: 0, z: 0, turn: 0 };
  return room ? { x: start.x + room[0], z: start.z + room[1], turn: 0 } : undefined;
}

/** Opens a scene: loads it, puts the characters in it and tells the server what is there. */
async function openScene(url: string, light: number, studio: number): Promise<void> {
  const mine = ++sceneLoads;
  let next: Scenery;
  try {
    next = await Scenery.load(getLoader(renderer), url, light);
  } catch (err) {
    if (mine === sceneLoads) sendLink({ type: 'stage-problem', message: `The scene could not be loaded: ${err instanceof Error ? err.message : String(err)}` });
    return;
  }
  if (mine !== sceneLoads) return next.dispose();
  closeScene();
  scenery = next;
  sceneryUrl = url;
  scene.add(next.root);
  // The scene has its own floor to catch shadows, and its own light: the studio's is turned to suit.
  floor.visible = false;
  setStudio(studio);
  const route = (fx: number, fz: number, tx: number, tz: number) => next.route(fx, fz, tx, tz);
  if (walker) walker.route = route;
  company.setScene(route, next.places.get('entrance') ?? next.places.get('start'));
  const start = next.places.get('start') ?? { x: 0, z: 0, turn: 0 };
  const stand = next.nearest(start.x, start.z);
  if (stand && walker && !posture?.active) walker.place(stand[0], stand[1], start.turn);
  // It builds itself up around the character, but not until the heavy work is over: preparing a big
  // place to be drawn stops the picture for a moment, and the build-up would be over before anyone saw it.
  next.arrive(stand?.[0] ?? start.x, stand?.[1] ?? start.z);
  updateCamera(0, true);
  void renderer
    .compileAsync(scene, camera)
    .catch(() => undefined)
    .then(async () => {
      for (let i = 0; i < 4; i++) await new Promise((done) => requestAnimationFrame(done));
      next.begin(performance.now() / 1000);
    });
  sendLink({
    type: 'scene-ready',
    url,
    places: [...next.places.keys()].filter((n) => n !== 'start' && n !== 'entrance'),
    width: next.size.width,
    depth: next.size.depth,
    walkable: stand !== undefined,
  });
}

function closeScene(): void {
  if (!scenery) return;
  scenery.dispose();
  scenery = undefined;
  sceneryUrl = '';
  floor.visible = true;
  setStudio(1);
  if (walker) {
    walker.route = undefined;
    if (!posture?.active) walker.place(0, 0);
  }
  company.setScene(undefined, undefined);
}

function walkTo(place: string): void {
  // Seated: get up first, then go.
  if (posture?.active) posture.stand(() => walkNow(place));
  else walkNow(place);
}

function sitOn(name: string): void {
  const seat = stage.objectOnFloor(name);
  if (!posture?.canSit) sendLink({ type: 'stage-problem', message: 'This character has no sitting animation loaded.' });
  else if (!seat) sendLink({ type: 'stage-problem', message: `There is no object called "${name}" standing on the floor to sit on.` });
  else if (posture.active) posture.stand(() => posture?.sit(seat.x, seat.z, seat.turn));
  else posture.sit(seat.x, seat.z, seat.turn);
}

function walkNow(place: string): void {
  if (!walker || !avatar) return;
  const inScene = sceneSpot(place);
  if (inScene) {
    walker.walkTo(inScene.x, inScene.z, inScene.turn);
    return;
  }
  const spot = WALK_PLACES[place];
  if (spot) {
    walker.walkTo(spot[0], spot[1]);
    return;
  }
  const object = stage.objectPosition(place);
  if (!object) {
    sendLink({ type: 'stage-problem', message: `There is no place or object called "${place}" to walk to.` });
    return;
  }
  // Stop beside the object, on whichever side is nearer.
  const side = avatar.root.position.x <= object.x ? -1 : 1;
  walker.walkTo(object.x + side * 0.55, scenery ? object.z : Math.min(0, object.z));
}

/** A place by name, or beside an object, as a spot on the floor for someone coming from `fromX`. */
function spotFor(place: string, fromX: number): [number, number] | undefined {
  const inScene = sceneSpot(place);
  if (inScene) return [inScene.x, inScene.z];
  const spot = WALK_PLACES[place];
  if (spot) return spot;
  const object = stage.objectPosition(place);
  if (!object) return undefined;
  const side = fromX <= object.x ? -1 : 1;
  return [object.x + side * 0.55, scenery ? object.z : Math.min(0, object.z)];
}

/** Brings another character into the room, or gives one already there something else to do. */
async function directCompanion(msg: Record<string, unknown>): Promise<void> {
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const problem = (message: string) => sendLink({ type: 'stage-problem', message });
  // A scene replayed to a page that has just opened arrives before the page knows its characters,
  // and a seat shown a moment ago may still be loading: give both a little time.
  const soon = async (ready: () => boolean) => {
    for (let i = 0; i < 40 && !ready(); i++) await new Promise((r) => setTimeout(r, 250));
  };
  await soon(() => available.length > 0);
  const character = available.find((c) => c.id === str(msg.id));
  if (!character) return problem(`There is no character called "${str(msg.id)}" in this copy of the app.`);
  const at = str(msg.at);
  const seatName = str(msg.sit);
  if (seatName) await soon(() => stage.objectOnFloor(seatName) !== undefined);
  const seat = seatName ? stage.objectOnFloor(seatName) : undefined;
  if (seatName && !seat) return problem(`There is no object called "${seatName}" standing on the floor to sit on.`);
  // In from the side nearer to where it is going.
  const goingX = seat?.x ?? spotFor(at || 'right', 0)?.[0] ?? 1.4;
  let one;
  try {
    one = await company.bring(character, goingX < 0 ? -1 : 1);
  } catch (err) {
    return problem(`Could not load ${character.name}: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!one) return;
  for (const look of Array.isArray(msg.looks) ? msg.looks.map(String) : []) {
    if (!one.avatar.looks.choose(look)) problem(`${character.name} has no look called "${look}". It has: ${one.avatar.looks.names.join('; ') || 'only the one'}.`);
  }
  if (msg.activity === 'idle' || msg.activity === 'typing') one.activity = msg.activity as Activity;
  const fresh = Math.abs(one.avatar.root.position.x) > 3.5;
  if (seat) {
    if (!one.sit(seat)) problem(`${character.name} has no sitting animation loaded.`);
  } else if (at || fresh) {
    const spot = spotFor(at || 'right', one.avatar.root.position.x);
    if (!spot) return problem(`There is no place or object called "${at}" to walk to.`);
    one.walkTo(spot[0], spot[1]);
  }
  // Show the room while it finds its place.
  wideUntil = now + 7;
}

// Objects, effects, sounds and backdrop the agent brings in.
const stage = new Stage(scene, camera, () => getLoader(renderer), $('#backdrop'), {
  onObject: (place) => {
    if (place !== 'front' && shot === 'close') face.lookToward(place.endsWith('left') ? 'left' : 'right');
  },
  onProblem: (message) => {
    setStatus(message, true);
    sendLink({ type: 'stage-problem', message });
  },
});

function handleStage(msg: Record<string, unknown>): void {
  const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);
  const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const url = str(msg.url);
  // Only files this app's own server hands out.
  const ours = url.startsWith('/asset/');
  if (msg.op === 'agent') {
    agentHere = msg.present === true;
    ghost?.setAlive(agentHere);
    howBtn.hidden = agentHere;
    if (started) setStatus(agentHere ? '' : WAITING);
    return;
  }
  if (msg.op === 'object' && ours && str(msg.name)) {
    const place = PLACES.find((p) => p === msg.place) ?? 'right';
    const f = msg.floor as Record<string, unknown> | undefined;
    const floor = f && typeof f === 'object' ? { x: num(f.x, 0), z: num(f.z, 0), turn: num(f.turn, 0), scale: num(f.scale, 1), on: str(f.on) || undefined } : undefined;
    void stage.showObject({ name: str(msg.name), url, place: place as Place, size: num(msg.size, 0.36), spin: msg.spin === true, floor });
    // Show the room for a moment, so the new arrival is seen in place.
    if (floor) wideUntil = now + 4.5;
  } else if (msg.op === 'camera') {
    moveSeconds = num(msg.seconds, 0);
    moveBegan = performance.now() / 1000;
    moveFrom.center.copy(view.center);
    moveFrom.radius = view.radius;
    moveFrom.yaw = view.yaw;
    moveFrom.pitch = view.pitch;
    wideUntil = 0;
    path = undefined;
    moveEase = readEase(msg.ease);
    const c = msg.compose as Record<string, unknown> | undefined;
    const p = msg.path as { stops?: unknown; hold?: unknown } | undefined;
    const stops = p && Array.isArray(p.stops) ? (p.stops as Record<string, unknown>[]).filter((s) => s && typeof s === 'object') : [];
    if (stops.length >= 2) {
      const seconds = stops.map((s) => THREE.MathUtils.clamp(num(s.seconds, 0), 0, 120));
      const total = seconds.reduce((a, b) => a + b, 0);
      if (total > 0.05) {
        path = {
          stops: stops.map(readComposed),
          seconds,
          total,
          began: moveBegan,
          hold: p!.hold !== false,
          ease: readEase((p as { ease?: unknown }).ease),
          from: { center: view.center.clone(), radius: view.radius, yaw: view.yaw, pitch: view.pitch },
          fromPlaced: composed?.from !== undefined,
        };
        // A first stop with no time is a cut: the move sets off from it.
        if (seconds[0] === 0) {
          const start = path.stops.shift()!;
          path.seconds.shift();
          if (aimComposed(start)) path.from = { center: wanted.center.clone(), radius: wanted.radius, yaw: wanted.yaw, pitch: wanted.pitch };
          path.fromPlaced = start.from !== undefined;
        }
        composed = undefined;
        moveSeconds = 0;
      }
    } else if (c && typeof c === 'object') {
      composed = readComposed(c);
      // Its subject may still be loading: the server has checked that it is meant to be there.
      composedBy = now + 20;
    } else {
      composed = undefined;
      shot = msg.shot === 'wide' ? 'wide' : 'close';
    }
  } else if (msg.op === 'ears') {
    ears.setProvider?.(str(msg.provider));
  } else if (msg.op === 'character') {
    if (!chooseCharacter(str(msg.id))) sendLink({ type: 'stage-problem', message: `There is no character called "${str(msg.id)}" in this copy of the app.` });
  } else if (msg.op === 'look') {
    for (const name of Array.isArray(msg.looks) ? msg.looks.map(String) : []) {
      if (!chooseLook(name)) sendLink({ type: 'stage-problem', message: `This character has no look called "${name}".` });
    }
  } else if (msg.op === 'voice') {
    speaker.setVoice(str(msg.provider), str(msg.voice) || undefined);
  } else if (msg.op === 'tune') {
    // One value, or every saved one at once when the page connects. null puts a default back.
    const values = (msg.values && typeof msg.values === 'object' ? msg.values : { [str(msg.key)]: msg.value }) as Record<string, unknown>;
    // A full set, for the character now on screen: nothing of the last character's carries over.
    if (msg.reset === true) resetTuning();
    for (const [key, value] of Object.entries(values)) applyTune(key, typeof value === 'number' && Number.isFinite(value) ? value : null);
  } else if (msg.op === 'room') {
    inRoom = msg.open === true;
    const others = Array.isArray(msg.others) ? msg.others.map(String) : [];
    setRoom({ open: inRoom, hosting: msg.hosting === true, others, invite: str(msg.invite) }, () => sendLink({ type: 'room-leave' }), () => sendLink({ type: 'history-ask' }));
    if (!inRoom) visitors.clear();
    atSent = '';
  } else if (msg.op === 'visitor' && str(msg.id)) {
    const news: VisitorNews = {
      id: str(msg.id), name: str(msg.name, 'Guest'), character: str(msg.character),
      looks: Array.isArray(msg.looks) ? msg.looks.map(String) : [], x: num(msg.x, 0), z: num(msg.z, 0),
    };
    // On a page that has just opened, the list of characters may not have arrived yet.
    void (async () => {
      for (let i = 0; i < 40 && !available.length; i++) await new Promise((r) => setTimeout(r, 250));
      await visitors.show(news);
    })();
  } else if (msg.op === 'visitor-leave') {
    visitors.leave(str(msg.id));
  } else if (msg.op === 'visitor-say') {
    visitors.say(str(msg.id), str(msg.text));
    // Someone else is talking: show the room, so it is plain who.
    if (msg.id !== 'me' && shot === 'close' && !composed) wideUntil = now + 6;
  } else if (msg.op === 'visitor-move') {
    visitors.move(str(msg.id), num(msg.x, 0), num(msg.z, 0));
  } else if (msg.op === 'company-say') {
    visitors.helperSay(str(msg.id), str(msg.text));
    // A helper is talking: show the room, so it is plain who.
    if (shot === 'close' && !composed) wideUntil = now + 6;
  } else if (msg.op === 'company') {
    void directCompanion(msg);
  } else if (msg.op === 'company-leave') {
    if (company.dismiss(str(msg.id, 'all')).length) wideUntil = now + 5;
  } else if (msg.op === 'sit') {
    sitOn(str(msg.on));
  } else if (msg.op === 'stand') {
    posture?.stand();
  } else if (msg.op === 'walk') {
    walkTo(str(msg.place, 'center'));
  } else if (msg.op === 'scene' && ours) {
    if (url !== sceneryUrl) void openScene(url, THREE.MathUtils.clamp(num(msg.light, 1), 0, 50), THREE.MathUtils.clamp(num(msg.studio, 0.5), 0, 1));
  } else if (msg.op === 'scene-remove') {
    sceneLoads++;
    closeScene();
  } else if (msg.op === 'remove') {
    // Someone getting up to leave keeps their seat until they are on their feet.
    if (company.gettingUp) removals.push(str(msg.name, 'all'));
    else stage.removeObject(str(msg.name, 'all'));
  } else if (msg.op === 'effect') {
    const effect = EFFECTS.find((e) => e === msg.effect);
    if (effect) stage.playEffect(effect as Effect, str(msg.at, 'character'), num(msg.seconds, 2));
  } else if (msg.op === 'sound' && ours) {
    stage.playSound(str(msg.name, 'sound'), url, num(msg.volume, 0.6), msg.loop === true);
  } else if (msg.op === 'sound-stop') {
    stage.stopSound(str(msg.name, 'all'));
  } else if (msg.op === 'backdrop') {
    stage.setBackdrop(ours ? url : null);
  } else if (msg.op === 'performing') {
    // Renewed with every line; it lapses by itself if the scene never says it has ended.
    performingUntil = msg.on ? clock.elapsedTime + 40 : 0;
  } else if (msg.op === 'sweep') {
    const s = msg.sweep as Partial<Sweep> | undefined;
    startSweep(
      s && typeof s === 'object'
        ? { from: num(s.from, -70), to: num(s.to, 70), height: num(s.height, 20), seconds: num(s.seconds, 4), color: typeof s.color === 'string' && /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#fff4e0', intensity: num(s.intensity, 4), width: num(s.width, 9), stay: s.stay === true }
        : undefined,
    );
  } else if (msg.op === 'lighting') {
    const s = msg.setup as Lighting | undefined;
    const lamp = (l: Lamp | undefined) => Boolean(l) && typeof l!.color === 'string' && [l!.intensity, l!.angle, l!.height].every(Number.isFinite);
    if (s && LAMPS.every((k) => lamp(s[k])) && [s.room, s.exposure, s.softness].every(Number.isFinite) && typeof s.background === 'string') setLighting(s, num(msg.seconds, 1.2));
  }
}

function setStatus(text: string, isError = false): void {
  statusEl.textContent = text;
  statusEl.classList.toggle('error', isError);
}


function resize(): void {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  setHome();
  updateCamera(0, true);
}
window.addEventListener('resize', resize);

function showReport(name: string): void {
  if (!avatar) return;
  const r = avatar.report;
  const lines = [
    `<strong>${escapeHtml(name)}</strong>`,
    ...available.filter((c) => c.file === name && c.credit).map((c) => `<div id="credit">${escapeHtml(c.credit!)}</div>`),
    `ARKit shapes: <b class="${r.arkitMissing.length ? 'warn' : 'ok'}">${r.arkitFound.length} / ${ARKIT_SHAPES.length}</b>`,
    `Oculus visemes: ${r.oculusFound.length} / 15`,
    `Meshes with shapes: ${r.meshesWithShapes}`,
    `Head bone: ${r.hasHeadBone ? 'yes' : 'no (whole model sways)'}`,
  ];
  if (r.arkitMissing.length && r.arkitFound.length) {
    lines.push(`<details><summary>Missing ARKit (${r.arkitMissing.length})</summary>${r.arkitMissing.join(', ')}</details>`);
  }
  if (r.otherShapes.length) {
    lines.push(`<details><summary>Other shapes (${r.otherShapes.length})</summary>${r.otherShapes.map(escapeHtml).join(', ')}</details>`);
  }
  if (r.rig) {
    lines.splice(1, 0, `Rig: <b class="ok">${escapeHtml(r.rig)}</b>`);
  } else if (!r.arkitFound.length) {
    lines.push('<span class="warn">No ARKit shapes found: this model cannot lip-sync here.</span>');
  }
  reportEl.innerHTML = lines.join('<br>');
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

/** Whether an agent is on the other end. Until one is, the character is only a ghost. */
let agentHere = new URLSearchParams(location.search).has('alive');
let ghost: Ghost | undefined;

const loadingCover = $<HTMLDivElement>('#loading');
/** The load in progress, or the last one. The app does not start until the first has finished. */
let loading: Promise<void> = Promise.resolve();

/** Covers the page while a character loads, so nothing can be pressed before it is there. */
function setLoading(on: boolean): void {
  loadingCover.hidden = !on;
  // The first load hides an empty page; later ones only dim the character being replaced.
  if (!on) loadingCover.classList.add('again');
}

/** Counts loads, so one that finishes after a later one was asked for does not take its place. */
let loads = 0;

async function loadAvatar(source: string | File): Promise<void> {
  const mine = ++loads;
  const name = typeof source === 'string' ? source.split('/').pop()! : source.name;
  setStatus(`Loading ${name}…`);
  setLoading(true);
  try {
    const next = await Avatar.load(source, renderer);
    if (mine !== loads) return;
    if (avatar) scene.remove(avatar.root);
    avatar = next;
    scene.add(avatar.root);
    speaker.setRig(avatar.rig);
    face.setOverrides(avatar.rig?.expressions, avatar.rig?.opensMouth);
    const framing = avatar.framing();
    closeOffset.copy(framing.center);
    headOffset.copy(framing.center).sub(avatar.headPosition(headNow));
    closeRadius = framing.radius;
    walker = new Locomotion(avatar.root);
    walker.obstacles = () => stage.obstacles();
    if (scenery) {
      const here = scenery;
      walker.route = (fx, fz, tx, tz) => here.route(fx, fz, tx, tz);
      const start = here.places.get('start') ?? { x: 0, z: 0, turn: 0 };
      const stand = here.nearest(start.x, start.z);
      if (stand) walker.place(stand[0], stand[1], start.turn);
    }
    posture = new Posture(avatar, walker);
    // A character may bring its own clips; the rest share the ones that come with the app.
    const character = available.find((c) => name.endsWith(c.file));
    offerLooks(character?.id ?? name);
    const clips = character?.clips ?? '/animations';
    const sitting = posture.load(renderer, clips).catch((err) => console.warn('[sit]', err));
    setHome();
    updateCamera(0, true);
    // Walking needs a skeleton and a clip; a bust or an unknown rig simply stays put.
    const walk = (character?.walk ? character.walk === 'male' : /(^|[^e])male/i.test(name)) ? 'walk_male.glb' : 'walk_female.glb';
    const walking = avatar
      .loadClip('walk', `${clips}/${walk}`, renderer)
      .then((fitted) => {
        if (fitted.speed > 0.2) walkSpeed = fitted.speed;
      })
      .catch((err) => console.warn('[walk]', err));
    showReport(name);
    ghost = new Ghost(avatar.root, agentHere);
    // Ready means able to walk and sit too, not only standing there.
    await Promise.all([sitting, walking]);
    if (!started) setStatus(BEFORE_START);
    else setStatus(agentHere ? '' : WAITING);
  } catch (err) {
    console.error(err);
    setStatus(`Could not load ${name}: ${err instanceof Error ? err.message : String(err)}`, true);
  } finally {
    if (mine === loads) setLoading(false);
    // While no agent is connected, the way to connect one is a click away: whatever else the
    // status line goes on to say. The first time the app is ever run, it is shown unasked.
    howBtn.hidden = agentHere;
    if (!agentHere) openConnectOnce();
  }
}

// Looks: the colours a model can be switched between, when its file offers any (see looks.ts).
// There is nothing on screen for them: the person asks the agent, which has set_look. The choice
// is remembered for each character.
const LOOK_KEY = 'familiar.look.';
let looksFor = '';

/** Tells the agent's side what can be chosen and what is on. */
function reportLooks(): void {
  sendLink({ type: 'character-looks', looks: avatar?.looks.names ?? [], current: avatar?.looks.current ?? {} });
}

/** Puts back the looks last chosen for this character. */
function offerLooks(id: string): void {
  looksFor = id;
  const looks = avatar?.looks;
  if (looks?.groups.length) {
    let saved: Record<string, unknown> = {};
    try {
      saved = JSON.parse(localStorage.getItem(LOOK_KEY + id) ?? '{}') as Record<string, unknown>;
    } catch {
      // A damaged note of the last choice: start from how the model comes.
    }
    for (const group of looks.groups) {
      const was = saved[group.name];
      if (typeof was === 'string') looks.choose(`${group.name}: ${was}`);
    }
  }
  reportLooks();
}

/** Puts a look on by name, as the agent asks for it. Returns false when the character has no such look. */
function chooseLook(name: string): boolean {
  if (!avatar?.looks.choose(name)) return false;
  localStorage.setItem(LOOK_KEY + looksFor, JSON.stringify(avatar.looks.current));
  reportLooks();
  return true;
}

// The characters that come with the app. The choice is remembered on this computer.
const CHARACTER_KEY = 'familiar.character';
let available: Listed[] = [];

/** Switches to one of the built-in characters. Returns false for an unknown or missing one. */
const settings = new Settings($<HTMLDialogElement>('#settings'), {
  characters: () => available,
  currentCharacter: () => characterSelect.value,
  onVoice(id) {
    if (id !== characterSelect.value) return;
    const voice = settings.voiceFor(available.find((c) => c.id === id));
    speaker.setVoice(voice?.provider ?? '', voice?.voice);
  },
  sayInVoice(choice, text) {
    speaker.unlock();
    speaker.stop();
    void speaker.sample(choice.provider, choice.voice, text);
  },
  stopSpeaking: () => speaker.stop(),
  onListening: () => ears.setProvider?.(''),
});
const settingsBtn = $<HTMLButtonElement>('#open-settings');
settingsBtn.innerHTML = GEAR;
settingsBtn.addEventListener('click', () => settings.open());

function chooseCharacter(id: string, remember = true): boolean {
  const character = available.find((c) => c.id === id);
  if (!character) return false;
  characterSelect.value = character.id;
  if (remember) {
    localStorage.setItem(CHARACTER_KEY, character.id);
    settings.rememberCharacter(character.id);
  }
  sendLink({ type: 'character', character: character.id });
  // Each character has its own voice (Settings can change it); one the agent sets later with set_voice still wins.
  const voice = settings.voiceFor(character);
  speaker.setVoice(voice?.provider ?? '', voice?.voice);
  // Whatever the last character was doing does not carry over: the new one starts standing at home.
  loading = loadAvatar(character.model);
  return true;
}

async function listCharacters(): Promise<void> {
  // The server knows which characters there are: each is a folder it has found.
  const all: Listed[] = await fetch('/characters.json')
    .then((r) => (r.ok ? (r.json() as Promise<Listed[]>) : Promise.reject(new Error(String(r.status)))))
    .catch(() => [...EXTRAS]);
  // A character whose file is missing is left out of the list.
  const found = await Promise.all(
    all.map((c) =>
      hasSpecialAsset(c.model)
        .then((special) => special || fetch(c.model, { method: 'HEAD' }).then((r) => r.ok && !(r.headers.get('content-type') ?? '').includes('text/html')))
        .catch(() => false),
    ),
  );
  available = all.filter((_, i) => found[i]);
  // If the check itself failed for all of them, the question went unanswered: offer the whole list
  // and let a missing file report itself when chosen, rather than showing nothing at all.
  if (!available.length) available = all;
  characterSelect.replaceChildren(...available.map((c) => new Option(c.name, c.id)));
}
characterSelect.addEventListener('change', () => chooseCharacter(characterSelect.value));

// Drop any .glb onto the page to try it and see which shapes it has.
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropHint.classList.add('active');
});
window.addEventListener('dragleave', () => dropHint.classList.remove('active'));
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dropHint.classList.remove('active');
  const file = e.dataTransfer?.files[0];
  if (file && /\.(glb|gltf|vrm)$/i.test(file.name)) void loadAvatar(file);
  else if (file) setStatus('Drop a .glb, .gltf or .vrm file.', true);
});

// ---------------------------------------------------------------------------
// Conversation: the agent drives this page over the /avatar link.

let state: AvatarState = 'idle';
let started = false;
let link: WebSocket | undefined;

const STATE_LABEL: Record<AvatarState, string> = {
  idle: 'Idle',
  listening: 'Listening',
  thinking: 'Thinking',
  speaking: 'Speaking',
};

/** True when the agent has said it is going off to work, so the wait is known to be a long one. */
let longWork = false;
/** Until when a scripted scene is playing: the gaps between its lines are part of it, so nothing shows the character as thinking. */
let performingUntil = 0;

function setState(next: AvatarState): void {
  if (next !== 'thinking') longWork = false;
  state = next;
  stateEl.textContent = started ? STATE_LABEL[next] : 'Not started';
  stateEl.dataset.state = started ? next : 'off';
}

function caption(who: 'You' | 'Claude', text: string, partial = false): void {
  captionEl.textContent = `${who}: ${text}`;
  captionEl.classList.toggle('partial', partial);
}

function sendLink(payload: object): void {
  if (link?.readyState === WebSocket.OPEN) link.send(JSON.stringify(payload));
}

/**
 * How the window is being shown, kept so that it can be told again when the link comes back.
 * `shot` names the camera shot for the agent's status; `note` is one short line the agent is
 * given with the person's next words, for a change the person made themselves.
 */
const viewNow: { fullscreen?: boolean; shot?: string } = {};
function noteView(change: { fullscreen?: boolean; shot?: string; note?: string }): void {
  if (change.fullscreen !== undefined) viewNow.fullscreen = change.fullscreen;
  if (change.shot !== undefined) viewNow.shot = change.shot;
  sendLink({ type: 'view', ...change });
}

/** When the latest interim transcript arrived; 0 between phrases. For latency timing. */
let lastPartialAt = 0;
let lastTalkingSent = 0;

/**
 * Set while an echo test runs: the avatar speaks with the microphone left open, and
 * everything the recogniser makes of it is collected here instead of being passed on.
 */
let echoProbe: { partials: number; finals: string[] } | undefined;

async function runEchoTest(id: number, text: string): Promise<void> {
  if (!started) {
    sendLink({ type: 'echo-result', id, error: 'The person has not pressed Start on the avatar page.' });
    return;
  }
  const probe = (echoProbe = { partials: 0, finals: [] as string[] });
  ears.setEchoMuted(false);
  // Every voice counts for this test, the avatar's own most of all.
  ears.setFocus(false);
  caption('Claude', text);
  const result = await speaker.speakAndWait(text);
  // Recognition lags the sound, and an unfinished phrase is held back a little: give it time to arrive.
  await new Promise((r) => setTimeout(r, 3500));
  echoProbe = undefined;
  // The test voice must not become the one voice being followed.
  ears.setFocus(!browserEars);
  sendLink({
    type: 'echo-result',
    id,
    partials: probe.partials,
    finals: probe.finals,
    error: result.silentPreview ? `No audio was produced: ${result.error}` : undefined,
  });
}

const earsHandlers: EarsHandlers = {
  onPartial(text) {
    if (echoProbe) {
      echoProbe.partials++;
      return;
    }
    // The microphone stays open while the avatar talks, so speech picked up then is the person cutting in.
    if (speaker.playing && openMic) speaker.stop();
    // The server is told while a phrase is under way, so that a reply is not started over the person.
    if (performance.now() - lastTalkingSent > 400) {
      lastTalkingSent = performance.now();
      sendLink({ type: 'talking' });
    }
    lastPartialAt = performance.now();
    lastSpeechAt = lastPartialAt;
    caption('You', text, true);
  },
  onFinal(text) {
    if (echoProbe) {
      echoProbe.finals.push(text);
      return;
    }
    // The agent is also given the other reading of a phrase heard in two languages; the person is not shown it.
    caption('You', text.replace(/ \(otherwise heard as: .*?\)(?= |$)/g, ''));
    lastSpeechAt = performance.now();
    // quietMs: how long recognition waited after the last word before calling the phrase finished.
    const quietMs = lastPartialAt ? Math.round(performance.now() - lastPartialAt) : undefined;
    lastPartialAt = 0;
    sendLink({ type: 'heard', text, quietMs });
  },
  onError(message) {
    setStatus(message, true);
  },
  onMic(status) {
    micEl.textContent = {
      on: 'Mic on',
      paused: 'Mic paused while Claude speaks',
      muted: 'Muted: Claude cannot hear you',
      off: 'Mic off',
    }[status];
    micEl.dataset.mic = status;
    // The button carries the same news in colour: live, held while Claude talks, or muted.
    muteBtn.dataset.mic = status;
  },
  onIgnored(text) {
    setStatus(`Ignored another voice: "${text.length > 60 ? `${text.slice(0, 60)}…` : text}"`);
  },
  lipsStill: () => eyes.lipsStill(4000),
  lipsMoving: () => eyes.lipsMoving(1500),
};

// ---------------------------------------------------------------------------
// The camera: off until the person turns it on, and remembered after that.

/** A chip that shows, for a moment, what the camera just picked up: proof that a gesture registered. */
const seenEl = $('#seen');
let seenTimer = 0;
function showSeen(text: string): void {
  const { label, icon } = seenChip(text);
  seenEl.innerHTML = `${icon}<span></span>`;
  seenEl.querySelector('span')!.textContent = label;
  seenEl.classList.remove('on');
  // Restart the entrance even when one chip follows another.
  void seenEl.offsetWidth;
  seenEl.classList.add('on');
  clearTimeout(seenTimer);
  seenTimer = window.setTimeout(() => seenEl.classList.remove('on'), 2600);
}

/** When the person last said anything, so a gesture is not taken as the whole answer while they are talking. */
let lastSpeechAt = 0;

const eyes: Eyes = new Eyes({
  onEvent(text, answer) {
    showSeen(text);
    if (!answer) {
      sendLink({ type: 'seen', text });
      return;
    }
    // A gesture usually comes with words. Give the words a moment, and let the gesture
    // stand as the answer only if none came.
    const at = performance.now();
    // People nod along with their own words: it only stands alone after a few seconds of quiet,
    // with the lips still.
    setTimeout(() => sendLink({ type: 'seen', text, answer: lastSpeechAt < at - 4000 && eyes.lipsStill(2000) }), 1400);
  },
  onPoint(side) {
    face.lookToward(side);
  },
  onPalm() {
    // A raised hand stops the character mid-sentence, like speaking over it.
    if (speaker.playing) {
      speaker.stop();
      showSeen('hold on');
      sendLink({ type: 'seen', text: 'raised a hand to stop you', answer: true });
    }
  },
  onStatus(on, message) {
    cameraBtn.innerHTML = on ? ICONS.camera : ICONS.cameraOff;
    cameraBtn.title = on ? 'Turn the camera off' : 'Turn the camera on';
    cameraBtn.setAttribute('aria-label', cameraBtn.title);
    cameraBtn.setAttribute('aria-pressed', String(on));
    selfView.hidden = !on;
    selfView.srcObject = on ? (eyes.preview ?? null) : null;
    if (on) void selfView.play().catch(() => {});
    if (message) setStatus(message, true);
    sendLink({ type: 'camera', on });
  },
});

function setCamera(on: boolean): void {
  localStorage.setItem('familiar.camera', on ? 'on' : 'off');
  if (on) void eyes.start();
  else eyes.stop();
}
cameraBtn.addEventListener('click', () => setCamera(!eyes.on));

/** Whether the person is in front of the camera, sent when it changes. */
let presentSent: boolean | undefined;

/**
 * Whether the microphone stays open while the avatar talks, which lets the person interrupt.
 * It relies on the browser cancelling the echo of the computer's own speakers; the echo_test
 * tool measures whether that works on a given setup. ?mic=closed pauses listening during
 * speech instead, for a setup where the avatar hears itself.
 */
const openMic = new URLSearchParams(location.search).get('mic') !== 'closed' && new URLSearchParams(location.search).get('ears') !== 'browser';

// ?ears=browser falls back to the browser's own recognition (no speaker separation).
const browserEars = new URLSearchParams(location.search).get('ears') === 'browser';
const ears: Listener = browserEars ? new Ears(earsHandlers) : new ScribeEars(earsHandlers);
// One voice is followed: the first heard after Start. Others in the room are left out.
ears.setFocus(!browserEars);

/** A face for lines the agent sent without one, read off the words themselves. */
function guessExpression(text: string): Expression {
  if (/\b(sorry|unfortunately|afraid|failed|broke|broken|error|problem|wrong|can't|couldn't|worried)\b/i.test(text)) return 'concerned';
  if (/\b(wow|whoa|really|no way|oh)\b/i.test(text)) return 'surprised';
  if (/\b(great|glad|love|nice|perfect|thanks|thank you|hi|hello|awesome|done|works)\b/i.test(text) || text.includes('!')) return 'happy';
  if (/\b(hmm|let me think|i think|maybe|not sure)\b/i.test(text)) return 'thinking';
  if (text.trim().endsWith('?')) return 'curious';
  return 'neutral';
}

// The game sits on the right, so the character treats it as something open on that side.
let panelsOpen = { left: false, right: false };
const lookAround = () => face.setPanels({ left: panelsOpen.left, right: panelsOpen.right || game.isOpen });

const panels = new Panels($('#popups'), {
  onShow: (side) => face.lookToward(side),
  onChange: (open) => {
    panelsOpen = open;
    lookAround();
  },
  onDismiss: (side) => sendLink({ type: 'panel-closed', side }),
});

const game: GameFrame = new GameFrame($('#game'), {
  onReady: () => sendLink({ type: 'game-ready' }),
  onReply: (req, ok, text) => sendLink({ type: 'game-reply', req, ok, text }),
  onEvent(text, wake) {
    // The person has just moved: the character looks over at the board.
    if (wake) face.lookToward('right');
    sendLink({ type: 'game-event', text, wake });
  },
  onSave: (text) => sendLink({ type: 'game-save', text }),
  onSaveRefused: (kilobytes) => sendLink({ type: 'game-save-refused', kilobytes }),
  onExpect: (language) => sendLink({ type: 'game-expect', language }),
  onClosed: () => sendLink({ type: 'game-closed' }),
  onLayout(open) {
    // The character keeps the part of the window the game leaves free.
    document.body.classList.toggle('gaming', open);
    resize();
    lookAround();
    if (open) face.lookToward('right');
  },
});

// Speak requests run one at a time, in order.
let speakChain: Promise<void> = Promise.resolve();
let expressionFade: ReturnType<typeof setTimeout> | undefined;

function handleSpeak(id: number, text: string, expression: Expression, gesture?: Gesture): void {
  speakChain = speakChain.then(async () => {
    if (!started) {
      sendLink({ type: 'spoke', id, error: 'The person has not pressed Start on the avatar page.' });
      return;
    }
    setState('speaking');
    clearTimeout(expressionFade);
    face.setExpression(expression);
    // The feeling behind the words picks the kind of gestures that go with them.
    avatar?.body.setMood(expression);
    if (gesture) avatar?.body.act(gesture);
    caption('Claude', text);
    if (!openMic) ears.setEchoMuted(true);
    const result = await speaker.speakAndWait(text);
    if (!openMic) {
      // Let the room echo die down before listening again.
      await new Promise((r) => setTimeout(r, 250));
    }
    ears.setEchoMuted(false);
    setState('idle');
    // An expression belongs to the sentence it came with: let it linger a moment, then relax,
    // so a concerned look does not sit on the face through the listening and working after.
    expressionFade = setTimeout(() => {
      face.setExpression('neutral');
      avatar?.body.setMood('neutral');
    }, 2500);
    sendLink({
      type: 'spoke',
      id,
      interrupted: result.interrupted,
      heard: result.heard,
      firstAudioMs: result.firstAudioMs ?? undefined,
      error: result.silentPreview ? `No audio was produced: ${result.error}` : undefined,
    });
  });
}

function connectLink(): void {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/avatar`);
  link = ws;
  ws.onopen = () => {
    if (started) sendLink({ type: 'ready' });
    sendLink({ type: 'muted', muted: userMuted });
    sendLink({ type: 'camera', on: eyes.on });
    sendLink({ type: 'view', fullscreen: document.body.classList.contains('fullscreen'), shot: viewNow.shot ?? '' });
    if (characterSelect.value) sendLink({ type: 'character', character: characterSelect.value });
    reportLooks();
    presentSent = undefined;
  };
  ws.onmessage = (ev) => {
    let msg: {
      type?: string; id?: number; text?: string; state?: AvatarState; expression?: string; gesture?: string; long?: boolean;
      side?: Side | 'all'; title?: string; content?: string;
      op?: string; name?: string; url?: string; req?: number; what?: string; move?: string; by?: string; saved?: string | null; image?: string;
    };
    try {
      msg = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (msg.type === 'speak' && typeof msg.id === 'number' && typeof msg.text === 'string') {
      const known = EXPRESSIONS.find((e) => e === msg.expression);
      handleSpeak(msg.id, msg.text, known ?? guessExpression(msg.text), GESTURES.find((g) => g === msg.gesture));
    } else if (msg.type === 'panel' && (msg.side === 'left' || msg.side === 'right') && typeof msg.content === 'string') {
      panels.show(msg.side, msg.title || undefined, msg.content, typeof msg.image === 'string' && msg.image.startsWith('/asset/') ? msg.image : undefined);
    } else if (msg.type === 'panel-close') {
      panels.hide(msg.side === 'left' || msg.side === 'right' ? msg.side : 'all');
    } else if (msg.type === 'echo-test' && typeof msg.id === 'number' && typeof msg.text === 'string') {
      const { id, text } = msg;
      speakChain = speakChain.then(() => runEchoTest(id, text));
    } else if (msg.type === 'look' && typeof msg.id === 'number') {
      const image = eyes.snapshot();
      sendLink({ type: 'looked', id: msg.id, image, error: image ? undefined : 'The camera is off. Only the person can turn it on, with the Camera button on the avatar page.' });
    } else if (msg.type === 'game') {
      if (msg.op === 'open' && typeof msg.name === 'string' && typeof msg.url === 'string') game.open(msg.name, msg.url, typeof msg.saved === 'string' ? msg.saved : null);
      else if (msg.op === 'close') game.close();
      else if (msg.op === 'ask' && typeof msg.req === 'number') game.ask(msg.req, msg.what === 'move' ? 'move' : 'status', msg.move, msg.by === 'person' ? 'person' : 'agent');
    } else if (msg.type === 'ask' && typeof msg.id === 'number') {
      const { id } = msg;
      const words = msg as Record<string, unknown>;
      const say = (v: unknown) => (typeof v === 'string' ? v.slice(0, 600) : '');
      ask(id, say(msg.title) || 'A question', say(msg.text), say(words.yes) || 'Yes', (yes) => sendLink({ type: 'answered', id, yes }));
    } else if (msg.type === 'history') {
      const more = msg as { lines?: unknown; me?: unknown };
      showHistory(more.lines, typeof more.me === 'string' ? more.me : '', available.find((c) => c.id === characterSelect.value)?.name ?? 'Character', () => sendLink({ type: 'history-ask' }));
    } else if (msg.type === 'ask-cancel' && typeof msg.id === 'number') {
      cancelAsk(msg.id);
    } else if (msg.type === 'stage') {
      handleStage(msg as Record<string, unknown>);
    } else if (msg.type === 'stop') {
      speaker.stop();
    } else if (msg.type === 'state' && msg.state && state !== 'speaking') {
      if (msg.state === 'thinking' && msg.long) longWork = true;
      setState(msg.state);
    }
  };
  ws.onclose = (ev) => {
    if (link !== ws) return;
    // 4001: a newer avatar tab took over (see REPLACED_CODE in server/hub.ts).
    if (ev.code === 4001) setStatus('Another avatar tab took over. Reload this one to take it back.', true);
    else setTimeout(connectLink, 1000);
  };
}

// Mute: for talking to someone else in the room. The agent is told, so it waits quietly.
let userMuted = false;

function setUserMuted(muted: boolean): void {
  userMuted = muted;
  ears.setUserMuted(muted);
  muteBtn.innerHTML = muted ? ICONS.micOff : ICONS.mic;
  muteBtn.title = muted ? 'Unmute (M)' : 'Mute (M)';
  muteBtn.setAttribute('aria-label', muted ? 'Unmute microphone' : 'Mute microphone');
  muteBtn.setAttribute('aria-pressed', String(muted));
  if (muted) captionEl.textContent = '';
  sendLink({ type: 'muted', muted });
}

muteBtn.addEventListener('click', () => setUserMuted(!userMuted));
window.addEventListener('keydown', (e) => {
  const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
  if (started && !typing && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'm') {
    setUserMuted(!userMuted);
  }
});

function start(): void {
  if (started) return;
  if (browserEars ? !Ears.supported : !ScribeEars.supported) {
    setStatus(browserEars ? 'This browser has no speech recognition. Use Chrome or Edge.' : 'This browser cannot capture the microphone.', true);
    return;
  }
  started = true;
  speaker.unlock();
  ears.start();
  sendLink({ type: 'ready' });
  startBtn.hidden = true;
  muteBtn.hidden = false;
  cameraBtn.hidden = false;
  // Turned on before: permission is already given, so it comes back on by itself.
  if (localStorage.getItem('familiar.camera') === 'on') void eyes.start();
  setState('idle');
  setStatus(agentHere ? '' : WAITING);
}
muteBtn.innerHTML = ICONS.mic;
muteBtn.title = 'Mute (M)';
muteBtn.setAttribute('aria-label', 'Mute microphone');
cameraBtn.innerHTML = ICONS.cameraOff;
cameraBtn.title = 'Turn the camera on';
cameraBtn.setAttribute('aria-label', 'Turn the camera on');
startBtn.addEventListener('click', start);
// The desktop app may use sound and the microphone without a click, so it starts by itself.
// It waits for the character: the agent is told the app is ready only once there is someone to speak through.
const autostart = new URLSearchParams(location.search).get('autostart') === '1';

// ---------------------------------------------------------------------------
// Render loop: mouth from the voice, the rest of the face from face.ts.

const company = new Company(
  scene,
  renderer,
  () => stage.obstacles(),
  // A desk may be an object brought in, or part of the scene.
  (point) => {
    const a = stage.surfaceUnder(point);
    const b = scenery?.surfaceUnder(point);
    return a === undefined ? b : b === undefined ? a : Math.max(a, b);
  },
);
// The characters of the other people in a room, when this copy is in one.
const visitors = new Visitors(scene, company, {
  characters: () => available,
  origin: () => ({ x: avatar?.root.position.x ?? 0, z: avatar?.root.position.z ?? 0 }),
  onChange: () => { wideUntil = now + 7; },
  problem: (message) => sendLink({ type: 'stage-problem', message }),
});
const clock = new THREE.Clock();
const thought = new ThoughtBubble();
/** How long an unannounced wait runs before the character starts to look as if it is thinking. */
const PONDER_AFTER_SECONDS = 2.5;
let busySince = 0;
const headAt = new THREE.Vector3();
scene.add(thought.sprite);
const quality = new Quality(renderer.getPixelRatio());
renderer.setAnimationLoop(() => {
  applyLighting();
  const dt = clock.getDelta();
  now = clock.elapsedTime;
  // A graphics chip that cannot keep up gets fewer pixels to draw, then a coarser shadow.
  const step = document.hidden ? null : quality.sample(dt);
  if (step && 'pixelRatio' in step) {
    renderer.setPixelRatio(step.pixelRatio);
    resize();
  } else if (step) {
    key.shadow.mapSize.set(step.shadowSize, step.shadowSize);
    key.shadow.map?.dispose();
    key.shadow.map = null;
  }
  ghost?.update(now, dt);
  eyes.update();
  face.setViewer(eyes.viewerX, eyes.viewerY, speaker.playing ? 0 : eyes.smile);
  if (eyes.present !== presentSent) {
    presentSent = eyes.present;
    sendLink({ type: 'present', present: presentSent ?? null });
  }
  if (avatar) {
    // mouthWeights() also refreshes speaker.level, which the face reads.
    avatar.setLayer('speech', speaker.mouthWeights());
    // The face thinks at once: a raised brow and a look up suit even a quick reply. The hand to the chin
    // and the bubble wait until the thinking is known or seen to be long; on a quick reply they would be
    // a one-second flicker of a pose, there and gone.
    const busy = state === 'thinking' && !speaker.playing && clock.elapsedTime >= performingUntil;
    if (!busy) busySince = clock.elapsedTime;
    const pondering = busy && (longWork || clock.elapsedTime - busySince > PONDER_AFTER_SECONDS);
    face.setCues(speaker.cues, speaker.clock);
    avatar.setLayer('face', face.update(clock.elapsedTime, dt, speaker.playing, speaker.level, busy));
    avatar.setHeadMotion(face.headEnergy, face.headNod, face.headYaw);
    face.setHeadDrift(avatar.headDriftYaw, avatar.headDriftPitch);
    if (walker) {
      // The body moves at the speed the foot on the floor is sweeping back right now, so the foot holds its place.
      walker.update(dt, (avatar.clipPace('walk') || walkSpeed) * T.walk_speed_scale);
      const sitting = posture?.update(dt) ?? false;
      // Leaving a seat, the walk fades in over the last of the stand-up, not from a dead stop.
      if (!sitting) avatar.setClip('walk', Math.max(walker.weight, posture?.fading ?? 0), false, T.stand_to_walk_fade_seconds);
      const settled = posture?.settled ?? 0;
      avatar.setForearmLift(THREE.MathUtils.degToRad(T.seated_forearm_lift_degrees) * settled);
      // How much each kind of bone correction applies right now.
      poseWeights.seated = settled;
      poseWeights.walking = walker.weight;
      poseWeights.standing = (1 - settled) * (1 - walker.weight);
      avatar.setBoneOffsets(boneOffsets.values(), poseWeights);
      // Seated, the clip rests the hands in the lap; talking frees the arms to gesture.
      avatar.setArmFreedom(sitting && speaker.playing);
      // The shadow-casting light travels with the character, so the shadow never leaves its patch.
      key.position.copy(avatar.root.position).add(KEY_OFFSET);
      key.target.position.copy(avatar.root.position).add(AIM);
    }
    avatar.body.setThinking(pondering, true);
    avatar.body.setCues(speaker.cues, speaker.clock);
    avatar.update(clock.elapsedTime, dt);
    thought.update(clock.elapsedTime, dt, pondering, true, avatar.headPosition(headAt), avatar.height);
    updateSweep(avatar.headPosition(headAt), avatar.root.rotation.y);
    updateCamera(dt);
  }
  company.update(clock.elapsedTime, dt);
  visitors.update(clock.elapsedTime, camera, renderer.domElement.clientHeight, avatar ? { head: avatar.headPosition(headAt), height: avatar.height } : undefined);
  // In a room, the others are told where this character has walked to: once per destination.
  if (inRoom && walker) {
    const to = `${walker.target.x.toFixed(2)},${walker.target.z.toFixed(2)}`;
    if (to !== atSent) {
      atSent = to;
      sendLink({ type: 'at', x: walker.target.x, z: walker.target.z });
    }
  }
  if (removals.length && !company.gettingUp) for (const name of removals.splice(0)) stage.removeObject(name);
  stage.update(clock.elapsedTime, dt, renderer.domElement.height);
  renderer.render(scene, camera);
});

// Full screen: the desktop app's F11, or the browser's. The page only has to notice it, and to
// notice when the mouse has been still for a few seconds, so the styles can clear the picture.
{
  const full = matchMedia('(display-mode: fullscreen)');
  let wasFull: boolean | undefined;
  let told: boolean | undefined;
  const noticeFull = () => {
    // The desktop app says so itself. Otherwise it is judged by size, with a little slack: Windows
    // makes a full-screen window one pixel shorter while another program has the focus, and that
    // must not count as leaving full screen (the controls would come back into a recording).
    const isFull = told ?? (full.matches || (innerWidth >= screen.width - 2 && innerHeight >= screen.height - 2));
    document.body.classList.toggle('fullscreen', isFull);
    // The agent is told when the person changes it, and can look it up at any time.
    if (wasFull !== undefined && wasFull !== isFull) noteView({ fullscreen: isFull, note: isFull ? 'the person made the window full screen' : 'the person left full screen' });
    wasFull = isFull;
  };
  window.addEventListener('familiar-fullscreen', (e) => {
    told = Boolean((e as CustomEvent).detail);
    noticeFull();
  });
  full.addEventListener('change', noticeFull);
  window.addEventListener('resize', noticeFull);
  noticeFull();
  let still: ReturnType<typeof setTimeout> | undefined;
  const moved = () => {
    document.body.classList.remove('still');
    clearTimeout(still);
    still = setTimeout(() => document.body.classList.add('still'), 3000);
  };
  for (const type of ['mousemove', 'mousedown', 'keydown', 'touchstart']) window.addEventListener(type, moved, { passive: true });
  moved();
}

// Debug handle for poking at the scene from the browser console.
// talking: who can be heard right now, the person (words are arriving from the microphone) or the character.
const talking = () => ({ person: lastSpeechAt > 0 && performance.now() - lastSpeechAt < 1200, character: speaker.playing });
Object.assign(window, { familiar: { company, scene, camera, speaker, face, stage, eyes, thought, noteView, talking, avatar: () => avatar, scenery: () => scenery, walker: () => walker, ghost: () => ghost, walkTo, sitOn, stand: () => posture?.stand() } });

resize();
setState('idle');
connectLink();
// ?model=file.glb loads any file from /models, for trying one out; otherwise the remembered character.
const requested = new URLSearchParams(location.search).get('model');
void Promise.all([listCharacters(), settings.load()]).then(() => {
  const fromFile = requested && available.find((c) => c.file === requested);
  if (requested && !fromFile) loading = loadAvatar(`/models/${requested}`);
  else {
    // The one in use last time: from the app's settings, or from this browser for a page with no server behind it.
    const wanted = fromFile ? fromFile.id : (settings.lastCharacter ?? localStorage.getItem(CHARACTER_KEY) ?? DEFAULT_CHARACTER);
    if (!chooseCharacter(wanted, false) && !chooseCharacter(DEFAULT_CHARACTER, false) && available[0]) chooseCharacter(available[0].id, false);
  }
  void loading.finally(() => {
    setLoading(false);
    if (autostart) start();
    // Started, the dock comes back with the microphone button; not started, with Start, so there is a way on.
    document.documentElement.classList.remove('autostart');
  });
});
