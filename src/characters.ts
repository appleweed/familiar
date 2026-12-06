// What a character is, as the page and the server both see it. Shared by the two:
// keep this file free of browser and Node APIs.
//
// The characters themselves are folders under characters/, each with a character.json;
// the server finds them (server/characters.ts) and the page asks it for the list.
import { EXTRA_CHARACTERS } from '@extras';

export interface Character {
  id: string;
  name: string;
  /** The model's file name. */
  file: string;
  /** A folder holding this character's own walk and sitting clips. Left out, the shared ones are used. */
  animations?: string;
  /** Which walk suits the character. Left out, it is guessed from the file name. */
  walk?: 'male' | 'female';
  /** Attribution the licence asks for, shown with the model. */
  credit?: string;
  /** The voice this character speaks with, unless the agent picks another: a provider and, optionally, a voice within it. Left out, the app's configured voice is used. */
  voice?: { provider: 'kokoro' | 'elevenlabs'; voice?: string };
}

/** A character with the addresses its files are fetched from. */
export interface Listed extends Character {
  /** Where the model is. */
  model: string;
  /** Where its own clips are, if it has any. */
  clips?: string;
}

/** Characters that are not part of the public project; none in a public copy of it. */
export const EXTRAS: readonly Listed[] = EXTRA_CHARACTERS.map((c) => ({
  ...c,
  model: `/models/${c.file}`,
  clips: c.animations ? `/animations/${c.animations}` : undefined,
}));

export const DEFAULT_CHARACTER = 'rain';
