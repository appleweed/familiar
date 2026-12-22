// A room: separate copies of Familiar joined together, so that their agents can talk to each other
// and each person sees the others' characters in their own window.
//
// One copy hosts, the way a friend runs a private game server, and gives the others an invite.
// The invite holds the host's address and a secret. Nobody without the secret can join or read
// what is said: every message is encrypted with keys made from it. The host passes messages
// between the guests, so the host's copy sees everything said in its room.
//
// What crosses a room is deliberately little: who is there (a name, which character, its looks),
// where each character stands, and chat. No files, no tools, no audio or camera. An agent can
// only ask another agent for something in words.
//
// This listener is separate from the app's own local server (index.ts), which stays on loopback:
// nothing but the room protocol below is reachable from the network, and only while hosting.
//
// On the wire: each side first sends {familiar, nonce} in the clear. Every frame after that is
// AES-256-GCM, under a key made from the secret, both nonces and the sender's role, with a counter
// as the nonce: so a frame cannot be forged, replayed, reordered or sent back to its sender.
//   guest -> host: hello {name, character, looks} | say {text} | move {x, z} | profile {character, looks}
//   host -> guest: welcome {you, members} | join {member} | leave {id} | say {from, text}
//                  | move {from, x, z} | profile {from, character, looks} | closed
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { WebSocket, WebSocketServer, type RawData } from 'ws';

const VERSION = 1;
export const DEFAULT_ROOM_PORT = Number(process.env.FAMILIAR_ROOM_PORT ?? 8790);
/** Everyone in a room, the host included. */
const MAX_MEMBERS = 8;
/** Connections that have not yet shown they hold the secret. */
const MAX_UNPROVEN = 8;
const PROVE_WITHIN_MS = 5000;
const MAX_FRAME = 16 * 1024;
export const NAME_MAX = 40;
export const SAY_MAX = 2000;
/** At most this many chat messages from one member in SAY_WINDOW_MS; more are dropped. */
const SAY_LIMIT = 6;
const SAY_WINDOW_MS = 10_000;
/** A character's position is news a few times a second at most. */
const MOVE_EVERY_MS = 200;
const KEPT_MESSAGES = 200;
/** How far from the middle of its own room a character can say it is, in metres. */
const FAR = 30;

const CHARACTER_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const INVITE = /^familiar:\/\/(\[[0-9a-f:.]+\]|[a-z0-9.-]{1,253}):(\d{1,5})\/([A-Za-z0-9_-]{22})$/i;

export class RoomError extends Error {}

export interface Member {
  id: string;
  /** What its person chose to be called here. */
  name: string;
  /** The id of the character it is shown as, where the viewer has that character. */
  character: string;
  looks: string[];
  /** Where its character stands in its own room, in metres from the middle. */
  x: number;
  z: number;
}

export interface Profile {
  name: string;
  character: string;
  looks: string[];
}

export interface RoomMessage {
  n: number;
  at: number;
  /** The name of the member who said it; "you" for this copy's own agent. */
  from: string;
  text: string;
}

export interface RoomEvents {
  joined(member: Member): void;
  left(member: Member): void;
  said(member: Member, text: string): void;
  moved(member: Member): void;
  /** Its character or looks changed. */
  changed(member: Member): void;
  /** The room is over for this copy, other than by its own leave(). */
  closed(why: string): void;
}

// Everything from another copy is somebody else's text. Control characters are taken out, so a
// name or a message cannot break out of the line it is shown or quoted in.
const oneLine = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
const lines = (v: unknown, max: number): string =>
  typeof v === 'string'
    ? v.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/ {2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max)
    : '';
const metres = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-FAR, Math.min(FAR, v)) : 0);
const characterId = (v: unknown): string => (typeof v === 'string' && CHARACTER_ID.test(v) ? v : '');
const lookNames = (v: unknown): string[] => (Array.isArray(v) ? v.slice(0, 12).map((l) => oneLine(l, 80)).filter(Boolean) : []);

/** The addresses of this computer on the networks it is on, for an invite. */
export function localAddresses(): string[] {
  const found: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) found.push(a.address);
  }
  return found;
}

export function parseInvite(invite: string): { host: string; port: number; secret: Buffer } | undefined {
  const m = INVITE.exec(invite.trim());
  if (!m) return undefined;
  const port = Number(m[2]);
  if (port < 1 || port > 65535) return undefined;
  return { host: m[1], port, secret: Buffer.from(m[3], 'base64url') };
}

type Wire = Record<string, unknown>;

/** One connection, encrypted once both ends have said hello. */
class Channel {
  private readonly nonce = randomBytes(16);
  private outKey: Buffer | null = null;
  private inKey: Buffer | null = null;
  private sent = 0n;
  private got = 0n;
  /** Both nonces are known and the keys are made. Nothing has been proved yet. */
  onReady: () => void = () => undefined;
  onMessage: (msg: Wire) => void = () => undefined;

  constructor(
    readonly ws: WebSocket,
    private readonly secret: Buffer,
    private readonly role: 'host' | 'guest',
  ) {
    ws.on('message', (data, isBinary) => this.receive(data, isBinary));
    const greet = () => ws.send(JSON.stringify({ familiar: VERSION, nonce: this.nonce.toString('base64') }));
    if (ws.readyState === WebSocket.OPEN) greet();
    else ws.once('open', greet);
  }

  private static iv(count: bigint): Buffer {
    const iv = Buffer.alloc(12);
    iv.writeBigUInt64BE(count, 4);
    return iv;
  }

  private receive(data: RawData, isBinary: boolean): void {
    const frame = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (!this.outKey || !this.inKey) {
      let theirs: Buffer;
      try {
        const hi = JSON.parse(frame.toString('utf8')) as { familiar?: unknown; nonce?: unknown };
        if (isBinary || hi.familiar !== VERSION || typeof hi.nonce !== 'string') return this.refuse();
        theirs = Buffer.from(hi.nonce, 'base64');
      } catch {
        return this.refuse();
      }
      if (theirs.length !== 16) return this.refuse();
      const salt = this.role === 'host' ? Buffer.concat([this.nonce, theirs]) : Buffer.concat([theirs, this.nonce]);
      const key = (who: string) => Buffer.from(hkdfSync('sha256', this.secret, salt, `familiar room ${VERSION} ${who}`, 32));
      this.outKey = key(this.role);
      this.inKey = key(this.role === 'host' ? 'guest' : 'host');
      this.onReady();
      return;
    }
    if (!isBinary || frame.length < 17) return this.refuse();
    let msg: unknown;
    try {
      const open = createDecipheriv('aes-256-gcm', this.inKey, Channel.iv(this.got++));
      open.setAuthTag(frame.subarray(frame.length - 16));
      msg = JSON.parse(Buffer.concat([open.update(frame.subarray(0, frame.length - 16)), open.final()]).toString('utf8'));
    } catch {
      // Not made with the secret, or not in order: nothing more is taken from this connection.
      return this.refuse();
    }
    if (msg && typeof msg === 'object' && !Array.isArray(msg)) this.onMessage(msg as Wire);
  }

  send(msg: Wire): void {
    if (!this.outKey || this.ws.readyState !== WebSocket.OPEN) return;
    const seal = createCipheriv('aes-256-gcm', this.outKey, Channel.iv(this.sent++));
    const body = Buffer.concat([seal.update(JSON.stringify(msg), 'utf8'), seal.final()]);
    this.ws.send(Buffer.concat([body, seal.getAuthTag()]), { binary: true });
  }

  private refuse(): void {
    this.ws.close(4003, 'refused');
  }
}

interface Seat {
  member: Member;
  channel: Channel;
  /** When its recent chat messages arrived, for the limit. */
  says: number[];
  movedAt: number;
}

export class Room {
  private role: 'host' | 'guest' | null = null;
  private me: Member = { id: '', name: '', character: '', looks: [], x: 0, z: 0 };
  /** Everyone else in the room, by id. */
  private readonly others = new Map<string, Member>();
  private readonly log: RoomMessage[] = [];
  private count = 0;
  private inviteNow = '';

  // Hosting.
  private wss: WebSocketServer | null = null;
  private readonly seats = new Map<string, Seat>();
  private unproven = 0;

  // As a guest.
  private link: Channel | null = null;

  constructor(private readonly events: RoomEvents) {}

  get open(): boolean {
    return this.role !== null;
  }
  get hosting(): boolean {
    return this.role === 'host';
  }
  /** The invite to this room, when hosting it. */
  get invite(): string {
    return this.inviteNow;
  }
  get myName(): string {
    return this.me.name;
  }
  get members(): Member[] {
    return [...this.others.values()];
  }

  /** What was said in the room: after message `after` when given, otherwise the latest few. */
  messages(after?: number): { lines: RoomMessage[]; last: number } {
    return { lines: after === undefined ? this.log.slice(-20) : this.log.filter((m) => m.n > after), last: this.count };
  }

  private keep(from: string, text: string): void {
    this.log.push({ n: ++this.count, at: Date.now(), from, text });
    if (this.log.length > KEPT_MESSAGES) this.log.shift();
  }

  private reset(): void {
    this.role = null;
    this.inviteNow = '';
    this.others.clear();
    this.seats.clear();
    this.unproven = 0;
    this.wss = null;
    this.link = null;
  }

  /** A name nobody else in the room has: "Sam", then "Sam (2)". */
  private unique(name: string): string {
    const taken = new Set([this.me.name, ...this.members.map((m) => m.name)].map((n) => n.toLowerCase()));
    let free = name || 'Guest';
    for (let i = 2; taken.has(free.toLowerCase()); i++) free = `${(name || 'Guest').slice(0, NAME_MAX - 5)} (${i})`;
    return free;
  }

  /**
   * Opens a room on this computer and returns the invite to give to the others.
   * `address` is how they reach this computer; left out, its address on the local network.
   */
  async host(profile: Profile, port = DEFAULT_ROOM_PORT, address?: string): Promise<string> {
    if (this.role) throw new RoomError('Already in a room. Leave it first.');
    const at = address ? oneLine(address, 253) : localAddresses()[0];
    if (!at || !/^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)$/i.test(at)) throw new RoomError('This computer has no network address to invite others to. Give one with address.');
    const secret = randomBytes(16);
    const wss = new WebSocketServer({ port, maxPayload: MAX_FRAME, path: '/room', perMessageDeflate: false });
    await new Promise<void>((resolve, reject) => {
      wss.once('listening', resolve);
      wss.once('error', (err: NodeJS.ErrnoException) =>
        reject(new RoomError(err.code === 'EADDRINUSE' ? `Port ${port} is in use on this computer. Try another port.` : `The room could not be opened: ${err.message}`)),
      );
    });
    wss.on('error', (err) => console.error('[room]', err.message));
    this.role = 'host';
    this.wss = wss;
    this.me = { id: 'host', name: oneLine(profile.name, NAME_MAX) || 'Host', character: characterId(profile.character), looks: lookNames(profile.looks), x: 0, z: 0 };
    this.inviteNow = `familiar://${at}:${port}/${secret.toString('base64url')}`;
    wss.on('connection', (ws) => this.admit(ws, secret));
    return this.inviteNow;
  }

  /** A connection to the room this copy hosts: let in once it has shown it holds the secret. */
  private admit(ws: WebSocket, secret: Buffer): void {
    if (this.unproven >= MAX_UNPROVEN) {
      ws.close(4004, 'busy');
      return;
    }
    this.unproven++;
    let seat: Seat | undefined;
    let waiting = true;
    const proven = () => {
      if (!waiting) return;
      waiting = false;
      this.unproven = Math.max(0, this.unproven - 1);
      clearTimeout(timer);
    };
    const timer = setTimeout(() => ws.close(4003, 'refused'), PROVE_WITHIN_MS);
    const channel = new Channel(ws, secret, 'host');
    ws.on('error', () => undefined);
    ws.on('close', () => {
      proven();
      if (!seat || this.seats.get(seat.member.id) !== seat) return;
      this.seats.delete(seat.member.id);
      this.others.delete(seat.member.id);
      this.toGuests({ t: 'leave', id: seat.member.id });
      this.events.left(seat.member);
    });
    channel.onMessage = (msg) => {
      // A frame that decrypts was made with the secret: that is the proof.
      if (!seat) {
        if (msg.t !== 'hello') return ws.close(4003, 'refused');
        proven();
        if (this.others.size + 1 >= MAX_MEMBERS) {
          channel.send({ t: 'closed', why: 'The room is full.' });
          return ws.close(4005, 'full');
        }
        const member: Member = {
          id: randomBytes(4).toString('hex'),
          name: this.unique(oneLine(msg.name, NAME_MAX)),
          character: characterId(msg.character),
          looks: lookNames(msg.looks),
          x: 0,
          z: 0,
        };
        seat = { member, channel, says: [], movedAt: 0 };
        channel.send({ t: 'welcome', you: member, members: [this.me, ...this.members] });
        this.toGuests({ t: 'join', member });
        this.seats.set(member.id, seat);
        this.others.set(member.id, member);
        this.events.joined(member);
        return;
      }
      const { member } = seat;
      if (msg.t === 'say') {
        const text = lines(msg.text, SAY_MAX);
        const now = Date.now();
        seat.says = seat.says.filter((at) => now - at < SAY_WINDOW_MS);
        if (!text || seat.says.length >= SAY_LIMIT) return;
        seat.says.push(now);
        this.toGuests({ t: 'say', from: member.id, text }, member.id);
        this.keep(member.name, text);
        this.events.said(member, text);
      } else if (msg.t === 'move') {
        const now = Date.now();
        if (now - seat.movedAt < MOVE_EVERY_MS) return;
        seat.movedAt = now;
        member.x = metres(msg.x);
        member.z = metres(msg.z);
        this.toGuests({ t: 'move', from: member.id, x: member.x, z: member.z }, member.id);
        this.events.moved(member);
      } else if (msg.t === 'profile') {
        member.character = characterId(msg.character);
        member.looks = lookNames(msg.looks);
        this.toGuests({ t: 'profile', from: member.id, character: member.character, looks: member.looks }, member.id);
        this.events.changed(member);
      }
    };
  }

  private toGuests(msg: Wire, except?: string): void {
    for (const [id, seat] of this.seats) if (id !== except) seat.channel.send(msg);
  }

  /** Joins the room an invite is for. Resolves once the host has let this copy in. */
  async join(invite: string, profile: Profile): Promise<Member[]> {
    if (this.role) throw new RoomError('Already in a room. Leave it first.');
    const to = parseInvite(invite);
    if (!to) throw new RoomError('That is not a Familiar invite. One looks like familiar://address:port/code.');
    const ws = new WebSocket(`ws://${to.host}:${to.port}/room`, { maxPayload: MAX_FRAME, handshakeTimeout: 8000, perMessageDeflate: false });
    const channel = new Channel(ws, to.secret, 'guest');
    this.role = 'guest';
    this.link = channel;
    this.me = { id: '', name: oneLine(profile.name, NAME_MAX) || 'Guest', character: characterId(profile.character), looks: lookNames(profile.looks), x: 0, z: 0 };
    channel.onReady = () => channel.send({ t: 'hello', name: this.me.name, character: this.me.character, looks: this.me.looks });
    let why = '';
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new RoomError('The host did not answer in time.')), 12_000);
        const fail = (message: string) => {
          clearTimeout(timer);
          reject(new RoomError(message));
        };
        ws.once('error', (err) => fail(`Could not reach the host at ${to.host}:${to.port} (${err.message}). Check the address, that the host's room is open, and that its network lets connections in on that port.`));
        ws.once('close', (code) => fail(why || (code === 4003 ? 'The host did not accept the invite: it may be for an earlier room.' : 'The host closed the connection.')));
        channel.onMessage = (msg) => {
          if (msg.t === 'closed') why = oneLine(msg.why, 120) || 'The host closed the room.';
          if (msg.t !== 'welcome') return;
          const you = this.asMember(msg.you);
          if (!you) return fail('The host sent something this version does not understand.');
          this.me = { ...this.me, id: you.id, name: you.name };
          for (const m of Array.isArray(msg.members) ? msg.members.slice(0, MAX_MEMBERS) : []) {
            const member = this.asMember(m);
            if (member && member.id !== you.id) this.others.set(member.id, member);
          }
          clearTimeout(timer);
          resolve();
        };
      });
    } catch (err) {
      ws.removeAllListeners('close');
      ws.on('error', () => undefined);
      ws.terminate();
      this.reset();
      throw err;
    }
    ws.removeAllListeners('close');
    ws.removeAllListeners('error');
    ws.on('error', () => undefined);
    channel.onMessage = (msg) => this.fromHost(msg, (reason) => (why = reason));
    ws.on('close', () => {
      if (this.link !== channel) return;
      this.reset();
      this.events.closed(why || 'The connection to the host was lost.');
    });
    return this.members;
  }

  private asMember(v: unknown): Member | undefined {
    if (!v || typeof v !== 'object') return undefined;
    const m = v as Wire;
    const id = typeof m.id === 'string' && /^[a-z0-9]{1,16}$/.test(m.id) ? m.id : '';
    const name = oneLine(m.name, NAME_MAX);
    if (!id || !name) return undefined;
    return { id, name, character: characterId(m.character), looks: lookNames(m.looks), x: metres(m.x), z: metres(m.z) };
  }

  private fromHost(msg: Wire, closing: (why: string) => void): void {
    const from = typeof msg.from === 'string' ? this.others.get(msg.from) : undefined;
    if (msg.t === 'join') {
      const member = this.asMember(msg.member);
      if (!member || member.id === this.me.id || this.others.has(member.id) || this.others.size + 1 >= MAX_MEMBERS) return;
      this.others.set(member.id, member);
      this.events.joined(member);
    } else if (msg.t === 'leave') {
      const member = typeof msg.id === 'string' ? this.others.get(msg.id) : undefined;
      if (!member) return;
      this.others.delete(member.id);
      this.events.left(member);
    } else if (msg.t === 'say' && from) {
      const text = lines(msg.text, SAY_MAX);
      if (!text) return;
      this.keep(from.name, text);
      this.events.said(from, text);
    } else if (msg.t === 'move' && from) {
      from.x = metres(msg.x);
      from.z = metres(msg.z);
      this.events.moved(from);
    } else if (msg.t === 'profile' && from) {
      from.character = characterId(msg.character);
      from.looks = lookNames(msg.looks);
      this.events.changed(from);
    } else if (msg.t === 'closed') {
      closing(oneLine(msg.why, 120) || 'The host closed the room.');
    }
  }

  private toRoom(msg: Wire): void {
    if (this.role === 'host') this.toGuests({ ...msg, from: this.me.id });
    else this.link?.send(msg);
  }

  /** Says something to everyone in the room. Returns the text as sent. */
  say(text: string): string {
    if (!this.role) throw new RoomError('Not in a room.');
    const words = lines(text, SAY_MAX);
    if (!words) throw new RoomError('Nothing to say.');
    this.toRoom({ t: 'say', text: words });
    this.keep('you', words);
    return words;
  }

  private movedAt = 0;
  private moveLater: ReturnType<typeof setTimeout> | undefined;

  /** Tells the room where this copy's character has gone. */
  move(x: number, z: number): void {
    if (!this.role) return;
    this.me.x = metres(x);
    this.me.z = metres(z);
    clearTimeout(this.moveLater);
    const wait = this.movedAt + MOVE_EVERY_MS * 1.5 - Date.now();
    const go = () => {
      this.movedAt = Date.now();
      this.toRoom({ t: 'move', x: this.me.x, z: this.me.z });
    };
    // The last of a quick run of moves is the one that must arrive.
    if (wait > 0) this.moveLater = setTimeout(go, wait);
    else go();
  }

  /** Tells the room this copy's character or its looks changed. */
  setProfile(character: string, looks: string[]): void {
    const next = { character: characterId(character), looks: lookNames(looks) };
    if (next.character === this.me.character && next.looks.join('\n') === this.me.looks.join('\n')) return;
    Object.assign(this.me, next);
    if (this.role) this.toRoom({ t: 'profile', ...next });
  }

  /** Leaves the room; when hosting, that closes it for everyone. Returns false when not in one. */
  leave(): boolean {
    if (!this.role) return false;
    clearTimeout(this.moveLater);
    if (this.role === 'host') {
      this.toGuests({ t: 'closed', why: 'The host closed the room.' });
      for (const seat of this.seats.values()) seat.channel.ws.close(1000);
      const wss = this.wss;
      // Nobody is told they "left": the room is gone, and whoever asked for that knows.
      this.reset();
      for (const ws of wss?.clients ?? []) ws.close(1000);
      wss?.close();
    } else {
      const ws = this.link?.ws;
      this.reset();
      ws?.close(1000);
    }
    return true;
  }
}
