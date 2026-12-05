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
  for (const file of files) {
    const id = git('hash-object', '--', file).trim();
    if (reachable.has(id)) problems.push(`private file is in the public history: ${file}`);
  }
  console.log(`[check:public] ${files.length} private files compared against the history.`);
} else {
  console.log('[check:public] no private folder here; tracked paths checked only.');
}

if (problems.length) {
  console.error(`[check:public] REFUSED:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('[check:public] clean.');
