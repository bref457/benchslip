// Lists the compiled test files itself, because `node --test <glob>` differs between Node versions.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const files = readdirSync('build/test').filter((f) => f.endsWith('.test.js')).map((f) => `build/test/${f}`);
const r = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
process.exit(r.status ?? 1);
