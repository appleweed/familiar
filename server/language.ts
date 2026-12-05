// Which language the conversation is in. Settings keeps the lasting choice; a single
// line can be said in another one (a phrase being taught, a quotation).
import type { Language } from './g2p/index.js';

let conversation: Language = 'en';
let nextLine: Language | undefined;

/** The language the person and the character are talking in. */
export const conversationLanguage = (): Language => conversation;

const watchers: Array<(lang: Language) => void> = [];

/** Calls back whenever the conversation's language changes: for getting a voice ready ahead of its first line. */
export function onConversationLanguage(watch: (lang: Language) => void): void {
  watchers.push(watch);
}

export function setConversationLanguage(lang: Language): void {
  if (lang === conversation) return;
  conversation = lang;
  for (const watch of watchers) watch(lang);
}

/** The language for the line about to be spoken. */
export const speakingLanguage = (): Language => nextLine ?? conversation;

/** Sets the language for the next line only; undefined goes back to the conversation's. */
export function setLineLanguage(lang: Language | undefined): void {
  nextLine = lang;
}
