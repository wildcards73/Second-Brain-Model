import type { VaultDocRow } from './db.ts';
import { slugifyFileName } from './vaultManager.ts';
import { normalizeTag } from '../src/utils/autoTagger.ts';

export const MAX_SUBDOMAIN_DEPTH = 5;
export const DEFAULT_OVERCROWDED_MIN_NOTES = 5;

export type BrainScanScope =
  | 'main-only'
  | 'overcrowded-only'
  | 'deepen-subdomain'
  | 'all-levels';

export interface OvercrowdedSubDomainSummary {
  domainId: string;
  name: string;
  depth: number;
  parentPathLabel: string;
  noteCount: number;
  scanLocked: boolean;
}

export interface ScanDomainInput {
  id: string;
  name: string;
  description?: string;
  parentDomainId?: string;
  isSubDomain?: boolean;
  scanLocked?: boolean;
}

export interface ScanNodeInput {
  id: string;
  title: string;
  domainId: string;
  kind?: string;
  summary?: string;
  content?: string;
  tags?: string[];
  links?: string[];
  vaultRelativePath?: string;
  ingestionMode?: string;
  organizedByScanAt?: string;
  organizedDomainId?: string;
}

export interface BrainScanNoteCandidate {
  nodeId: string;
  title: string;
  mainDomainId: string;
  currentDomainId: string;
  summary: string;
  bodyText: string;
  tags: string[];
  links: string[];
  vaultRelativePath?: string;
  source: 'graph' | 'vault' | 'both';
  organizedByScanAt?: string;
  organizedDomainId?: string;
}

export interface BrainScanNoteRef {
  nodeId: string;
  title: string;
  summary: string;
  tags: string[];
  vaultRelativePath?: string;
  source: 'graph' | 'vault' | 'both';
  currentDomainId?: string;
  unnecessaryLinkIds?: string[];
  unnecessaryLinkLabels?: string[];
}

export interface BrainScanCluster {
  clusterId: string;
  mainDomainId: string;
  mainDomainName: string;
  subDomainId: string;
  subDomainTitle: string;
  subDomainDepth?: number;
  parentPathLabel?: string;
  targetVaultFolder: string;
  rationale: string;
  notes: BrainScanNoteRef[];
  movedConnectionsCount?: number;
}

export interface BrainScanConnectionMove {
  moveId: string;
  nodeId: string;
  title: string;
  fromDomainId: string;
  fromDomainName: string;
  toDomainId: string;
  toDomainName: string;
  targetHubId: string;
  targetVaultFolder: string;
  vaultRelativePath?: string;
  removeLinkIds: string[];
  removeLinkLabels: string[];
  addLinkIds: string[];
  addLinkLabels: string[];
  rationale: string;
  source: 'graph' | 'vault' | 'both';
}

export interface BrainScanStats {
  totalNotesScanned: number;
  mainDomainsAnalyzed: number;
  proposedSubDomains: number;
  totalNotesGrouped: number;
  proposedConnectionMoves?: number;
  unnecessaryConnectionsToClean?: number;
  skippedLockedDomains?: number;
  skippedSubDomains?: number;
  skippedAlreadyOrganizedNotes?: number;
  overcrowdedThreshold?: number;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'your',
  'about', 'using', 'used', 'how', 'why', 'what', 'when', 'where', 'are', 'was',
  'were', 'will', 'can', 'not', 'but', 'all', 'our', 'new', 'old', 'one', 'two',
  'notes', 'note', 'guide', 'overview', 'draft', 'summary', 'vault', 'quick',
  'research', 'study', 'doc', 'docs', 'file', 'files', 'part', 'item', 'plan',
  'ideas', 'idea', 'project', 'projects', 'learning', 'reference', 'inbox',
  'sources', 'source', 'active', 'evergreen', 'sample', 'ingested', 'hub', 'core',
  'v1', 'v2', 'v3', '2024', '2025', '2026',
]);

const GENERIC_TAGS = new Set([
  'vault', 'note', 'notes', 'quick-note', 'ingested', 'hub', 'core', 'active',
  'sample', 'non-searchable', 'markdown', 'web', 'youtube', 'research', 'draft',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function titleWordsClean(title: string): string[] {
  return title
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean);
}

function toTitleCase(raw: string): string {
  return raw
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => {
      if (w.length <= 3 && w === w.toUpperCase() && /[A-Z]/.test(w)) return w;
      if (/^(ai|ui|ux|3d|2d|llm|llms|eq|fps|npc|vram|gpu|api)$/i.test(w)) {
        return w.toUpperCase();
      }
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join(' ');
}

function slugifyId(raw: string): string {
  const s = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return s || 'cluster';
}

function resolveMainDomainFolder(
  mainDomain: ScanDomainInput,
  notes: BrainScanNoteCandidate[]
): string {
  // Prefer an existing top-level folder used by vault notes in this cluster
  const topFolders = notes
    .map((n) => n.vaultRelativePath?.split('/')[0])
    .filter((f): f is string => Boolean(f && f !== '.' && !f.endsWith('.md')));

  if (topFolders.length > 0) {
    const counts = new Map<string, number>();
    for (const f of topFolders) {
      counts.set(f, (counts.get(f) ?? 0) + 1);
    }
    const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    if (sorted[0]) return sorted[0][0];
  }

  switch (mainDomain.id) {
    case 'projects':
      return 'Projects';
    case 'learning':
      return 'Reference';
    case 'ideas':
      return 'Inbox';
    case 'ai-tech':
      return 'Projects';
    case 'creativity':
      return 'Reference';
    default:
      return slugifyFileName(mainDomain.name);
  }
}

export function derivePrimaryClusterTitle(
  notes: BrainScanNoteCandidate[],
  mainDomainName: string
): string {
  const mainLower = mainDomainName.toLowerCase();
  const titles = notes.map((n) => n.title.trim()).filter(Boolean);
  if (titles.length === 0) return 'Focused Topic';

  // 1. Longest common leading word prefix across cluster titles (skipping articles)
  const splitTitles = titles.map((t) =>
    titleWordsClean(t).filter((w, idx) => !(idx === 0 && /^(a|an|the)$/i.test(w)))
  );
  if (splitTitles.length >= 2 && splitTitles[0].length > 0) {
    const prefix: string[] = [];
    const maxLen = Math.min(4, ...splitTitles.map((w) => w.length));
    for (let i = 0; i < maxLen; i++) {
      const candidate = splitTitles[0][i];
      const allMatch = splitTitles.every(
        (words) => words[i]?.toLowerCase() === candidate.toLowerCase()
      );
      if (!allMatch) break;
      prefix.push(candidate);
    }
    // Trim trailing stop-words like "and" / "for"
    while (prefix.length > 1 && STOP_WORDS.has(prefix[prefix.length - 1].toLowerCase())) {
      prefix.pop();
    }
    const prefixStr = prefix.join(' ').trim();
    if (
      prefixStr.length >= 3 &&
      prefixStr.toLowerCase() !== mainLower &&
      !STOP_WORDS.has(prefixStr.toLowerCase())
    ) {
      return toTitleCase(prefixStr);
    }
  }

  // 2. Dominant bigram across titles
  const bigramCounts = new Map<string, { display: string; count: number }>();
  for (const t of titles) {
    const words = titleWordsClean(t);
    const seenInTitle = new Set<string>();
    for (let i = 0; i < words.length - 1; i++) {
      const w1 = words[i];
      const w2 = words[i + 1];
      if (STOP_WORDS.has(w1.toLowerCase()) && STOP_WORDS.has(w2.toLowerCase())) continue;
      if (w1.length < 2 || w2.length < 2) continue;
      const key = `${w1.toLowerCase()} ${w2.toLowerCase()}`;
      if (seenInTitle.has(key) || key === mainLower) continue;
      seenInTitle.add(key);
      const entry = bigramCounts.get(key);
      if (entry) entry.count += 1;
      else bigramCounts.set(key, { display: `${w1} ${w2}`, count: 1 });
    }
  }
  const bestBigram = Array.from(bigramCounts.values()).sort((a, b) => b.count - a.count)[0];
  if (bestBigram && bestBigram.count >= Math.max(2, Math.ceil(titles.length * 0.5))) {
    return toTitleCase(bestBigram.display);
  }

  // 3. Most frequent meaningful title word across cluster titles
  const wordScores = new Map<string, { display: string; count: number }>();
  for (const t of titles) {
    const seen = new Set<string>();
    for (const w of titleWordsClean(t)) {
      const low = w.toLowerCase();
      if (low.length < 3 || STOP_WORDS.has(low) || mainLower.includes(low)) continue;
      if (seen.has(low)) continue;
      seen.add(low);
      const prev = wordScores.get(low);
      if (prev) prev.count += 1;
      else wordScores.set(low, { display: w, count: 1 });
    }
  }
  const bestWord = Array.from(wordScores.values()).sort((a, b) => b.count - a.count)[0];
  if (bestWord && bestWord.count >= 2) {
    return toTitleCase(bestWord.display);
  }

  // 4. Shared non-generic tag across notes
  const tagCounts = new Map<string, number>();
  for (const n of notes) {
    for (const tag of n.tags) {
      const clean = tag.trim().toLowerCase();
      if (!clean || GENERIC_TAGS.has(clean) || mainLower.includes(clean)) continue;
      tagCounts.set(clean, (tagCounts.get(clean) ?? 0) + 1);
    }
  }
  const bestTag = Array.from(tagCounts.entries()).sort((a, b) => b[1] - a[1])[0];
  if (bestTag && bestTag[1] >= 2) {
    return toTitleCase(bestTag[0].replace(/[-_]+/g, ' '));
  }

  // 5. Fallback: shortest primary title in cluster
  const shortest = [...titles].sort((a, b) => a.length - b.length)[0];
  const shortWords = titleWordsClean(shortest).slice(0, 3).join(' ');
  return toTitleCase(shortWords || shortest.slice(0, 32));
}

const DOMAIN_BUILTIN_KEYWORDS: Record<string, string[]> = {
  'ai-tech': [
    'ai', 'llm', 'llms', 'gpt', 'gemini', 'claude', 'openai', 'anthropic',
    'neural', 'ml', 'transformer', 'transformers', 'embeddings', 'embedding',
    'rag', 'retrieval', 'prompt', 'prompts', 'inference', 'agent', 'agents',
    'agentic', 'multimodal', 'vision', 'cv', 'gpu', 'vram', 'finetune',
    'fine-tuning', 'eval', 'evals', 'benchmark', 'benchmarks', 'model', 'models',
  ],
  projects: [
    'project', 'projects', 'build', 'builds', 'app', 'apps', 'prototype',
    'sprint', 'roadmap', 'deploy', 'deployment', 'launch', 'release', 'spec',
    'feature', 'bug', 'repo', 'codebase', 'gamemind', 'soundboard', 'detector',
  ],
  learning: [
    'book', 'books', 'paper', 'papers', 'course', 'courses', 'study',
    'tutorial', 'tutorials', 'lecture', 'reading', 'curriculum', 'syllabus',
    'research', 'textbook', 'flashcard', 'anki', 'evergreen',
  ],
  career: [
    'career', 'resume', 'interview', 'interviews', 'job', 'jobs', 'role',
    'roles', 'promotion', 'salary', 'leadership', 'portfolio', 'principal',
    'staff', 'advisory', 'hiring', 'negotiation',
  ],
  health: [
    'health', 'workout', 'workouts', 'fitness', 'gym', 'sleep', 'nutrition',
    'protein', 'cardio', 'zone2', 'longevity', 'recovery', 'biomarker',
    'biomarkers', 'strength', 'diet', 'hydration', 'exercise', 'mobility',
  ],
  finance: [
    'finance', 'finances', 'budget', 'budgeting', 'invest', 'investing',
    'investment', 'stock', 'stocks', 'etf', 'tax', 'taxes', 'receipt',
    'receipts', 'wealth', 'income', 'runway', 'retirement', '401k', 'savings',
    'cashflow', 'dividend', 'expense', 'expenses',
  ],
  relationships: [
    'family', 'friend', 'friends', 'mentor', 'mentors', 'relationship',
    'relationships', 'community', 'gathering', 'networking', 'mentorship',
  ],
  creativity: [
    'creative', 'creativity', 'blender', 'shader', 'shaders', 'rigging', '3d',
    'design', 'ui', 'ux', 'music', 'audio', 'synth', 'drawing', 'illustration',
    'writing', 'story', 'editorial', 'film', 'video', 'typography', 'art',
  ],
  travel: [
    'travel', 'trip', 'trips', 'flight', 'flights', 'hotel', 'hotels',
    'itinerary', 'itineraries', 'destination', 'destinations', 'vacation',
    'passport', 'bucket-list', 'tokyo', 'kyoto', 'paris', 'airport',
  ],
  ideas: ['idea', 'ideas', 'brainstorm', 'brainstorming', 'spark', 'scratchpad'],
};

export function getDomainDepth(
  domainId: string,
  domainById: Map<string, ScanDomainInput>
): number {
  let current = domainById.get(domainId);
  if (!current) return 0;

  let depth = 0;
  const visited = new Set<string>([current.id]);
  while (current?.parentDomainId) {
    const parent = domainById.get(current.parentDomainId);
    if (!parent || visited.has(parent.id)) {
      depth += 1;
      break;
    }
    visited.add(parent.id);
    depth += 1;
    current = parent;
  }

  if (depth === 0 && current?.isSubDomain) {
    return 1;
  }
  return depth;
}

export function getRootMainDomainId(
  domainId: string,
  domainById: Map<string, ScanDomainInput>,
  fallbackMainId: string
): string {
  let current = domainById.get(domainId);
  if (!current) return fallbackMainId;

  const visited = new Set<string>([current.id]);
  while (current.parentDomainId) {
    const parent = domainById.get(current.parentDomainId);
    if (!parent || visited.has(parent.id)) break;
    visited.add(parent.id);
    current = parent;
  }

  return !current.parentDomainId && !current.isSubDomain ? current.id : fallbackMainId;
}

export function getDomainPathLabel(
  domainId: string,
  domainById: Map<string, ScanDomainInput>,
  separator = ' / '
): string {
  const names: string[] = [];
  let current = domainById.get(domainId);
  const visited = new Set<string>();
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    names.unshift(current.name);
    current = current.parentDomainId ? domainById.get(current.parentDomainId) : undefined;
  }
  return names.join(separator) || domainId;
}

export function resolveVaultFolderForDomain(
  domain: ScanDomainInput,
  allDomains: ScanDomainInput[],
  existingFolder?: string,
  visited = new Set<string>()
): string {
  if (domain.parentDomainId || domain.isSubDomain) {
    if (visited.has(domain.id)) {
      return slugifyFileName(domain.name);
    }
    visited.add(domain.id);
    const parent = allDomains.find((d) => d.id === domain.parentDomainId);
    const parentFolder = parent
      ? resolveVaultFolderForDomain(parent, allDomains, undefined, visited)
      : 'Projects';
    return `${parentFolder}/${slugifyFileName(domain.name)}`;
  }

  switch (domain.id) {
    case 'projects':
    case 'ai-tech':
      return 'Projects';
    case 'learning':
    case 'creativity':
      return 'Reference';
    case 'ideas':
      return 'Inbox';
    default:
      if (existingFolder && existingFolder !== '.' && !existingFolder.includes('/')) {
        return existingFolder;
      }
      return slugifyFileName(domain.name);
  }
}

export interface GraphStructuralIndex {
  nodeById: Map<string, ScanNodeInput>;
  hubByDomainId: Map<string, ScanNodeInput>;
  allHubIds: Set<string>;
  hubToNodes: Map<string, Set<string>>;
  domainKeywords: Map<string, Set<string>>;
}

export function buildGraphStructuralIndex(
  domains: ScanDomainInput[],
  clientNodes: ScanNodeInput[]
): GraphStructuralIndex {
  const nodeById = new Map<string, ScanNodeInput>();
  const hubByDomainId = new Map<string, ScanNodeInput>();
  const allHubIds = new Set<string>();
  const hubToNodes = new Map<string, Set<string>>();

  for (const n of clientNodes) {
    nodeById.set(n.id, n);
    if (n.kind === 'hub') {
      allHubIds.add(n.id);
      if (!hubByDomainId.has(n.domainId)) {
        hubByDomainId.set(n.domainId, n);
      }
    }
    if (n.kind === 'hub' || n.kind === 'core') {
      const set = new Set<string>(Array.isArray(n.links) ? n.links : []);
      hubToNodes.set(n.id, set);
    }
  }

  const domainKeywords = new Map<string, Set<string>>();
  for (const d of domains) {
    const kw = new Set<string>();
    const builtins = DOMAIN_BUILTIN_KEYWORDS[d.id] ?? [];
    for (const w of builtins) kw.add(w);
    for (const tok of tokenize(`${d.name} ${d.description || ''}`)) {
      kw.add(tok);
    }
    const hub = hubByDomainId.get(d.id);
    if (hub) {
      for (const tag of hub.tags ?? []) {
        const clean = tag.trim().toLowerCase();
        if (clean && !GENERIC_TAGS.has(clean)) kw.add(clean);
      }
    }
    domainKeywords.set(d.id, kw);
  }

  return { nodeById, hubByDomainId, allHubIds, hubToNodes, domainKeywords };
}

function formatStructuralNodeLabel(
  id: string,
  index: GraphStructuralIndex,
  domains: ScanDomainInput[]
): string {
  if (id === 'you') return 'YOU (Core)';
  const node = index.nodeById.get(id);
  if (node) return `${node.title} Hub`;
  const domId = id.replace(/^hub-/, '');
  const dom = domains.find((d) => d.id === domId);
  return dom ? `${dom.name} Hub` : id;
}

function collectTouchingStructuralLinks(
  nodeId: string,
  nodeLinks: string[],
  index: GraphStructuralIndex
): string[] {
  const touching = new Set<string>();
  for (const l of nodeLinks) {
    if (l === 'you' || index.allHubIds.has(l) || l.startsWith('hub-')) {
      touching.add(l);
    }
  }
  for (const [structId, targets] of index.hubToNodes.entries()) {
    if (targets.has(nodeId)) {
      touching.add(structId);
    }
  }
  return Array.from(touching);
}

function scoreNoteAgainstDomain(
  candidate: { title: string; summary: string; bodyText: string; tags: string[] },
  domain: ScanDomainInput,
  index: GraphStructuralIndex
): number {
  const keywords = index.domainKeywords.get(domain.id);
  if (!keywords || keywords.size === 0) return 0;

  const titleTokens = new Set(tokenize(candidate.title));
  const bodyTokens = new Set(tokenize(`${candidate.summary} ${candidate.bodyText.slice(0, 500)}`));
  const tagTokens = new Set(
    candidate.tags.map((t) => t.trim().toLowerCase()).filter((t) => !GENERIC_TAGS.has(t))
  );

  let score = 0;
  for (const kw of keywords) {
    if (titleTokens.has(kw)) score += 1.4;
    if (tagTokens.has(kw)) score += 1.25;
    if (bodyTokens.has(kw)) score += 0.7;
  }

  // Sub-domains whose name appears directly in title/tags get an extra affinity boost
  if (domain.parentDomainId || domain.isSubDomain) {
    const subToks = tokenize(domain.name);
    if (subToks.length > 0 && subToks.every((t) => titleTokens.has(t) || tagTokens.has(t))) {
      score += 2.0;
    }
  }

  // Slight dampening on capture/inbox domain ('ideas') so concrete notes in Inbox move out cleanly
  if (domain.id === 'ideas') {
    score *= 0.45;
  }

  return score;
}

function buildCandidates(params: {
  domains: ScanDomainInput[];
  clientNodes: ScanNodeInput[];
  vaultDocs: VaultDocRow[];
}): {
  mainDomains: ScanDomainInput[];
  candidatesByMain: Map<string, BrainScanNoteCandidate[]>;
  candidatesByParent: Map<string, BrainScanNoteCandidate[]>;
  directNoteCountByDomain: Map<string, number>;
  allCandidates: BrainScanNoteCandidate[];
  totalScanned: number;
} {
  const domainById = new Map<string, ScanDomainInput>();
  for (const d of params.domains) {
    domainById.set(d.id, d);
  }

  const mainDomains = params.domains.filter((d) => !d.parentDomainId && !d.isSubDomain);
  const fallbackMainId = mainDomains[0]?.id || 'projects';

  const byKey = new Map<string, BrainScanNoteCandidate>();

  for (const n of params.clientNodes) {
    if (n.kind === 'core' || n.kind === 'hub' || n.kind === 'bridge') continue;
    const parentMain = getRootMainDomainId(n.domainId, domainById, fallbackMainId);

    const key = n.vaultRelativePath ? `vault:${n.vaultRelativePath}` : `node:${n.id}`;
    byKey.set(key, {
      nodeId: n.id,
      title: n.title.trim(),
      mainDomainId: parentMain,
      currentDomainId: n.domainId,
      summary: (n.summary || '').trim(),
      bodyText: `${n.summary || ''} ${n.content || ''}`.trim().slice(0, 1200),
      tags: Array.isArray(n.tags) ? n.tags.map((t) => String(t).trim()).filter(Boolean) : [],
      links: Array.isArray(n.links) ? n.links.map((l) => String(l).trim()).filter(Boolean) : [],
      vaultRelativePath: n.vaultRelativePath,
      source: n.ingestionMode === 'vault-sync' ? 'vault' : 'graph',
      organizedByScanAt: n.organizedByScanAt,
      organizedDomainId: n.organizedDomainId,
    });
  }

  for (const doc of params.vaultDocs) {
    if (!doc.searchable) continue;
    const parentMain = getRootMainDomainId(doc.domain_id, domainById, fallbackMainId);

    const key = `vault:${doc.relative_path}`;
    const existing = byKey.get(key);
    const parsedTags = JSON.parse(doc.tags_json || '[]') as string[];
    const parsedLinks = JSON.parse(doc.links_json || '[]') as string[];

    if (existing) {
      existing.source = existing.source === 'graph' ? 'both' : 'vault';
      if (!existing.bodyText || existing.bodyText.startsWith('Vault file:')) {
        existing.bodyText = `${doc.summary || ''} ${doc.annotations || ''}`.trim().slice(0, 1200);
      }
      if (existing.tags.length === 0 || (existing.tags.length === 1 && existing.tags[0] === 'vault')) {
        existing.tags = parsedTags;
      }
      if (existing.links.length === 0 && parsedLinks.length > 0) {
        existing.links = parsedLinks;
      }
    } else {
      byKey.set(key, {
        nodeId: `vault-${doc.id}`,
        title: doc.title.trim(),
        mainDomainId: parentMain,
        currentDomainId: doc.domain_id,
        summary: (doc.summary || '').trim(),
        bodyText: `${doc.summary || ''} ${doc.annotations || ''}`.trim().slice(0, 1200),
        tags: parsedTags,
        links: parsedLinks,
        vaultRelativePath: doc.relative_path,
        source: 'vault',
      });
    }
  }

  const allCandidates = Array.from(byKey.values());
  const candidatesByMain = new Map<string, BrainScanNoteCandidate[]>();
  const candidatesByParent = new Map<string, BrainScanNoteCandidate[]>();
  const directNoteCountByDomain = new Map<string, number>();

  for (const candidate of allCandidates) {
    const dom = domainById.get(candidate.currentDomainId);
    const parentKey = dom ? dom.id : candidate.mainDomainId;
    directNoteCountByDomain.set(parentKey, (directNoteCountByDomain.get(parentKey) ?? 0) + 1);

    const depth = dom ? getDomainDepth(dom.id, domainById) : 0;
    // Allow notes in depth 0..4 domains to cluster into child sub-domains up to depth 5
    if (depth >= MAX_SUBDOMAIN_DEPTH) continue;

    const byParentList = candidatesByParent.get(parentKey) ?? [];
    byParentList.push(candidate);
    candidatesByParent.set(parentKey, byParentList);

    if (depth === 0) {
      const list = candidatesByMain.get(candidate.mainDomainId) ?? [];
      list.push(candidate);
      candidatesByMain.set(candidate.mainDomainId, list);
    }
  }

  return {
    mainDomains,
    candidatesByMain,
    candidatesByParent,
    directNoteCountByDomain,
    allCandidates,
    totalScanned: allCandidates.length,
  };
}

function scoreSimilarity(
  a: BrainScanNoteCandidate,
  b: BrainScanNoteCandidate
): { score: number; reason: string } {
  const titleTokA = new Set(tokenize(a.title));
  const titleTokB = new Set(tokenize(b.title));
  const sharedTitleTokens = [...titleTokA].filter((t) => titleTokB.has(t));

  const tagsA = new Set(a.tags.map((t) => normalizeTag(String(t))).filter((t) => t && !GENERIC_TAGS.has(t)));
  const tagsB = new Set(b.tags.map((t) => normalizeTag(String(t))).filter((t) => t && !GENERIC_TAGS.has(t)));
  const sharedTags = [...tagsA].filter((t) => tagsB.has(t));

  const bodyTokA = new Set(tokenize(`${a.title} ${a.summary} ${a.bodyText.slice(0, 500)}`));
  const bodyTokB = new Set(tokenize(`${b.title} ${b.summary} ${b.bodyText.slice(0, 500)}`));
  const sharedBody = [...bodyTokA].filter((t) => bodyTokB.has(t));
  const unionSize = new Set([...bodyTokA, ...bodyTokB]).size || 1;
  const jaccard = sharedBody.length / unionSize;

  // Same nested subfolder hint (e.g. Projects/GameMind)
  let sameNestedFolder = false;
  if (a.vaultRelativePath && b.vaultRelativePath) {
    const dirA = a.vaultRelativePath.includes('/')
      ? a.vaultRelativePath.slice(0, a.vaultRelativePath.lastIndexOf('/'))
      : '';
    const dirB = b.vaultRelativePath.includes('/')
      ? b.vaultRelativePath.slice(0, b.vaultRelativePath.lastIndexOf('/'))
      : '';
    if (dirA && dirA === dirB && dirA.includes('/')) {
      sameNestedFolder = true;
    }
  }

  let score = 0;
  const reasons: string[] = [];

  if (sharedTitleTokens.length >= 1) {
    score += sharedTitleTokens.length * 0.45;
    reasons.push(`shared title topic "${sharedTitleTokens[0]}"`);
  }
  if (sharedTags.length >= 1) {
    score += sharedTags.length * 0.35;
    reasons.push(`shared tag #${sharedTags[0]}`);
  }
  if (sameNestedFolder) {
    score += 0.5;
    reasons.push('same subfolder');
  }
  score += jaccard * 0.8;

  return {
    score,
    reason: reasons[0] || `${sharedBody.length} shared concepts`,
  };
}

export function buildConnectionMoveRecommendation(params: {
  candidate: BrainScanNoteCandidate;
  targetDomain: ScanDomainInput;
  domains: ScanDomainInput[];
  index: GraphStructuralIndex;
  rationale: string;
}): BrainScanConnectionMove | null {
  const { candidate, targetDomain, domains, index, rationale } = params;
  const fromDomain = domains.find((d) => d.id === candidate.currentDomainId);
  const fromDomainId = fromDomain?.id || candidate.currentDomainId || candidate.mainDomainId;
  const fromDomainName = fromDomain?.name || fromDomainId;

  const existingTargetHub = index.hubByDomainId.get(targetDomain.id);
  const targetHubId = existingTargetHub?.id || `hub-${targetDomain.id}`;
  const touching = collectTouchingStructuralLinks(candidate.nodeId, candidate.links, index);

  const removeLinkIds = touching.filter((id) => id !== targetHubId);
  const domainChanged = fromDomainId !== targetDomain.id;
  const targetHubAlreadyLinked =
    candidate.links.includes(targetHubId) &&
    (!existingTargetHub || (index.hubToNodes.get(targetHubId)?.has(candidate.nodeId) ?? true));

  if (!domainChanged && removeLinkIds.length === 0) {
    return null;
  }

  const addLinkIds = !targetHubAlreadyLinked || domainChanged ? [targetHubId] : [];
  const targetVaultFolder = resolveVaultFolderForDomain(
    targetDomain,
    domains,
    candidate.vaultRelativePath?.split('/')[0]
  );

  return {
    moveId: `move-${candidate.nodeId}-${targetDomain.id}`,
    nodeId: candidate.nodeId,
    title: candidate.title,
    fromDomainId,
    fromDomainName,
    toDomainId: targetDomain.id,
    toDomainName: targetDomain.name,
    targetHubId,
    targetVaultFolder,
    vaultRelativePath: candidate.vaultRelativePath,
    removeLinkIds,
    removeLinkLabels: removeLinkIds.map((id) => formatStructuralNodeLabel(id, index, domains)),
    addLinkIds,
    addLinkLabels: addLinkIds.map((id) => formatStructuralNodeLabel(id, index, domains)),
    rationale,
    source: candidate.source,
  };
}

export function runLocalBrainScan(params: {
  domains: ScanDomainInput[];
  clientNodes: ScanNodeInput[];
  vaultDocs: VaultDocRow[];
  scanScope?: BrainScanScope;
  targetSubDomainId?: string;
  overcrowdedMinNotes?: number;
}): {
  clusters: BrainScanCluster[];
  connectionMoves: BrainScanConnectionMove[];
  appliedScope: BrainScanScope;
  overcrowdedSubDomains: OvercrowdedSubDomainSummary[];
  stats: BrainScanStats;
  candidatesByMain: Map<string, BrainScanNoteCandidate[]>;
  candidatesByParent: Map<string, BrainScanNoteCandidate[]>;
  eligibleParentDomains: ScanDomainInput[];
  allCandidates: BrainScanNoteCandidate[];
} {
  const rawScope = params.scanScope;
  const appliedScope: BrainScanScope =
    rawScope === 'overcrowded-only' ||
    rawScope === 'deepen-subdomain' ||
    rawScope === 'all-levels'
      ? rawScope
      : 'main-only';
  const targetSubDomainId =
    typeof params.targetSubDomainId === 'string' ? params.targetSubDomainId.trim() : '';
  const rawMinNotes = Number(params.overcrowdedMinNotes);
  const overcrowdedThreshold = Number.isFinite(rawMinNotes)
    ? Math.max(3, Math.min(25, Math.round(rawMinNotes)))
    : DEFAULT_OVERCROWDED_MIN_NOTES;

  const {
    mainDomains,
    candidatesByMain,
    candidatesByParent,
    directNoteCountByDomain,
    allCandidates,
    totalScanned,
  } = buildCandidates(params);
  const index = buildGraphStructuralIndex(params.domains, params.clientNodes);
  const domainById = new Map(params.domains.map((d) => [d.id, d]));

  const overcrowdedSubDomains: OvercrowdedSubDomainSummary[] = [];
  for (const d of params.domains) {
    const depth = getDomainDepth(d.id, domainById);
    if (depth < 1 || depth >= MAX_SUBDOMAIN_DEPTH) continue;
    const noteCount = directNoteCountByDomain.get(d.id) ?? 0;
    if (noteCount >= overcrowdedThreshold) {
      overcrowdedSubDomains.push({
        domainId: d.id,
        name: d.name,
        depth,
        parentPathLabel: getDomainPathLabel(d.id, domainById),
        noteCount,
        scanLocked: Boolean(d.scanLocked),
      });
    }
  }
  overcrowdedSubDomains.sort(
    (a, b) => b.noteCount - a.noteCount || a.depth - b.depth || a.name.localeCompare(b.name)
  );

  let skippedLockedDomains = 0;
  let skippedSubDomains = 0;
  let skippedAlreadyOrganizedNotes = 0;

  const eligibleParentDomains: ScanDomainInput[] = [];
  if (appliedScope === 'deepen-subdomain') {
    const targetDom = targetSubDomainId ? domainById.get(targetSubDomainId) : undefined;
    if (targetDom) {
      const targetDepth = getDomainDepth(targetDom.id, domainById);
      if (targetDom.scanLocked) {
        skippedLockedDomains += 1;
      } else if (targetDepth < MAX_SUBDOMAIN_DEPTH) {
        eligibleParentDomains.push(targetDom);
      }
    }
  } else {
    for (const d of params.domains) {
      const depth = getDomainDepth(d.id, domainById);
      if (depth >= MAX_SUBDOMAIN_DEPTH) continue;
      if (d.scanLocked) {
        skippedLockedDomains += 1;
        continue;
      }
      if (appliedScope === 'main-only') {
        if (depth > 0) {
          skippedSubDomains += 1;
          continue;
        }
        eligibleParentDomains.push(d);
      } else if (appliedScope === 'overcrowded-only') {
        const directCount = directNoteCountByDomain.get(d.id) ?? 0;
        if (depth === 0 || directCount >= overcrowdedThreshold) {
          eligibleParentDomains.push(d);
        } else {
          skippedSubDomains += 1;
        }
      } else {
        eligibleParentDomains.push(d);
      }
    }
  }

  const clusters: BrainScanCluster[] = [];
  const connectionMoves: BrainScanConnectionMove[] = [];
  const clusteredNoteIds = new Set<string>();

  for (const parentDomain of eligibleParentDomains) {
    const rawNotes = candidatesByParent.get(parentDomain.id) ?? [];
    const parentDepth = getDomainDepth(parentDomain.id, domainById);
    const childDepth = parentDepth + 1;
    if (childDepth > MAX_SUBDOMAIN_DEPTH) continue;

    // On routine/main-level scans, skip notes already marked as organized inside their current domain
    const notes =
      parentDepth === 0 && appliedScope !== 'all-levels' && appliedScope !== 'deepen-subdomain'
        ? rawNotes.filter((n) => {
            if (n.organizedByScanAt && n.organizedDomainId === n.currentDomainId) {
              skippedAlreadyOrganizedNotes += 1;
              return false;
            }
            return true;
          })
        : rawNotes;

    if (notes.length < 2) continue;

    // Build adjacency list for similar notes within this domain/sub-domain
    const adj = new Map<number, Array<{ neighbor: number; reason: string }>>();
    for (let i = 0; i < notes.length; i++) {
      adj.set(i, []);
    }

    for (let i = 0; i < notes.length; i++) {
      for (let j = i + 1; j < notes.length; j++) {
        const sim = scoreSimilarity(notes[i], notes[j]);
        if (sim.score >= 0.44) {
          adj.get(i)!.push({ neighbor: j, reason: sim.reason });
          adj.get(j)!.push({ neighbor: i, reason: sim.reason });
        }
      }
    }

    const visited = new Set<number>();
    for (let i = 0; i < notes.length; i++) {
      if (visited.has(i)) continue;
      const componentIdx: number[] = [];
      const edgeReasons = new Map<string, number>();
      const queue = [i];
      visited.add(i);

      while (queue.length > 0) {
        const curr = queue.shift()!;
        componentIdx.push(curr);
        for (const edge of adj.get(curr) ?? []) {
          edgeReasons.set(edge.reason, (edgeReasons.get(edge.reason) ?? 0) + 1);
          if (!visited.has(edge.neighbor)) {
            visited.add(edge.neighbor);
            queue.push(edge.neighbor);
          }
        }
      }

      if (componentIdx.length < 2) continue;

      const groupNotes = componentIdx.map((idx) => notes[idx]);
      const subDomainTitle = derivePrimaryClusterTitle(groupNotes, parentDomain.name);

      // Anti-duplicate guard: if a child sub-domain with this name already exists, route into it instead of spawning a duplicate
      const existingChild = params.domains.find(
        (d) =>
          d.parentDomainId === parentDomain.id &&
          d.name.trim().toLowerCase() === subDomainTitle.trim().toLowerCase()
      );
      if (existingChild) {
        if (!existingChild.scanLocked) {
          for (const n of groupNotes) {
            clusteredNoteIds.add(n.nodeId);
            const routeMove = buildConnectionMoveRecommendation({
              candidate: n,
              targetDomain: existingChild,
              domains: params.domains,
              index,
              rationale: `Matches existing Sub-Domain "${existingChild.name}"; routing directly there prevents duplicate sub-domains.`,
            });
            if (routeMove) {
              connectionMoves.push(routeMove);
            }
          }
        }
        continue;
      }

      const subSlug = slugifyId(subDomainTitle);
      const subDomainId =
        childDepth === 1
          ? `sub-${parentDomain.id}-${subSlug}`
          : `${parentDomain.id.startsWith('sub-') ? parentDomain.id : `sub-${parentDomain.id}`}-${subSlug}`.slice(0, 72);
      const subHubId = `hub-${subDomainId}`;
      const baseFolder =
        childDepth === 1
          ? resolveMainDomainFolder(parentDomain, groupNotes)
          : resolveVaultFolderForDomain(parentDomain, params.domains);
      const targetVaultFolder = `${baseFolder}/${slugifyFileName(subDomainTitle)}`;
      const topReason =
        Array.from(edgeReasons.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ||
        'similar concepts';

      let movedConnectionsCount = 0;
      const noteRefs: BrainScanNoteRef[] = groupNotes.map((n) => {
        clusteredNoteIds.add(n.nodeId);
        const touching = collectTouchingStructuralLinks(n.nodeId, n.links, index);
        const unnecessary = touching.filter((id) => id !== subHubId);
        movedConnectionsCount += unnecessary.length;
        return {
          nodeId: n.nodeId,
          title: n.title,
          summary: n.summary,
          tags: n.tags,
          vaultRelativePath: n.vaultRelativePath,
          source: n.source,
          currentDomainId: n.currentDomainId,
          unnecessaryLinkIds: unnecessary,
          unnecessaryLinkLabels: unnecessary.map((id) =>
            formatStructuralNodeLabel(id, index, params.domains)
          ),
        };
      });

      const parentPathLabel = getDomainPathLabel(parentDomain.id, domainById);
      clusters.push({
        clusterId: `scan-${parentDomain.id}-${subSlug}`,
        mainDomainId: parentDomain.id,
        mainDomainName: parentDomain.name,
        subDomainId,
        subDomainTitle,
        subDomainDepth: childDepth,
        parentPathLabel,
        targetVaultFolder,
        rationale: `Grouped ${groupNotes.length} similar notes under "${parentPathLabel}" (${topReason}).`,
        notes: noteRefs,
        movedConnectionsCount,
      });
    }
  }

  // Evaluate Domain fit & unnecessary structural links across notes (skipped in targeted deepen mode so deepen stays focused)
  if (appliedScope !== 'deepen-subdomain') {
    for (const candidate of allCandidates) {
      if (clusteredNoteIds.has(candidate.nodeId)) continue;

      const currentDom = domainById.get(candidate.currentDomainId);
      if (currentDom?.scanLocked) continue;

      const isCurrentSubDomain = Boolean(
        currentDom && getDomainDepth(currentDom.id, domainById) > 0
      );
      const isAlreadyOrganizedHere = Boolean(
        candidate.organizedByScanAt &&
          candidate.organizedDomainId === candidate.currentDomainId &&
          appliedScope !== 'all-levels'
      );

      if (!isCurrentSubDomain && !isAlreadyOrganizedHere) {
        const currentScore = currentDom ? scoreNoteAgainstDomain(candidate, currentDom, index) : 0;

        let bestDom: ScanDomainInput | null = null;
        let bestScore = currentScore;

        for (const dom of params.domains) {
          if (dom.id === candidate.currentDomainId || dom.scanLocked) continue;
          const s = scoreNoteAgainstDomain(candidate, dom, index);
          if (s > bestScore) {
            bestScore = s;
            bestDom = dom;
          }
        }

        const isInboxOrUnassigned =
          !currentDom || candidate.currentDomainId === 'ideas' || candidate.currentDomainId === 'inbox';
        const strongCrossDomainFit = Boolean(
          bestDom &&
            ((isInboxOrUnassigned && bestScore >= 1.4 && bestScore > currentScore + 0.7) ||
              (currentScore === 0 && bestScore >= 2.1) ||
              (bestScore >= 2.6 && bestScore >= currentScore + 1.8))
        );

        if (strongCrossDomainFit && bestDom) {
          const move = buildConnectionMoveRecommendation({
            candidate,
            targetDomain: bestDom,
            domains: params.domains,
            index,
            rationale: `Content & tags align strongly with "${bestDom.name}"; moving connections from "${currentDom?.name || candidate.currentDomainId}" removes unnecessary links.`,
          });
          if (move) {
            connectionMoves.push(move);
            continue;
          }
        }
      }

      // If staying in current domain, check for unnecessary connections ('you', mismatched domain hub, parent hub when in sub-domain)
      if (currentDom) {
        const move = buildConnectionMoveRecommendation({
          candidate,
          targetDomain: currentDom,
          domains: params.domains,
          index,
          rationale: `Note belongs under "${currentDom.name}"; pruning unnecessary hub/core links keeps only its "${currentDom.name}" connection.`,
        });
        if (move && move.removeLinkIds.length > 0) {
          connectionMoves.push(move);
        }
      }
    }

    // Also check Sub-Domain hubs (L1..L5) for unnecessary direct links to 'you', ancestor hubs, or unrelated hubs
    for (const n of params.clientNodes) {
      if (n.kind !== 'hub') continue;
      const dom = domainById.get(n.domainId);
      if (!dom?.parentDomainId || dom.scanLocked) continue;
      const parentDom = domainById.get(dom.parentDomainId);
      const parentHub = parentDom ? index.hubByDomainId.get(parentDom.id) : undefined;
      if (!parentDom || !parentHub) continue;

      const directChildHubIds = new Set(
        params.domains
          .filter((d) => d.parentDomainId === dom.id)
          .map((d) => index.hubByDomainId.get(d.id)?.id ?? `hub-${d.id}`)
      );

      const touching = collectTouchingStructuralLinks(n.id, n.links ?? [], index);
      const unnecessary = touching.filter(
        (id) => id !== n.id && id !== parentHub.id && !directChildHubIds.has(id)
      );
      const parentLinked =
        (Array.isArray(n.links) && n.links.includes(parentHub.id)) ||
        (index.hubToNodes.get(parentHub.id)?.has(n.id) ?? false);

      if (unnecessary.length > 0 || !parentLinked) {
        connectionMoves.push({
          moveId: `move-hub-${n.id}`,
          nodeId: n.id,
          title: n.title,
          fromDomainId: dom.id,
          fromDomainName: dom.name,
          toDomainId: dom.id,
          toDomainName: dom.name,
          targetHubId: parentHub.id,
          targetVaultFolder: resolveVaultFolderForDomain(dom, params.domains),
          removeLinkIds: unnecessary,
          removeLinkLabels: unnecessary.map((id) =>
            formatStructuralNodeLabel(id, index, params.domains)
          ),
          addLinkIds: parentLinked ? [] : [parentHub.id],
          addLinkLabels: parentLinked ? [] : [`${parentDom.name} Hub`],
          rationale: `Sub-Domain hub should connect upward only through "${parentDom.name}" rather than directly to YOU (Core) or unrelated hubs.`,
          source: 'graph',
        });
      }
    }
  }

  const unnecessaryConnectionsToClean =
    clusters.reduce((sum, c) => sum + (c.movedConnectionsCount ?? 0), 0) +
    connectionMoves.reduce((sum, m) => sum + m.removeLinkIds.length, 0);

  return {
    clusters,
    connectionMoves,
    appliedScope,
    overcrowdedSubDomains,
    candidatesByMain,
    candidatesByParent,
    eligibleParentDomains,
    allCandidates,
    stats: {
      totalNotesScanned: totalScanned,
      mainDomainsAnalyzed: mainDomains.length,
      proposedSubDomains: clusters.length,
      totalNotesGrouped: clusters.reduce((sum, c) => sum + c.notes.length, 0),
      proposedConnectionMoves: connectionMoves.length,
      unnecessaryConnectionsToClean,
      skippedLockedDomains,
      skippedSubDomains,
      skippedAlreadyOrganizedNotes,
      overcrowdedThreshold,
    },
  };
}

export function buildTargetFolderForSubDomain(
  mainDomain: ScanDomainInput,
  subDomainTitle: string,
  notes: BrainScanNoteRef[]
): string {
  const topFolders = notes
    .map((n) => n.vaultRelativePath?.split('/')[0])
    .filter((f): f is string => Boolean(f && f !== '.' && !f.endsWith('.md')));

  let baseFolder = '';
  if (topFolders.length > 0) {
    const counts = new Map<string, number>();
    for (const f of topFolders) counts.set(f, (counts.get(f) ?? 0) + 1);
    baseFolder = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  }

  if (!baseFolder) {
    switch (mainDomain.id) {
      case 'projects':
      case 'ai-tech':
        baseFolder = 'Projects';
        break;
      case 'learning':
      case 'creativity':
        baseFolder = 'Reference';
        break;
      case 'ideas':
        baseFolder = 'Inbox';
        break;
      default:
        baseFolder = slugifyFileName(mainDomain.name);
        break;
    }
  }

  return `${baseFolder}/${slugifyFileName(subDomainTitle)}`;
}
