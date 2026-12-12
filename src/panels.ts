// Information pop-ups to either side of the character. The agent opens one to
// show something it is talking about (a list, numbers, a snippet) and closes it
// when the conversation moves on.

export type Side = 'left' | 'right';

export interface PanelEvents {
  /** A panel appeared or changed: the character should look at it. */
  onShow(side: Side): void;
  /** Fired after any open or close, with which sides are now showing. */
  onChange(open: Record<Side, boolean>): void;
  /** The person closed a panel themselves. */
  onDismiss(side: Side): void;
}

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Inline marks on already-escaped text: `code`, **bold**, *italic*. */
const inline = (s: string): string =>
  escapeHtml(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');

/**
 * A small, safe subset of Markdown: headings, bullet and numbered lists,
 * fenced code, "Key: value" tables written as `| a | b |` rows, and paragraphs.
 * Everything is escaped first, so content can never inject markup.
 */
export function renderMarkdown(source: string): string {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
    } else if (line.trim().startsWith('```')) {
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith('```'); i++) code.push(lines[i]);
      i++;
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
    } else if (/^#{1,4}\s/.test(line)) {
      out.push(`<h3>${inline(line.replace(/^#{1,4}\s+/, ''))}</h3>`);
      i++;
    } else if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      for (; i < lines.length && /^\s*[-*•]\s+/.test(lines[i]); i++) items.push(`<li>${inline(lines[i].replace(/^\s*[-*•]\s+/, ''))}</li>`);
      out.push(`<ul>${items.join('')}</ul>`);
    } else if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      for (; i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i]); i++) items.push(`<li>${inline(lines[i].replace(/^\s*\d+[.)]\s+/, ''))}</li>`);
      out.push(`<ol>${items.join('')}</ol>`);
    } else if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows: string[][] = [];
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) {
        const cells = lines[i].trim().slice(1, -1).split('|').map((c) => c.trim());
        // Skip the |---|---| separator row.
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
      }
      const [head, ...body] = rows;
      const tr = (cells: string[], tag: string) => `<tr>${cells.map((c) => `<${tag}>${inline(c)}</${tag}>`).join('')}</tr>`;
      out.push(`<table>${head ? `<thead>${tr(head, 'th')}</thead>` : ''}<tbody>${body.map((r) => tr(r, 'td')).join('')}</tbody></table>`);
    } else {
      const para: string[] = [];
      for (; i < lines.length && lines[i].trim() && !/^(\s*[-*•]\s+|\s*\d+[.)]\s+|#{1,4}\s|\s*```|\s*\|)/.test(lines[i]); i++) para.push(inline(lines[i]));
      out.push(`<p>${para.join('<br>')}</p>`);
    }
  }
  return out.join('');
}

/** The panel's content: the picture, if there is one, then the text. The picture's address is one the app made itself. */
function fill(body: HTMLElement, content: string, image?: string): void {
  body.innerHTML = renderMarkdown(content);
  if (image) {
    const img = document.createElement('img');
    img.className = 'popup-image';
    img.alt = '';
    img.src = image;
    body.prepend(img);
  }
  stagger(body);
}

/** Numbers each piece of the content, so the style sheet can bring them in one after another. */
function stagger(body: HTMLElement): void {
  [...body.children].forEach((child, i) => (child as HTMLElement).style.setProperty('--i', String(Math.min(i, 14))));
}

export class Panels {
  private readonly open = new Map<Side, HTMLElement>();

  constructor(
    private readonly host: HTMLElement,
    private readonly events: PanelEvents,
  ) {
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || this.open.size === 0) return;
      for (const side of [...this.open.keys()]) this.dismiss(side);
    });
  }

  private changed(): void {
    this.events.onChange({ left: this.open.has('left'), right: this.open.has('right') });
  }

  private dismiss(side: Side): void {
    this.hide(side);
    this.events.onDismiss(side);
  }

  /** Opens a panel, or swaps the content of one already showing on that side. */
  show(side: Side, title: string | undefined, content: string, image?: string): void {
    const existing = this.open.get(side);
    if (existing) {
      // Same window, new content: dip the body instead of re-opening the frame.
      const body = existing.querySelector<HTMLElement>('.popup-body')!;
      const heading = existing.querySelector<HTMLElement>('.popup-title')!;
      body.classList.add('swapping');
      setTimeout(() => {
        heading.textContent = title ?? '';
        existing.classList.toggle('untitled', !title);
        fill(body, content, image);
        existing.classList.toggle('pictured', Boolean(image));
        body.scrollTop = 0;
        body.classList.remove('swapping');
      }, 160);
      this.events.onShow(side);
      return;
    }

    const el = document.createElement('section');
    el.className = `popup popup-${side}${title ? '' : ' untitled'}`;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', title ?? 'Information');
    el.innerHTML =
      '<header class="popup-head"><h2 class="popup-title"></h2>' +
      '<button class="popup-close" type="button" aria-label="Close" title="Close (Esc)">×</button></header>' +
      '<div class="popup-body"></div>';
    el.querySelector('.popup-title')!.textContent = title ?? '';
    fill(el.querySelector<HTMLElement>('.popup-body')!, content, image);
    el.classList.toggle('pictured', Boolean(image));
    el.querySelector('.popup-close')!.addEventListener('click', () => this.dismiss(side));
    this.host.append(el);
    this.open.set(side, el);
    // Two frames, so the starting style is committed before the transition begins.
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('open')));
    this.events.onShow(side);
    this.changed();
  }

  hide(side: Side | 'all'): void {
    for (const s of side === 'all' ? (['left', 'right'] as Side[]) : [side]) {
      const el = this.open.get(s);
      if (!el) continue;
      this.open.delete(s);
      el.classList.remove('open');
      el.classList.add('closing');
      // Fallback timer: transitionend does not fire in a background tab.
      const remove = () => el.remove();
      el.addEventListener('transitionend', remove, { once: true });
      setTimeout(remove, 600);
    }
    this.changed();
  }
}
