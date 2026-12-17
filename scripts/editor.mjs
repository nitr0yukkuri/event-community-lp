// Operator-owned input JSON. Never auto-confirm or auto-approve.
import { readFileSync } from 'node:fs';
import { editorConfig, editorRequest } from './editor-client.mjs';
const file = process.argv[2];
if (!file)
  throw Error(
    'Usage: EDITOR_ORIGIN and EDITOR_TOKEN in environment; npm run editor -- command.local.json',
  );
const result = await editorRequest(editorConfig(), readFileSync(file));
if (result.status >= 400) {
  console.error('Editor HTTP ' + result.status);
  console.error(result.body);
  process.exitCode = 1;
} else console.log(JSON.stringify(JSON.parse(result.body), null, 2));
