// Refuses when something that must stay private could reach the public repository.
// Run by hand with `npm run check:public`, and by the pre-push hook (`npm run hooks` installs it).
//   1. No tracked file sits in a private place or holds settings or keys.
//   2. No file from the private folder is anywhere in this repository's history, under any name.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const problems = [];

const FORBIDDEN = [/^private\//, /(^|\/)\.env$/, /(^|\/)settings\.json$/, /fantasy_female/i, /mixamo/i];
for (const path of git('ls-files').split('\n').filter(Boolean)) {
  if (FORBIDDEN.some((rule) => rule.test(path))) problems.push(`tracked file that must not be public: ${path}`);
}

if (existsSync('private')) {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === '.git' || name === 'node_modules') continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.push(path);
    }
  };
  walk('private');
  // Every object any branch or tag can reach, as content ids: a renamed copy is still caught.
  const reachable = new Set(git('rev-list', '--objects', '--all').split('\n').map((line) => line.slice(0, 40)));
  // One git process for all of them: one process per file takes minutes once the private folder holds thousands.
  const ids = execFileSync('git', ['hash-object', '--stdin-paths'], {
    input: files.map((file) => file.replace(/\\/g, '/')).join('\n'),
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  }).split('\n').filter(Boolean);
  if (ids.length !== files.length) problems.push(`could not hash every private file (${ids.length} of ${files.length})`);
  ids.forEach((id, i) => {
    if (reachable.has(id.trim())) problems.push(`private file is in the public history: ${files[i]}`);
  });
  console.log(`[check:public] ${files.length} private files compared against the history.`);
} else {
  console.log('[check:public] no private folder here; tracked paths checked only.');
}

if (problems.length) {
  console.error(`[check:public] REFUSED:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('[check:public] clean.');
