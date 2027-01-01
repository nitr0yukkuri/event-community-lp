// Fixture-only helper. Use only for an explicitly expected public occurrence
// after independently seeding the synthetic URL sharing and approving the version.
import { occurrenceAction, occurrenceStatus } from '../../shared/catalog/occurrence-grants.mjs';
export async function grantFixture(db, slug, ctx) {
  const state = await occurrenceStatus(db, slug, ctx);
  return occurrenceAction(
    db,
    {
      action: 'grant',
      slug,
      version: state.published_version,
      publishedAt: state.published_at,
      priorSequence: state.sequence,
    },
    ctx,
  );
}
