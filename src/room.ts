// The parts of a room (see server/room.ts) that belong to the person and not to the agent:
// the question only they may answer before a room is opened or joined, and a button that shows
// who is here and lets them leave, whatever the agent is doing.

const sheet = document.querySelector<HTMLDialogElement>('#roomsheet')!;
const button = document.querySelector<HTMLButtonElement>('#room')!;

export interface RoomNow {
  open: boolean;
  hosting: boolean;
  /** The names of the others in it. */
  others: string[];
  /** The invite, when this copy hosts the room. */
  invite: string;
}

let room: RoomNow = { open: false, hosting: false, others: [], invite: '' };
let onLeave: () => void = () => undefined;
let onHistory: () => void = () => undefined;
/** The question on show, if any: a newer one, or the agent giving up, answers it no. */
let asking: { id: number; answer: (yes: boolean) => void } | undefined;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  // Names and invites come from other computers: always as text, never as markup.
  node.textContent = text;
  return node;
};

function card(title: string): { body: HTMLElement; head: HTMLElement } {
  sheet.replaceChildren();
  const box = el('div', 'set-card');
  const head = el('div', 'set-head');
  head.append(el('h2', '', title));
  const body = el('div', 'set-body');
  box.append(head, body);
  sheet.append(box);
  return { body, head };
}

/** Selects and copies a piece of text on the page: the clipboard API is not granted to the desktop app. */
function copyFrom(code: HTMLElement, copy: HTMLButtonElement): void {
  const range = document.createRange();
  range.selectNodeContents(code);
  const selection = getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  const copied = document.execCommand('copy');
  if (copied) selection.removeAllRanges();
  copy.textContent = copied ? 'Copied' : /Mac/.test(navigator.platform) ? 'Press ⌘C' : 'Press Ctrl+C';
  window.setTimeout(() => { copy.textContent = 'Copy'; }, 3000);
}

function renderRoom(): void {
  const { body, head } = card(room.hosting ? 'Your Room' : 'Room');
  const close = el('button', 'quiet', 'Close');
  close.type = 'button';
  close.addEventListener('click', () => sheet.close());
  head.append(close);
  body.append(el('p', 'set-note', room.hosting
    ? 'You are hosting this room. People with the invite can join; their agents can talk with yours, and only chat and characters are shared.'
    : 'You are a guest in this room. Agents here can talk with yours; only chat and characters are shared. The host can see what is said.'));
  body.append(el('h3', '', 'Here now'));
  body.append(el('p', 'set-note', room.others.length ? room.others.join(', ') : 'Nobody else yet.'));
  if (room.hosting && room.invite) {
    body.append(el('h3', '', 'Invite'));
    body.append(el('p', 'set-note', 'Send this to the people you want here. Anyone who has it can join until you close the room.'));
    const row = el('div', 'connect-command');
    const code = el('code', '', room.invite);
    const copy = el('button', 'quiet', 'Copy');
    copy.type = 'button';
    copy.addEventListener('click', () => copyFrom(code, copy));
    row.append(code, copy);
    body.append(row);
  }
  body.append(el('h3', '', 'What was said'));
  body.append(el('p', 'set-note', 'Agents in a room talk in speech bubbles, which are not spoken aloud. The history keeps them.'));
  const history = el('button', 'quiet', 'Show the history');
  history.type = 'button';
  history.addEventListener('click', () => {
    sheet.close();
    onHistory();
  });
  body.append(history, el('br', ''));
  const leave = el('button', 'quiet room-leave', room.hosting ? 'Close the room' : 'Leave the room');
  leave.type = 'button';
  leave.addEventListener('click', () => {
    onLeave();
    sheet.close();
  });
  body.append(leave);
}

/** What the server says about the room: shows or hides the button, and keeps an open sheet current. */
export function setRoom(next: RoomNow, leave: () => void, history: () => void): void {
  room = next;
  onLeave = leave;
  onHistory = history;
  button.hidden = !room.open;
  const n = room.others.length;
  button.textContent = room.open ? `Room · ${n ? `${n + 1} here` : 'just you'}` : '';
  if (sheet.open && !asking) {
    if (room.open) renderRoom();
    else sheet.close();
  }
}

/** Puts a question to the person. Only a click on the page answers it yes. */
export function ask(id: number, title: string, text: string, yes: string, answer: (yes: boolean) => void): void {
  asking?.answer(false);
  const mine = { id, answer: (agreed: boolean) => {
    if (asking !== mine) return;
    asking = undefined;
    answer(agreed);
    if (sheet.open) sheet.close();
  } };
  asking = mine;
  const { body } = card(title);
  body.append(el('p', 'set-note room-ask', text));
  const row = el('div', 'room-buttons');
  const no = el('button', 'quiet', 'No');
  const ok = el('button', 'quiet room-yes', yes);
  no.type = ok.type = 'button';
  no.addEventListener('click', () => mine.answer(false));
  ok.addEventListener('click', () => mine.answer(true));
  row.append(no, ok);
  body.append(row);
  if (!sheet.open) sheet.showModal();
  // Enter or a stray key press must not agree for them.
  no.focus();
}

/** The agent stopped waiting for an answer. */
export function cancelAsk(id: number): void {
  if (asking?.id === id) asking.answer(false);
}

button.addEventListener('click', () => {
  if (asking || !room.open) return;
  renderRoom();
  if (!sheet.open) sheet.showModal();
});
// Escape, or a click outside the card, closes the sheet; on a question that is a no.
sheet.addEventListener('close', () => asking?.answer(false));
sheet.addEventListener('click', (ev) => { if (ev.target === sheet) sheet.close(); });
