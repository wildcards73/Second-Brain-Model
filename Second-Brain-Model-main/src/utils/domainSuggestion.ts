import type { LifeDomain } from '../types/brain';
import {
  canCreateChildSubDomain,
  getDomainPathLabel,
  MAX_SUBDOMAIN_DEPTH,
} from './domainHierarchy.ts';

export interface SuggestedNewDomain {
  tempKey: string;
  name: string;
  description: string;
  color: string;
  parentDomainId?: string;
  reason: string;
}

export interface DomainScanInputFile {
  id: string;
  fileName: string;
  relativePath?: string;
  formatLabel?: string;
  contentPreview?: string;
  tags?: string[];
}

export interface FileDomainSuggestion {
  fileId: string;
  matchedDomainId: string | null;
  score: number;
  rationale: string;
  suggestedNewDomain?: SuggestedNewDomain;
}

export interface BatchSuggestedDomainGroup extends SuggestedNewDomain {
  fileIds: string[];
}

export interface BatchDomainScanSummary {
  recommendedExistingDomainId: string | null;
  recommendedReason: string;
  suggestedNewDomains: BatchSuggestedDomainGroup[];
  perFile: Map<string, FileDomainSuggestion>;
}

const DOMAIN_COLOR_PALETTE = [
  '#38bdf8', // cyan
  '#34d399', // emerald
  '#a78bfa', // violet
  '#fb923c', // orange
  '#f472b6', // pink
  '#facc15', // amber
  '#2dd4bf', // teal
  '#60a5fa', // blue
];

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'your', 'have', 'will',
  'about', 'notes', 'note', 'file', 'files', 'copy', 'data', 'doc', 'docs', 'document',
  'documents', 'draft', 'final', 'v1', 'v2', 'v3', 'new', 'untitled', 'untitled-file',
  'report', 'summary', 'list', 'info', 'misc', 'other', 'temp', 'backup', 'export',
  'import', 'readme', 'index', 'main', 'src', 'app', 'pdf', 'txt', 'md', 'json', 'csv',
  'xlsx', 'docx', 'pptx', 'png', 'jpg', 'jpeg', 'webp', 'mp3', 'mp4', 'zip', 'tar',
  'local', 'folder', 'connected', 'ingested', 'page', 'pages', 'item', 'items',
  'are', 'was', 'were', 'been', 'being', 'has', 'had', 'can', 'could', 'should',
  'would', 'may', 'might', 'must', 'not', 'but', 'all', 'any', 'each', 'more', 'most',
  'some', 'such', 'than', 'too', 'very', 'just', 'only', 'also', 'here', 'there',
  'when', 'where', 'why', 'how', 'what', 'which', 'who', 'whom', 'their', 'them',
  'they', 'she', 'him', 'his', 'her', 'its', 'our', 'out', 'use', 'used', 'using',
]);

/**
 * Built-in semantic hints for common Life Domains when their own description is brief,
 * while still allowing any custom user domain to match directly on its name/description tokens.
 */
const BUILTIN_DOMAIN_KEYWORDS: Record<string, string[]> = {
  'ai-tech': [
    'ai', 'llm', 'gpt', 'claude', 'gemini', 'ollama', 'model', 'models', 'agent', 'agents',
    'rag', 'embedding', 'embeddings', 'vector', 'neural', 'ml', 'inference', 'prompt',
    'typescript', 'javascript', 'python', 'rust', 'code', 'api', 'backend', 'frontend',
    'server', 'database', 'sql', 'sqlite', 'docker', 'kubernetes', 'git', 'repo', 'software',
    'algorithm', 'architecture', 'compiler', 'framework', 'sdk', 'cli', 'tech', 'technology',
  ],
  projects: [
    'project', 'projects', 'roadmap', 'milestone', 'milestones', 'sprint', 'backlog',
    'spec', 'specs', 'prd', 'launch', 'deliverable', 'release', 'kanban', 'task', 'tasks',
    'timeline', 'proposal', 'client', 'scope', 'build', 'prototype', 'feature', 'ship',
  ],
  learning: [
    'learn', 'learning', 'study', 'course', 'lecture', 'lesson', 'tutorial', 'textbook',
    'paper', 'research', 'syllabus', 'exam', 'quiz', 'flashcard', 'curriculum', 'reading',
    'summary', 'book', 'chapter', 'thesis', 'academic', 'university', 'workshop',
  ],
  health: [
    'health', 'fitness', 'workout', 'exercise', 'training', 'cardio', 'strength', 'sleep',
    'nutrition', 'diet', 'calories', 'protein', 'meal', 'medical', 'doctor', 'lab',
    'blood', 'symptom', 'therapy', 'meditation', 'mindfulness', 'wellness', 'running',
    'cycling', 'recovery', 'hydration', 'supplement',
  ],
  finance: [
    'finance', 'financial', 'budget', 'tax', 'taxes', 'irs', 'invoice', 'receipt',
    'expense', 'expenses', 'income', 'revenue', 'profit', 'loss', 'ledger', 'accounting',
    'balance', 'bank', 'statement', 'portfolio', 'stock', 'stocks', 'etf', 'crypto',
    'payroll', 'salary', 'mortgage', 'loan', 'credit', 'debt', 'investment', 'roi',
  ],
  creative: [
    'creative', 'design', 'art', 'illustration', 'drawing', 'sketch', 'figma', 'ui', 'ux',
    'typography', 'color', 'music', 'audio', 'synth', 'track', 'stem', 'melody', 'lyric',
    'lyrics', 'story', 'novel', 'script', 'screenplay', 'character', 'lore', 'worldbuilding',
    'video', 'film', 'render', 'blender', '3d', 'shader', 'photography', 'photo',
  ],
  career: [
    'career', 'resume', 'cv', 'interview', 'job', 'application', 'cover-letter', 'offer',
    'promotion', 'performance', 'review', 'okr', 'networking', 'linkedin', 'mentor',
    'manager', 'leadership', 'compensation', 'hiring',
  ],
};

/**
 * Topic archetypes used when NO existing domain matches well, producing clean domain names
 * instead of raw filenames or gibberish tokens.
 */
const NEW_DOMAIN_ARCHETYPES: Array<{
  name: string;
  description: string;
  keywords: string[];
}> = [
  {
    name: 'AI & Technology',
    description: 'Artificial intelligence, software engineering, architectures, and technical tooling.',
    keywords: BUILTIN_DOMAIN_KEYWORDS['ai-tech'],
  },
  {
    name: 'Finance & Accounting',
    description: 'Budgets, taxes, invoices, investments, and financial records.',
    keywords: BUILTIN_DOMAIN_KEYWORDS.finance,
  },
  {
    name: 'Health & Fitness',
    description: 'Training plans, nutrition, medical notes, sleep, and personal wellness.',
    keywords: BUILTIN_DOMAIN_KEYWORDS.health,
  },
  {
    name: 'Creative Studio',
    description: 'Design, visual art, writing, audio production, and creative concepts.',
    keywords: BUILTIN_DOMAIN_KEYWORDS.creative,
  },
  {
    name: 'Legal & Compliance',
    description: 'Contracts, agreements, policies, permits, and legal documentation.',
    keywords: [
      'contract', 'agreement', 'nda', 'legal', 'clause', 'terms', 'policy', 'privacy',
      'compliance', 'license', 'patent', 'trademark', 'counsel', 'settlement', 'lease',
    ],
  },
  {
    name: 'Travel & Logistics',
    description: 'Itineraries, flights, bookings, packing checklists, and trip planning.',
    keywords: [
      'travel', 'trip', 'itinerary', 'flight', 'hotel', 'booking', 'passport', 'visa',
      'boarding', 'train', 'destination', 'vacation', 'lodging', 'airport', 'luggage',
    ],
  },
  {
    name: 'Culinary & Recipes',
    description: 'Recipes, meal plans, ingredients, cooking techniques, and pantry notes.',
    keywords: [
      'recipe', 'recipes', 'ingredient', 'ingredients', 'cooking', 'bake', 'baking',
      'kitchen', 'sauce', 'marinade', 'dinner', 'breakfast', 'pantry', 'spice', 'oven',
    ],
  },
  {
    name: 'Home & Operations',
    description: 'Home maintenance, manuals, warranties, renovations, and household logistics.',
    keywords: [
      'home', 'house', 'apartment', 'renovation', 'repair', 'maintenance', 'warranty',
      'appliance', 'manual', 'utility', 'utilities', 'garden', 'floorplan', 'contractor',
    ],
  },
  {
    name: 'Career & Leadership',
    description: 'Resumes, interview prep, career growth, OKRs, and professional milestones.',
    keywords: BUILTIN_DOMAIN_KEYWORDS.career,
  },
  {
    name: 'Research & Learning',
    description: 'Courses, papers, study guides, book notes, and deep-dive research.',
    keywords: BUILTIN_DOMAIN_KEYWORDS.learning,
  },
  {
    name: 'Projects & Operations',
    description: 'Active initiatives, roadmaps, specifications, and execution milestones.',
    keywords: BUILTIN_DOMAIN_KEYWORDS.projects,
  },
];

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

export function slugifyDomainName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

export function generateUniqueDomainId(
  name: string,
  existingDomains: Array<Pick<LifeDomain, 'id'>>,
  parentDomainId?: string
): string {
  const slug = slugifyDomainName(name) || 'custom-domain';
  const existingIds = new Set(existingDomains.map((d) => d.id));

  let baseId = parentDomainId
    ? `${parentDomainId.startsWith('sub-') ? parentDomainId : `sub-${parentDomainId}`}-${slug}`.slice(0, 72)
    : slug;

  if (!existingIds.has(baseId)) {
    return baseId;
  }

  let suffix = 2;
  while (existingIds.has(`${baseId}-${suffix}`)) {
    suffix += 1;
  }
  return `${baseId}-${suffix}`;
}

export function pickDistinctDomainColor(
  domains: Array<Pick<LifeDomain, 'color'>>,
  seedText: string,
  parentColor?: string
): string {
  if (parentColor && /^#[0-9a-fA-F]{6}$/.test(parentColor)) {
    return parentColor;
  }
  const used = new Set(domains.map((d) => d.color.toLowerCase()));
  const unused = DOMAIN_COLOR_PALETTE.find((c) => !used.has(c.toLowerCase()));
  if (unused) return unused;

  let hash = 0;
  for (let i = 0; i < seedText.length; i += 1) {
    hash = (hash * 31 + seedText.charCodeAt(i)) >>> 0;
  }
  return DOMAIN_COLOR_PALETTE[hash % DOMAIN_COLOR_PALETTE.length];
}

function humanizeSegment(raw: string): string {
  const cleaned = raw
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned
    .split(' ')
    .filter(Boolean)
    .slice(0, 4)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

function buildDomainProfile(domain: LifeDomain, allDomains: LifeDomain[]) {
  const pathLabel = getDomainPathLabel(domain.id, allDomains, ' ');
  const nameTokens = tokenize(domain.name);
  const pathTokens = tokenize(pathLabel);
  const descTokens = tokenize(domain.description || '');
  const idTokens = tokenize(domain.id);
  const builtinHints = BUILTIN_DOMAIN_KEYWORDS[domain.id] ?? [];

  const exactKeywords = new Set<string>([
    ...nameTokens,
    ...pathTokens,
    ...descTokens,
    ...idTokens,
  ]);
  const hintKeywords = new Set<string>(builtinHints);

  return {
    domain,
    exactKeywords,
    hintKeywords,
    isSub: Boolean(domain.parentDomainId || domain.isSubDomain),
  };
}

function inferNewDomainForCluster(
  files: DomainScanInputFile[],
  domains: LifeDomain[],
  folderName?: string,
  bestPartialDomain?: { domain: LifeDomain; score: number }
): SuggestedNewDomain {
  const allTokens: string[] = [];
  const pathCandidates: string[] = [];

  if (folderName && !['connected folder', 'folder', 'documents', 'files', 'downloads', 'desktop'].includes(folderName.toLowerCase())) {
    pathCandidates.push(folderName);
  }

  for (const f of files) {
    if (f.relativePath && f.relativePath.includes('/')) {
      const segments = f.relativePath.split('/').slice(0, -1).filter(Boolean);
      if (segments.length > 0) {
        pathCandidates.push(segments[0]);
      }
    }
    allTokens.push(...tokenize(f.fileName.replace(/\.[^.]+$/, '')));
    if (f.relativePath) allTokens.push(...tokenize(f.relativePath));
    if (f.contentPreview) allTokens.push(...tokenize(f.contentPreview.slice(0, 2500)));
    if (f.tags) allTokens.push(...f.tags.flatMap((t) => tokenize(t)));
  }

  // 1. Check domain archetypes for a clean, descriptive category match
  const tokenFreq = new Map<string, number>();
  for (const tok of allTokens) {
    tokenFreq.set(tok, (tokenFreq.get(tok) ?? 0) + 1);
  }

  let bestArch: { name: string; description: string; score: number } | null = null;
  for (const arch of NEW_DOMAIN_ARCHETYPES) {
    let score = 0;
    for (const kw of arch.keywords) {
      const count = tokenFreq.get(kw) ?? 0;
      if (count > 0) {
        score += Math.min(4, count);
      }
    }
    if (!bestArch || score > bestArch.score) {
      bestArch = { name: arch.name, description: arch.description, score };
    }
  }

  // 2. Also inspect dominant folder/subfolder name or frequent meaningful tokens
  const cleanFolderLabel = pathCandidates.map(humanizeSegment).find((s) => s.length >= 3) ?? '';
  const topTokens = Array.from(tokenFreq.entries())
    .filter(([tok]) => tok.length >= 3 && !STOP_WORDS.has(tok))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([tok]) => tok);

  const existingBySlug = new Set(domains.map((d) => slugifyDomainName(d.name)));

  let proposedName = '';
  let proposedDesc = '';
  let reason = '';

  if (cleanFolderLabel && !existingBySlug.has(slugifyDomainName(cleanFolderLabel))) {
    proposedName = cleanFolderLabel;
    proposedDesc =
      bestArch && bestArch.score >= 3
        ? bestArch.description
        : `Knowledge domain organized from "${cleanFolderLabel}" files and references.`;
    reason = `Derived from folder structure "${cleanFolderLabel}" (${files.length} ${files.length === 1 ? 'file' : 'files'}) because no existing Life Domain closely matched.`;
  } else if (bestArch && bestArch.score >= 3 && !existingBySlug.has(slugifyDomainName(bestArch.name))) {
    proposedName = bestArch.name;
    proposedDesc = bestArch.description;
    reason = `Detected strong ${bestArch.name} signals across filenames and text content with no close existing Life Domain.`;
  } else if (topTokens.length > 0) {
    proposedName = topTokens
      .slice(0, 2)
      .map((t) => t.charAt(0).toUpperCase() + t.slice(1))
      .join(' & ');
    if (existingBySlug.has(slugifyDomainName(proposedName))) {
      proposedName = `${proposedName} Notes`;
    }
    proposedDesc = `Dedicated domain for ${topTokens.join(', ')} material.`;
    reason = `Extracted recurring topic keywords (${topTokens.join(', ')}) not covered by current Life Domains.`;
  } else {
    proposedName = 'General Knowledge';
    proposedDesc = 'Primary knowledge domain for newly ingested files and notes.';
    reason =
      domains.length === 0
        ? 'No Life Domains exist yet in your workspace — create this starter domain for incoming knowledge.'
        : 'Files did not strongly match existing domains — recommended creating a new Life Domain.';
  }

  // Optionally propose as a Sub-Domain if a parent domain had partial affinity and depth < 5
  let parentDomainId: string | undefined;
  let parentColor: string | undefined;
  if (
    bestPartialDomain &&
    bestPartialDomain.score >= 1.5 &&
    canCreateChildSubDomain(bestPartialDomain.domain.id, domains) &&
    slugifyDomainName(bestPartialDomain.domain.name) !== slugifyDomainName(proposedName)
  ) {
    parentDomainId = bestPartialDomain.domain.id;
    parentColor = bestPartialDomain.domain.color;
    reason = `Partial affinity with "${bestPartialDomain.domain.name}", suggesting a specialized Sub-Domain for "${proposedName}".`;
  }

  const tempKey = `suggested:${parentDomainId ?? 'root'}:${slugifyDomainName(proposedName) || 'domain'}`;
  const color = pickDistinctDomainColor(domains, proposedName, parentColor);

  return {
    tempKey,
    name: proposedName.slice(0, 48),
    description: proposedDesc,
    color,
    ...(parentDomainId ? { parentDomainId } : {}),
    reason,
  };
}

/**
 * Instant local scanner for staged files or scanned folders.
 * Scores each file against existing Life Domains (including L1-L5 sub-domains).
 * If a file doesn't strongly match any existing domain (or no domains exist),
 * returns a SuggestedNewDomain recommendation grouped coherently across the batch.
 */
export function scanFilesForDomainSuggestions(
  files: DomainScanInputFile[],
  domains: LifeDomain[],
  options?: { folderName?: string }
): BatchDomainScanSummary {
  const perFile = new Map<string, FileDomainSuggestion>();
  if (files.length === 0) {
    return {
      recommendedExistingDomainId: domains[0]?.id ?? null,
      recommendedReason: '',
      suggestedNewDomains: [],
      perFile,
    };
  }

  const domainProfiles = domains.map((d) => buildDomainProfile(d, domains));
  const folderTokens = options?.folderName ? tokenize(options.folderName) : [];

  const unmatchedFiles: Array<{
    file: DomainScanInputFile;
    bestPartial?: { domain: LifeDomain; score: number };
  }> = [];
  const matchedDomainCounts = new Map<string, number>();

  for (const file of files) {
    const pathTokens = tokenize(
      `${file.relativePath ?? ''} ${file.fileName.replace(/\.[^.]+$/, '')}`
    );
    const bodyTokens = tokenize((file.contentPreview ?? '').slice(0, 3500));
    const tagTokens = (file.tags ?? []).flatMap((t) => tokenize(t));

    let bestMatch: { domain: LifeDomain; score: number; hits: string[] } | null = null;

    for (const profile of domainProfiles) {
      let score = 0;
      const hits: string[] = [];

      for (const tok of pathTokens) {
        if (profile.exactKeywords.has(tok)) {
          score += 3;
          hits.push(tok);
        } else if (profile.hintKeywords.has(tok)) {
          score += 2;
          hits.push(tok);
        }
      }

      for (const tok of folderTokens) {
        if (profile.exactKeywords.has(tok)) {
          score += 1.5;
          hits.push(tok);
        } else if (profile.hintKeywords.has(tok)) {
          score += 1;
        }
      }

      for (const tok of tagTokens) {
        if (profile.exactKeywords.has(tok)) {
          score += 2;
          hits.push(tok);
        } else if (profile.hintKeywords.has(tok)) {
          score += 1.25;
        }
      }

      const seenBody = new Set<string>();
      for (const tok of bodyTokens) {
        if (seenBody.has(tok)) continue;
        seenBody.add(tok);
        if (profile.exactKeywords.has(tok)) {
          score += 1.25;
          hits.push(tok);
        } else if (profile.hintKeywords.has(tok)) {
          score += 0.75;
          hits.push(tok);
        }
      }

      // Slight boost to more specific sub-domains on tie
      if (profile.isSub && score > 0) {
        score += 0.25;
      }

      if (!bestMatch || score > bestMatch.score) {
        bestMatch = {
          domain: profile.domain,
          score,
          hits: Array.from(new Set(hits)).slice(0, 4),
        };
      }
    }

    const MATCH_THRESHOLD = 3;
    if (bestMatch && bestMatch.score >= MATCH_THRESHOLD) {
      const pathLabel = getDomainPathLabel(bestMatch.domain.id, domains);
      const hitText = bestMatch.hits.length > 0 ? ` (${bestMatch.hits.join(', ')})` : '';
      perFile.set(file.id, {
        fileId: file.id,
        matchedDomainId: bestMatch.domain.id,
        score: bestMatch.score,
        rationale: `Matched Life Domain "${pathLabel}" via file & content signals${hitText}.`,
      });
      matchedDomainCounts.set(
        bestMatch.domain.id,
        (matchedDomainCounts.get(bestMatch.domain.id) ?? 0) + 1
      );
    } else {
      unmatchedFiles.push({
        file,
        bestPartial: bestMatch && bestMatch.score > 0 ? bestMatch : undefined,
      });
    }
  }

  const suggestedGroupsMap = new Map<string, BatchSuggestedDomainGroup>();

  if (unmatchedFiles.length > 0) {
    // Group unmatched files by top subfolder (or single group when flat)
    const buckets = new Map<
      string,
      Array<{ file: DomainScanInputFile; bestPartial?: { domain: LifeDomain; score: number } }>
    >();

    for (const entry of unmatchedFiles) {
      const rel = entry.file.relativePath ?? '';
      const bucketKey = rel.includes('/') ? rel.split('/')[0].toLowerCase() : '__flat__';
      const list = buckets.get(bucketKey) ?? [];
      list.push(entry);
      buckets.set(bucketKey, list);
    }

    for (const [, bucketEntries] of buckets.entries()) {
      const bucketFiles = bucketEntries.map((e) => e.file);
      const topPartial = bucketEntries
        .map((e) => e.bestPartial)
        .filter((p): p is { domain: LifeDomain; score: number } => Boolean(p))
        .sort((a, b) => b.score - a.score)[0];

      const suggestion = inferNewDomainForCluster(
        bucketFiles,
        domains,
        options?.folderName,
        topPartial
      );

      const existingGroup = suggestedGroupsMap.get(suggestion.tempKey);
      if (existingGroup) {
        existingGroup.fileIds.push(...bucketFiles.map((f) => f.id));
      } else {
        suggestedGroupsMap.set(suggestion.tempKey, {
          ...suggestion,
          fileIds: bucketFiles.map((f) => f.id),
        });
      }

      for (const bf of bucketFiles) {
        perFile.set(bf.id, {
          fileId: bf.id,
          matchedDomainId: null,
          score: topPartial?.score ?? 0,
          rationale: suggestion.reason,
          suggestedNewDomain: suggestion,
        });
      }
    }
  }

  let recommendedExistingDomainId: string | null = null;
  let maxMatched = 0;
  for (const [domId, count] of matchedDomainCounts.entries()) {
    if (count > maxMatched) {
      maxMatched = count;
      recommendedExistingDomainId = domId;
    }
  }

  const suggestedNewDomains = Array.from(suggestedGroupsMap.values());
  let recommendedReason = '';

  if (suggestedNewDomains.length > 0 && maxMatched === 0) {
    const primary = suggestedNewDomains[0];
    recommendedReason = primary.reason;
  } else if (recommendedExistingDomainId && suggestedNewDomains.length === 0) {
    const label = getDomainPathLabel(recommendedExistingDomainId, domains);
    recommendedReason = `Files align with existing Life Domain "${label}" (${maxMatched}/${files.length} matched).`;
  } else if (recommendedExistingDomainId && suggestedNewDomains.length > 0) {
    const label = getDomainPathLabel(recommendedExistingDomainId, domains);
    recommendedReason = `${maxMatched} file(s) fit "${label}"; ${unmatchedFiles.length} file(s) may warrant creating "${suggestedNewDomains[0].name}".`;
  }

  return {
    recommendedExistingDomainId,
    recommendedReason,
    suggestedNewDomains,
    perFile,
  };
}

/**
 * Validates and sanitizes an AI-suggested new domain returned by the backend.
 * - If the suggested name matches an existing Life Domain, resolves to `existingDomainId` instead of duplicating.
 * - Validates `parentDomainId` against existing domains AND enforces MAX_SUBDOMAIN_DEPTH (5).
 */
export function sanitizeSuggestedNewDomain(
  raw: unknown,
  existingDomains: LifeDomain[]
): { existingDomainId?: string; suggestedNewDomain?: SuggestedNewDomain } {
  if (!raw || typeof raw !== 'object') return {};
  const obj = raw as Record<string, unknown>;
  const rawName = String(obj.name ?? '').trim().replace(/\s+/g, ' ');
  if (!rawName || rawName.length < 2) return {};

  const cleanName = rawName.slice(0, 48);
  const slug = slugifyDomainName(cleanName);
  if (!slug) return {};

  const existingExact = existingDomains.find(
    (d) =>
      d.id === slug ||
      slugifyDomainName(d.name) === slug ||
      d.name.trim().toLowerCase() === cleanName.toLowerCase()
  );
  if (existingExact) {
    return { existingDomainId: existingExact.id };
  }

  const rawParentId = typeof obj.parentDomainId === 'string' ? obj.parentDomainId.trim() : '';
  const validParent =
    rawParentId &&
    existingDomains.some((d) => d.id === rawParentId) &&
    canCreateChildSubDomain(rawParentId, existingDomains)
      ? existingDomains.find((d) => d.id === rawParentId)
      : undefined;

  const rawColor = typeof obj.color === 'string' ? obj.color.trim() : '';
  const color = /^#[0-9a-fA-F]{6}$/.test(rawColor)
    ? rawColor
    : pickDistinctDomainColor(existingDomains, cleanName, validParent?.color);

  const description =
    String(obj.description ?? '').trim().slice(0, 180) ||
    (validParent
      ? `Sub-domain under ${validParent.name} (up to L${MAX_SUBDOMAIN_DEPTH}).`
      : `Dedicated Life Domain for ${cleanName}.`);

  const reason =
    String(obj.reason ?? '').trim().slice(0, 220) ||
    (validParent
      ? `Suggested as a specialized Sub-Domain under "${validParent.name}".`
      : `Suggested new Life Domain because existing domains did not closely fit.`);

  return {
    suggestedNewDomain: {
      tempKey: `suggested:${validParent?.id ?? 'root'}:${slug}`,
      name: cleanName,
      description,
      color,
      ...(validParent ? { parentDomainId: validParent.id } : {}),
      reason,
    },
  };
}
