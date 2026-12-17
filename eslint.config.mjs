import js from '@eslint/js';
import globals from 'globals';

// Correctness rules only. Style is Prettier's job; stylistic rules from `recommended`
// that the existing code base deliberately violates (empty catch blocks) are not enabled.
export default [
  {
    ignores: [
      'dist/**',
      '**/node_modules/**',
      '.astro/**',
      '**/.wrangler/**',
      '**/*.ts',
      'test-results/**',
      'public/wasm/**',
      'shared/mcp/skill-files.mjs',
    ],
  },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node, ...globals.serviceworker, HTMLRewriter: 'readonly' },
    },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      // Deliberate in this code base: control-character stripping regexes, unused caught errors,
      // and sentinel assignments before try/finally.
      'no-control-regex': 'off',
      'no-useless-escape': 'off',
      'no-useless-assignment': 'off',
      'no-unused-vars': [
        'error',
        { caughtErrors: 'none', ignoreRestSiblings: true, args: 'after-used' },
      ],
    },
  },
  {
    // Code that runs inside a browser page (embedded in strings or passed to page.evaluate).
    files: ['scripts/editor-page.mjs', 'perf/browser-*.mjs'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['perf/*.k6.js'],
    languageOptions: { globals: { __ENV: 'readonly', __ITER: 'readonly', __VU: 'readonly' } },
  },
  {
    files: ['public/**/*.js', 'public/**/*.mjs'],
    languageOptions: { globals: { ...globals.browser } },
  },
];
