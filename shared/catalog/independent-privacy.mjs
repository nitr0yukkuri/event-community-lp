import { InputError, officialUrl } from './domain.mjs';
import { hasPublicSourceRoute } from '../sources/public-route.mjs';

// This is a conservative deny-list, not proof of anonymity. The separate
// operator attestation and review remain mandatory. Never return/log matches.
const email = /[\p{L}\p{N}._%+\-]+@[\p{L}\p{N}\-]+(?:\.[\p{L}\p{N}\-]+)+/iu;
const discordDomain =
  /(?:^|[^a-z0-9])(?:[a-z0-9-]+\.)*(?:discord\.com|discord\.gg|discordapp\.com|discordapp\.net|discord\.media|discordcdn\.com)(?:[^a-z0-9]|$)/i;
const discordSyntax = /<(?:@(?:!|&)?|#)\d+>|<a?:[a-z0-9_]+:\d+>|(?:^|[^\d])\d{17,20}(?!\d)/i;
const explicitPhone =
  /(?:^|[^\d])(?:\+81[ -]?(?:\(0\)[ -]?)?[1-9][\d -]{7,13}\d|0[5789]0[ -]?\d{4}[ -]?\d{4}|0\d{1,4}[- ]\d{1,4}[- ]\d{4}|\(\d{3}\)[ -]?\d{3}[- ]\d{4}|\d{3}-\d{3}-\d{4}|\+\d{1,3}[- ]\d{2,4}[- ]\d{2,4}[- ]\d{3,4})(?!\d)/;
const credential =
  /(?:\bBearer\s+[a-z0-9_\-.]{12,}|\bmfa\.[a-z0-9_-]{16,}|\beyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+|\b(?:access[_-]?token|auth[_-]?token|api[_-]?key|password|secret|signature|authorization)\s*[:=]\s*[a-z0-9_\-.]{8,})/i;
const personalParam =
  /^(?:email|e_mail|mail|phone|telephone|tel|mobile|user(?:_?id|name)?|member_?id|account_?id|discord_?id|channel_?id|guild_?id|role_?id|message_?id|participant_?id|session_?id|auth_?token|access_?token|api_?key|code_?verifier)$/i;
const personalRoute =
  /\/(?:profiles?|accounts?|participants?|users?|members?|messages|channels|roles)(?:\/|$)/i;
const urlPattern = /https?:\/\/[^\s<>"'\[\]{}]+/gi;
const denied = () => {
  throw new InputError(
    'Independent official information contains a private identifier, contact or credential',
  );
};

// Decode only well-formed byte escapes. A literal or malformed '%' never
// suppresses inspection of another encoded value. Nonfatal UTF-8 decoding
// preserves the valid bytes in a mixed sequence.
const decoder = new TextDecoder();
function normalizedVariants(text) {
  const variants = [];
  let value = text.normalize('NFKC');
  for (let i = 0; i < 4; i++) {
    variants.push(value);
    const next = value
      .replace(/&#(?:(0*\d{1,7})|x(0*[0-9a-f]{1,6}));/gi, (original, decimal, hex) => {
        const cp = Number.parseInt(decimal ?? hex, decimal !== undefined ? 10 : 16);
        return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)
          ? String.fromCodePoint(cp)
          : original;
      })
      .replace(/&commat;/gi, '@')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/(?:%[0-9a-f]{2})+/gi, (encoded) =>
        decoder.decode(
          Uint8Array.from(encoded.match(/%[0-9a-f]{2}/gi), (v) => Number.parseInt(v.slice(1), 16)),
        ),
      )
      .normalize('NFKC');
    if (next === value) break;
    value = next;
  }
  return variants;
}
function inspectIdentifiers(value) {
  if (
    email.test(value) ||
    discordDomain.test(value) ||
    discordSyntax.test(value) ||
    explicitPhone.test(value) ||
    credential.test(value)
  )
    denied();
}
function checkParsedUrl(url, depth) {
  officialUrl(url.href);
  if (!hasPublicSourceRoute(url) || personalRoute.test(url.pathname)) denied();
  for (const [key, value] of url.searchParams) {
    for (const k of normalizedVariants(key)) if (personalParam.test(k)) denied();
    checkText(value, depth + 1);
  }
}
function checkText(text, depth = 0) {
  for (const value of normalizedVariants(text)) {
    inspectIdentifiers(value);
    // URL parameter values receive independent decoding even when another
    // query value is malformed. Avoid unbounded nested URL scanning.
    if (depth >= 2) continue;
    for (const match of value.matchAll(urlPattern)) {
      try {
        checkParsedUrl(new URL(match[0].replace(/[.,;!?)]+$/, '')), depth);
      } catch {
        denied();
      }
    }
  }
}
// Typed source URLs are not prose. Validate the entire canonical path/query
// before any free-text scanning, which may stop at Markdown punctuation.
function checkTypedUrl(raw) {
  if (raw == null || raw === '') return;
  try {
    checkParsedUrl(new URL(officialUrl(raw)), 0);
  } catch {
    denied();
  }
}
function walk(input) {
  if (typeof input === 'string') checkText(input);
  else if (Array.isArray(input)) for (const item of input) walk(item);
  else if (input && typeof input === 'object')
    for (const value of Object.values(input)) walk(value);
}
export function requireIndependentPublicFacts(input) {
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    checkTypedUrl(input.url);
    checkTypedUrl(input.support_url);
    if (Array.isArray(input.scholarship_programs))
      for (const program of input.scholarship_programs) checkTypedUrl(program?.url);
  }
  walk(input);
}
