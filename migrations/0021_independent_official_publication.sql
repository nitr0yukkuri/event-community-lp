-- No automatic source or publication registration; operator policy review is required.
-- No source allowlist entry is included. Policy records must be reviewed explicitly.
CREATE TABLE independent_source_policies (
 id TEXT PRIMARY KEY,
 origin TEXT NOT NULL CHECK(origin LIKE 'https://%' AND substr(origin,-1)<>'/'),
 terms_url TEXT NOT NULL,
 reviewed_at TEXT NOT NULL CHECK(strftime('%Y-%m-%dT%H:%M:%fZ',reviewed_at) IS NOT NULL AND strftime('%Y-%m-%dT%H:%M:%fZ',reviewed_at)=reviewed_at),
 expires_at TEXT NOT NULL CHECK(strftime('%Y-%m-%dT%H:%M:%fZ',expires_at) IS NOT NULL AND strftime('%Y-%m-%dT%H:%M:%fZ',expires_at)=expires_at AND expires_at>reviewed_at),
 method TEXT NOT NULL CHECK(method='manual-official-page')
);
CREATE TABLE independent_source_policy_revocations (
 policy_id TEXT PRIMARY KEY REFERENCES independent_source_policies(id),
 revoked_at TEXT NOT NULL,
 operation_id TEXT NOT NULL UNIQUE,
 actor_id TEXT NOT NULL
);
CREATE TRIGGER independent_policy_immutable_update BEFORE UPDATE ON independent_source_policies
BEGIN SELECT RAISE(ABORT,'immutable official policy'); END;
CREATE TRIGGER independent_policy_immutable_delete BEFORE DELETE ON independent_source_policies
BEGIN SELECT RAISE(ABORT,'immutable official policy'); END;
CREATE TRIGGER independent_policy_revoke_immutable_update BEFORE UPDATE ON independent_source_policy_revocations
BEGIN SELECT RAISE(ABORT,'immutable official policy revocation'); END;
CREATE TRIGGER independent_policy_revoke_immutable_delete BEFORE DELETE ON independent_source_policy_revocations
BEGIN SELECT RAISE(ABORT,'immutable official policy revocation'); END;
CREATE TABLE independent_official_attestations (
 id TEXT PRIMARY KEY,
 event_id TEXT NOT NULL,
 version INTEGER NOT NULL,
 policy_id TEXT NOT NULL REFERENCES independent_source_policies(id),
 source_url TEXT NOT NULL,
 acquisition_operation_id TEXT NOT NULL UNIQUE,
 checked_at TEXT NOT NULL,
 independent_attested INTEGER NOT NULL CHECK(independent_attested=1),
 FOREIGN KEY(event_id,version) REFERENCES event_revisions(event_id,version),
 UNIQUE(event_id,version)
);
CREATE TRIGGER independent_proof_guard BEFORE INSERT ON independent_official_attestations
BEGIN
 -- The Editor-only independent-create operation inserts a complete new
 -- revision and this proof in the same batch. Do not expose proof-only writes.
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM event_revisions r JOIN independent_source_policies p ON p.id=NEW.policy_id
  JOIN events e ON e.id=r.event_id
  WHERE r.event_id=NEW.event_id AND r.version=NEW.version AND e.head_version=r.version
    AND (e.published_version IS NULL OR e.published_version<r.version)
    AND r.operation_id=NEW.acquisition_operation_id
    AND r.identity_key=NEW.source_url||char(10)||r.start_at
    AND json_extract(r.payload,'$.url')=NEW.source_url
    AND substr(NEW.source_url,1,length(p.origin)+1)=p.origin||'/'
    AND p.reviewed_at<=NEW.checked_at AND NEW.checked_at<=r.created_at
    AND p.expires_at>r.created_at
    AND NOT EXISTS(SELECT 1 FROM independent_source_policy_revocations x WHERE x.policy_id=p.id)
 ) THEN RAISE(ABORT,'independent official proof invalid') END;
END;
CREATE TRIGGER independent_proof_immutable_update BEFORE UPDATE ON independent_official_attestations
BEGIN SELECT RAISE(ABORT,'immutable independent official proof'); END;
CREATE TRIGGER independent_proof_immutable_delete BEFORE DELETE ON independent_official_attestations
BEGIN SELECT RAISE(ABORT,'immutable independent official proof'); END;

-- NULL means the original #213 Discord-shared basis. An explicit proof ID
-- means the independent basis; it never falls back to the shared condition.
ALTER TABLE community_occurrence_actions ADD COLUMN independent_proof_id TEXT
 REFERENCES independent_official_attestations(id);
CREATE VIEW independent_official_valid_proofs AS
SELECT i.id,i.event_id,i.version,i.source_url FROM independent_official_attestations i
JOIN independent_source_policies p ON p.id=i.policy_id
JOIN publication_evidence e ON e.event_id=i.event_id AND e.version=i.version
WHERE p.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')
 AND NOT EXISTS(SELECT 1 FROM independent_source_policy_revocations x WHERE x.policy_id=p.id)
 -- MVP: every reviewed public fact is sourced from the exact same page.
 -- Multi-origin/program support needs a separate reviewed policy design.
 AND EXISTS(SELECT 1 FROM json_each(e.evidence_json))
 AND NOT EXISTS(SELECT 1 FROM json_each(e.evidence_json) j WHERE json_extract(j.value,'$.url') IS NOT i.source_url OR json_extract(j.value,'$.method') IS NOT 'reviewer-attested' OR json_extract(j.value,'$.checked_at') IS NULL OR json_extract(j.value,'$.checked_at')<i.checked_at);
DROP TRIGGER community_occurrence_grant_guard;
CREATE TRIGGER community_occurrence_grant_guard BEFORE INSERT ON community_occurrence_actions
WHEN NEW.action IN ('grant','regrant')
BEGIN
 SELECT CASE WHEN NOT EXISTS (
  SELECT 1 FROM public_events p JOIN events e ON e.slug=p.slug
  JOIN event_revisions r ON r.event_id=e.id AND r.version=p.published_version
  WHERE e.id=NEW.event_id AND e.head_version=p.published_version AND p.published_version=NEW.version
    AND p.published_at=NEW.published_at AND r.identity_key=NEW.canonical_url||char(10)||r.start_at
    AND ((NEW.independent_proof_id IS NULL AND NOT EXISTS(SELECT 1 FROM independent_official_attestations i WHERE i.event_id=NEW.event_id AND i.version<=NEW.version) AND EXISTS(
       SELECT 1 FROM community_shared_urls s WHERE s.canonical_url=NEW.canonical_url
    )) OR (NEW.independent_proof_id IS NOT NULL AND EXISTS(
       SELECT 1 FROM independent_official_valid_proofs i WHERE i.id=NEW.independent_proof_id
        AND i.event_id=NEW.event_id AND i.version=NEW.version AND i.source_url=NEW.canonical_url
    )))
 ) THEN RAISE(ABORT,'occurrence grant requires approved revision and explicit valid basis') END;
 SELECT CASE WHEN NEW.prior_sequence<>coalesce((SELECT max(sequence) FROM community_occurrence_actions WHERE event_id=NEW.event_id),0)
 THEN RAISE(ABORT,'occurrence grant conflict') END;
 SELECT CASE WHEN (NEW.action='regrant')<>coalesce((SELECT action='revoke' FROM community_occurrence_actions WHERE event_id=NEW.event_id ORDER BY sequence DESC LIMIT 1),0)
 THEN RAISE(ABORT,'occurrence regrant required') END;
END;
CREATE TRIGGER independent_proof_revoke_guard BEFORE INSERT ON community_occurrence_actions
WHEN NEW.action='revoke' AND NEW.independent_proof_id IS NOT NULL
BEGIN SELECT RAISE(ABORT,'revoke is occurrence-wide, not source-specific'); END;
-- Both bases use the same validity view for current and historical projections.
CREATE VIEW occurrence_valid_grants AS
SELECT g.* FROM community_occurrence_actions g
WHERE g.action IN ('grant','regrant')
 AND ((g.independent_proof_id IS NULL AND NOT EXISTS(SELECT 1 FROM independent_official_attestations i WHERE i.event_id=g.event_id AND i.version<=g.version) AND EXISTS(
  SELECT 1 FROM community_shared_urls s WHERE s.canonical_url=g.canonical_url
 )) OR (g.independent_proof_id IS NOT NULL AND EXISTS(
  SELECT 1 FROM independent_official_valid_proofs i WHERE i.id=g.independent_proof_id
   AND i.event_id=g.event_id AND i.version=g.version AND i.source_url=g.canonical_url
 )));
DROP VIEW community_events;
CREATE VIEW community_events AS
SELECT p.* FROM public_events p
JOIN events e ON e.slug=p.slug
JOIN event_revisions r ON r.event_id=e.id AND r.version=p.published_version
JOIN occurrence_valid_grants g ON g.sequence=(SELECT max(sequence) FROM community_occurrence_actions WHERE event_id=e.id)
WHERE g.version=p.published_version AND g.published_at=p.published_at
 AND r.identity_key=g.canonical_url||char(10)||r.start_at;
