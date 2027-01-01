import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
// One negative fixture for every previously enabled ESLint recommended rule,
// including strict-module parser equivalents. These strings are never executed.
const invalid = {
  'constructor-super': 'class A extends Object { constructor() {} } export { A }',
  'for-direction': 'for (let i=0; i<10; i--) console.log(i)',
  'getter-return': 'export const o={get a(){ console.log(1) }}',
  'no-async-promise-executor': 'export const p=new Promise(async (r)=>{r(1)})',
  'no-case-declarations':
    'export function f(n){switch(n){case 1: let a=1; return a; default: return 0}}',
  'no-class-assign': 'class A {} A=1; export {A}',
  'no-compare-neg-zero': 'export function f(x){return x===-0}',
  'no-cond-assign': 'export function f(x){if(x=1) return x; return 0}',
  'no-const-assign': 'const x=1; x=2; export {x}',
  'no-constant-binary-expression': 'export function f(x){return (x+1) ?? 2}',
  'no-constant-condition': 'if(true) console.log(1)',
  'no-debugger': 'debugger;',
  'no-delete-var': 'let x=1; delete x; export {x}',
  'no-dupe-args': 'export function f(x,x){ return x }',
  'no-dupe-class-members': 'export class A { x(){} x(){} }',
  'no-dupe-else-if': 'export function f(x){if(x) return 1; else if(x) return 2; return 3}',
  'no-dupe-keys': 'export const x={a:1,a:2}',
  'no-duplicate-case':
    'export function f(x){switch(x){case 1: return 1;case 1:return 2;default:return 3}}',
  'no-empty': 'if(Date.now()) {}',
  'no-empty-character-class': 'export const re=/[]/',
  'no-empty-pattern': 'export const {}={}',
  'no-empty-static-block': 'export class A { static {} }',
  'no-ex-assign': 'try {throw 1} catch (e){e=2; console.log(e)}',
  'no-extra-boolean-cast': 'export function f(x){if(!!x)return 1; return 0}',
  'no-fallthrough':
    'export function f(x){switch(x){case 1: console.log(1);case 2:return 2;default:return 3}}',
  'no-func-assign': 'function f(){} f=3; export {f}',
  'no-global-assign': 'HTMLRewriter=3;',
  'no-import-assign': "import x from 'module'; x=3; export {x}",
  'no-invalid-regexp': "export const x=new RegExp('[')",
  'no-irregular-whitespace': 'export const x=1',
  'no-loss-of-precision': 'export const x=9007199254740993',
  'no-misleading-character-class': 'export const r=/[👍🏽]/u',
  'no-new-native-nonconstructor': 'export const x=new Symbol()',
  'no-nonoctal-decimal-escape': "export const x='\\8'",
  'no-obj-calls': 'export const x=Math()',
  'no-octal': 'export const x=012',
  'no-prototype-builtins': "export function f(x){return x.hasOwnProperty('a')}",
  'no-redeclare': 'var x=1; var x=2; export {x}',
  'no-regex-spaces': 'export const r=/a   b/',
  'no-self-assign': 'export function f(x){x=x;return x}',
  'no-setter-return': 'export const x={set a(v){return v}}',
  'no-shadow-restricted-names': 'export const undefined=1',
  'no-sparse-arrays': 'export const x=[1,,2]',
  'no-this-before-super':
    'export class A extends Object{constructor(){console.log(this); super()}}',
  'no-unassigned-vars': 'let x; console.log(x)',
  'no-undef': 'console.log(doesNotExist)',
  'no-unexpected-multiline': 'const x=console.log\n(1); export {x}',
  'no-unreachable': 'export function f(){return 1; console.log(2)}',
  'no-unsafe-finally': 'export function f(){try{return 1}finally{return 2}}',
  'no-unsafe-negation': 'export function f(a,b){return !a in b}',
  'no-unsafe-optional-chaining': 'export function f(x){return (x?.a).b}',
  'no-unused-labels': 'label: console.log(1)',
  'no-unused-private-class-members': 'export class C { #unused=1 }',
  'no-unused-vars': 'const x=1;',
  'no-useless-backreference': 'export const x=/\\1(a)/',
  'no-useless-catch': 'try{console.log(1)}catch(e){throw e}',
  'no-with': 'with({}){}',
  'preserve-caught-error': "try{console.log(1)}catch(e){throw new Error('lost')}",
  'require-yield': 'export function* f(){return 1}',
  'use-isnan': 'export function f(x){return x===NaN}',
  'valid-typeof': "export function f(x){return typeof x==='strng'}",
};
const moduleSyntax = new Set([
  'no-delete-var',
  'no-dupe-args',
  'no-nonoctal-decimal-escape',
  'no-octal',
  'no-with',
]);
const globalRules = new Set(['no-undef', 'no-global-assign']);
const strictFiles = {
  'plain-octal.js': 'console.log(012)',
  'plain-octal.cjs': 'console.log(012)',
  'plain-dupe-args.js': 'function f(x,x){return x} console.log(f(1,2))',
  'plain-nonoctal.js': String.raw`console.log('\8')`,
};
const accepted = {
  'empty-catch.mjs': 'try { console.log(1) } catch (ignored) {}',
  'allowed-rest.mjs': 'const {a, ...rest} = {a:1,b:2}; console.log(rest)',
  'allowed-leading-args.mjs': 'export function f(first,last){return last}',
  'allowed-control-regex.mjs': String.raw`export const r=/[\x00-\x1f]/`,
  'allowed-escape.mjs': String.raw`export const r=/\a/`,
  'allowed-assignment.mjs': 'let i=0; i=1; console.log(i)',
  'public/browser.js': 'document.body; window.name; console.log(HTMLRewriter)',
  'scripts/editor-page.mjs': 'document.body; window.name;',
  'perf/browser-smoke.mjs': 'document.body; window.name;',
  'perf/fixture.k6.js': 'console.log(__ENV,__ITER,__VU)',
  'serviceworker.mjs': 'console.log(caches, self, process, HTMLRewriter)',
};
const rejectedGlobals = {
  'outside-browser.mjs': 'document.body;',
  'outside-k6.mjs': 'console.log(__VU);',
};
const ignored = [
  'dist/bad.js',
  'node_modules/vendor/bad.js',
  '.astro/bad.js',
  'nested/.wrangler/bad.js',
  'test-results/bad.js',
  'public/wasm/bad.js',
  'shared/mcp/skill-files.mjs',
  'types.ts',
  'types.tsx',
  'page.astro',
  'view.jsx',
  'types.mts',
  'types.cts',
];
function write(root, relative, source) {
  const path = join(root, relative);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, source);
}
function run(dir, tool, args) {
  const command = join(root, 'node_modules', ...tool);
  const result = spawnSync(process.execPath, [command, ...args], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 30_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1, `${command} expected intentional violations: ${result.stderr}`);
  return JSON.parse(result.stdout);
}

test('Oxlint + strict/global fallback preserve the former ESLint correctness contract', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lp-lint-contract-'));
  try {
    copyFileSync(join(root, '.oxlintrc.json'), join(dir, '.oxlintrc.json'));
    write(dir, 'package.json', '{"type":"module"}');
    write(dir, '.gitignore', 'not-vcs-tracked.mjs\n');
    for (const [name, source] of Object.entries(invalid)) write(dir, `${name}.mjs`, source);
    for (const [name, source] of Object.entries({
      ...strictFiles,
      ...accepted,
      ...rejectedGlobals,
    }))
      write(dir, name, source);
    assert.equal(Object.keys(invalid).length, 61);
    write(dir, 'not-vcs-tracked.mjs', 'debugger;');
    write(dir, '.hidden.mjs', 'debugger;');
    write(dir, '.hidden-folder/fixture.mjs', 'debugger;');
    for (const name of ignored) write(dir, name, 'const = ;');
    const ox = run(dir, ['oxlint', 'bin', 'oxlint'], ['--no-ignore=vcs', '--format', 'json', '.']);
    const es = run(
      dir,
      ['eslint', 'bin', 'eslint.js'],
      ['--config', join(root, 'eslint.config.mjs'), '--format', 'json', '.'],
    );
    const oxMessages = (name) =>
      ox.diagnostics.filter((d) => resolve(dir, d.filename) === join(dir, name));
    const esMessages = (name) => es.find((f) => f.filePath === join(dir, name))?.messages ?? [];
    for (const name of Object.keys(invalid)) {
      const file = `${name}.mjs`;
      if (moduleSyntax.has(name)) {
        assert.ok(
          esMessages(file).some((m) => m.fatal),
          `${name}: strict parser`,
        );
      } else if (globalRules.has(name)) {
        assert.ok(
          esMessages(file).some((m) => m.ruleId === name),
          `${name}: exact globals`,
        );
      } else {
        assert.ok(
          oxMessages(file).some((d) => d.code === `eslint(${name})`),
          `${name}: Oxlint rule`,
        );
      }
    }
    for (const file of Object.keys(strictFiles))
      assert.ok(
        esMessages(file).some((m) => m.fatal),
        file,
      );
    for (const file of Object.keys(rejectedGlobals))
      assert.ok(
        esMessages(file).some((m) => m.ruleId === 'no-undef'),
        file,
      );
    for (const file of [...Object.keys(accepted), ...ignored]) {
      assert.deepEqual(oxMessages(file), [], file);
      assert.deepEqual(esMessages(file), [], file);
    }
    for (const name of ['not-vcs-tracked.mjs', '.hidden.mjs', '.hidden-folder/fixture.mjs']) {
      assert.ok(
        oxMessages(name).some((d) => d.code === 'eslint(no-debugger)'),
        `${name}: lint coverage`,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
