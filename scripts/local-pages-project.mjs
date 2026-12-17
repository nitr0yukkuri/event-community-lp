// Pages requires its own project root and rejects custom Wrangler config paths.
// Use a disposable copy so the production Workers config is never discovered.
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
export async function createLocalPagesProject() {
  const root = await mkdtemp(join(tmpdir(), 'event-lp-pages-'));
  try {
    for (const dir of ['functions', 'shared', 'public', 'src'])
      await cp(resolve(dir), join(root, dir), { recursive: true });
    await writeFile(join(root, 'package.json'), '{"private":true,"type":"module"}\n');
    return root;
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}
