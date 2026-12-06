// The link between a game page and Familiar. A game imports this one file:
//
//   import { connect } from '../familiar-game.js';
//
//   const familiar = connect({
//     status() { return 'Free text: what the agent needs to know to play right now.'; },
//     move(text, by) { /* play the move, or throw an Error saying why not */ return 'What happened.'; },
//   });
//   familiar.report('The person played e4. It is your turn.');
//
// See docs/games.md for the whole contract. The page runs in a sandboxed frame inside
// Familiar's window and talks to it only through the messages below.

/**
 * @typedef {object} Handlers
 * @property {() => string | Promise<string>} status
 *   Called whenever the agent asks how the game stands, at any time. Return plain text.
 * @property {(text: string, by: 'agent' | 'person') => string | Promise<string>} move
 *   Called with a move, as the text the agent sent. `by` says whose move it is: the agent's
 *   own, or one the person asked for aloud instead of clicking. Play it and return what
 *   happened, or throw an Error whose message says why it cannot be played (and, ideally,
 *   what can be).
 */

/**
 * Connects the game to Familiar.
 * @param {Handlers} handlers
 */
export function connect(handlers) {
  // Opened by itself in a browser there is no Familiar to talk to: the game still runs,
  // and what it would have reported is written to the console.
  const host = window.parent !== window ? window.parent : null;
  const post = (message) => {
    if (host) host.postMessage({ familiar: 1, ...message }, '*');
    else if (message.type === 'event') console.log(`[familiar] ${message.wake ? 'report' : 'note'}: ${message.text}`);
  };

  if (host) {
    window.addEventListener('message', async (event) => {
      const ask = event.data;
      if (event.source !== host || !ask || ask.familiar !== 1 || ask.type !== 'ask') return;
      try {
        const text = ask.what === 'move' ? await handlers.move(String(ask.move ?? ''), ask.by === 'person' ? 'person' : 'agent') : await handlers.status();
        post({ type: 'reply', req: ask.req, ok: true, text: String(text ?? '') });
      } catch (err) {
        post({ type: 'reply', req: ask.req, ok: false, text: err instanceof Error ? err.message : String(err) });
      }
    });
    post({ type: 'hello' });
  }

  return {
    /** True when the page is running inside Familiar. */
    connected: Boolean(host),
    /**
     * Tells the agent that something happened it should answer now: the person moved,
     * the person started a new game in which the agent goes first, time ran out.
     * Not for moves that came through `move`: it already returned those.
     * @param {string} text
     */
    report(text) {
      post({ type: 'event', wake: true, text: String(text) });
    },
    /**
     * Something worth knowing that needs no answer. The agent gets it with the next
     * thing it hears.
     * @param {string} text
     */
    note(text) {
      post({ type: 'event', wake: false, text: String(text) });
    },
  };
}
