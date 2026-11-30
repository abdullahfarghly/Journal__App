// Rebuilds the LOCAL database from scratch: delete, apply migrations, load the archive edition.
// Never touches a remote Cloudflare database (every wrangler call has --local).
import { rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const run = (cmd, args) => {
  console.log(`> ${cmd} ${args.join(' ')}`);
  const result = spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) process.exit(result.status ?? 1);
};

rmSync(new URL('../.wrangler/state/v3/d1', import.meta.url), { recursive: true, force: true });
run('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local']);
run('node', ['scripts/build-seed.mjs']);
run('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--file', 'db/seed/archive-edition.sql']);
console.log('Local database ready.');
