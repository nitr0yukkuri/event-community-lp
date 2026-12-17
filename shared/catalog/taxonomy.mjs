export const TAGS = Object.freeze({
  go: 'Go',
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  rust: 'Rust',
  python: 'Python',
  ai: 'AI・機械学習',
  cloud: 'クラウド',
  sre: 'SRE',
  backend: 'バックエンド',
  frontend: 'フロントエンド',
  security: 'セキュリティ',
  mobile: 'モバイル',
  iot: 'IoT',
  oss: 'OSS',
  kotlin: 'Kotlin',
  php: 'PHP',
  java: 'Java',
  cpp: 'C++',
  network: 'ネットワーク',
  web: 'Web',
  database: 'データベース',
  graphics: 'グラフィックス',
  kubernetes: 'Kubernetes',
  aws: 'AWS',
  azure: 'Azure',
  webgpu: 'WebGPU',
  webgl: 'WebGL',
  threejs: 'Three.js',
  generative_ai: '生成AI',
  machine_learning: '機械学習',
  llm: 'LLM',
});
export const AUDIENCES = Object.freeze({
  student: '学生',
  professional: '社会人',
  beginner: '初心者',
});
export const AXES = Object.freeze({
  fee_kind: ['free', 'paid', 'unknown'],
  networking: ['yes', 'no', 'unknown'],
  public_access: ['yes', 'no', 'unknown'],
  travel_support: ['yes', 'no', 'unknown'],
  lodging_support: ['yes', 'no', 'unknown'],
  ticket_support: ['yes', 'no', 'unknown'],
  vocational_eligible: ['yes', 'no', 'unknown'],
});
export const TAXONOMY_VERSION = 4;
export function knownTags(value, dict) {
  if (value == null) return [];
  if (
    !Array.isArray(value) ||
    value.length > 20 ||
    value.some((x) => typeof x !== 'string' || !Object.hasOwn(dict, x))
  )
    throw Error('invalid tags');
  return [...new Set(value)].sort();
}
const rules = {
  go: /(?:\bGolang\b|\bGo(?:\s+(?:Conference|言語|開発)|言語|エンジニア)|^Go$)/iu,
  typescript: /\bTypeScript\b|TSKaigi/iu,
  javascript: /\bJavaScript\b/iu,
  rust: /\bRust\b/iu,
  python: /\bPython\b/iu,
  ai: /\bAI\b|機械学習|生成AI/iu,
  cloud: /クラウド|\bKubernetes\b|\bcloud(?:native)?\b/iu,
  sre: /\bSRE\b/iu,
  backend: /バックエンド|\bbackend\b/iu,
  frontend: /フロントエンド|\bfrontend\b/iu,
  security: /セキュリティ|\bsecurity\b/iu,
  mobile: /モバイル|\bAndroid\b|\biOS(?:DC)?\b/iu,
  iot: /\bIoT\b/iu,
  oss: /\bOSS\b|オープンソース/iu,
  kotlin: /\bKotlin\b/iu,
  php: /\bPHP\b/iu,
  java: /\bJava\b/iu,
  cpp: /C\+\+/u,
  network: /ネットワーク|\bnetworking\b|\bJANOG\b/iu,
  web: /\bWeb\b|Web開発/iu,
  database: /データベース|\bdatabase\b/iu,
  graphics: /WebGPU|WebGL|グラフィックス/iu,
  kubernetes: /\bKubernetes\b|\bK8s\b/iu,
  aws: /\bAWS\b/iu,
  azure: /\bAzure\b/iu,
  webgpu: /\bWebGPU\b/iu,
  webgl: /\bWebGL\b/iu,
  threejs: /\bThree\.js\b/iu,
  generative_ai: /生成AI|Generative AI/iu,
  machine_learning: /機械学習|Machine Learning/iu,
  llm: /\bLLM\b|大規模言語モデル/iu,
};
// Suggestions only. No inferred eligibility, support, price or networking facts.
export function classifyOfficial({ name = '', description = '' } = {}) {
  name = typeof name === 'string' ? name.normalize('NFKC').slice(0, 300) : '';
  description = typeof description === 'string' ? description.normalize('NFKC').slice(0, 6000) : '';
  const categoryEvidence = Object.entries({
    hackathon: /ハッカソン|\bhackathon\b/iu,
    conference:
      /カンファレンス|\bconference\b|技術会議|TSKaigi|iOSDC|SRE\s*Kaigi|CloudNative\s*Days/iu,
    meetup: /勉強会|\bmeetup\b|\bLT会\b/iu,
  }).flatMap(([k, re]) => {
    const n = re.exec(name),
      d = re.exec(description),
      m = n ?? d;
    return m
      ? [{ category: k, rule_id: 'category:' + k, field: n ? 'name' : 'description', match: m[0] }]
      : [];
  });
  const matches = categoryEvidence.map((x) => x.category);
  const evidence = Object.entries(rules).flatMap(([k, re]) => {
    const nameMatch = re.exec(name),
      descMatch = re.exec(description);
    const m = nameMatch ?? descMatch;
    return m
      ? [{ tag: k, rule_id: 'tag:' + k, field: nameMatch ? 'name' : 'description', match: m[0] }]
      : [];
  });
  const tags = evidence.map((x) => x.tag);
  return {
    version: TAXONOMY_VERSION,
    category: matches.length === 1 ? matches[0] : null,
    categoryCandidates: matches,
    tags,
    evidence,
    categoryEvidence,
    technicalRelevance: tags.length ? 'candidate' : 'unknown',
    confidence: matches.length === 1 ? 'candidate' : 'review',
    requiresReview: true,
  };
}

// Broad queries include reviewed child tags; a child query never expands upward.
export const TAG_CHILDREN = Object.freeze({
  cloud: Object.freeze(['kubernetes', 'aws', 'azure']),
  graphics: Object.freeze(['webgpu', 'webgl', 'threejs']),
  ai: Object.freeze(['generative_ai', 'machine_learning', 'llm']),
});
export function searchTags(tag) {
  if (!Object.hasOwn(TAGS, tag)) throw Error('invalid tag');
  return [tag, ...(TAG_CHILDREN[tag] ?? [])];
}
