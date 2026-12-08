// "How to connect": what to do so that an agent talks through this app. Someone who installed a
// release build has no project folder telling Claude Code where the app is, so the app says it
// itself: the steps for Claude Code, and where the README has them for anything else.

const sheet = document.querySelector<HTMLDialogElement>('#connect')!;

/** The local server's port. With `npm run dev` the page comes from Vite, which is not the server. */
const port = location.port === '5173' ? '8787' : location.port;
const SEEN = 'familiar.connect.seen';
const GUIDE = 'https://github.com/appleweed/familiar#connecting-an-agent';
const command = `claude mcp add --scope user --transport http familiar http://127.0.0.1:${port}/mcp`;

function render(): void {
  sheet.innerHTML = `
    <div class="set-card">
      <div class="set-head"><h2>Connect Your Agent</h2><button class="quiet" type="button" data-close>Close</button></div>
      <div class="set-body">
        <p class="set-note">Familiar is the face and voice of your agent, Claude or any other agent that can connect.</p>
        <h3>With Claude Code</h3>
        <p class="set-note"><b>1.</b> Run this once in a terminal. It works for every project afterwards.</p>
        <div class="connect-command"><code></code><button class="quiet" type="button" data-copy>Copy</button></div>
        <p class="set-note"><b>2.</b> Start Claude Code in any folder and type: <b>talk to me through Familiar</b>. Approve the Familiar server if it asks.</p>
        <p class="set-note">Opened Familiar after Claude Code was already running? Type <b>/mcp</b> there and reconnect <b>familiar</b>.</p>
        <h3>With Claude Desktop or another agent</h3>
        <p class="set-note">Any agent that can use an MCP server can connect. The directions are on <a href="${GUIDE}" target="_blank" rel="noopener">Familiar's GitHub page</a>.</p>
      </div>
    </div>`;
  sheet.querySelector('code')!.textContent = command;
  sheet.querySelector('[data-close]')!.addEventListener('click', () => sheet.close());
  const copy = sheet.querySelector<HTMLButtonElement>('[data-copy]')!;
  const code = sheet.querySelector('code')!;
  let revert = 0;
  copy.addEventListener('click', () => {
    // Copying the selection needs no permission. The clipboard API does, and the desktop app
    // does not grant the page that one.
    const range = document.createRange();
    range.selectNodeContents(code);
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    const copied = document.execCommand('copy');
    if (copied) selection.removeAllRanges();
    // Left selected when it could not be copied, so that the keyboard finishes the job.
    copy.textContent = copied ? 'Copied' : /Mac/.test(navigator.platform) ? 'Press ⌘C' : 'Press Ctrl+C';
    clearTimeout(revert);
    revert = window.setTimeout(() => { copy.textContent = 'Copy'; }, 3000);
  });
}

export function openConnect(): void {
  render();
  if (!sheet.open) sheet.showModal();
  localStorage.setItem(SEEN, '1');
}

/** Opens it unasked, the first time the app is ever run; after that it takes the button. */
export function openConnectOnce(): void {
  if (!localStorage.getItem(SEEN)) openConnect();
}

// A click outside the card closes it, like any sheet.
sheet.addEventListener('click', (ev) => { if (ev.target === sheet) sheet.close(); });
