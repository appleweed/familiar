// Checks a room end to end on this computer: a host and two guests, and who may not get in.
//   npx tsx server/room.test.ts
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { parseInvite, Room, type Member, type RoomEvents } from './room.js';

const PORT = 18790 + Math.floor(Math.random() * 500);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

function copy(label: string) {
  const seen: string[] = [];
  const events: RoomEvents = {
    joined: (m: Member) => seen.push(`joined ${m.name}`),
    left: (m: Member) => seen.push(`left ${m.name}`),
    said: (m: Member, text: string) => seen.push(`${m.name}: ${text}`),
    moved: (m: Member) => seen.push(`moved ${m.name} ${m.x},${m.z}`),
    changed: (m: Member) => seen.push(`changed ${m.name} ${m.character}`),
    closed: (why: string) => seen.push(`closed ${why}`),
  };
  return { label, seen, room: new Room(events) };
}

const host = copy('host');
const ann = copy('ann');
const ben = copy('ben');

const invite = await host.room.host({ name: 'Hana', character: 'rain', looks: [] }, PORT, '127.0.0.1');
assert.match(invite, /^familiar:\/\/127\.0\.0\.1:\d+\/[\w-]{22}$/);
assert.ok(parseInvite(invite));
assert.equal(parseInvite('familiar://127.0.0.1:99999/aaaaaaaaaaaaaaaaaaaaaa'), undefined);
assert.equal(parseInvite('http://127.0.0.1:8790/aaaaaaaaaaaaaaaaaaaaaa'), undefined);

// Two guests, the second asking for a name that is taken.
assert.deepEqual((await ann.room.join(invite, { name: 'Ann', character: 'rain', looks: [] })).map((m) => m.name), ['Hana']);
const there = await ben.room.join(invite, { name: 'ann', character: 'Not An Id!', looks: ['Hair: Red'] });
assert.deepEqual(there.map((m) => m.name).sort(), ['Ann', 'Hana']);
await pause(100);
assert.equal(ben.room.myName, 'ann (2)');
assert.deepEqual(host.seen, ['joined Ann', 'joined ann (2)']);
assert.deepEqual(ann.seen, ['joined ann (2)']);
assert.equal(host.room.members.find((m) => m.name === 'ann (2)')?.character, '', 'a character id that is not one is dropped');

// Chat reaches everyone but the one who said it, under the name the host gave.
ann.room.say('Hello\u0007 from Ann\u2028second line');
host.room.say('Welcome.');
await pause(100);
assert.ok(host.seen.includes('Ann: Hello from Ann second line'));
assert.ok(ben.seen.includes('Ann: Hello from Ann second line'));
assert.ok(ann.seen.includes('Hana: Welcome.') && ben.seen.includes('Hana: Welcome.'));
assert.ok(!ann.seen.some((s) => s.startsWith('Ann:')));
assert.deepEqual(ann.room.messages().lines.map((m) => m.from), ['you', 'Hana']);

// Moves and a change of character.
ben.room.move(1.5, -400);
ben.room.setProfile('willow', []);
await pause(100);
assert.ok(host.seen.includes('moved ann (2) 1.5,-30') && ann.seen.includes('moved ann (2) 1.5,-30'));
assert.ok(ann.seen.includes('changed ann (2) willow'));

// Too much chat at once is dropped, not passed on.
const before = host.seen.length;
for (let i = 0; i < 30; i++) ben.room.say(`spam ${i}`);
await pause(150);
assert.ok(host.seen.length - before <= 6, 'a flood is cut off');

// Without the secret: a wrong invite is refused, and so is a plain socket that never proves itself.
const stranger = copy('stranger');
const wrong = invite.replace(/[\w-]{22}$/, 'A'.repeat(22));
await assert.rejects(stranger.room.join(wrong, { name: 'Eve', character: '', looks: [] }), /did not accept the invite/);
assert.equal(stranger.room.open, false);
const raw = new WebSocket(`ws://127.0.0.1:${PORT}/room`);
const closed = new Promise<number>((resolve) => raw.on('close', resolve));
raw.on('open', () => {
  raw.send(JSON.stringify({ familiar: 1, nonce: Buffer.alloc(16).toString('base64') }));
  raw.send(Buffer.alloc(64), { binary: true });
});
assert.equal(await closed, 4003);
assert.equal(host.room.members.length, 2, 'nobody was let in');
assert.ok(!host.seen.some((s) => s.includes('Eve')));

// A guest leaving, then the host closing the room.
ann.room.leave();
await pause(100);
assert.ok(host.seen.includes('left Ann') && ben.seen.includes('left Ann'));
assert.ok(!ann.seen.some((s) => s.startsWith('closed')), 'leaving is not reported back to the one who left');
host.room.leave();
await pause(150);
assert.ok(ben.seen.includes('closed The host closed the room.'));
assert.equal(ben.room.open, false);
assert.equal(host.room.open, false);
await assert.rejects(stranger.room.join(invite, { name: 'Late', character: '', looks: [] }), /Could not reach the host/);

console.log('room: all checks passed');
