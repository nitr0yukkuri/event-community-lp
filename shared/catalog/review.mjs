import { InputError, officialUrl, instant } from './domain.mjs';
// These are reviewer attestations, not automatically verified facts. Only trusted
// adapters may create reviewer capabilities; never derive them from request JSON.
export function requireCapability(ctx, capability) {
  if (!Array.isArray(ctx?.capabilities) || !ctx.capabilities.includes(capability))
    throw new InputError('操作権限がありません');
}
const factual = [
  'name',
  'url',
  'start',
  'end',
  'deadline',
  'category',
  'format',
  'location',
  'organizer',
  'venue_name',
  'street_address',
  'address_locality',
  'address_region',
  'address_country',
  'postal_code',
  'fee',
  'fee_kind',
  'event_status',
  'registration',
  'support',
  'support_details',
  'support_url',
  'support_deadline',
  'travel_support',
  'lodging_support',
  'ticket_support',
  'vocational_eligible',
  'networking',
  'public_access',
  'technical_relevance',
  'listing_permission',
  'tags',
  'audiences',
  'description',
];
export function evidenceKeys(e) {
  return [
    ...factual.filter(
      (k) =>
        e[k] !== null &&
        e[k] !== undefined &&
        e[k] !== 'unknown' &&
        (!Array.isArray(e[k]) || e[k].length > 0),
    ),
    ...(e.scholarship_programs ?? []).map((p) => 'scholarship_programs.' + p.id),
  ];
}
export function validateReviewEvidence(e, sources, now = Date.now()) {
  if (!sources || typeof sources !== 'object' || Array.isArray(sources))
    throw new InputError('項目別の確認元が必要です');
  const keys = evidenceKeys(e);
  if (Object.keys(sources).some((k) => !keys.includes(k)))
    throw new InputError('確認元の項目が不正です');
  return Object.fromEntries(
    keys.map((k) => {
      const s = sources[k];
      if (!s || typeof s !== 'object') throw new InputError('確認元が不足しています: ' + k);
      const url = officialUrl(s.url);
      if (
        k.startsWith('scholarship_programs.') &&
        url !== e.scholarship_programs.find((p) => 'scholarship_programs.' + p.id === k)?.url
      )
        throw new InputError('支援制度の公式出典が一致しません');
      const at = instant(s.checked_at, '項目確認日時', true);
      if (Date.parse(at.utc) > now + 60000) throw new InputError('確認日時が未来です');
      return [k, { url, checked_at: at.utc, method: 'reviewer-attested' }];
    }),
  );
}
