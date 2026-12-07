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
 *   (An app may name this `action` instead: it is the same handler.)
 *   Called with a move, as the text the agent sent. `by` says whose move it is: the agent's
 *   own, or one the person asked for aloud instead of clicking. Play it and return what
 *   happened, or throw an Error whose message says why it cannot be played (and, ideally,
 *   what can be).
 */

/**
 * Connects the game to Familiar.
 * @param {Handlers} handlers
 */
/** The most one game or app may keep, in characters of JSON text. Familiar enforces the same limit. */
const SAVE_MAX = 256 * 1024;

export function connect(handlers) {
  // Opened by itself in a browser there is no Familiar to talk to: the game still runs,
  // and what it would have reported is written to the console.
  const host = window.parent !== window ? window.parent : null;
  const post = (message) => {
    if (host) host.postMessage({ familiar: 1, ...message }, '*');
    else if (message.type === 'event') console.log(`[familiar] ${message.wake ? 'report' : 'note'}: ${message.text}`);
  };
  // What was saved last time arrives once, when Familiar answers the hello.
  let welcomed;
  const saved = new Promise((resolve) => (welcomed = resolve));

  if (host) {
    window.addEventListener('message', async (event) => {
      const ask = event.data;
      if (event.source !== host || !ask || ask.familiar !== 1) return;
      if (ask.type === 'welcome') {
        let data = null;
        try {
          data = typeof ask.saved === 'string' ? JSON.parse(ask.saved) : null;
        } catch {}
        welcomed(data);
        return;
      }
      if (ask.type !== 'ask') return;
      try {
        const act = handlers.move ?? handlers.action;
        const text = ask.what === 'move' ? await act(String(ask.move ?? ''), ask.by === 'person' ? 'person' : 'agent') : await handlers.status();
        post({ type: 'reply', req: ask.req, ok: true, text: String(text ?? '') });
      } catch (err) {
        post({ type: 'reply', req: ask.req, ok: false, text: err instanceof Error ? err.message : String(err) });
      }
    });
    post({ type: 'hello' });
  } else welcomed(null);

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
    /**
     * What `save` kept last time, or null the first time (and when run outside Familiar).
     * @returns {Promise<any>}
     */
    load() {
      return saved;
    },
    /**
     * Keeps something for next time: progress, a game in play, settings. Anything JSON can
     * hold, up to 256 KB as JSON text; each call replaces what was kept before. More than that
   * is refused: save throws an Error saying so, and what was kept before stays. It is stored in a file on
     * the person's own computer and given back by `load` the next time the page opens.
     * @param {any} data
     */
    save(data) {
      const text = JSON.stringify(data);
      if (text === undefined) throw new Error('Nothing was saved: save() needs something JSON can hold, such as an object.');
      if (text.length > SAVE_MAX) {
        throw new Error(
          `Nothing was saved: this is ${Math.ceil(text.length / 1024)} KB and Familiar keeps at most ${SAVE_MAX / 1024} KB for one game or app. ` +
            'What was saved before is unchanged. Save less: keep the record itself and drop what can be worked out again.',
        );
      }
      post({ type: 'save', text });
    },
    /**
     * For an app that names a second `language` in its app.json: says whether the person's
     * next words are expected in that language (pass its code, such as 'fr') or in the
     * conversation's (pass null). Until it is called, the second language is expected throughout.
     * @param {string | null} language
     */
    expect(language) {
      post({ type: 'expect', language: language ? String(language) : null });
    },
  };
}
