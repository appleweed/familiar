// Downloads every speech model the app can use, so that a build made afterwards has them
// inside it and nothing is fetched when the app first runs:
//   npm run models
// Without this the app downloads each model the first time it needs it.
import { loadLocalStt, loadSecondLanguage } from '../server/stt-local.js';
import { loadKokoro } from '../server/tts-kokoro.js';
import { MODEL_DIR } from '../server/models.js';

console.log(`[models] into ${MODEL_DIR} (about 1.4 GB in all)`);
await loadKokoro(); // the voice
await loadLocalStt(); // speech recognition, speech detection and the speaker model
await loadSecondLanguage('fr'); // the recogniser that can be told a language: one model serves them all
console.log('[models] all present.');
process.exit(0);
