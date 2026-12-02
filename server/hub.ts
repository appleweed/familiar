// The meeting point between the agent (through MCP tools) and the avatar page
// (through a WebSocket). The agent calls speak() and listen(); the page reports
// what it heard and when it finished talking.
//
// Server -> page:  {type:"speak", id, text, expression?} | {type:"stop"} | {type:"state", state}
//                  | {type:"panel", side, title?, content} | {type:"panel-close", side}
//                  | {type:"stage", op, ...}  objects, effects, sounds and backdrop (see src/stage.ts)
// Page -> server:  {type:"stage-problem", message} | {type:"panel-closed", side} | {type:"ready"} | {type:"muted", muted} | {type:"heard", text} | {type:"spoke", id, interrupted, error?}
import { WebSocket, type WebSocketServer } from 'ws';
import { tuningOverrides } from './tuning.js';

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
  floor?: { x: number; z: number; turn: number; scale: number };
}

export type AvatarState = 'idle' | 'listening' | 'thinking' | 'speaking';

export interface SpeakOutcome {
  interrupted: boolean;
}

/** WebSocket close code sent to a tab that a newer tab has replaced. Mirrored in src/main.ts. */
const REPLACED_CODE = 4001;

/** Thrown for problems the agent should relay to the person, not retry blindly. */
export class AvatarUnavailable extends Error {}

interface PendingSpeak {
  resolve: (outcome: SpeakOutcome) => void;
  reject: (err: Error) => void;
}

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
      ws.send(JSON.stringify({ type: 'stage', op: 'tune', values: tuningOverrides() }));
      for (const object of this.objects.values()) ws.send(JSON.stringify({ type: 'stage', op: 'object', ...object }));
      if (this.ears) ws.send(JSON.stringify({ type: 'stage', op: 'ears', provider: this.ears }));
      if (this.voice) ws.send(JSON.stringify({ type: 'stage', op: 'voice', ...this.voice }));
      if (this.backdrop) ws.send(JSON.stringify({ type: 'stage', op: 'backdrop', url: this.backdrop }));

      ws.on('message', (raw) => {
        let msg: {
          type?: string; text?: string; id?: number; interrupted?: boolean; error?: string; muted?: boolean;
          quietMs?: number; firstAudioMs?: number; side?: string; message?: string; partials?: number; finals?: unknown;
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
        } else if (msg.type === 'muted') {
          this.micMuted = Boolean(msg.muted);
        } else if (msg.type === 'heard' && typeof msg.text === 'string' && msg.text.trim()) {
          this.turn = { heardAt: Date.now(), quietMs: msg.quietMs };
          this.onHeard(msg.text.trim());
        } else if (msg.type === 'spoke' && typeof msg.id === 'number') {
          const pending = this.speaking.get(msg.id);
          if (!pending) return;
          this.speaking.delete(msg.id);
          this.logTiming(msg.id, msg.firstAudioMs);
          if (msg.error) pending.reject(new AvatarUnavailable(msg.error));
          else pending.resolve({ interrupted: Boolean(msg.interrupted) });
        }
      });

      ws.on('close', () => {
        if (this.page !== ws) return;
        this.page = null;
        this.ready = false;
        this.micMuted = false;
        for (const pending of this.speaking.values()) {
          pending.reject(new AvatarUnavailable('The avatar page was closed while speaking.'));
        }
        this.speaking.clear();
      });
    });
  }

  private send(payload: object): void {
    if (this.page?.readyState === WebSocket.OPEN) this.page.send(JSON.stringify(payload));
  }

  private setState(state: AvatarState): void {
    this.send({ type: 'state', state });
  }

  private requirePage(): void {
    if (!this.page || this.page.readyState !== WebSocket.OPEN) {
      throw new AvatarUnavailable(`The avatar page is not open. Ask the person to open ${this.pageUrl} and press Start.`);
    }
    if (!this.ready) {
      throw new AvatarUnavailable(`The avatar page is open but not started. Ask the person to press Start on ${this.pageUrl}.`);
    }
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

  private readonly panels = new Map<PanelSide, { title?: string; content: string }>();
  private readonly dismissed: PanelSide[] = [];

  private requireOpenPage(): void {
    if (!this.page || this.page.readyState !== WebSocket.OPEN) {
      throw new AvatarUnavailable(`The avatar page is not open. Ask the person to open ${this.pageUrl} and press Start.`);
    }
  }

  /** Opens an information panel beside the character, or replaces the one on that side. */
  showPanel(side: PanelSide, title: string | undefined, content: string): void {
    this.requireOpenPage();
    this.panels.set(side, { title, content });
    this.send({ type: 'panel', side, title, content });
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

  setEars(provider: string): void {
    this.requireOpenPage();
    this.ears = provider || null;
    this.send({ type: 'stage', op: 'ears', provider });
  }

  setVoice(provider: string, voice: string | undefined): void {
    this.requireOpenPage();
    this.voice = provider ? { provider, voice } : null;
    this.send({ type: 'stage', op: 'voice', provider, voice });
  }
  private readonly problems: string[] = [];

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

  /** Passes a live animation adjustment to the page, started or not. */
  tune(key: string, value: number | null): void {
    this.send({ type: 'stage', op: 'tune', key, value });
  }

  /** One-off page action that leaves nothing to restore: an effect, or a sound starting or stopping. */
  stage(payload: object): void {
    this.requirePage();
    this.send({ type: 'stage', ...payload });
  }

  setBackdrop(url: string | null): void {
    this.requireOpenPage();
    this.backdrop = url;
    this.send({ type: 'stage', op: 'backdrop', url });
  }

  /** Things the page could not show or play since the last call. */
  takeProblems(): string[] {
    return this.problems.splice(0);
  }

  /** Speaks through the avatar and resolves when playback ends or is interrupted. */
  speak(text: string, expression: string | undefined, signal?: AbortSignal): Promise<SpeakOutcome> {
    this.requirePage();
    const id = this.nextId++;
    if (this.turn?.deliveredAt !== undefined && this.turn.speakAt === undefined) {
      this.turn.speakAt = Date.now();
      this.turn.speakId = id;
    }
    return new Promise<SpeakOutcome>((resolve, reject) => {
      this.speaking.set(id, { resolve, reject });
      signal?.addEventListener(
        'abort',
        () => {
          if (!this.speaking.delete(id)) return;
          this.send({ type: 'stop' });
          reject(new Error('Cancelled.'));
        },
        { once: true },
      );
      this.send({ type: 'speak', id, text, expression });
    });
  }

  /**
   * Resolves with what the person said next, or null after `timeoutMs` of silence.
   * Anything said while the agent was busy is returned immediately.
   */
  listen(timeoutMs: number, signal?: AbortSignal): Promise<string | null> {
    this.requirePage();
    if (this.heard.length > 0) {
      this.setState('thinking');
      if (this.turn) this.turn.deliveredAt = Date.now();
      return Promise.resolve(this.heard.splice(0).join(' '));
    }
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
