import type { VaultDocRow } from './db.ts';
import { slugifyFileName } from './vaultManager.ts';

export interface ScanDomainInput {
  id: string;
  name: string;
  description?: string;
  parentDomainId?: string;
  isSubDomain?: boolean;
}

export interface ScanNodeInput {
  id: string;
  title: string;
  domainId: string;
  kind?: string;
  summary?: string;
  content?: string;
  tags?: string[];
  vaultRelativePath?: string;
  ingestionMode?: string;
}

export interface BrainScanNoteCandidate {
  nodeId: string;
  title: string;
  mainDomainId: string;
  summary: string;
  bodyText: string;
  tags: string[];
  vaultRelativePath?: string;
  source: 'graph' | 'vault' | 'both';
}

export interface BrainScanNoteRef {
  nodeId: string;
  title: string;
  summary: string;
  tags: string[];
  vaultRelativePath?: string;
  source: 'graph' | 'vault' | 'both';
}

export interface BrainScanCluster {
  clusterId: string;
  mainDomainId: string;
  mainDomainName: string;
  subDomainId: string;
  subDomainTitle: string;
  targetVaultFolder: string;
  rationale: string;
  notes: BrainScanNoteRef[];
}

export interface BrainScanStats {
  totalNotesScanned: number;
  mainDomainsAnalyzed: number;
  proposedSubDomains: number;
  totalNotesGrouped: number;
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

function buildCandidates(params: {
  domains: ScanDomainInput[];
  clientNodes: ScanNodeInput[];
  vaultDocs: VaultDocRow[];
}): {
  mainDomains: ScanDomainInput[];
  candidatesByMain: Map<string, BrainScanNoteCandidate[]>;
  totalScanned: number;
} {
  const domainById = new Map<string, ScanDomainInput>();
  for (const d of params.domains) {
    domainById.set(d.id, d);
  }

  const mainDomains = params.domains.filter((d) => !d.parentDomainId && !d.isSubDomain);
  const mainDomainIds = new Set(mainDomains.map((d) => d.id));
  const fallbackMainId = mainDomains[0]?.id || 'projects';

  const byKey = new Map<string, BrainScanNoteCandidate>();

  for (const n of params.clientNodes) {
    if (n.kind === 'core' || n.kind === 'hub' || n.kind === 'bridge') continue;
    const dom = domainById.get(n.domainId);
    // Skip notes already organized into a sub-domain
    if (dom?.parentDomainId || dom?.isSubDomain) continue;

    const mainDomainId = mainDomainIds.has(n.domainId) ? n.domainId : fallbackMainId;
    const key = n.vaultRelativePath ? `vault:${n.vaultRelativePath}` : `node:${n.id}`;
    byKey.set(key, {
      nodeId: n.id,
      title: n.title.trim(),
      mainDomainId,
      summary: (n.summary || '').trim(),
      bodyText: `${n.summary || ''} ${n.content || ''}`.trim().slice(0, 1200),
      tags: Array.isArray(n.tags) ? n.tags.map((t) => String(t).trim()).filter(Boolean) : [],
      vaultRelativePath: n.vaultRelativePath,
      source: n.ingestionMode === 'vault-sync' ? 'vault' : 'graph',
    });
  }

  for (const doc of params.vaultDocs) {
    if (!doc.searchable) continue;
    const dom = domainById.get(doc.domain_id);
    if (dom?.parentDomainId || dom?.isSubDomain) continue;

    const key = `vault:${doc.relative_path}`;
    const existing = byKey.get(key);
    const parsedTags = JSON.parse(doc.tags_json || '[]') as string[];

    if (existing) {
      existing.source = existing.source === 'graph' ? 'both' : 'vault';
      if (!existing.bodyText || existing.bodyText.startsWith('Vault file:')) {
        existing.bodyText = `${doc.summary || ''} ${doc.annotations || ''}`.trim().slice(0, 1200);
      }
      if (existing.tags.length === 0 || (existing.tags.length === 1 && existing.tags[0] === 'vault')) {
        existing.tags = parsedTags;
      }
    } else {
      const mainDomainId = mainDomainIds.has(doc.domain_id) ? doc.domain_id : fallbackMainId;
      byKey.set(key, {
        nodeId: `vault-${doc.id}`,
        title: doc.title.trim(),
        mainDomainId,
        summary: (doc.summary || '').trim(),
        bodyText: `${doc.summary || ''} ${doc.annotations || ''}`.trim().slice(0, 1200),
        tags: parsedTags,
        vaultRelativePath: doc.relative_path,
        source: 'vault',
      });
    }
  }

  const candidatesByMain = new Map<string, BrainScanNoteCandidate[]>();
  for (const candidate of byKey.values()) {
    const list = candidatesByMain.get(candidate.mainDomainId) ?? [];
    list.push(candidate);
    candidatesByMain.set(candidate.mainDomainId, list);
  }

  return {
    mainDomains,
    candidatesByMain,
    totalScanned: byKey.size,
  };
}

function scoreSimilarity(
  a: BrainScanNoteCandidate,
  b: BrainScanNoteCandidate
): { score: number; reason: string } {
  const titleTokA = new Set(tokenize(a.title));
  const titleTokB = new Set(tokenize(b.title));
  const sharedTitleTokens = [...titleTokA].filter((t) => titleTokB.has(t));

  const tagsA = new Set(a.tags.map((t) => t.toLowerCase()).filter((t) => !GENERIC_TAGS.has(t)));
  const tagsB = new Set(b.tags.map((t) => t.toLowerCase()).filter((t) => !GENERIC_TAGS.has(t)));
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

export function runLocalBrainScan(params: {
  domains: ScanDomainInput[];
  clientNodes: ScanNodeInput[];
  vaultDocs: VaultDocRow[];
}): {
  clusters: BrainScanCluster[];
  stats: BrainScanStats;
  candidatesByMain: Map<string, BrainScanNoteCandidate[]>;
} {
  const { mainDomains, candidatesByMain, totalScanned } = buildCandidates(params);
  const existingSubTitles = new Set(
    params.domains
      .filter((d) => d.parentDomainId || d.isSubDomain)
      .map((d) => `${d.parentDomainId || ''}::${d.name.toLowerCase()}`)
  );

  const clusters: BrainScanCluster[] = [];

  for (const mainDomain of mainDomains) {
    const notes = candidatesByMain.get(mainDomain.id) ?? [];
    if (notes.length < 2) continue;

    // Build adjacency list for similar notes within this main domain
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
      let subDomainTitle = derivePrimaryClusterTitle(groupNotes, mainDomain.name);
      if (existingSubTitles.has(`${mainDomain.id}::${subDomainTitle.toLowerCase()}`)) {
        // Keep clean title if matching an existing sub-domain
        subDomainTitle = toTitleCase(subDomainTitle);
      }

      const subSlug = slugifyId(subDomainTitle);
      const subDomainId = `sub-${mainDomain.id}-${subSlug}`;
      const mainFolder = resolveMainDomainFolder(mainDomain, groupNotes);
      const targetVaultFolder = `${mainFolder}/${slugifyFileName(subDomainTitle)}`;
      const topReason =
        Array.from(edgeReasons.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ||
        'similar concepts';

      clusters.push({
        clusterId: `scan-${mainDomain.id}-${subSlug}`,
        mainDomainId: mainDomain.id,
        mainDomainName: mainDomain.name,
        subDomainId,
        subDomainTitle,
        targetVaultFolder,
        rationale: `Grouped ${groupNotes.length} similar notes under "${mainDomain.name}" (${topReason}).`,
        notes: groupNotes.map((n) => ({
          nodeId: n.nodeId,
          title: n.title,
          summary: n.summary,
          tags: n.tags,
          vaultRelativePath: n.vaultRelativePath,
          source: n.source,
        })),
      });
    }
  }

  return {
    clusters,
    candidatesByMain,
    stats: {
      totalNotesScanned: totalScanned,
      mainDomainsAnalyzed: mainDomains.length,
      proposedSubDomains: clusters.length,
      totalNotesGrouped: clusters.reduce((sum, c) => sum + c.notes.length, 0),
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
