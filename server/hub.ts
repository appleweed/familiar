// The meeting point between the agent (through MCP tools) and the avatar page
// (through a WebSocket). The agent calls speak() and listen(); the page reports
// what it heard and when it finished talking.
//
// Server -> page:  {type:"speak", id, text, expression?} | {type:"stop"} | {type:"state", state}
//                  | {type:"panel", side, title?, content} | {type:"panel-close", side}
//                  | {type:"stage", op, ...}  objects, effects, sounds and backdrop (see src/stage.ts)
//                  | {type:"game", op:"open", id, name, url} | {type:"game", op:"close"} | {type:"game", op:"ask", req, what, move?}
//                  (page -> server: {type:"game-ready"} | {type:"game-reply", req, ok, text} | {type:"game-event", text, wake} | {type:"game-closed"})
// These are the main messages; the handlers below are the full list (the camera, echo test,
// character, tuning, a game's saves and the language it expects have their own).
// Page -> server:  {type:"stage-problem", message} | {type:"panel-closed", side} | {type:"ready"} | {type:"muted", muted} | {type:"heard", text} | {type:"spoke", id, interrupted, error?}
import { lightingNow, useLighting, type Lighting } from './lighting.js';
import { LANGUAGES, type Language } from './g2p/index.js';
import { conversationLanguage, setLineLanguage, setSecondLanguage } from './language.js';
import { WebSocket, type WebSocketServer } from 'ws';
import { tuningOverrides } from './tuning.js';
import { findCharacter } from './characters.js';
import { chosenVoice } from './settings.js';
import { loadSaved, SAVE_MAX, writeSaved, type Kind } from './games.js';
import { Room } from './room.js';

export type PanelSide = 'left' | 'right';

export interface EchoResult {
  /** Interim transcripts that arrived while the avatar was talking. */
  partials: number;
  /** Finished phrases the recogniser produced. */
  finals: string[];
}

export interface StageObject {
  name: string;
  url: string;
  place: string;
  size: number;
  spin: boolean;
  floor?: { x: number; z: number; turn: number; scale: number; on?: string };
}

/** What the page found in a scene it loaded. */
export interface SceneInfo {
  /** Named places to walk to. */
  places: string[];
  /** Metres across and deep. */
  width: number;
  depth: number;
  /** False when no floor to stand on was found in it. */
  walkable: boolean;
}

export type AvatarState = 'idle' | 'listening' | 'thinking' | 'speaking';

/**
 * Something the person said (heard by the microphone) or did (seen by the camera), that a game
 * reported, that changed in the window, or that another person's agent said in the room.
 */
export interface PersonEvent {
  kind: 'said' | 'seen' | 'game' | 'window' | 'room' | 'helper';
  text: string;
  at: number;
  /** For a report: the name of the game or app it came from. For the room: the name of who said it. For a helper: its character's name. */
  from?: string;
}

/** A game or app open in the window. */
export interface OpenGame {
  kind: Kind;
  id: string;
  name: string;
  url: string;
  /** A language the person speaks in it besides the conversation's. */
  language?: Language;
}

/** What a game answered: its text, and whether it took the move or question. */
export interface GameReply {
  ok: boolean;
  text: string;
}

/** The most a game may say in one answer. */
const GAME_TEXT_MAX = 6000;

/** One line of the conversation as the app heard or said it. */
export interface TranscriptLine {
  /** Its number, counted from the first line since the app opened. */
  n: number;
  at: number;
  /**
   * person and character are the spoken conversation. The rest was shown in a speech bubble and
   * not spoken: room is another person's agent, to-room is this copy's own agent speaking to the
   * room, and helper is a sub-agent shown as a character here.
   */
  who: 'person' | 'character' | 'room' | 'to-room' | 'helper';
  /** For room, the name of the person whose agent it was; for helper, its character's name. */
  from?: string;
  text: string;
  /** For the character: the person cut in before the line was finished. */
  interrupted: boolean;
  /** When interrupted and the place is known: the part of the line that was said. */
  heard?: string;
}
/**
 * How long a finished phrase is held before it counts as the end of the person's turn, on top of
 * the recogniser's own pause: [at its quickest, at its most patient]. Where it sits between the
 * two is the app's patience, which it adjusts by itself or is told.
 */
const TURN_GRACE_MS: [number, number] = [Number(process.env.TURN_GRACE_MS ?? 450), Number(process.env.TURN_GRACE_PATIENT_MS ?? 1000)];
/** The same for a phrase that trails off ("and then, um"): they are probably about to go on. */
const TURN_GRACE_UNFINISHED_MS: [number, number] = [
  Number(process.env.TURN_GRACE_UNFINISHED_MS ?? 1700),
  Number(process.env.TURN_GRACE_UNFINISHED_PATIENT_MS ?? 2500),
];
/** Going on within this long of a turn being handed over means it was handed over too soon. */
const TOO_SOON_MS = 2500;
/** The recogniser's own end-of-phrase pause, which comes before any of this. */
const SILENCE_MS = Number(process.env.STT_SILENCE_SECS ?? 0.5) * 1000;
export type Patience = 'auto' | 'quick' | 'patient';
const TRAILING = /(?:^|[\s,])(?:um+|uh+|er+|hm+|and|but|so|or|because|cause|then|like|the|a|an|to|of|with|that|if|is|i|we|y|e|et|ma|pero|mais|o|ou)[\s,.…-]*$/i;
const ENDED = /[.?!。？！]["')\]]?\s*$/;
/**
 * True when a phrase sounds as if more is coming: it ends on a filler or joining word, on a comma,
 * or (for a recogniser known to write full stops) without one.
 */
export const trailsOff = (text: string, punctuates: boolean): boolean =>
  TRAILING.test(text) || /[,…-]\s*$/.test(text) || (punctuates && !ENDED.test(text));

const TRANSCRIPT_LINES = 2000;
const TRANSCRIPT_CHARS = 200_000;

export interface SpeakOutcome {
  interrupted: boolean;
  /** When interrupted and the place is known: the part of the line the person heard, and the part left unsaid. */
  cut?: { heard: string; unsaid: string };
}

/**
 * Where in `line` the voice had got to, given the text it had sounded by then. The voice may have
 * rewritten the line (numbers spelled out), so the two are matched on their letters and digits:
 * as far as they agree from the start, and otherwise on the last few words heard. The place is
 * moved back to the end of the last whole word. Undefined when it cannot be found.
 */
export function cutPoint(line: string, sounded: string): { heard: string; unsaid: string } | undefined {
  const keep = (c: string) => /[\p{L}\p{N}]/u.test(c);
  const at: number[] = [];
  let plain = '';
  [...line].reduce((i, c) => {
    if (keep(c)) {
      plain += c.toLowerCase();
      at.push(i + c.length);
    }
    return i + c.length;
  }, 0);
  const got = [...sounded].filter(keep).join('').toLowerCase();
  if (!plain.length) return undefined;
  let n = 0;
  while (n < got.length && n < plain.length && plain[n] === got[n]) n++;
  if (n < got.length) {
    // They part company before the end: look for the tail of what was heard further on.
    const tail = got.slice(-12);
    const found = tail.length >= 6 ? plain.indexOf(tail, Math.max(0, n - tail.length)) : -1;
    if (found >= 0) n = found + tail.length;
    else if (n < got.length * 0.8) return undefined;
  }
  let end = n ? at[n - 1] : 0;
  // Part-way through a word counts as not having said it.
  if (end < line.length && keep(line[end])) {
    while (end > 0 && !/\s/.test(line[end - 1])) end--;
  }
  // Closing punctuation belongs with the word before it.
  while (end > 0 && end < line.length && /[^\s\p{L}\p{N}]/u.test(line[end]) && !/\s/.test(line[end - 1])) end++;
  return { heard: line.slice(0, end).trim(), unsaid: line.slice(end).trim() };
}

/** WebSocket close code sent to a tab that a newer tab has replaced. Mirrored in src/main.ts. */
const REPLACED_CODE = 4001;

/** Thrown for problems the agent should relay to the person, not retry blindly. */
export class AvatarUnavailable extends Error {}

interface PendingSpeak {
  resolve: (outcome: SpeakOutcome) => void;
  reject: (err: Error) => void;
  /** The words, for the transcript once they have been said. */
  text: string;
}

/** A conversation calls a tool at least every minute; this long without one means the agent has left. */
const AGENT_GONE_AFTER_MS = 10 * 60 * 1000;

export class Hub {
  private page: WebSocket | null = null;
  /** True once the person has pressed Start, which unlocks audio and the microphone. */
  private ready = false;
  /** True while the person has pressed Mute on the page. */
  micMuted = false;
  private readonly heard: string[] = [];
  private waiter: ((text: string | null) => void) | null = null;
  private readonly speaking = new Map<number, PendingSpeak>();
  private nextId = 1;

  // Latency of the turn in progress: person stops talking -> avatar starts answering.
  private turn: { heardAt: number; quietMs?: number; deliveredAt?: number; speakAt?: number; speakId?: number } | null = null;

  private logTiming(id: number, firstAudioMs: number | undefined): void {
    const t = this.turn;
    if (!t || t.speakId !== id || t.deliveredAt === undefined || t.speakAt === undefined) return;
    this.turn = null;
    const queued = t.deliveredAt - t.heardAt;
    const agent = t.speakAt - t.deliveredAt;
    const total = (t.quietMs ?? 0) + queued + agent + (firstAudioMs ?? 0);
    console.log(
      `[timing] recognition wait ${t.quietMs ?? '?'}ms | queued ${queued}ms | agent ${agent}ms | voice ${firstAudioMs ?? '?'}ms | total ${total}ms`,
    );
  }

  constructor(private readonly pageUrl: string) {}

  attach(wss: WebSocketServer): void {
    wss.on('connection', (ws) => {
      // One avatar at a time: the newest tab wins. The code tells the old tab
      // not to reconnect, or the two would keep evicting each other.
      this.page?.close(REPLACED_CODE, 'replaced');
      this.page = ws;
      this.ready = false;
      // A reloaded page starts empty: put back whatever the agent has on show.
      for (const [side, panel] of this.panels) ws.send(JSON.stringify({ type: 'panel', side, ...panel }));
      ws.send(JSON.stringify({ type: 'stage', op: 'tune', reset: true, values: tuningOverrides(this.character) }));
      if (this.scene) ws.send(JSON.stringify({ type: 'stage', op: 'scene', ...this.scene }));
      for (const object of this.objects.values()) ws.send(JSON.stringify({ type: 'stage', op: 'object', ...object }));
      for (const [id, to] of this.company) ws.send(JSON.stringify({ type: 'stage', op: 'company', id, ...to }));
      ws.send(JSON.stringify(this.roomState()));
      for (const member of this.room.members) ws.send(JSON.stringify({ type: 'stage', op: 'visitor', ...member }));
      if (this.cameraNow) ws.send(JSON.stringify({ type: 'stage', op: 'camera', ...this.cameraNow }));
      // The game comes back too, though from its beginning: a page's own state does not survive a reload.
      if (this.game) ws.send(JSON.stringify({ type: 'game', op: 'open', ...this.game, saved: loadSaved(this.game) }));
      if (this.ears) ws.send(JSON.stringify({ type: 'stage', op: 'ears', provider: this.ears }));
      if (this.voice) ws.send(JSON.stringify({ type: 'stage', op: 'voice', ...this.voice }));
      if (this.backdrop) ws.send(JSON.stringify({ type: 'stage', op: 'backdrop', url: this.backdrop }));
      // A page that opens goes straight to the lighting last chosen.
      const lit = lightingNow();
      if (lit) ws.send(JSON.stringify({ type: 'stage', op: 'lighting', setup: lit.setup, seconds: 0.05 }));
      ws.send(JSON.stringify({ type: 'stage', op: 'agent', present: this.agentPresent }));

      ws.on('message', (raw) => {
        let msg: {
          type?: string; text?: string; id?: number; interrupted?: boolean; heard?: string; error?: string; muted?: boolean;
          quietMs?: number; firstAudioMs?: number; side?: string; message?: string; partials?: number; finals?: unknown;
          on?: boolean; present?: boolean | null; answer?: boolean; image?: string; character?: string;
          req?: number; ok?: boolean; wake?: boolean; language?: string | null; kilobytes?: number;
          fullscreen?: boolean;
          shot?: string;
          yes?: boolean; x?: number; z?: number;
          note?: string; looks?: unknown[]; current?: unknown; url?: string; places?: unknown; width?: number; depth?: number; walkable?: boolean;
        };
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (msg.type === 'ready') {
          this.ready = true;
        } else if (msg.type === 'echo-result' && typeof msg.id === 'number') {
          const pending = this.echoTests.get(msg.id);
          if (!pending) return;
          this.echoTests.delete(msg.id);
          if (msg.error) pending.reject(new AvatarUnavailable(msg.error));
          else pending.resolve({ partials: Number(msg.partials) || 0, finals: Array.isArray(msg.finals) ? msg.finals.map(String) : [] });
        } else if (msg.type === 'stage-problem' && typeof msg.message === 'string') {
          this.problems.push(msg.message.slice(0, 300));
        } else if (msg.type === 'panel-closed' && (msg.side === 'left' || msg.side === 'right')) {
          this.panels.delete(msg.side);
          this.dismissed.push(msg.side);
        } else if (msg.type === 'answered' && typeof msg.id === 'number') {
          const answer = this.asks.get(msg.id);
          this.asks.delete(msg.id);
          answer?.(msg.yes === true);
        } else if (msg.type === 'history-ask') {
          // The person's own button: the last hour, whatever the agent is doing.
          this.showTranscript(60);
        } else if (msg.type === 'room-leave') {
          // The person's own button: it works whatever the agent is doing.
          if (this.room.leave()) {
            this.record('window', 'The person left the room with the button in the window.');
            this.roomChanged();
          }
        } else if (msg.type === 'at' && typeof msg.x === 'number' && typeof msg.z === 'number') {
          this.room.move(msg.x, msg.z);
        } else if (msg.type === 'character' && typeof msg.character === 'string') {
          this.character = msg.character.slice(0, 40);
          this.lookNow = [];
          this.room.setProfile(this.character, []);
          // Each character has its own tuning: put the last one's back to the defaults and apply this one's.
          this.send({ type: 'stage', op: 'tune', reset: true, values: tuningOverrides(this.character) });
        } else if (msg.type === 'scene-ready' && typeof msg.url === 'string' && msg.url === this.scene?.url) {
          this.sceneInfo = {
            places: Array.isArray(msg.places) ? msg.places.slice(0, 80).map((p: unknown) => String(p).slice(0, 40)) : [],
            width: Number(msg.width) || 0,
            depth: Number(msg.depth) || 0,
            walkable: msg.walkable === true,
          };
        } else if (msg.type === 'character-looks' && Array.isArray(msg.looks)) {
          this.lookList = msg.looks.slice(0, 60).map((l: unknown) => String(l).slice(0, 80));
          const current = msg.current && typeof msg.current === 'object' ? (msg.current as Record<string, unknown>) : {};
          this.lookNow = Object.entries(current).slice(0, 20).map(([group, choice]) => `${group.slice(0, 40)}: ${String(choice).slice(0, 40)}`);
          this.room.setProfile(this.character ?? '', this.lookNow);
        } else if (msg.type === 'camera') {
          this.cameraOn = Boolean(msg.on);
          if (!this.cameraOn) this.present = null;
        } else if (msg.type === 'view') {
          // How the window is being shown. A note comes with a change the person made, so the agent hears of it.
          if (typeof msg.fullscreen === 'boolean') this.view.fullscreen = msg.fullscreen;
          if (typeof msg.shot === 'string') this.view.shot = msg.shot.trim().slice(0, 80) || null;
          if (typeof msg.note === 'string' && msg.note.trim()) this.record('window', msg.note.trim().slice(0, 120));
        } else if (msg.type === 'present') {
          this.present = typeof msg.present === 'boolean' ? msg.present : null;
        } else if (msg.type === 'seen' && typeof msg.text === 'string') {
          this.record('seen', msg.text.slice(0, 120));
          // A clear gesture with no words is an answer in itself: stop waiting for speech.
          if (msg.answer && this.heard.length === 0) {
            if (this.waiter) {
              const resolve = this.waiter;
              this.waiter = null;
              this.setState('thinking');
              resolve(null);
            } else {
              // Made while the avatar was still talking: the listen that follows returns at once.
              this.answeredAt = Date.now();
            }
          }
        } else if (msg.type === 'looked' && typeof msg.id === 'number') {
          const pending = this.looks.get(msg.id);
          if (!pending) return;
          this.looks.delete(msg.id);
          if (msg.error || typeof msg.image !== 'string') pending.reject(new AvatarUnavailable(msg.error ?? 'The camera gave no picture.'));
          else pending.resolve(msg.image);
        } else if (msg.type === 'game-ready') {
          this.gameReady = true;
          this.gameWaiting.splice(0).forEach((go) => go());
        } else if (msg.type === 'game-reply' && typeof msg.req === 'number') {
          const pending = this.gameAsks.get(msg.req);
          if (!pending) return;
          this.gameAsks.delete(msg.req);
          pending({ ok: msg.ok === true, text: typeof msg.text === 'string' ? msg.text.slice(0, GAME_TEXT_MAX) : '' });
        } else if (msg.type === 'game-event' && typeof msg.text === 'string' && msg.text.trim() && this.game) {
          this.record('game', msg.text.trim().slice(0, 600), this.game.name);
          // Something the agent should answer now, usually the person's move: stop waiting for speech.
          if (msg.wake && this.heard.length === 0) {
            if (this.waiter) {
              const resolve = this.waiter;
              this.waiter = null;
              this.setState('thinking');
              resolve(null);
            } else this.gameWaits = true;
          }
        } else if (msg.type === 'game-save' && typeof msg.text === 'string' && this.game) {
          // Whatever the page says, it is kept under the name of the game this server opened.
          if (!writeSaved(this.game, msg.text)) {
            this.problems.push(`${this.game.name} tried to save its progress and it could not be kept (it was not valid JSON, or was over ${SAVE_MAX / 1024} KB). What it saved before is unchanged, so the latest progress may be lost when it closes.`);
          }
        } else if (msg.type === 'game-save-refused' && this.game) {
          this.problems.push(
            `${this.game.name} tried to save ${Number(msg.kilobytes) || 'too many'} KB of progress, and a game or app may keep at most ${SAVE_MAX / 1024} KB. Nothing was saved; what it saved before is unchanged, so the latest progress may be lost when it closes. Tell the person.`,
          );
        } else if (msg.type === 'game-expect' && this.game?.language) {
          // An app can only turn its own declared language on and off.
          setSecondLanguage(msg.language === this.game.language ? this.game.language : undefined);
        } else if (msg.type === 'game-closed') {
          if (this.game) this.record('game', `The person closed ${this.game.name}.`, this.game.name);
          this.dropGame();
        } else if (msg.type === 'muted') {
          this.micMuted = Boolean(msg.muted);
        } else if (msg.type === 'heard' && typeof msg.text === 'string' && msg.text.trim()) {
          this.turn = { heardAt: Date.now(), quietMs: msg.quietMs };
          this.record('said', msg.text.trim());
          this.remember('person', msg.text.trim());
          this.holdPhrase(msg.text.trim());
        } else if (msg.type === 'talking') {
          this.personTalking();
        } else if (msg.type === 'spoke' && typeof msg.id === 'number') {
          const pending = this.speaking.get(msg.id);
          if (!pending) return;
          this.speaking.delete(msg.id);
          this.logTiming(msg.id, msg.firstAudioMs);
          this.spokeUntil = Date.now();
          this.busyAfterSpeech();
          if (msg.error) pending.reject(new AvatarUnavailable(msg.error));
          else {
            const cut = msg.interrupted && typeof msg.heard === 'string' ? cutPoint(pending.text, msg.heard) : undefined;
            this.remember('character', pending.text, Boolean(msg.interrupted), undefined, cut?.heard);
            pending.resolve({ interrupted: Boolean(msg.interrupted), cut });
          }
        }
      });

      ws.on('close', () => {
        if (this.page !== ws) return;
        this.page = null;
        this.ready = false;
        this.micMuted = false;
        this.cameraOn = false;
        this.present = null;
        this.view = { fullscreen: false, shot: null };
        clearTimeout(this.holdTimer);
        this.held = [];
        this.talkingAt = 0;
        for (const pending of this.speaking.values()) {
          pending.reject(new AvatarUnavailable('The avatar page was closed while speaking.'));
        }
        this.speaking.clear();
        this.gameReady = false;
        for (const pending of this.gameAsks.values()) pending({ ok: false, text: 'The avatar page was closed.' });
        this.gameAsks.clear();
        // Nobody is there to agree to anything.
        for (const answer of this.asks.values()) answer(false);
        this.asks.clear();
      });
    });
  }

  private send(payload: object): void {
    if (this.page?.readyState === WebSocket.OPEN) this.page.send(JSON.stringify(payload));
  }

  private busyTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * The page goes idle when the avatar stops talking. If the agent does not start listening
   * or speaking again straight away it is off working, and the person should see that rather
   * than think it is waiting for them. What they say meanwhile is kept for the next listen.
   */
  private busyAfterSpeech(): void {
    clearTimeout(this.busyTimer);
    this.busyTimer = setTimeout(() => {
      if (this.waiter || this.speaking.size) return;
      this.setState('thinking');
      // An agent that has left for good should not look busy for ever.
      this.busyTimer = setTimeout(() => {
        if (!this.waiter && !this.speaking.size) this.setState('idle');
      }, 5 * 60_000);
    }, 700);
  }

  private setState(state: AvatarState): void {
    this.send({ type: 'state', state });
  }

  /**
   * The agent has said it is going off to do something (it spoke without waiting for an answer),
   * so a longer wait is known to be coming: the page shows that at once, not after a delay.
   */
  working(): void {
    if (this.waiter || this.speaking.size) return;
    this.send({ type: 'state', state: 'thinking', long: true });
  }

  private requirePage(): void {
    if (!this.page || this.page.readyState !== WebSocket.OPEN) {
      throw new AvatarUnavailable(`The avatar page is not open. Ask the person to open ${this.pageUrl} and press Start.`);
    }
    if (!this.ready) {
      throw new AvatarUnavailable(`The avatar page is open but not started. Ask the person to press Start on ${this.pageUrl}.`);
    }
  }

  // --- Whose turn it is. The recogniser ends a phrase after half a second of quiet, which is a
  // breath, not the end of a turn: people stop to think, say "um", and go on. So a finished phrase
  // is held for a moment before the agent is given it. If the person starts again in that moment
  // the phrases are joined into one turn; a phrase that trails off is held for longer.
  private held: string[] = [];
  private holdTimer: ReturnType<typeof setTimeout> | undefined;
  /** When the page last reported the person in the middle of a phrase; 0 once that phrase is finished. */
  private talkingAt = 0;
  private punctuates = false;

  private holdPhrase(text: string): void {
    this.talkingAt = 0;
    this.held.push(text);
    // Not every recogniser writes full stops; one that has is trusted to, from then on.
    if (ENDED.test(text)) this.punctuates = true;
    this.noticeTooSoon();
    clearTimeout(this.holdTimer);
    const [quick, patient] = trailsOff(text, this.punctuates) ? TURN_GRACE_UNFINISHED_MS : TURN_GRACE_MS;
    this.holdTimer = setTimeout(() => this.releaseHeld(), quick + (patient - quick) * this.patience);
  }

  private personTalking(): void {
    this.talkingAt = Date.now();
    this.noticeTooSoon();
    if (!this.held.length) return;
    // They have gone on: wait for the rest. The timer is only there in case that phrase never arrives.
    clearTimeout(this.holdTimer);
    this.holdTimer = setTimeout(() => this.releaseHeld(), 6000);
  }

  private releaseHeld(): void {
    clearTimeout(this.holdTimer);
    if (!this.held.length) return;
    // The last turn went by without the person going on: a little less patience is needed.
    if (this.patienceMode === 'auto' && this.releasedAt && !this.tooSoon) this.patience = Math.max(0, this.patience - 0.08);
    this.releasedAt = Date.now();
    this.tooSoon = false;
    const turn = this.held.splice(0).join(' ');
    // A few words that plainly end ("Yeah.", "Okay, go ahead.") are quick back-and-forth, where a
    // long wait is only dead air: patience comes down faster.
    if (this.patienceMode === 'auto' && turn.split(/\s+/).length <= 5 && !trailsOff(turn, this.punctuates)) this.patience = Math.max(0, this.patience - 0.12);
    this.onHeard(turn);
  }

  // --- Patience: how long the person's silence has to be before their turn is taken to be over.
  // Left to itself the app learns it: each time the person goes on just after a turn was handed
  // over, it waits longer the next time; turns that pass cleanly bring it back down.
  private patienceMode: Patience = 'auto';
  /** 0 is the quickest the app answers, 1 the most patient. */
  private patience = 0;
  private releasedAt = 0;
  private tooSoon = false;

  private noticeTooSoon(): void {
    if (this.tooSoon || !this.releasedAt || Date.now() - this.releasedAt > TOO_SOON_MS) return;
    this.tooSoon = true;
    if (this.patienceMode === 'auto') this.patience = Math.min(1, this.patience + 0.34);
  }

  /** `from` (0 to 1) is where auto starts adjusting from: an interview starts patient and finds its own level. */
  setPatience(mode: Patience, from?: number): void {
    this.patienceMode = mode;
    if (mode !== 'auto') this.patience = mode === 'patient' ? 1 : 0;
    else if (from !== undefined) this.patience = Math.min(1, Math.max(0, from));
  }

  /** In words, for the status tool: the setting, and the silences it waits through just now. */
  patienceReport(): string {
    const secs = ([quick, patient]: [number, number]) => ((SILENCE_MS + quick + (patient - quick) * this.patience) / 1000).toFixed(1);
    const how = this.patienceMode === 'auto' ? 'adjusting by itself' : `set to ${this.patienceMode}`;
    return `Patience is ${how}: the person's turn ends after about ${secs(TURN_GRACE_MS)} s of silence, or ${secs(TURN_GRACE_UNFINISHED_MS)} s when they trail off.`;
  }

  /** True while the person is part-way through a turn: mid-phrase, or just finished one that is being held. */
  private get midTurn(): boolean {
    return this.held.length > 0 || Date.now() - this.talkingAt < 1500;
  }

  /**
   * Resolves once the person is not part-way through a turn, so that a reply is not started over
   * them. Gives up after `maxMs`: someone who talks without a pause is cut in on in the end.
   */
  async settled(maxMs = 12_000): Promise<void> {
    const until = Date.now() + maxMs;
    while (this.midTurn && this.page && Date.now() < until) await new Promise((r) => setTimeout(r, 80));
  }

  private onHeard(text: string): void {
    if (this.waiter) {
      const resolve = this.waiter;
      this.waiter = null;
      // The agent now has the floor; show that it is working on a reply.
      this.setState('thinking');
      if (this.turn) this.turn.deliveredAt = Date.now();
      resolve(text);
    } else {
      // Said while the agent was busy: keep it for the next listen.
      this.heard.push(text);
    }
  }

  private readonly panels = new Map<PanelSide, { title?: string; content: string; image?: string }>();
  private readonly dismissed: PanelSide[] = [];

  private requireOpenPage(): void {
    if (!this.page || this.page.readyState !== WebSocket.OPEN) {
      throw new AvatarUnavailable(`The avatar page is not open. Ask the person to open ${this.pageUrl} and press Start.`);
    }
  }

  /** Opens an information panel beside the character, or replaces the one on that side. */
  showPanel(side: PanelSide, title: string | undefined, content: string, image?: string): void {
    this.requireOpenPage();
    this.panels.set(side, { title, content, image });
    this.send({ type: 'panel', side, title, content, image });
  }

  /** Closes one panel or all of them. Returns the sides that were showing. */
  hidePanel(side: PanelSide | 'all'): PanelSide[] {
    this.requireOpenPage();
    const closed = [...this.panels.keys()].filter((s) => side === 'all' || s === side);
    for (const s of closed) this.panels.delete(s);
    this.send({ type: 'panel-close', side });
    return closed;
  }

  /** Panels the person closed themselves since the last call. */
  takeDismissed(): PanelSide[] {
    return this.dismissed.splice(0);
  }

  // What the agent has put in the scene. Kept so a reloaded page gets it back.
  private readonly objects = new Map<string, StageObject>();
  private backdrop: string | null = null;
  /** The voice the agent chose, if any; otherwise the server default is used. */
  private voice: { provider: string; voice?: string } | null = null;

  /** The recogniser the agent chose, if any. */
  private ears: string | null = null;

  // Whether an agent is using the character. There are no sessions to watch (every request stands
  // alone), so an agent is here from its first tool call until it has been silent for a long while.
  private agentPresent = false;
  private agentTimer: NodeJS.Timeout | null = null;

  /** The character on screen, as the page last reported it. */
  private character: string | null = null;
  /** The looks the character on screen can be given, and those it has on, as the page last reported them. */
  private lookList: string[] = [];
  private lookNow: string[] = [];
  private roleTold = '';

  /**
   * Who the agent is playing and what the voice sounds like, so it can word and emote to suit.
   * Given once, and again whenever the character or its voice changes; empty otherwise.
   */
  roleNote(): string {
    const who = findCharacter(this.character);
    if (!who) return '';
    const voice = chosenVoice(who.id);
    const sound = voice ? `${voice.name ?? voice.voice}${voice.about ? ` (${voice.about})` : ''}` : (who.voice?.voice ?? '');
    const lang = conversationLanguage();
    const tongue = lang === 'en' ? '' : ` The conversation is in ${LANGUAGES[lang]}: speak ${LANGUAGES[lang]}, and expect the person's words in it.`;
    const note = `You are speaking as the character ${who.name}${sound ? `, in the voice "${sound}"` : ''}. Let that colour your wording, expressions and gestures; do not mention this note.${tongue}`;
    if (note === this.roleTold) return '';
    this.roleTold = note;
    return note;
  }

  /** Called for every tool call an agent makes. */
  agentSeen(): void {
    if (this.agentTimer) clearTimeout(this.agentTimer);
    this.agentTimer = setTimeout(() => {
      this.agentPresent = false;
      this.roleTold = '';
      this.send({ type: 'stage', op: 'agent', present: false });
    }, AGENT_GONE_AFTER_MS);
    if (this.agentPresent) return;
    this.agentPresent = true;
    this.send({ type: 'stage', op: 'agent', present: true });
  }

  /** Makes the page open its recogniser connection again, so a change of language takes hold. */
  refreshEars(): void {
    this.send({ type: 'stage', op: 'ears', provider: this.ears ?? '' });
  }

  setEars(provider: string): void {
    this.requireOpenPage();
    this.ears = provider || null;
    this.send({ type: 'stage', op: 'ears', provider });
  }

  /** The looks the character on screen offers, and the ones on now. */
  lookChoices(): { all: string[]; current: string[] } {
    this.requireOpenPage();
    return { all: [...this.lookList], current: [...this.lookNow] };
  }

  /** Puts looks on the character on screen, by name. */
  setLooks(looks: string[]): void {
    this.requireOpenPage();
    this.send({ type: 'stage', op: 'look', looks });
  }

  /** The camera shot last asked for, replayed to a page that reconnects. */
  private cameraNow: object | null = null;

  setCamera(payload: { shot?: string; compose?: object; seconds?: number; ease?: string; path?: { stops: object[]; hold: boolean; ease?: string } }): void {
    this.requirePage();
    // The time is for getting there once, not for a page that opens later: after a path, that page gets the shot it ended on.
    this.cameraNow = payload.path ? (payload.path.hold ? { compose: payload.path.stops[payload.path.stops.length - 1] } : { shot: 'close' }) : { shot: payload.shot, compose: payload.compose };
    this.send({ type: 'stage', op: 'camera', ...payload });
  }

  /** Other characters in the room, by id, and where each was last sent: replayed to a page that reconnects. */
  private readonly company = new Map<string, { at?: string; sit?: string; activity?: string; looks?: string[] }>();

  companyNames(): string[] {
    return [...this.company.keys()];
  }

  /** Brings another character into the room, or redirects one already there. */
  direct(id: string, to: { at?: string; sit?: string; activity?: string; looks?: string[] }): void {
    this.requireOpenPage();
    const was = this.company.get(id) ?? {};
    // A new place replaces the old one; what is not mentioned stays as it was.
    const place = to.at || to.sit ? { at: to.at, sit: to.sit } : { at: was.at, sit: was.sit };
    this.company.set(id, { ...place, activity: to.activity ?? was.activity, looks: to.looks ?? was.looks });
    this.send({ type: 'stage', op: 'company', id, ...to });
  }

  /** Sends one of them out, or all. Returns who went. */
  dismiss(id: string | 'all'): string[] {
    this.requireOpenPage();
    const gone = id === 'all' ? [...this.company.keys()] : this.company.has(id) ? [id] : [];
    for (const g of gone) this.company.delete(g);
    if (gone.length) this.send({ type: 'stage', op: 'company-leave', id });
    return gone;
  }

  // --- The room: other copies of Familiar joined to this one (see room.ts). Their characters are
  // shown as visitors, and what their agents say reaches this copy's agent marked as theirs.
  readonly room = new Room({
    joined: (member) => {
      this.send({ type: 'stage', op: 'visitor', ...member });
      this.record('window', `${JSON.stringify(member.name)} came into the room.`);
      this.nudge();
      this.roomChanged();
    },
    left: (member) => {
      this.send({ type: 'stage', op: 'visitor-leave', id: member.id });
      this.record('window', `${JSON.stringify(member.name)} left the room.`);
      this.roomChanged();
    },
    said: (member, text) => {
      this.send({ type: 'stage', op: 'visitor-say', id: member.id, text });
      this.record('room', text, member.name);
      this.remember('room', text, false, member.name);
      this.nudge();
    },
    moved: (member) => this.send({ type: 'stage', op: 'visitor-move', id: member.id, x: member.x, z: member.z }),
    changed: (member) => this.send({ type: 'stage', op: 'visitor', ...member }),
    closed: (why) => {
      this.record('window', `The room is over: ${why}`);
      this.nudge();
      this.roomChanged();
    },
  });

  private roomState(): object {
    const { room } = this;
    return { type: 'stage', op: 'room', open: room.open, hosting: room.hosting, others: room.members.map((m) => m.name), invite: room.invite };
  }

  /** Tells the page who is in the room, or that there is none: it shows that, and clears visitors away. */
  roomChanged(): void {
    this.send(this.roomState());
    // Everyone already there, which on joining is the host and any earlier guests: they sent no
    // "joined" of their own. Showing one that is already on screen changes nothing.
    for (const member of this.room.members) this.send({ type: 'stage', op: 'visitor', ...member });
  }

  /** Who this copy is in a room: the name its person chose, and the character and looks on screen. */
  roomProfile(name: string): { name: string; character: string; looks: string[] } {
    return { name, character: this.character ?? '', looks: this.lookNow };
  }

  /** Shows this copy's own words to the room over its own character, so the person sees what was sent. */
  showSaid(text: string): void {
    this.send({ type: 'stage', op: 'visitor-say', id: 'me', text });
    this.remember('to-room', text);
  }

  /**
   * A sub-agent shown as a character here says something to the agent that started it. It shows
   * as a speech bubble over that character in this window only, is not spoken, and does not go to
   * a room: a helper talks to its own agent and to no one else.
   */
  helperSay(id: string, name: string, text: string): void {
    this.requireOpenPage();
    this.send({ type: 'stage', op: 'company-say', id, text });
    this.record('helper', text, name);
    this.remember('helper', text, false, name);
    this.nudge();
  }

  /** Opens the history of what was said and shown, in the window, for the person to read. */
  showTranscript(minutes: number): number {
    this.requireOpenPage();
    const { lines } = this.transcript(minutes);
    this.send({ type: 'history', minutes, me: this.room.open ? this.room.myName : '', lines });
    return lines.length;
  }

  /** Something has happened that the agent should hear of now: a listen that is waiting returns. */
  private nudge(): void {
    if (this.heard.length) return;
    if (this.waiter) {
      const resolve = this.waiter;
      this.waiter = null;
      this.setState('thinking');
      resolve(null);
    } else this.nudged = true;
  }
  /** A nudge came with nobody listening: the next listen returns at once. */
  private nudged = false;

  private readonly asks = new Map<number, (yes: boolean) => void>();

  /**
   * Asks the person something in the window that only they may agree to, and resolves with their
   * answer. No answer in time is a no. The agent cannot answer for them: the page takes a click.
   */
  askPerson(title: string, text: string, yes: string, waitMs = 45_000): Promise<boolean> {
    this.requireOpenPage();
    const id = this.nextId++;
    return new Promise<boolean>((resolve) => {
      this.asks.set(id, resolve);
      setTimeout(() => {
        if (!this.asks.delete(id)) return;
        this.send({ type: 'ask-cancel', id });
        resolve(false);
      }, waitMs);
      this.send({ type: 'ask', id, title, text, yes });
    });
  }

  /** Swaps the character on screen for another of the built-in ones. */
  setCharacter(id: string): void {
    this.requireOpenPage();
    this.send({ type: 'stage', op: 'character', id });
  }

  setVoice(provider: string, voice: string | undefined): void {
    this.requireOpenPage();
    this.voice = provider ? { provider, voice } : null;
    this.send({ type: 'stage', op: 'voice', provider, voice });
  }
  private readonly problems: string[] = [];

  // The game open in the window, if any. Its page lives in a frame on the avatar page, which
  // carries the agent's questions and moves in and the game's answers and reports out.
  private game: OpenGame | null = null;
  private gameReady = false;
  private readonly gameWaiting: Array<() => void> = [];
  private readonly gameAsks = new Map<number, (reply: GameReply) => void>();
  /** The game has reported something that wants an answer, and nobody was listening. */
  private gameWaits = false;

  /** The game or app that is open, or null. */
  get opened(): OpenGame | null {
    return this.game;
  }

  private dropGame(): void {
    this.game = null;
    setSecondLanguage(undefined);
    this.gameReady = false;
    this.gameWaits = false;
    for (const pending of this.gameAsks.values()) pending({ ok: false, text: 'The game was closed.' });
    this.gameAsks.clear();
  }

  /** Opens a game in the window and resolves once its page has said it is ready. */
  async openGame(game: OpenGame): Promise<void> {
    this.requireOpenPage();
    this.dropGame();
    this.game = game;
    setSecondLanguage(game.language);
    this.send({ type: 'game', op: 'open', ...game, saved: loadSaved(game) });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.game === game) {
          this.send({ type: 'game', op: 'close' });
          this.dropGame();
        }
        reject(new AvatarUnavailable(`${game.name} did not start: its page never connected to Familiar.`));
      }, 12_000);
      this.gameWaiting.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  /** Closes the game. Returns its name, or null when none was open. */
  closeGame(): string | null {
    const name = this.game?.name ?? null;
    if (name) this.send({ type: 'game', op: 'close' });
    this.dropGame();
    return name;
  }

  /** Asks the game how it stands, or gives it the agent's move. */
  askGame(what: 'status' | 'move', move?: string, by: 'agent' | 'person' = 'agent'): Promise<GameReply> {
    if (!this.game) return Promise.resolve({ ok: false, text: 'Nothing is open.' });
    this.requireOpenPage();
    if (!this.gameReady) return Promise.resolve({ ok: false, text: `${this.game.name} is still loading. Try again in a moment.` });
    // Asking is how the agent takes its turn, so nothing is left waiting on it.
    this.gameWaits = false;
    const req = this.nextId++;
    return new Promise<GameReply>((resolve) => {
      this.gameAsks.set(req, resolve);
      setTimeout(() => {
        if (this.gameAsks.delete(req)) resolve({ ok: false, text: 'The game did not answer in time.' });
      }, 15_000);
      this.send({ type: 'game', op: 'ask', req, what, move, by });
    });
  }

  // The place the characters are in, when the agent has opened one. Kept for a page that reloads.
  private scene: { url: string; light: number; studio: number } | null = null;
  private sceneInfo: SceneInfo | null = null;

  /** Opens a scene and waits a while for the page to say what is in it; null when it has not said yet. */
  async showScene(url: string, light: number, studio: number): Promise<SceneInfo | null> {
    this.requireOpenPage();
    this.scene = { url, light, studio };
    this.sceneInfo = null;
    const problems = this.problems.length;
    this.send({ type: 'stage', op: 'scene', ...this.scene });
    for (let i = 0; i < 80 && !this.sceneInfo && this.problems.length === problems; i++) await new Promise((r) => setTimeout(r, 250));
    return this.sceneInfo;
  }

  /** Returns false when no scene was open. */
  removeScene(): boolean {
    this.requireOpenPage();
    const was = this.scene !== null;
    this.scene = null;
    this.sceneInfo = null;
    this.send({ type: 'stage', op: 'scene-remove' });
    return was;
  }

  /** What the open scene has in it, once the page has loaded it. */
  get sceneNow(): SceneInfo | null {
    return this.scene ? this.sceneInfo : null;
  }

  get inScene(): boolean {
    return this.scene !== null;
  }

  showObject(object: StageObject): void {
    this.requireOpenPage();
    this.objects.set(object.name, object);
    this.send({ type: 'stage', op: 'object', ...object });
  }

  /** Returns the names removed. */
  removeObject(name: string): string[] {
    this.requireOpenPage();
    const gone = [...this.objects.keys()].filter((n) => name === 'all' || n === name);
    for (const n of gone) this.objects.delete(n);
    this.send({ type: 'stage', op: 'remove', name });
    return gone;
  }

  /** Where an object standing in the room is, for putting another on top of it. */
  objectFloor(name: string): { x: number; z: number } | undefined {
    return this.objects.get(name)?.floor;
  }

  objectNames(): string[] {
    return [...this.objects.keys()];
  }

  private readonly echoTests = new Map<number, { resolve: (r: EchoResult) => void; reject: (e: Error) => void }>();

  /**
   * Has the avatar say something with the microphone left open, and reports what
   * the recogniser heard: a measure of how much of its own voice leaks back in.
   */
  echoTest(text: string): Promise<EchoResult> {
    this.requirePage();
    const id = this.nextId++;
    return new Promise<EchoResult>((resolve, reject) => {
      this.echoTests.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.echoTests.delete(id)) reject(new AvatarUnavailable('The echo test did not finish in time.'));
      }, 50_000);
      this.send({ type: 'echo-test', id, text });
    });
  }

  /** How the window is being shown: filling the screen or not, and the camera shot when the page names one. */
  view: { fullscreen: boolean; shot: string | null } = { fullscreen: false, shot: null };
  get microphoneMuted(): boolean {
    return this.micMuted;
  }
  get pageStarted(): boolean {
    return this.ready;
  }

  /**
   * The conversation so far: what the person said, what the character said aloud, and what was
   * shown in speech bubbles (the room, and helpers), oldest first.
   * Kept in memory only, never written anywhere, and gone when the app closes. The oldest lines
   * make room for the newest: at most TRANSCRIPT_LINES lines and TRANSCRIPT_CHARS characters,
   * which is a couple of hours of talk in well under a megabyte.
   */
  private readonly said: TranscriptLine[] = [];
  private saidChars = 0;
  private saidCount = 0;

  private remember(who: TranscriptLine['who'], text: string, interrupted = false, from?: string, heard?: string): void {
    this.said.push({ n: ++this.saidCount, at: Date.now(), who, from, text, interrupted, heard });
    this.saidChars += text.length;
    while (this.said.length > 1 && (this.said.length > TRANSCRIPT_LINES || this.saidChars > TRANSCRIPT_CHARS)) {
      this.saidChars -= this.said.shift()!.text.length;
    }
  }

  /** Lines of the conversation: those after line `after` when given, otherwise those of the last `minutes`. */
  transcript(minutes: number, after?: number): { lines: TranscriptLine[]; first: number; last: number } {
    const since = Date.now() - minutes * 60_000;
    const lines = this.said.filter((l) => (after !== undefined ? l.n > after : l.at >= since));
    return { lines, first: this.said[0]?.n ?? 0, last: this.saidCount };
  }

  // What the page's camera makes of the person. Only words reach here; pictures only through look().
  cameraOn = false;
  /** Whether the person is in front of the camera; null when unknown or the camera is off. */
  present: boolean | null = null;
  /**
   * Everything the person said and did, in the order it happened, until the agent collects it.
   * One queue for both, so a nod before a sentence and a nod after it are told apart.
   */
  private readonly events: PersonEvent[] = [];
  /** When the avatar last started and stopped talking, to place events around its speech. */
  private spokeFrom = 0;
  private spokeUntil = 0;

  private record(kind: PersonEvent['kind'], text: string, from?: string): void {
    this.events.push({ kind, text, at: Date.now(), from });
    if (this.events.length > 40) this.events.shift();
  }
  /** When a gesture that stands as an answer arrived with nobody listening yet. */
  private answeredAt = 0;
  private readonly looks = new Map<number, { resolve: (image: string) => void; reject: (e: Error) => void }>();

  /**
   * What the person said and did since the last call, oldest first, each handed over once.
   * Things the camera noticed more than a minute ago are dropped as stale.
   */
  takeEvents(): { events: PersonEvent[]; spokeFrom: number; spokeUntil: number } {
    const cutoff = Date.now() - 60_000;
    const events = this.events.splice(0).filter((e) => e.kind !== 'seen' || e.at >= cutoff);
    return { events, spokeFrom: this.spokeFrom, spokeUntil: this.spokeUntil };
  }

  /** What the game has reported that the agent has not been given yet, taken out of the queue. */
  takeGameReports(): string[] {
    const mine = this.events.filter((e) => e.kind === 'game');
    for (const e of mine) this.events.splice(this.events.indexOf(e), 1);
    return mine.map((e) => e.text);
  }

  /** One camera frame as a base64 JPEG. */
  look(): Promise<string> {
    this.requirePage();
    const id = this.nextId++;
    return new Promise<string>((resolve, reject) => {
      this.looks.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.looks.delete(id)) reject(new AvatarUnavailable('The camera did not answer in time.'));
      }, 8000);
      this.send({ type: 'look', id });
    });
  }

  /** Passes a live animation adjustment to the page, started or not. */
  /** The id of the character on screen, once the page has said. */
  get onScreen(): string | null {
    return this.character;
  }

  tune(key: string, value: number | null): void {
    this.send({ type: 'stage', op: 'tune', key, value });
  }

  /** One-off page action that leaves nothing to restore: an effect, or a sound starting or stopping. */
  stage(payload: object): void {
    this.requirePage();
    this.send({ type: 'stage', ...payload });
  }

  setLighting(setup: Lighting, seconds: number | undefined, name?: string): void {
    this.requirePage();
    useLighting(setup, name);
    this.send({ type: 'stage', op: 'lighting', setup, seconds });
  }

  setBackdrop(url: string | null): void {
    this.requireOpenPage();
    this.backdrop = url;
    this.send({ type: 'stage', op: 'backdrop', url });
  }

  /** A scripted scene is playing, or has ended: between its lines the character is not shown as thinking. */
  performing(on: boolean): void {
    this.send({ type: 'stage', op: 'performing', on });
  }

  /** Things the page could not show or play since the last call. */
  takeProblems(): string[] {
    return this.problems.splice(0);
  }

  /** Speaks through the avatar and resolves when playback ends or is interrupted. */
  speak(text: string, expression: string | undefined, signal?: AbortSignal, gesture?: string, language?: Language): Promise<SpeakOutcome> {
    this.requirePage();
    setLineLanguage(language);
    this.answeredAt = 0;
    this.spokeFrom = Date.now();
    clearTimeout(this.busyTimer);
    this.spokeUntil = Number.POSITIVE_INFINITY;
    const id = this.nextId++;
    if (this.turn?.deliveredAt !== undefined && this.turn.speakAt === undefined) {
      this.turn.speakAt = Date.now();
      this.turn.speakId = id;
    }
    return new Promise<SpeakOutcome>((resolve, reject) => {
      this.speaking.set(id, { resolve, reject, text });
      signal?.addEventListener(
        'abort',
        () => {
          if (!this.speaking.delete(id)) return;
          this.send({ type: 'stop' });
          reject(new Error('Cancelled.'));
        },
        { once: true },
      );
      this.send({ type: 'speak', id, text, expression, gesture });
    });
  }

  /** True when the person has said something the agent has not been given yet. */
  get hasUnheard(): boolean {
    return this.heard.length > 0;
  }

  /**
   * Resolves with what the person said next, or null after `timeoutMs` of silence.
   * Anything said while the agent was busy is returned immediately.
   */
  listen(timeoutMs: number, signal?: AbortSignal): Promise<string | null> {
    this.requirePage();
    if (this.heard.length > 0) {
      this.nudged = false;
      this.setState('thinking');
      if (this.turn) this.turn.deliveredAt = Date.now();
      return Promise.resolve(this.heard.splice(0).join(' '));
    }
    if (this.gameWaits || this.nudged || Date.now() - this.answeredAt < 4000) {
      this.gameWaits = false;
      this.nudged = false;
      this.answeredAt = 0;
      this.setState('thinking');
      return Promise.resolve(null);
    }
    clearTimeout(this.busyTimer);
    this.setState('listening');
    return new Promise<string | null>((resolve) => {
      const done = (text: string | null) => {
        clearTimeout(timer);
        if (this.waiter === done) this.waiter = null;
        resolve(text);
      };
      const timer = setTimeout(() => done(null), timeoutMs);
      signal?.addEventListener('abort', () => done(null), { once: true });
      // A second listener replaces the first, which returns as silence.
      this.waiter?.(null);
      this.waiter = done;
    });
  }
}
