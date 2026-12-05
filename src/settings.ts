// The Settings sheet: which voice each character speaks with, and the ElevenLabs key.
// The key is typed here and sent to the app's own server, which keeps it; it never
// comes back to the page, only its last four characters.
import type { Character } from './characters';

export interface VoiceChoice {
  provider: 'kokoro' | 'elevenlabs';
  voice: string;
  name?: string;
  about?: string;
}

const LANGUAGES = [
  ['en', 'English'],
  ['es', 'Español'],
  ['fr', 'Français'],
  ['it', 'Italiano'],
];

interface Summary {
  hasKey: boolean;
  keyHint: string;
  listening: 'local' | 'elevenlabs';
  language?: string;
  voices: Record<string, VoiceChoice>;
  lastCharacter?: string;
}

interface VoiceRow {
  id: string;
  name: string;
  about: string;
  detail?: string;
  sample?: string;
  owner?: string;
  added?: boolean;
}

type Source = 'local' | 'mine' | 'library';

export interface SettingsHost {
  characters(): readonly Character[];
  currentCharacter(): string;
  /** The voice of the character on screen changed. */
  onVoice(characterId: string): void;
  /** Says a line in a local voice through the character, so it is heard as it will sound. */
  sayInVoice(choice: VoiceChoice, text: string): void;
  stopSpeaking(): void;
  /** The way speech is recognised changed: reconnect to pick it up. */
  onListening(): void;
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const PLAY = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
const STOP = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
const CLOSE = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
export const GEAR =
  '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></svg>';

async function call<T>(path: string, body?: object): Promise<T> {
  const res = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.error ?? `The app's server answered ${res.status}.`);
  return data;
}

export class Settings {
  private summary: Summary = { hasKey: false, keyHint: '', listening: 'local', voices: {} };
  private readonly sheet: HTMLDialogElement;
  /** The character whose voice is being chosen, when the picker is open. */
  private picking: string | null = null;
  private source: Source = 'local';
  private rows: VoiceRow[] = [];
  private readonly audio = new Audio();
  private playing = '';
  private searchTimer = 0;
  private note = '';

  constructor(
    sheet: HTMLDialogElement,
    private readonly host: SettingsHost,
  ) {
    this.sheet = sheet;
    this.audio.addEventListener('ended', () => this.setPlaying(''));
    sheet.addEventListener('close', () => this.stopSample());
    sheet.addEventListener('click', (e) => {
      // A click on the dimmed area around the sheet closes it.
      if (e.target === sheet) sheet.close();
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-do]');
      if (el) void this.act(el.dataset.do!, el.dataset);
    });
    sheet.addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement;
      if (el.id === 'key-input') {
        // Nothing to save until a key has been typed.
        this.sheet.querySelector<HTMLButtonElement>(".set-key button[type='submit']")!.disabled = !el.value.trim();
        return;
      }
      if (el.id !== 'voice-search') return;
      clearTimeout(this.searchTimer);
      this.searchTimer = window.setTimeout(() => void this.loadVoices(el.value), 350);
    });
    sheet.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.saveKey(this.sheet.querySelector<HTMLInputElement>('#key-input')!.value);
    });
  }

  /** Reads what is saved. Without the server (a bare preview page) nothing is, and that is fine. */
  async load(): Promise<void> {
    try {
      this.summary = await call<Summary>('/settings');
    } catch {
      /* keep the empty summary */
    }
  }

  /** The character that was on screen last time, if one was saved. */
  get lastCharacter(): string | undefined {
    return this.summary.lastCharacter;
  }

  /** Remembers the character on screen for next time. Saved with the app's settings, so it survives however the app is closed. */
  rememberCharacter(id: string): void {
    this.summary.lastCharacter = id;
    void call<Summary>('/settings', { lastCharacter: id }).catch(() => {});
  }

  /** The voice a character speaks with: the one chosen here, else the one it came with. */
  voiceFor(character: Character | undefined): VoiceChoice | undefined {
    if (!character) return undefined;
    const own = character.voice?.voice ? { provider: character.voice.provider, voice: character.voice.voice } : undefined;
    const chosen = this.summary.voices[character.id];
    // A cloud voice cannot speak without a key: the character falls back to its own voice until there is one.
    if (chosen?.provider === 'elevenlabs' && !this.summary.hasKey) return own;
    return chosen ?? own;
  }

  open(): void {
    this.picking = null;
    this.note = '';
    this.render();
    if (!this.sheet.open) this.sheet.showModal();
    void this.load().then(() => this.render());
  }

  private label(character: Character): string {
    const chosen = this.summary.voices[character.id];
    if (chosen?.provider === 'elevenlabs' && !this.summary.hasKey) return `${chosen.name ?? chosen.voice} · needs an ElevenLabs key, using the local voice for now`;
    const v = this.voiceFor(character);
    if (!v) return 'App default';
    return `${v.name ?? v.voice} · ${v.provider === 'kokoro' ? 'local' : 'ElevenLabs'}`;
  }

  private render(): void {
    const s = this.summary;
    const people = this.host
      .characters()
      .map(
        (c) => `<div class="set-row"><div class="set-main"><strong>${esc(c.name)}</strong><span>${esc(this.label(c))}</span></div>
          <button type="button" class="quiet" data-do="pick" data-id="${esc(c.id)}">${this.picking === c.id ? 'Close' : 'Change'}</button></div>
          ${this.picking === c.id ? this.picker() : ''}`,
      )
      .join('');
    const keyLine = s.hasKey
      ? `A key is saved, ending ${esc(s.keyHint)}.`
      : 'No key yet. Everything works with the local voices; a key adds the ElevenLabs ones.';
    this.sheet.innerHTML = `<div class="set-card">
      <header class="set-head"><h2>Settings</h2><button type="button" class="quiet icon" data-do="close" aria-label="Close settings">${CLOSE}</button></header>
      <div class="set-body">
        <h3>Character voices</h3><p class="set-note">A voice is saved as soon as you choose it.</p>${people}
        <h3>Listening</h3>
        <div class="set-row"><div class="set-main"><strong>Speech recognition</strong><span>${s.listening === 'local' ? 'On this computer: free and private.' : 'ElevenLabs, in the cloud.'}</span></div>
          <div class="voice-tabs" role="tablist"><button type="button" role="tab" aria-selected="${s.listening === 'local'}" data-do="listening" data-id="local">Local</button>
          <button type="button" role="tab" aria-selected="${s.listening === 'elevenlabs'}" data-do="listening" data-id="elevenlabs" ${s.hasKey ? '' : 'disabled title="Needs an ElevenLabs key"'}>ElevenLabs</button></div></div>
        <h3>Language</h3>
        <div class="set-row"><div class="set-main"><strong>Conversation language</strong><span>What the local voice speaks and local recognition expects. ElevenLabs voices follow the words by themselves.</span></div>
          <div class="voice-tabs" role="tablist">${LANGUAGES.map(([id, name]) => `<button type="button" role="tab" aria-selected="${(s.language ?? 'en') === id}" data-do="language" data-id="${id}">${name}</button>`).join('')}</div></div>
        <h3>ElevenLabs</h3>
        <p class="set-note">${keyLine}</p>
        <form class="set-key"><input id="key-input" type="password" autocomplete="off" spellcheck="false" placeholder="${s.hasKey ? 'Paste a new key to replace it' : 'Paste your API key'}" aria-label="ElevenLabs API key">
          <button type="submit" disabled>Save key</button>${s.hasKey ? '<button type="button" class="quiet" data-do="forget">Remove</button>' : ''}</form>
        <p class="set-note" id="set-status" role="status">${esc(this.note)}</p>
      </div></div>`;
  }

  private picker(): string {
    const tab = (id: Source, text: string) => `<button type="button" role="tab" aria-selected="${this.source === id}" data-do="source" data-id="${id}">${text}</button>`;
    return `<div class="voice-pick"><div class="voice-tabs" role="tablist">${tab('local', 'Local')}${tab('mine', 'My ElevenLabs')}${tab('library', 'Voice library')}</div>
      <input id="voice-search" type="search" placeholder="Search voices" aria-label="Search voices">
      <div class="voice-list" id="voice-list">${this.list()}</div>
      <button type="button" class="quiet" data-do="default">Use the character's own voice</button></div>`;
  }

  private list(): string {
    if (this.source !== 'local' && !this.summary.hasKey) return '<p class="set-note">Add an ElevenLabs key below to browse these.</p>';
    if (!this.rows.length) return '<p class="set-note">Nothing found.</p>';
    return this.rows
      .map((v) => {
        const key = `${this.source}:${v.id}`;
        const use = this.source === 'library' && !v.added ? 'Add and use' : 'Use';
        const canPlay = this.source === 'local' || v.sample;
        return `<div class="voice-row"><button type="button" class="quiet icon" data-do="sample" data-id="${esc(v.id)}" ${canPlay ? '' : 'disabled'}
          aria-label="${this.playing === key ? 'Stop' : 'Listen to'} ${esc(v.name)}">${this.playing === key ? STOP : PLAY}</button>
          <div class="set-main"><strong>${esc(v.name)}</strong><span>${esc(v.about)}</span></div>
          <button type="button" class="quiet" data-do="use" data-id="${esc(v.id)}">${use}</button></div>`;
      })
      .join('');
  }

  private say(text: string): void {
    this.note = text;
    const el = this.sheet.querySelector('#set-status');
    if (el) el.textContent = text;
  }

  private async loadVoices(search = ''): Promise<void> {
    const listEl = () => this.sheet.querySelector('#voice-list');
    if (this.source !== 'local' && !this.summary.hasKey) {
      this.rows = [];
      if (listEl()) listEl()!.innerHTML = this.list();
      return;
    }
    if (listEl()) listEl()!.innerHTML = '<p class="set-note">Looking…</p>';
    const source = this.source;
    try {
      const got = await call<{ voices: VoiceRow[] }>(`/voices?source=${source}&search=${encodeURIComponent(search)}`);
      if (source !== this.source) return;
      this.rows = got.voices;
      if (listEl()) listEl()!.innerHTML = this.list();
    } catch (err) {
      this.rows = [];
      if (listEl()) listEl()!.innerHTML = `<p class="set-note warn">${esc(err instanceof Error ? err.message : String(err))}</p>`;
    }
  }

  private setPlaying(key: string): void {
    this.playing = key;
    const listEl = this.sheet.querySelector('#voice-list');
    if (listEl && this.rows.length) listEl.innerHTML = this.list();
  }

  private stopSample(): void {
    this.audio.pause();
    // Only a sample is cut short: closing the sheet must not silence the character mid-sentence.
    if (this.playing.startsWith('local:')) this.host.stopSpeaking();
    this.setPlaying('');
  }

  private async act(what: string, data: DOMStringMap): Promise<void> {
    const id = data.id ?? '';
    if (what === 'close') this.sheet.close();
    else if (what === 'pick') {
      this.stopSample();
      this.picking = this.picking === id ? null : id;
      this.rows = [];
      this.render();
      if (this.picking) void this.loadVoices();
    } else if (what === 'source') {
      this.stopSample();
      this.source = id as Source;
      this.rows = [];
      this.render();
      void this.loadVoices();
    } else if (what === 'sample') {
      const row = this.rows.find((v) => v.id === id);
      const key = `${this.source}:${id}`;
      const again = this.playing === key;
      this.stopSample();
      if (!row || again) return;
      if (this.source === 'local') {
        const who = this.host.characters().find((c) => c.id === this.picking)?.name ?? 'your assistant';
        this.host.sayInVoice({ provider: 'kokoro', voice: id }, `Hi, I'm ${who}. This is how I would sound with this voice.`);
        this.setPlaying(key);
        window.setTimeout(() => this.playing === key && this.setPlaying(''), 5000);
      } else if (row.sample) {
        this.audio.src = row.sample;
        this.setPlaying(key);
        void this.audio.play().catch(() => this.setPlaying(''));
      }
    } else if (what === 'use' && this.picking) {
      const row = this.rows.find((v) => v.id === id);
      if (!row) return;
      this.stopSample();
      try {
        let voice = id;
        if (this.source === 'library' && !row.added) {
          this.say(`Adding ${row.name} to your ElevenLabs voices…`);
          voice = (await call<{ id: string }>('/voices/add', { owner: row.owner, id, name: row.name })).id;
        }
        await this.assign(this.picking, { provider: this.source === 'local' ? 'kokoro' : 'elevenlabs', voice, name: row.name, about: [row.about, row.detail].filter(Boolean).join('. ') });
      } catch (err) {
        this.say(err instanceof Error ? err.message : String(err));
      }
    } else if (what === 'default' && this.picking) {
      this.stopSample();
      await this.assign(this.picking, null).catch((err) => this.say(String(err.message ?? err)));
    } else if (what === 'listening') {
      try {
        this.summary = await call<Summary>('/settings', { listening: id });
        this.render();
        this.host.onListening();
      } catch (err) {
        this.say(err instanceof Error ? err.message : String(err));
      }
    } else if (what === 'language') {
      try {
        this.summary = await call<Summary>('/settings', { language: id });
        this.render();
        // Recognition reconnects, so the model for the new language is the one listening.
        this.host.onListening();
      } catch (err) {
        this.say(err instanceof Error ? err.message : String(err));
      }
    } else if (what === 'forget') {
      await this.saveKey('');
    }
  }

  private async assign(character: string, voice: VoiceChoice | null): Promise<void> {
    this.summary = await call<Summary>('/settings', { character, voice });
    this.picking = null;
    this.note = voice ? `${this.host.characters().find((c) => c.id === character)?.name ?? character} now speaks as ${voice.name ?? voice.voice}.` : 'Back to the character\'s own voice.';
    this.render();
    this.host.onVoice(character);
  }

  private async saveKey(key: string): Promise<void> {
    if (!key.trim() && !this.summary.hasKey) return;
    this.say(key.trim() ? 'Checking the key with ElevenLabs…' : 'Removing the key…');
    try {
      const got = await call<Summary & { account?: { tier?: string; used?: number; limit?: number } }>('/settings', { elevenlabsKey: key });
      this.summary = got;
      // Removing the key takes cloud listening away with it.
      this.host.onListening();
      this.host.onVoice(this.host.currentCharacter());
      const a = got.account;
      this.note = !key.trim()
        ? 'Key removed.'
        : `Key saved.${a?.tier ? ` Plan: ${a.tier}.` : ''}${a?.limit ? ` ${(a.limit - (a.used ?? 0)).toLocaleString()} characters left this period.` : ''}`;
      this.render();
    } catch (err) {
      this.say(err instanceof Error ? err.message : String(err));
    }
  }
}
