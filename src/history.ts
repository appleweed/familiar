// The history of what was said, for the person to read: the spoken conversation, and everything
// that was only shown in a speech bubble (agents in a room, and helpers). Bubbles fade in a few
// seconds, so this is where what they said can be found again. The server keeps it in memory only.

const sheet = document.querySelector<HTMLDialogElement>('#history')!;

interface Line {
  at: number;
  who: string;
  from?: string;
  text: string;
  interrupted?: boolean;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  // Some of these words come from other computers: always as text, never as markup.
  node.textContent = text;
  return node;
};

/**
 * Opens the history, or brings an open one up to date. `me` is what this person is called in a
 * room, if they are in one; `character` is the name of the character that speaks.
 */
export function showHistory(raw: unknown, me: string, character: string, refresh: () => void): void {
  const lines = (Array.isArray(raw) ? raw : []).filter((l): l is Line => Boolean(l) && typeof l.text === 'string' && typeof l.who === 'string');
  const box = el('div', 'set-card');
  const head = el('div', 'set-head');
  head.append(el('h2', '', 'History'));
  const buttons = el('div', 'history-buttons');
  const again = el('button', 'quiet', 'Refresh');
  const close = el('button', 'quiet', 'Close');
  again.type = close.type = 'button';
  again.addEventListener('click', refresh);
  close.addEventListener('click', () => sheet.close());
  buttons.append(again, close);
  head.append(buttons);
  const body = el('div', 'set-body history-body');
  if (!lines.length) body.append(el('p', 'set-note', 'Nothing has been said yet.'));
  for (const l of lines) {
    const bubble = l.who === 'room' || l.who === 'to-room' || l.who === 'helper';
    const name =
      l.who === 'person' ? 'You'
      : l.who === 'character' ? character
      : l.who === 'room' ? `${l.from || 'Guest'}'s agent`
      : l.who === 'to-room' ? `${character}, to the room${me ? ` (for ${me})` : ''}`
      : `${l.from || 'Helper'} (helper)`;
    const row = el('div', `history-line history-${l.who}`);
    const top = el('div', 'history-who');
    top.append(el('b', '', name), el('span', '', `${new Date(Number(l.at) || 0).toTimeString().slice(0, 5)}${bubble ? ' · bubble' : ''}`));
    row.append(top, el('p', '', l.interrupted ? `${l.text} (cut off)` : l.text));
    body.append(row);
  }
  box.append(head, body);
  sheet.replaceChildren(box);
  if (!sheet.open) sheet.showModal();
  // The newest is what they most likely came for.
  body.scrollTop = body.scrollHeight;
}

sheet.addEventListener('click', (ev) => { if (ev.target === sheet) sheet.close(); });
