import type {
  AutoTagLinkProposal,
  AutoTagNoteProposal,
  AutoTagTaxonomyItem,
} from '../types/brain';

export interface AutoTagDomainInput {
  id: string;
  name: string;
  description?: string;
  parentDomainId?: string;
  isSubDomain?: boolean;
}

export interface AutoTagNodeInput {
  id: string;
  title: string;
  domainId: string;
  kind?: string;
  summary?: string;
  content?: string;
  tags?: string[];
  links?: string[];
  vaultRelativePath?: string;
}

const TAG_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'your',
  'about', 'using', 'used', 'how', 'why', 'what', 'when', 'where', 'are', 'was',
  'were', 'will', 'can', 'not', 'but', 'all', 'our', 'new', 'old', 'one', 'two',
  'three', 'more', 'most', 'also', 'each', 'some', 'such', 'than', 'then',
  'have', 'has', 'had', 'been', 'being', 'does', 'did', 'into', 'onto', 'upon',
  'notes', 'note', 'guide', 'overview', 'draft', 'summary', 'vault', 'quick',
  'study', 'doc', 'docs', 'file', 'files', 'part', 'item', 'plan', 'ideas',
  'idea', 'active', 'evergreen', 'sample', 'ingested', 'hub', 'core', 'inbox',
  'reference', 'sources', 'source', 'untitled', 'general', 'today', 'just', 'now',
  'markdown', 'text', 'json', 'csv', 'info', 'section', 'chapter', 'page',
]);

export const GENERIC_NOISE_TAGS = new Set([
  'note', 'notes', 'vault', 'quick-note', 'ingested', 'hub', 'core', 'active',
  'sample', 'non-searchable', 'markdown', 'web', 'youtube', 'draft', 'file',
  'files', 'document', 'info', 'sub-domain', 'ai-synthesized', 'needs-info',
  'analysis-ready', 'untitled', 'general',
]);

export function normalizeTag(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^#+/, '')
    .replace(/[_\s/]+/g, '-')
    .replace(/[^a-z0-9-]+/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
}

export function isNoiseTag(tag: string): boolean {
  const norm = normalizeTag(tag);
  if (!norm || norm.length < 2) return true;
  if (GENERIC_NOISE_TAGS.has(norm)) return true;
  if (/^\d+$/.test(norm)) return true;
  return false;
}

function canonicalLookupKeys(normTag: string): string[] {
  const keys = new Set<string>([normTag, normTag.replace(/-/g, '')]);
  if (normTag.length > 4 && normTag.endsWith('ies')) {
    const singular = `${normTag.slice(0, -3)}y`;
    keys.add(singular);
    keys.add(singular.replace(/-/g, ''));
  } else if (normTag.length > 3 && normTag.endsWith('s') && !normTag.endsWith('ss')) {
    const singular = normTag.slice(0, -1);
    keys.add(singular);
    keys.add(singular.replace(/-/g, ''));
  }
  return Array.from(keys);
}

function tokenizeClean(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^-+|-+$/g, ''))
    .filter((t) => t.length >= 3 && !TAG_STOP_WORDS.has(t) && !/^\d+$/.test(t));
}

function cleanTitleWords(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^-+|-+$/g, ''))
    .filter(Boolean);
}

export function buildCanonicalTagVocabulary(nodes: AutoTagNodeInput[]): {
  canonicalMap: Map<string, string>;
  counts: Map<string, number>;
  taxonomy: AutoTagTaxonomyItem[];
} {
  const counts = new Map<string, number>();

  for (const n of nodes) {
    if (n.kind === 'core' || n.kind === 'hub') continue;
    const seenInNode = new Set<string>();
    for (const raw of n.tags ?? []) {
      const norm = normalizeTag(String(raw));
      if (!norm || isNoiseTag(norm) || seenInNode.has(norm)) continue;
      seenInNode.add(norm);
      counts.set(norm, (counts.get(norm) ?? 0) + 1);
    }
  }

  // Prefer the most frequent tag form (tie-break shorter/cleaner form) for every lookup key
  const sortedForms = Array.from(counts.entries()).sort(
    (a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0])
  );

  const canonicalMap = new Map<string, string>();
  for (const [form] of sortedForms) {
    for (const key of canonicalLookupKeys(form)) {
      if (!canonicalMap.has(key)) {
        canonicalMap.set(key, form);
      }
    }
  }

  const taxonomy: AutoTagTaxonomyItem[] = sortedForms
    .slice(0, 40)
    .map(([tag, count]) => ({ tag, count }));

  return { canonicalMap, counts, taxonomy };
}

export function resolveCanonicalTag(
  rawTag: string,
  canonicalMap?: Map<string, string>
): string {
  const norm = normalizeTag(rawTag);
  if (!norm) return '';
  if (!canonicalMap) return norm;
  for (const key of canonicalLookupKeys(norm)) {
    const match = canonicalMap.get(key);
    if (match) return match;
  }
  return norm;
}

export function extractAutoTagsForNote(
  note: AutoTagNodeInput,
  options: {
    domains?: AutoTagDomainInput[];
    canonicalMap?: Map<string, string>;
    vocabCounts?: Map<string, number>;
    maxTotalTags?: number;
    maxNewTags?: number;
  } = {}
): {
  existingTags: string[];
  suggestedTags: string[];
  mergedTags: string[];
  reason: string;
} {
  const maxTotalTags = Math.max(2, Math.min(10, options.maxTotalTags ?? 5));
  const maxNewTags = Math.max(1, Math.min(8, options.maxNewTags ?? 4));
  const domains = options.domains ?? [];
  const canonicalMap = options.canonicalMap;
  const vocabCounts = options.vocabCounts;

  const existingRaw = Array.isArray(note.tags) ? note.tags : [];
  const existingTags: string[] = [];
  const existingNormSet = new Set<string>();

  for (const raw of existingRaw) {
    const clean = normalizeTag(String(raw));
    if (!clean) continue;
    const canon = resolveCanonicalTag(clean, canonicalMap);
    const chosen = isNoiseTag(clean) ? clean : canon || clean;
    if (!existingNormSet.has(chosen)) {
      existingNormSet.add(chosen);
      existingTags.push(chosen);
    }
  }

  const nonNoiseExistingCount = existingTags.filter((t) => !isNoiseTag(t)).length;
  const remainingSlots = Math.max(0, maxTotalTags - nonNoiseExistingCount);
  if (remainingSlots === 0) {
    return {
      existingTags,
      suggestedTags: [],
      mergedTags: existingTags,
      reason: 'Already has sufficient canonical tags.',
    };
  }

  const domain = domains.find((d) => d.id === note.domainId);
  const domainTokens = new Set(tokenizeClean(`${domain?.name ?? ''} ${note.domainId}`));

  const titleText = (note.title || '').trim();
  const summaryText = (note.summary || '').trim();
  const bodyText = (note.content || '').slice(0, 3000);
  const pathText = (note.vaultRelativePath || '')
    .replace(/\.[^/.]+$/, '')
    .replace(/[/\\_-]+/g, ' ');

  const titleTokens = tokenizeClean(titleText);
  const summaryTokens = tokenizeClean(summaryText);
  const bodyTokens = tokenizeClean(bodyText);
  const pathTokens = tokenizeClean(pathText);

  const fullSearchLower = `${titleText} ${summaryText} ${bodyText} ${pathText}`.toLowerCase();
  const scores = new Map<string, { score: number; origin: 'taxonomy' | 'bigram' | 'keyword' }>();

  const bumpScore = (
    rawCandidate: string,
    delta: number,
    origin: 'taxonomy' | 'bigram' | 'keyword'
  ) => {
    const canon = resolveCanonicalTag(rawCandidate, canonicalMap);
    if (!canon || isNoiseTag(canon) || existingNormSet.has(canon)) return;
    if (domainTokens.has(canon)) return;
    const prev = scores.get(canon);
    if (prev) {
      prev.score += delta;
      if (origin === 'taxonomy') prev.origin = 'taxonomy';
    } else {
      scores.set(canon, { score: delta, origin });
    }
  };

  // 1. Reuse existing canonical tags from the graph when they appear in this note's text
  if (vocabCounts) {
    for (const [vocabTag, freq] of vocabCounts.entries()) {
      if (existingNormSet.has(vocabTag) || isNoiseTag(vocabTag)) continue;
      const phrase = vocabTag.replace(/-/g, '[\\s-]+');
      const regex = new RegExp(`\\b${phrase}s?\\b`, 'i');
      if (regex.test(titleText)) {
        bumpScore(vocabTag, 5.0 + Math.min(2, freq * 0.3), 'taxonomy');
      } else if (regex.test(summaryText)) {
        bumpScore(vocabTag, 3.8 + Math.min(1.5, freq * 0.25), 'taxonomy');
      } else if (regex.test(fullSearchLower)) {
        bumpScore(vocabTag, 2.4 + Math.min(1.2, freq * 0.2), 'taxonomy');
      }
    }
  }

  // 2. High-signal bigrams from title and summary
  const titleWords = cleanTitleWords(titleText);
  for (let i = 0; i < titleWords.length - 1; i++) {
    const w1 = titleWords[i];
    const w2 = titleWords[i + 1];
    if (w1.length < 2 || w2.length < 2) continue;
    if (TAG_STOP_WORDS.has(w1) || TAG_STOP_WORDS.has(w2)) continue;
    if (domainTokens.has(w1) && domainTokens.has(w2)) continue;
    const bigram = `${w1}-${w2}`;
    if (!isNoiseTag(bigram)) {
      bumpScore(bigram, 2.7, 'bigram');
    }
  }

  const summaryWords = cleanTitleWords(summaryText);
  for (let i = 0; i < summaryWords.length - 1; i++) {
    const w1 = summaryWords[i];
    const w2 = summaryWords[i + 1];
    if (w1.length < 3 || w2.length < 3) continue;
    if (TAG_STOP_WORDS.has(w1) || TAG_STOP_WORDS.has(w2)) continue;
    const bigram = `${w1}-${w2}`;
    if (!isNoiseTag(bigram)) {
      bumpScore(bigram, 1.85, 'bigram');
    }
  }

  // 3. Unigram scoring across title, summary, path, and body
  for (const tok of titleTokens) {
    bumpScore(tok, 2.1, 'keyword');
  }
  for (const tok of summaryTokens) {
    bumpScore(tok, 1.35, 'keyword');
  }
  for (const tok of pathTokens) {
    bumpScore(tok, 1.0, 'keyword');
  }
  const bodyCounts = new Map<string, number>();
  for (const tok of bodyTokens) {
    bodyCounts.set(tok, (bodyCounts.get(tok) ?? 0) + 1);
  }
  for (const [tok, cnt] of bodyCounts.entries()) {
    bumpScore(tok, Math.min(2.2, cnt * 0.55), 'keyword');
  }

  // Pick top candidates while avoiding selecting a unigram if a bigram containing it with higher score is chosen
  const ranked = Array.from(scores.entries())
    .filter(([, meta]) => meta.score >= 1.35)
    .sort((a, b) => b[1].score - a[1].score || a[0].localeCompare(b[0]));

  const chosen: string[] = [];
  const originsUsed = new Set<string>();
  const targetAddCount = Math.min(remainingSlots, maxNewTags);

  for (const [tag, meta] of ranked) {
    if (chosen.length >= targetAddCount) break;
    // Skip redundant single word if a stronger hyphenated tag with that exact token was already picked (unless it's an existing taxonomy tag)
    if (
      meta.origin !== 'taxonomy' &&
      !tag.includes('-') &&
      chosen.some((c) => c.split('-').includes(tag))
    ) {
      continue;
    }
    chosen.push(tag);
    originsUsed.add(meta.origin);
  }

  const mergedTags = [...existingTags, ...chosen];
  const reasonParts: string[] = [];
  if (originsUsed.has('taxonomy')) reasonParts.push('matched existing graph taxonomy');
  if (originsUsed.has('bigram')) reasonParts.push('extracted compound concepts');
  if (originsUsed.has('keyword')) reasonParts.push('extracted high-signal keywords');

  return {
    existingTags,
    suggestedTags: chosen,
    mergedTags,
    reason:
      chosen.length > 0
        ? `Added ${chosen.length} tag${chosen.length === 1 ? '' : 's'} (${reasonParts.join(', ')}).`
        : 'No new high-signal tags needed.',
  };
}

export function discoverTagConnections(
  nodes: AutoTagNodeInput[],
  options: {
    domains?: AutoTagDomainInput[];
    targetNodeIds?: Set<string>;
    minSharedTags?: number;
    maxLinksPerNode?: number;
    maxTotalLinks?: number;
  } = {}
): AutoTagLinkProposal[] {
  const domains = options.domains ?? [];
  const domainNameById = new Map(domains.map((d) => [d.id, d.name]));
  const maxLinksPerNode = options.maxLinksPerNode ?? 4;
  const maxTotalLinks = options.maxTotalLinks ?? 60;
  const minSharedTags = options.minSharedTags ?? 2;

  const contentNodes = nodes.filter(
    (n) => n.kind !== 'core' && n.kind !== 'hub' && n.kind !== 'bridge'
  );

  // Build normalized non-noise tag sets + IDF frequencies
  const docFreq = new Map<string, number>();
  const nodeTagSets = new Map<string, Set<string>>();
  const nodeTitleTokens = new Map<string, Set<string>>();

  for (const n of contentNodes) {
    const set = new Set<string>();
    for (const raw of n.tags ?? []) {
      const norm = normalizeTag(String(raw));
      if (!norm || isNoiseTag(norm)) continue;
      set.add(norm);
    }
    nodeTagSets.set(n.id, set);
    for (const t of set) {
      docFreq.set(t, (docFreq.get(t) ?? 0) + 1);
    }
    nodeTitleTokens.set(n.id, new Set(tokenizeClean(n.title)));
  }

  const pairCandidates: Array<AutoTagLinkProposal & { rawRank: number }> = [];

  for (let i = 0; i < contentNodes.length; i++) {
    const a = contentNodes[i];
    const tagsA = nodeTagSets.get(a.id)!;
    if (tagsA.size === 0) continue;

    for (let j = i + 1; j < contentNodes.length; j++) {
      const b = contentNodes[j];
      if (
        options.targetNodeIds &&
        !options.targetNodeIds.has(a.id) &&
        !options.targetNodeIds.has(b.id)
      ) {
        continue;
      }

      const linksA = new Set(a.links ?? []);
      const linksB = new Set(b.links ?? []);
      if (linksA.has(b.id) || linksB.has(a.id)) continue;

      const tagsB = nodeTagSets.get(b.id)!;
      if (tagsB.size === 0) continue;

      const sharedTags = [...tagsA].filter((t) => tagsB.has(t));
      if (sharedTags.length === 0) continue;

      const titleA = nodeTitleTokens.get(a.id)!;
      const titleB = nodeTitleTokens.get(b.id)!;
      const sharedTitleTokens = [...titleA].filter((t) => titleB.has(t));

      // IDF score: rare shared tags (2..8 notes) carry highest signal
      let idfScore = 0;
      let hasRareTag = false;
      for (const tag of sharedTags) {
        const df = docFreq.get(tag) ?? 2;
        if (df <= 8) hasRareTag = true;
        idfScore += 1 / Math.log2(1.5 + df);
      }

      const qualifies =
        sharedTags.length >= minSharedTags ||
        (sharedTags.length === 1 &&
          (sharedTitleTokens.length >= 1 || (hasRareTag && idfScore >= 0.55)));
      if (!qualifies) continue;

      const totalScore = Number((idfScore + sharedTitleTokens.length * 0.25).toFixed(2));
      const isCrossDomain = a.domainId !== b.domainId;
      const sourceDomName = domainNameById.get(a.domainId) ?? a.domainId;
      const targetDomName = domainNameById.get(b.domainId) ?? b.domainId;

      pairCandidates.push({
        linkId: `taglink-${a.id}--${b.id}`,
        sourceNodeId: a.id,
        sourceTitle: a.title,
        sourceDomainId: a.domainId,
        sourceDomainName: sourceDomName,
        sourceVaultRelativePath: a.vaultRelativePath,
        targetNodeId: b.id,
        targetTitle: b.title,
        targetDomainId: b.domainId,
        targetDomainName: targetDomName,
        targetVaultRelativePath: b.vaultRelativePath,
        sharedTags,
        score: totalScore,
        isCrossDomain,
        rationale: isCrossDomain
          ? `Cross-domain bridge via ${sharedTags.map((t) => `#${t}`).join(', ')} (${sourceDomName} ↔ ${targetDomName}).`
          : `Shares ${sharedTags.map((t) => `#${t}`).join(', ')} within ${sourceDomName}.`,
        rawRank: totalScore + (isCrossDomain ? 0.15 : 0) + sharedTags.length * 0.35,
      });
    }
  }

  pairCandidates.sort((a, b) => b.rawRank - a.rawRank);

  const linkCountByNode = new Map<string, number>();
  const accepted: AutoTagLinkProposal[] = [];

  for (const item of pairCandidates) {
    if (accepted.length >= maxTotalLinks) break;
    const countA = linkCountByNode.get(item.sourceNodeId) ?? 0;
    const countB = linkCountByNode.get(item.targetNodeId) ?? 0;
    if (countA >= maxLinksPerNode || countB >= maxLinksPerNode) continue;
    linkCountByNode.set(item.sourceNodeId, countA + 1);
    linkCountByNode.set(item.targetNodeId, countB + 1);
    const { rawRank: _drop, ...proposal } = item;
    accepted.push(proposal);
  }

  return accepted;
}

export function runAutoTagAnalysis(params: {
  nodes: AutoTagNodeInput[];
  domains: AutoTagDomainInput[];
  targetNodeIds?: string[];
  maxTagsPerNode?: number;
  minSharedTagsForLink?: number;
}): {
  tagProposals: AutoTagNoteProposal[];
  linkProposals: AutoTagLinkProposal[];
  taxonomy: AutoTagTaxonomyItem[];
  enrichedNodes: AutoTagNodeInput[];
  stats: {
    totalNotesAnalyzed: number;
    notesNeedingTags: number;
    totalTagsProposed: number;
    totalLinksProposed: number;
    crossDomainLinksProposed: number;
    canonicalTagCount: number;
  };
} {
  const targetSet =
    Array.isArray(params.targetNodeIds) && params.targetNodeIds.length > 0
      ? new Set(params.targetNodeIds)
      : undefined;

  const domainNameById = new Map(params.domains.map((d) => [d.id, d.name]));
  const { canonicalMap, counts, taxonomy } = buildCanonicalTagVocabulary(params.nodes);

  const tagProposals: AutoTagNoteProposal[] = [];
  const enrichedNodes: AutoTagNodeInput[] = [];
  let notesAnalyzed = 0;

  for (const node of params.nodes) {
    if (node.kind === 'core' || node.kind === 'hub' || node.kind === 'bridge') {
      enrichedNodes.push(node);
      continue;
    }

    const inScope = !targetSet || targetSet.has(node.id);
    if (!inScope) {
      enrichedNodes.push(node);
      continue;
    }

    notesAnalyzed += 1;
    const extracted = extractAutoTagsForNote(node, {
      domains: params.domains,
      canonicalMap,
      vocabCounts: counts,
      maxTotalTags: params.maxTagsPerNode ?? 5,
    });

    enrichedNodes.push({
      ...node,
      tags: extracted.mergedTags,
    });

    if (extracted.suggestedTags.length > 0) {
      tagProposals.push({
        nodeId: node.id,
        title: node.title,
        domainId: node.domainId,
        domainName: domainNameById.get(node.domainId) ?? node.domainId,
        vaultRelativePath: node.vaultRelativePath,
        existingTags: extracted.existingTags,
        suggestedTags: extracted.suggestedTags,
        mergedTags: extracted.mergedTags,
        reason: extracted.reason,
      });
    }
  }

  const linkProposals = discoverTagConnections(enrichedNodes, {
    domains: params.domains,
    targetNodeIds: targetSet,
    minSharedTags: params.minSharedTagsForLink ?? 2,
  });

  const rebuiltTax = buildCanonicalTagVocabulary(enrichedNodes);

  return {
    tagProposals,
    linkProposals,
    taxonomy: rebuiltTax.taxonomy.length > 0 ? rebuiltTax.taxonomy : taxonomy,
    enrichedNodes,
    stats: {
      totalNotesAnalyzed: notesAnalyzed,
      notesNeedingTags: tagProposals.length,
      totalTagsProposed: tagProposals.reduce((sum, p) => sum + p.suggestedTags.length, 0),
      totalLinksProposed: linkProposals.length,
      crossDomainLinksProposed: linkProposals.filter((l) => l.isCrossDomain).length,
      canonicalTagCount: rebuiltTax.counts.size,
    },
  };
}

export function findTagConnectionsForSingleNode(
  draft: AutoTagNodeInput,
  existingNodes: AutoTagNodeInput[],
  domains: AutoTagDomainInput[] = [],
  limit = 6
): AutoTagLinkProposal[] {
  const combinedNodes = [
    ...existingNodes.filter((n) => n.id !== draft.id),
    draft,
  ];
  const proposals = discoverTagConnections(combinedNodes, {
    domains,
    targetNodeIds: new Set([draft.id]),
    minSharedTags: 1,
    maxLinksPerNode: limit,
    maxTotalLinks: limit,
  });

  // Normalize orientation so `sourceNodeId` is always `draft.id`
  return proposals.map((p) => {
    if (p.sourceNodeId === draft.id) return p;
    return {
      ...p,
      sourceNodeId: p.targetNodeId,
      sourceTitle: p.targetTitle,
      sourceDomainId: p.targetDomainId,
      sourceDomainName: p.targetDomainName,
      sourceVaultRelativePath: p.targetVaultRelativePath,
      targetNodeId: p.sourceNodeId,
      targetTitle: p.sourceTitle,
      targetDomainId: p.sourceDomainId,
      targetDomainName: p.sourceDomainName,
      targetVaultRelativePath: p.sourceVaultRelativePath,
    };
  });
}
