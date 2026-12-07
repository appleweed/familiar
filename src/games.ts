// A game the person and the agent play together, shown beside the character.
//
// The game is somebody's web page, so it is kept at arm's length: it runs in a frame that may
// run scripts and nothing more (no access to this page, its storage, the microphone or the
// server's other doors), and the only thing that passes between the two is a handful of
// messages. The agent's questions and moves go in; the game's answers and reports come out.
// The other end of those messages is games/familiar-game.js. See docs/games.md.

export interface GameEvents {
  /** The game's page has loaded and said hello. */
  onReady(): void;
  /** The game answered a question or a move. */
  onReply(req: number, ok: boolean, text: string): void;
  /** The game reported something; `wake` when the agent should answer now. */
  onEvent(text: string, wake: boolean): void;
  /** The game asked for something to be kept for next time, as JSON text. */
  onSave(text: string): void;
  /** The game tried to keep more than is allowed; nothing was kept. */
  onSaveRefused(kilobytes: number): void;
  /** The app said which language the person's next words will be in: its second language, or null for the conversation's. */
  onExpect(language: string | null): void;
  /** The person closed the game themselves. */
  onClosed(): void;
  /** The game opened or closed, so the rest of the page can make room. */
  onLayout(open: boolean): void;
}

const TEXT_MAX = 6000;
const SAVE_MAX = 256 * 1024;

export class GameFrame {
  private frame: HTMLIFrameElement | null = null;
  /** What this game saved last time, handed to it when it says hello. */
  private saved: string | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly events: GameEvents,
  ) {
    window.addEventListener('message', (e) => {
      // Only the game in the frame is listened to, and only messages of the agreed shape.
      if (!this.frame || e.source !== this.frame.contentWindow) return;
      const msg = e.data as { familiar?: unknown; type?: unknown; req?: unknown; ok?: unknown; text?: unknown; wake?: unknown; language?: unknown } | null;
      if (!msg || msg.familiar !== 1) return;
      const text = typeof msg.text === 'string' ? msg.text.slice(0, TEXT_MAX) : '';
      if (msg.type === 'hello') {
        this.frame.contentWindow?.postMessage({ familiar: 1, type: 'welcome', saved: this.saved }, '*');
        this.events.onReady();
      } else if (msg.type === 'save' && typeof msg.text === 'string') {
        // The page's own link refuses a save that is too big; this is for a page that goes round it.
        if (msg.text.length <= SAVE_MAX) this.events.onSave(msg.text);
        else this.events.onSaveRefused(Math.ceil(msg.text.length / 1024));
      }
      else if (msg.type === 'expect') this.events.onExpect(typeof msg.language === 'string' ? msg.language.slice(0, 8) : null);
      else if (msg.type === 'reply' && typeof msg.req === 'number') this.events.onReply(msg.req, msg.ok === true, text);
      else if (msg.type === 'event' && text.trim()) this.events.onEvent(text, msg.wake === true);
    });
  }

  get isOpen(): boolean {
    return this.frame !== null;
  }

  open(name: string, url: string, saved: string | null): void {
    // Only games and apps this app's own server hands out.
    if (!url.startsWith('/games/') && !url.startsWith('/apps/')) return;
    this.remove();
    this.saved = saved;
    this.host.innerHTML =
      '<header class="game-head"><h2 class="game-title"></h2>' +
      '<button class="popup-close" type="button" aria-label="Close" title="Close">×</button></header>';
    this.host.querySelector('.game-title')!.textContent = name;
    this.host.querySelector('button')!.addEventListener('click', () => {
      this.close();
      this.events.onClosed();
    });
    const frame = document.createElement('iframe');
    frame.title = name;
    // Scripts only: no same-origin access, no pop-ups, no forms, no navigating this window.
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('allow', 'autoplay');
    frame.referrerPolicy = 'no-referrer';
    frame.src = url;
    this.host.append(frame);
    this.frame = frame;
    this.host.hidden = false;
    requestAnimationFrame(() => this.host.classList.add('open'));
    this.events.onLayout(true);
  }

  close(): void {
    if (!this.frame) return;
    this.remove();
    this.events.onLayout(false);
  }

  private remove(): void {
    this.frame = null;
    this.host.classList.remove('open');
    this.host.hidden = true;
    this.host.replaceChildren();
  }

  /** Passes a question or a move from the agent to the game. */
  ask(req: number, what: 'status' | 'move', move: string | undefined, by: 'agent' | 'person'): void {
    // The frame has no origin of its own to name, so the message is addressed to whatever is in it.
    this.frame?.contentWindow?.postMessage({ familiar: 1, type: 'ask', req, what, move, by }, '*');
  }
}
