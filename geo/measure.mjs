function nonempty(x) {
  return typeof x === 'string' && x.trim().length > 0 && x.length <= 120;
}
export function measurementOrigin(raw) {
  const u = new URL(raw);
  if (
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    u.pathname !== '/' ||
    u.search ||
    u.hash
  )
    throw Error('Expected HTTPS canonical origin');
  return u.origin;
}
export function report(rows, questions, origin) {
  const host = measurementOrigin(origin),
    ids = new Map(questions.map((q) => [q.id, q.group])),
    seen = new Set(),
    cohorts = new Map();
  for (const r of rows) {
    if (
      !ids.has(r.questionId) ||
      !['experimentId', 'engine', 'model', 'region', 'language'].every((k) => nonempty(r[k])) ||
      typeof r.measuredAt !== 'string' ||
      !Number.isFinite(Date.parse(r.measuredAt)) ||
      !Number.isSafeInteger(r.trial) ||
      r.trial < 1 ||
      r.trial > 100 ||
      !['searchEnabled', 'mentioned', 'recommended', 'cited'].every(
        (k) => typeof r[k] === 'boolean',
      ) ||
      (r.recommended && !r.mentioned) ||
      !['correct', 'incorrect', 'unknown', 'not_applicable'].includes(r.accuracy) ||
      !Array.isArray(r.citationUrls) ||
      r.citationUrls.length > 50
    )
      throw Error('Invalid measurement');
    const urls = r.citationUrls.map((s) => {
      const u = new URL(s);
      if (u.protocol !== 'https:' || u.username || u.password) throw Error('Invalid citation URL');
      return u;
    });
    const own = urls.filter((u) => u.origin === host);
    if (r.cited !== Boolean(own.length))
      throw Error('Citation flag must match exact canonical origin');
    const cohort = JSON.stringify([
      r.experimentId,
      r.engine,
      r.model,
      r.region,
      r.language,
      r.searchEnabled,
    ]);
    const key = JSON.stringify([cohort, r.questionId, r.trial]);
    if (seen.has(key)) throw Error('Duplicate trial');
    seen.add(key);
    if (!cohorts.has(cohort)) cohorts.set(cohort, []);
    cohorts.get(cohort).push({ ...r, group: ids.get(r.questionId) });
  }
  const result = [];
  for (const [key, records] of cohorts) {
    const [experimentId, engine, model, region, language, searchEnabled] = JSON.parse(key);
    for (const group of ['all', ...new Set(questions.map((q) => q.group))]) {
      const subset = records.filter((r) => group === 'all' || r.group === group);
      if (!subset.length) continue;
      const byQ = new Map();
      for (const r of subset) {
        if (!byQ.has(r.questionId)) byQ.set(r.questionId, []);
        byQ.get(r.questionId).push(r);
      }
      const mean = (k) =>
        [...byQ.values()].reduce((sum, a) => sum + a.filter((r) => r[k]).length / a.length, 0) /
        byQ.size;
      const assessed = subset.filter((r) => ['correct', 'incorrect'].includes(r.accuracy));
      const pct = (n) => Math.round(n * 1000) / 10;
      result.push({
        experimentId,
        engine,
        model,
        region,
        language,
        searchEnabled,
        group,
        trials: subset.length,
        questions: byQ.size,
        expectedQuestions: questions.filter((q) => group === 'all' || q.group === group).length,
        mentionPct: pct(mean('mentioned')),
        recommendationPct: pct(mean('recommended')),
        citationPct: pct(mean('cited')),
        minTrialsPerQuestion: Math.min(...[...byQ.values()].map((a) => a.length)),
        maxTrialsPerQuestion: Math.max(...[...byQ.values()].map((a) => a.length)),
        unknownAccuracy: subset.filter((r) => r.accuracy === 'unknown').length,
        assessed: assessed.length,
        errorPct: assessed.length
          ? pct(assessed.filter((r) => r.accuracy === 'incorrect').length / assessed.length)
          : null,
      });
    }
  }
  return result;
}

// One immutable experiment manifest records the deployed revision and observed public
// citation paths. It does not prove the URLs appeared in a model answer.
export function validateManifest(manifest, rows, questions, origin, questionDigest) {
  const host = measurementOrigin(origin);
  if (
    !manifest ||
    !nonempty(manifest.experimentId) ||
    !/^[a-f0-9]{40}$/.test(manifest.deployedCommit ?? '') ||
    manifest.questionDigest !== questionDigest ||
    !/^[a-f0-9]{64}$/.test(questionDigest) ||
    !nonempty(manifest.clientVersion) ||
    !Number.isSafeInteger(manifest.trialsPerQuestion) ||
    manifest.trialsPerQuestion < 1 ||
    manifest.trialsPerQuestion > 100 ||
    !Array.isArray(manifest.publicPaths) ||
    manifest.publicPaths.length < 1 ||
    manifest.publicPaths.length > 20000
  )
    throw Error('Invalid experiment manifest');
  const start = Date.parse(manifest.startAt),
    end = Date.parse(manifest.endAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end)
    throw Error('Invalid experiment window');
  const paths = new Set();
  for (const p of manifest.publicPaths) {
    if (
      typeof p !== 'string' ||
      !p.startsWith('/') ||
      p.startsWith('//') ||
      new URL(p, host).pathname !== p ||
      paths.has(p)
    )
      throw Error('Invalid public path manifest');
    paths.add(p);
  }
  if (!rows.length) throw Error('No observations');
  for (const r of rows) {
    const t = Date.parse(r.measuredAt);
    if (
      r.experimentId !== manifest.experimentId ||
      !Number.isFinite(t) ||
      t < start ||
      t > end ||
      r.trial > manifest.trialsPerQuestion
    )
      throw Error('Observation outside manifest');
    for (const raw of r.citationUrls) {
      const u = new URL(raw);
      if (u.origin === host && !paths.has(u.pathname))
        throw Error('Citation outside verified public paths');
    }
  }
  const summaries = report(rows, questions, origin);
  return summaries.map((s) => ({
    ...s,
    complete:
      s.questions === s.expectedQuestions &&
      s.minTrialsPerQuestion === manifest.trialsPerQuestion &&
      s.maxTrialsPerQuestion === manifest.trialsPerQuestion,
    deployedCommit: manifest.deployedCommit,
    clientVersion: manifest.clientVersion,
  }));
}
