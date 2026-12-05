// The characters that come with the app. Shared by the page and the server:
// keep this file free of browser APIs.
import { EXTRA_CHARACTERS } from '@extras';

export interface Character {
  id: string;
  name: string;
  /** File name under /models. */
  file: string;
  /** A folder under /animations holding this character's own walk and sitting clips. Left out, the shared ones are used. */
  animations?: string;
  /** Which walk suits the character. Left out, it is guessed from the file name. */
  walk?: 'male' | 'female';
  /** Attribution the licence asks for, shown with the model. */
  credit?: string;
  /** The voice this character speaks with, unless the agent picks another: a provider and, optionally, a voice within it. Left out, the app's configured voice is used. */
  voice?: { provider: 'kokoro' | 'elevenlabs'; voice?: string };
}

export const CHARACTERS: readonly Character[] = [
  { id: 'rain', name: 'Rain', file: 'rain.glb', credit: 'Rain Rig (CC) Blender Foundation | studio.blender.org', voice: { provider: 'kokoro', voice: 'af_bella' } },
  // Characters that are not part of the public project; none in a public copy of it.
  ...EXTRA_CHARACTERS,
];
export const CHARACTER_IDS = CHARACTERS.map((c) => c.id) as [string, ...string[]];
export const DEFAULT_CHARACTER = 'rain';
