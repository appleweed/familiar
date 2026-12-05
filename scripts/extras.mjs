// Where the private additions are, if this copy of the project has them and the
// build wants them. Shared by the page build and the server build.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const entry = join(root, 'private', 'src', 'extras.ts');

/** True when private material is present and has not been switched off with FAMILIAR_EXTRAS=0. */
export const withExtras = () => process.env.FAMILIAR_EXTRAS !== '0' && existsSync(entry);
/** The module that `@extras` stands for. */
export const extrasEntry = () => (withExtras() ? entry : join(root, 'src', 'extras-none.ts'));
/** Private files to serve and package alongside public/, or null. */
export const extrasAssets = () => (withExtras() && existsSync(join(root, 'private', 'assets')) ? join(root, 'private', 'assets') : null);
