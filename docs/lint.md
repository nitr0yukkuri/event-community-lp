# Lint compatibility contract

Oxlint 1.100.0 is the primary correctness linter. The full `npm run lint` CI gate runs Oxlint and then the minimal ESLint 10.17.0 compatibility guard. Prettier, architecture fitness functions, security tests, and all existing build/D1/Worker/E2E checks remain unchanged. No style rules, type-aware linting, or new production dependency are added.

## Why retain the guard?

The previous ESLint policy enabled 61 correctness rules and parsed every `.js`, `.mjs`, and `.cjs` file as an ES module. We verified each rule with an intentionally invalid synthetic fixture. The native Oxlint parser does not enforce all strict module syntax on `.js` and `.cjs` without imports or exports: `console.log(012)`, for example, passes native lint but fails the previous ESLint parser. `no-undef` is also a nursery rule in this pinned Oxlint version. The existing ESLint parser plus `no-undef` and `no-global-assign` remain mandatory, with the exact existing `globals` package and browser/k6 overrides. No nursery rules are enabled. Native rules retain the allowed empty catch, unused-catch/args/rest-sibling exceptions and deliberate regex/assignment exceptions.

`npm run lint:fast` provides optional local feedback; it is **not** equivalent to `npm run lint`. The full command remains required in CI. The contract test uses safe source strings in a temporary directory, runs both installed tools and asserts every prior-rule example, strict `.js`/`.cjs`, global scoping, allowed exceptions, hidden files, and excluded generated/type/template files. It does not execute fixture code. A fixture per rule is evidence of coverage, not proof of equivalence over every possible program; future findings must be tested. Retire the guard only after parser and global parity is demonstrated against the current pins.

## Local measurement (migration branch before README updates)

On an isolated Linux cloud checkout based on `431cacd`, Node 24.24.0, all three configurations selected exactly the same 197 source files. Seven interleaved runs used fresh processes, warm OS cache, no linter cache. All returned zero diagnostics:

| Command | Median | Min–max |
| --- | ---: | ---: |
| Original ESLint full rules | 2,037 ms | 1,898–2,216 ms |
| Guarded Oxlint + ESLint | 1,727 ms | 1,590–1,953 ms |
| Oxlint-only local feedback | 141 ms | 126–409 ms |

The full gate was about 15% (310 ms) faster, not 14.5× faster. Only the optional fast lint was 14.5× faster. CI walltime includes other much longer checks, so this is not an overall CI speedup claim. The guarded dependency install measured 22.11 s versus 11.97 s for baseline (`npm ci --ignore-scripts --no-audit --no-fund`, sequential different cache state); this is not a controlled timing comparison. Installed tree size was 527 MB versus 508 MB on this host. Native binary selection depends on platform. CI still runs its normal `npm ci` and may take longer. No production runtime cost changes.

Reference: [Oxlint migration](https://oxc.rs/docs/guide/usage/linter/migrate-from-eslint).
