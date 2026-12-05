// Stands in for private/src/extras.ts when the private folder is absent or a public
// build is asked for: no characters beyond the ones in characters.ts, and no assets
// that need opening before they can be read.
import type { Character } from './characters';

export const EXTRA_CHARACTERS: readonly Character[] = [];

/** The bytes of an asset that is not served as an ordinary file, or null to fetch it as usual. */
export async function specialAsset(_url: string): Promise<ArrayBuffer | null> {
  return null;
}

/** True when an asset can be had through specialAsset. */
export async function hasSpecialAsset(_url: string): Promise<boolean> {
  return false;
}
