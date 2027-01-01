import { InputError, officialUrl } from './domain.mjs';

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

function checkText(text) {
  let value = text.normalize('NFKC');
  // Decode familiar HTML escapes for contact/Discord syntax without interpreting HTML.
  value = value
    .replace(/&(?:#0*64|#x0*40|commat);/gi, '@')
    .replace(/&(?:#0*60|#x0*3c|lt);/gi, '<')
    .replace(/&(?:#0*62|#x0*3e|gt);/gi, '>');
  // Inspect plain and common encoded forms. Do not decode indefinitely.
  for (let i = 0; i < 3; i++) {
    if (
      email.test(value) ||
      discordDomain.test(value) ||
      discordSyntax.test(value) ||
      explicitPhone.test(value) ||
      credential.test(value)
    )
      denied();
    for (const match of value.matchAll(urlPattern)) {
      try {
        const url = new URL(match[0].replace(/[.,;!?)]+$/, ''));
        // Existing public URL validation rejects secret/auth/signature links,
        // private hosts/routes. Also reject explicitly identifying URL fields.
        officialUrl(url.href);
        if (
          personalRoute.test(url.pathname) ||
          [...url.searchParams.keys()].some((k) => personalParam.test(k))
        )
          denied();
      } catch {
        denied();
      }
    }
    let next;
    try {
      next = decodeURIComponent(value);
    } catch {
      break;
    }
    if (next === value) break;
    value = next.normalize('NFKC');
  }
}

export function requireIndependentPublicFacts(input) {
  if (typeof input === 'string') checkText(input);
  else if (Array.isArray(input)) for (const item of input) requireIndependentPublicFacts(item);
  else if (input && typeof input === 'object')
    for (const value of Object.values(input)) requireIndependentPublicFacts(value);
}
