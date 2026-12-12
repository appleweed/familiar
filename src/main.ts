import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ARKIT_SHAPES, Avatar, getLoader } from './avatar';
import { Ears, type EarsHandlers, type Listener } from './ears';
import { Eyes } from './eyes';
import { Locomotion } from './locomotion';
import { Posture } from './posture';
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
import { Speaker } from './speech';
import { T, applyTune, boneOffsets, resetTuning } from './tuning';
import { EFFECTS, PLACES, Stage, type Effect, type Place } from './stage';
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

// Portrait lighting, aimed at chest height on a standing character.
const AIM = new THREE.Vector3(0, 1.3, 0);
function light(color: number, intensity: number, x: number, y: number, z: number): THREE.DirectionalLight {
  const l = new THREE.DirectionalLight(color, intensity);
  l.position.set(x, y, z);
  l.target.position.copy(AIM);
  scene.add(l, l.target);
  return l;
}
// Key: warm, high and to one side, and the only light that casts shadows.
const key = light(0xfff0dc, 2.6, 1.6, 2.9, 2.6);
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
const KEY_OFFSET = key.position.clone();
// Fill: cool and dim from the other side, so shadows keep some colour.
light(0xa9c4ff, 0.55, -2.2, 1.4, 2.2);
// Rims: bright edges from behind that lift the figure off the backdrop.
light(0xbfd4ff, 2.4, -1.8, 2.6, -2.6);
light(0xffd2a8, 1.4, 2.2, 2.0, -2.4);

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
const view = { center: new THREE.Vector3(0, 1.3, 0), radius: 0.45 };
const wanted = { center: new THREE.Vector3(), radius: 0 };
/** The shot the agent asked for: close on the character, or wide on the whole scene. */
let shot: 'close' | 'wide' = 'close';
/** A wide shot is also held until this time (seconds on the render clock) after something is placed in the room. */
let wideUntil = 0;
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
  if (walker && (walking || shot === 'wide' || now < wideUntil)) {
    // Everything that should be in frame: the character, where it is going, and what stands in the room.
    const h = avatar.height;
    let minX = Math.min(pos.x, walker.target.x);
    let maxX = Math.max(pos.x, walker.target.x);
    let minZ = Math.min(pos.z, walker.target.z);
    let maxZ = Math.max(pos.z, walker.target.z);
    let top = h;
    const room = walking && shot !== 'wide' && now >= wideUntil ? undefined : stage.floorExtent();
    if (room) {
      minX = Math.min(minX, room.minX);
      maxX = Math.max(maxX, room.maxX);
      minZ = Math.min(minZ, room.minZ);
      maxZ = Math.max(maxZ, room.maxZ);
      top = Math.max(top, room.top);
    }
    wanted.center.set((minX + maxX) / 2, top * 0.52, (minZ + maxZ) / 2);
    wanted.radius = Math.max(top * 0.62, Math.hypot(maxX - minX, maxZ - minZ) / 2 + h * 0.45);
  } else {
    wanted.center.copy(avatar.headPosition(headNow)).add(headOffset);
    wanted.radius = closeRadius;
  }
  // Pull back briskly so the first step is seen; move in more gently.
  const k = snap ? 1 : 1 - Math.exp(-dt * (wanted.radius > view.radius ? T.camera_pull_back_rate : T.camera_push_in_rate));
  view.center.lerp(wanted.center, k);
  view.radius += (wanted.radius - view.radius) * k;
  const dist = distanceFor(view.radius);
  camera.position.set(view.center.x, view.center.y, view.center.z + dist);
  camera.near = dist / 100;
  camera.far = dist * 100;
  camera.lookAt(view.center);
  camera.updateProjectionMatrix();
}

/** Tells the stage where the home close-up is, so places beside the character can be laid out in it. */
function setHome(): void {
  const center = closeOffset.clone();
  stage.setHome(center, center.clone().add(new THREE.Vector3(0, 0, distanceFor(closeRadius))), camera.aspect);
}

const WALK_PLACES: Record<string, [number, number]> = { center: [0, 0], left: [-1.4, 0], right: [1.4, 0], back: [0, -1.8] };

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
  walker.walkTo(object.x + side * 0.55, Math.min(0, object.z));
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
    const floor = f && typeof f === 'object' ? { x: num(f.x, 0), z: num(f.z, 0), turn: num(f.turn, 0), scale: num(f.scale, 1) } : undefined;
    void stage.showObject({ name: str(msg.name), url, place: place as Place, size: num(msg.size, 0.36), spin: msg.spin === true, floor });
    // Show the room for a moment, so the new arrival is seen in place.
    if (floor) wideUntil = now + 4.5;
  } else if (msg.op === 'camera') {
    shot = msg.shot === 'wide' ? 'wide' : 'close';
    wideUntil = 0;
  } else if (msg.op === 'ears') {
    ears.setProvider?.(str(msg.provider));
  } else if (msg.op === 'character') {
    if (!chooseCharacter(str(msg.id))) sendLink({ type: 'stage-problem', message: `There is no character called "${str(msg.id)}" in this copy of the app.` });
  } else if (msg.op === 'voice') {
    speaker.setVoice(str(msg.provider), str(msg.voice) || undefined);
  } else if (msg.op === 'tune') {
    // One value, or every saved one at once when the page connects. null puts a default back.
    const values = (msg.values && typeof msg.values === 'object' ? msg.values : { [str(msg.key)]: msg.value }) as Record<string, unknown>;
    // A full set, for the character now on screen: nothing of the last character's carries over.
    if (msg.reset === true) resetTuning();
    for (const [key, value] of Object.entries(values)) applyTune(key, typeof value === 'number' && Number.isFinite(value) ? value : null);
  } else if (msg.op === 'sit') {
    sitOn(str(msg.on));
  } else if (msg.op === 'stand') {
    posture?.stand();
  } else if (msg.op === 'walk') {
    walkTo(str(msg.place, 'center'));
  } else if (msg.op === 'remove') {
    stage.removeObject(str(msg.name, 'all'));
  } else if (msg.op === 'effect') {
    const effect = EFFECTS.find((e) => e === msg.effect);
    if (effect) stage.playEffect(effect as Effect, str(msg.at, 'character'), num(msg.seconds, 2));
  } else if (msg.op === 'sound' && ours) {
    stage.playSound(str(msg.name, 'sound'), url, num(msg.volume, 0.6), msg.loop === true);
  } else if (msg.op === 'sound-stop') {
    stage.stopSound(str(msg.name, 'all'));
  } else if (msg.op === 'backdrop') {
    stage.setBackdrop(ours ? url : null);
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

async function loadAvatar(source: string | File): Promise<void> {
  const name = typeof source === 'string' ? source.split('/').pop()! : source.name;
  setStatus(`Loading ${name}…`);
  setLoading(true);
  try {
    const next = await Avatar.load(source, renderer);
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
    posture = new Posture(avatar, walker);
    // A character may bring its own clips; the rest share the ones that come with the app.
    const character = available.find((c) => name.endsWith(c.file));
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
    setLoading(false);
    // While no agent is connected, the way to connect one is a click away: whatever else the
    // status line goes on to say. The first time the app is ever run, it is shown unasked.
    howBtn.hidden = agentHere;
    if (!agentHere) openConnectOnce();
  }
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

const clock = new THREE.Clock();
const thought = new ThoughtBubble();
/** How long an unannounced wait runs before the character starts to look as if it is thinking. */
const PONDER_AFTER_SECONDS = 2.5;
let busySince = 0;
const headAt = new THREE.Vector3();
scene.add(thought.sprite);
const quality = new Quality(renderer.getPixelRatio());
renderer.setAnimationLoop(() => {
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
    const busy = state === 'thinking' && !speaker.playing;
    if (!busy) busySince = clock.elapsedTime;
    const pondering = busy && (longWork || clock.elapsedTime - busySince > PONDER_AFTER_SECONDS);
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
    avatar.update(clock.elapsedTime, dt);
    thought.update(clock.elapsedTime, dt, pondering, true, avatar.headPosition(headAt), avatar.height);
    updateCamera(dt);
  }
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
Object.assign(window, { familiar: { scene, camera, speaker, face, stage, eyes, thought, noteView, talking, avatar: () => avatar, ghost: () => ghost, walkTo, sitOn, stand: () => posture?.stand() } });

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
  });
});
