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

let second: Language | undefined;

/**
 * A language the person is expected to speak now and then besides the conversation's: the one
 * an open app teaches. Local recognition gives a second reading of each phrase in it.
 */
export const secondLanguage = (): Language | undefined => (second === conversation ? undefined : second);

/**
 * The language local recognition should be told to hear, or undefined when it can be left to
 * work the language out (English, which it does well unaided). What an app expects right now
 * comes first; otherwise it is the conversation's language.
 */
export const expectedLanguage = (): Language | undefined => secondLanguage() ?? (conversation === 'en' ? undefined : conversation);

const secondWatchers: Array<(lang: Language) => void> = [];

/** Calls back when a second language starts being expected: for getting its model ready. */
export function onSecondLanguage(watch: (lang: Language) => void): void {
  secondWatchers.push(watch);
}

export function setSecondLanguage(lang: Language | undefined): void {
  second = lang;
  const now = secondLanguage();
  if (now) for (const watch of secondWatchers) watch(now);
}

/** The language for the line about to be spoken. */
export const speakingLanguage = (): Language => nextLine ?? conversation;

/** Sets the language for the next line only; undefined goes back to the conversation's. */
export function setLineLanguage(lang: Language | undefined): void {
  nextLine = lang;
}
