// Installs the pre-push check into this clone. Hooks are not part of what git shares.
import { chmodSync, writeFileSync } from 'node:fs';

writeFileSync('.git/hooks/pre-push', '#!/bin/sh\n# Installed by `npm run hooks`: keeps private material out of a push.\nexec node scripts/check-public.mjs\n');
chmodSync('.git/hooks/pre-push', 0o755);
console.log('pre-push hook installed.');
