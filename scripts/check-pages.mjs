import { execFileSync } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createLocalPagesProject } from './local-pages-project.mjs';
const wrangler = resolve('node_modules/wrangler/bin/wrangler.js');
const output = resolve('.wrangler/pages-check.mjs');
await mkdir(resolve('.wrangler'), { recursive: true });
const root = await createLocalPagesProject();
try {
  execFileSync(
    process.execPath,
    [wrangler, 'pages', 'functions', 'build', 'functions', '--outfile', output],
    {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
    },
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
