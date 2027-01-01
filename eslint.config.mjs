import globals from 'globals';

// Compatibility guard: Oxlint is the primary correctness linter. Keep ESLint's
// strict module parser and exact global definitions until Oxlint can match both.
// Do not add unrelated rules here; the rule-contract suite protects this split.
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
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node, ...globals.serviceworker, HTMLRewriter: 'readonly' },
    },
    rules: {
      'no-undef': 'error',
      'no-global-assign': 'error',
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
