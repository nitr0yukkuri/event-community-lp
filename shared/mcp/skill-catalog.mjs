import { memorySkillFiles, SkillsExtension } from '@modelcontextprotocol/server/ext/skills';
import files from './skill-files.mjs';
let pending;
export async function skillCatalog() {
  if (!pending)
    pending = SkillsExtension.load(memorySkillFiles(files), { strict: true })
      .then((c) => {
        if (c.entries.length !== 4) throw Error('Incomplete skill catalog');
        return c;
      })
      .catch((e) => {
        pending = undefined;
        throw e;
      });
  return pending;
}
