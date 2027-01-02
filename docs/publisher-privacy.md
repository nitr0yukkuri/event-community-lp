# Publisher data policy — draft, operator review required before production

- Purpose: allow authorized community moderators to explicitly submit and approve independently verified public event facts. No ambient reading of Discord channels or private messages. No Message Content Intent needed.
- Public fields: event name, public official links, dates, category, venue, organizer, fee, student-support information, original editorial description, and approval date. Do not submit private links, credentials, private addresses, names of individual participants or Discord messages as event details.
- Internal: Discord interaction ID and moderator user ID, action and timestamp, versioned event data, identity aliases. Used for deduplication, authorization and audit. Tokens/raw requests are not persisted or logged. D1 access must be restricted to the operator and authorized deployment identities.
- No Discord messages or API-derived conversations are sent to an AI model for training or extraction. If AI extraction is evaluated later, use independently obtained approved public source data and assess provider terms.
- Proposed retention: retain only necessary revision and audit history for accountability. Final retention duration, backups, anonymization/deletion procedure, operator contact and legal basis must be selected before launch. Do not claim the draft as a published final policy. A deletion/retention job is not implemented.
- Correction and removal: unpublish promptly after a verified report, check downstream caches, amend/reapprove if appropriate. Search engines may retain copies. Contact method and deletion request handling must be confirmed by the operator.
- Sources: Discord Developer Terms and Developer Policy, official source site terms, and applicable privacy laws. Recheck before enabling source automation.

## Independent source route guard

Independent official create/replace and new grant/regrant validate recognized URL paths in all submitted strings using the same decoded-path guard as generic discovery. Credential-route aliases (including `api_key`, `access_token`, and `share_token` with hyphen variants), matrix parameters, ambiguous delimiters, residual escapes, and malformed encodings are rejected without rewriting canonical URLs. Legitimate public paths and existing independent query validation remain supported. This is a conservative guard, not proof of anonymity, source rights, or all possible router normalizations. Review and attestation remain mandatory.

The guard does not modify historical published revisions, their existing grants, or global public read validation. Operators should review previously published links separately and use explicit revocation if needed; no migration or automated deletion is implied. The ordinary manual/shared editorial path is outside this change.
