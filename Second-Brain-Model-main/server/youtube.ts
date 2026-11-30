import { safePublicFetch, type SourceCard } from './crawler.ts';
import { LocalBrainDatabase, type SourceRecordRow } from './db.ts';
import { slugifyFileName, VaultManager } from './vaultManager.ts';

export interface TranscriptSegment {
  seconds: number;
  timestamp: string;
  text: string;
  category: 'Build' | 'Tactic' | 'Condition' | 'Note';
}

export interface ViewerComment {
  id: string;
  author: string;
  role: 'viewer';
  text: string;
  likes: number;
  replies: Array<{ id: string; author: string; text: string }>;
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    if (host === 'youtu.be') {
      return parsed.pathname.replace(/^\/+/, '').split('/')[0] || null;
    }
    if (host.includes('youtube.com')) {
      if (parsed.pathname.startsWith('/shorts/')) {
        return parsed.pathname.split('/')[2] || null;
      }
      if (parsed.pathname.startsWith('/embed/')) {
        return parsed.pathname.split('/')[2] || null;
      }
      return parsed.searchParams.get('v');
    }
    return null;
  } catch {
    return null;
  }
}

export function formatSecondsToTimestamp(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function parseTimecodeToSeconds(tc: string): number {
  const parts = tc.trim().replace(',', '.').split(':').map((p) => Number.parseFloat(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) return Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  if (parts.length === 2) return Math.round(parts[0] * 60 + parts[1]);
  return Math.round(parts[0] || 0);
}

function classifyTranscriptLine(text: string): 'Build' | 'Tactic' | 'Condition' | 'Note' {
  const lower = text.toLowerCase();
  if (/\b(build|loadout|weapon|charm|gear|stat|level|armor|talent|perk)\b/.test(lower)) {
    return 'Build';
  }
  if (/\b(if |when |phase|condition|threshold|reset|stagger|cooldown|trigger|window)\b/.test(lower)) {
    return 'Condition';
  }
  if (/\b(dodge|parry|kite|bait|strafe|rotate|combo|cancel|timing|tactic|frame)\b/.test(lower)) {
    return 'Tactic';
  }
  return 'Note';
}

export function parseTranscriptText(rawInput: string): TranscriptSegment[] {
  const text = rawInput.replace(/\r\n/g, '\n').trim();
  if (!text) return [];

  const segments: TranscriptSegment[] = [];
  const lines = text.split('\n');

  // Detect SRT / VTT cue blocks
  let activeTimeSec: number | null = null;
  let cueBuffer: string[] = [];

  const flushCue = () => {
    if (activeTimeSec !== null && cueBuffer.length > 0) {
      const cleaned = cueBuffer.join(' ').replace(/<[^>]+>/g, '').trim();
      if (cleaned) {
        segments.push({
          seconds: activeTimeSec,
          timestamp: formatSecondsToTimestamp(activeTimeSec),
          text: cleaned,
          category: classifyTranscriptLine(cleaned),
        });
      }
    }
    activeTimeSec = null;
    cueBuffer = [];
  };

  const hasArrowTimecodes = text.includes('-->');
  if (hasArrowTimecodes) {
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line === 'WEBVTT' || /^\d+$/.test(line)) {
        if (!line) flushCue();
        continue;
      }
      const arrow = line.match(/^(\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d+)?\s+-->\s+/);
      if (arrow) {
        flushCue();
        activeTimeSec = parseTimecodeToSeconds(line.split('-->')[0].trim());
        continue;
      }
      if (activeTimeSec !== null) {
        cueBuffer.push(line);
      }
    }
    flushCue();
    return segments;
  }

  // Standard pasted transcript lines like `[02:15] ...` or `02:15 - ...`
  let syntheticOffset = 0;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const m = line.match(/^[\[(]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\])]?(?:\s*[-–:]\s*|\s+)(.+)$/);
    if (m) {
      const sec = parseTimecodeToSeconds(m[1]);
      segments.push({
        seconds: sec,
        timestamp: formatSecondsToTimestamp(sec),
        text: m[2].trim(),
        category: classifyTranscriptLine(m[2]),
      });
    } else {
      segments.push({
        seconds: syntheticOffset,
        timestamp: formatSecondsToTimestamp(syntheticOffset),
        text: line,
        category: classifyTranscriptLine(line),
      });
      syntheticOffset += 30;
    }
  }

  return segments;
}

export function parseViewerCommentsInput(rawInput: string): ViewerComment[] {
  const trimmed = rawInput.trim();
  if (!trimmed) return [];

  // Support structured JSON paste or line-by-line `@author: comment`
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as Array<{
        author?: string;
        text?: string;
        likes?: number;
        replies?: Array<{ author?: string; text?: string }>;
      }>;
      if (Array.isArray(parsed)) {
        return parsed
          .filter((c) => c && typeof c.text === 'string' && c.text.trim())
          .map((c, idx) => ({
            id: `cmt-${Date.now()}-${idx}`,
            author: String(c.author || '@Viewer').trim(),
            role: 'viewer' as const,
            text: c.text!.trim(),
            likes: Number(c.likes) || 0,
            replies: Array.isArray(c.replies)
              ? c.replies
                  .filter((r) => r && r.text)
                  .map((r, rIdx) => ({
                    id: `cmt-${Date.now()}-${idx}-r${rIdx}`,
                    author: String(r.author || '@Reply').trim(),
                    text: String(r.text).trim(),
                  }))
              : [],
          }));
      }
    } catch {
      // Fallback to text parsing
    }
  }

  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim());
  const comments: ViewerComment[] = [];
  lines.forEach((line, idx) => {
    const clean = line.trim();
    const isReply = /^↳|^\s*reply\b|^--/i.test(clean);
    if (isReply && comments.length > 0) {
      const replyBody = clean.replace(/^↳\s*|^reply:\s*|^--\s*/i, '');
      const authorSplit = replyBody.match(/^(@?[A-Za-z0-9_.-]+):\s*(.+)$/);
      comments[comments.length - 1].replies.push({
        id: `cmt-r-${Date.now()}-${idx}`,
        author: authorSplit ? authorSplit[1] : '@ViewerReply',
        text: authorSplit ? authorSplit[2] : replyBody,
      });
      return;
    }

    const match = clean.match(/^(@?[A-Za-z0-9_.-]+):\s*(.+)$/);
    comments.push({
      id: `cmt-${Date.now()}-${idx}`,
      author: match ? match[1] : `@Viewer${idx + 1}`,
      role: 'viewer',
      text: match ? match[2] : clean,
      likes: 0,
      replies: [],
    });
  });

  return comments;
}

export function buildTimestampUrl(baseUrl: string, seconds: number): string {
  try {
    const parsed = new URL(baseUrl);
    if (parsed.hostname.includes('youtube.com') || parsed.hostname === 'youtu.be') {
      parsed.searchParams.set('t', `${Math.max(0, Math.floor(seconds))}s`);
      return parsed.toString();
    }
  } catch {
    // ignore
  }
  return baseUrl;
}

export class YouTubeResearchService {
  private readonly db: LocalBrainDatabase;
  private readonly vault: VaultManager;

  constructor(db: LocalBrainDatabase, vault: VaultManager) {
    this.db = db;
    this.vault = vault;
  }

  async importVideo(params: {
    url: string;
    titleOverride?: string;
    transcriptText?: string;
    commentsText?: string;
    fetchOnlineIfPermitted?: boolean;
  }): Promise<SourceRecordRow> {
    const videoId = extractYouTubeVideoId(params.url);
    if (!videoId) {
      throw new Error('Please enter a valid YouTube video URL (youtube.com/watch?v=... or youtu.be/...).');
    }

    const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
    let title = params.titleOverride?.trim() || `YouTube Research (${videoId})`;
    let author = 'YouTube Creator';
    let transcriptText = params.transcriptText?.trim() || '';
    const comments: ViewerComment[] = params.commentsText?.trim()
      ? parseViewerCommentsInput(params.commentsText)
      : [];

    if (params.fetchOnlineIfPermitted !== false) {
      try {
        const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`;
        const { response } = await safePublicFetch(oembedUrl, { timeoutMs: 5000 });
        if (response.ok) {
          const meta = (await response.json()) as { title?: string; author_name?: string };
          if (!params.titleOverride?.trim() && meta.title) title = meta.title;
          if (meta.author_name) author = meta.author_name;
        }
      } catch {
        // Offline or network blocked; proceed with pasted/local data cleanly
      }

      // Optional YouTube Data API comments fetch (only if key configured in backend .env)
      const ytKey = process.env.YOUTUBE_API_KEY?.trim();
      if (ytKey && comments.length === 0) {
        try {
          const apiUrl = `https://www.googleapis.com/youtube/v3/commentThreads?part=snippet,replies&videoId=${encodeURIComponent(
            videoId
          )}&maxResults=20&order=relevance&key=${encodeURIComponent(ytKey)}`;
          const res = await fetch(apiUrl, { signal: AbortSignal.timeout(5000) });
          if (res.ok) {
            const data = (await res.json()) as {
              items?: Array<{
                id: string;
                snippet?: {
                  topLevelComment?: {
                    snippet?: {
                      authorDisplayName?: string;
                      textDisplay?: string;
                      likeCount?: number;
                    };
                  };
                };
                replies?: {
                  comments?: Array<{
                    id: string;
                    snippet?: { authorDisplayName?: string; textDisplay?: string };
                  }>;
                };
              }>;
            };
            for (const item of data.items ?? []) {
              const top = item.snippet?.topLevelComment?.snippet;
              if (!top?.textDisplay) continue;
              comments.push({
                id: item.id,
                author: top.authorDisplayName || '@Viewer',
                role: 'viewer',
                text: top.textDisplay.replace(/<[^>]+>/g, ''),
                likes: top.likeCount ?? 0,
                replies: (item.replies?.comments ?? []).map((r) => ({
                  id: r.id,
                  author: r.snippet?.authorDisplayName || '@ViewerReply',
                  text: (r.snippet?.textDisplay || '').replace(/<[^>]+>/g, ''),
                })),
              });
            }
          }
        } catch {
          // Non-fatal fallback
        }
      }
    }

    const segments = parseTranscriptText(transcriptText);
    const nowIso = new Date().toISOString();
    const existing = this.db.getSourceByCanonicalUrl(canonicalUrl);

    if (existing) {
      const prevComments = JSON.parse(existing.comments_json || '[]') as ViewerComment[];
      const mergedComments = comments.length > 0 ? comments : prevComments;
      const changed =
        segments.length > 0 && existing.raw_text.trim() !== transcriptText.trim();

      this.db.upsertSource({
        ...existing,
        title,
        author,
        comments_json: JSON.stringify(mergedComments),
        last_checked_at: nowIso,
        status: changed ? 'Changes found' : existing.status,
        pending_diff_json: changed
          ? JSON.stringify({
              previousSummary: `${existing.title} transcript`,
              nextSummary: 'Revised transcript ready for review',
              previousText: existing.raw_text.slice(0, 2500),
              nextText: transcriptText.slice(0, 2500),
              nextSegments: segments,
              detectedAt: nowIso,
            })
          : existing.pending_diff_json,
      });
      return this.db.getSourceById(existing.id)!;
    }

    const sourceId = `src-yt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cards: SourceCard[] = segments
      .filter((s) => s.category !== 'Note' || segments.length <= 4)
      .slice(0, 8)
      .map((seg, idx) => ({
        id: `card-yt-${Date.now()}-${idx}`,
        title: `${seg.category}: ${seg.text.slice(0, 56)}`,
        sectionHeading: `${seg.timestamp} · ${seg.category}`,
        sourceUrl: buildTimestampUrl(canonicalUrl, seg.seconds),
        timestampSeconds: seg.seconds,
        timestampLabel: seg.timestamp,
        cardType: seg.category.toLowerCase(),
        passage: seg.text,
        annotations: '',
        createdAt: nowIso,
        lastUpdatedAt: nowIso,
      }));

    const rawText =
      segments.length > 0
        ? segments.map((s) => `[${s.timestamp}] (${s.category}) ${s.text}`).join('\n')
        : transcriptText || `Video saved (${canonicalUrl}). Import captions or transcript to extract timestamped tactics.`;

    this.db.upsertSource({
      id: sourceId,
      kind: 'youtube',
      url: canonicalUrl,
      canonical_url: canonicalUrl,
      title,
      author,
      created_at: nowIso,
      last_updated_at: nowIso,
      last_checked_at: nowIso,
      status: segments.length === 0 ? 'Needs review' : 'Unchanged',
      raw_text: rawText,
      sections_json: '[]',
      comments_json: JSON.stringify(comments),
      transcript_segments_json: JSON.stringify(segments),
      pending_diff_json: null,
      cards_json: JSON.stringify(cards),
      etag: null,
      last_modified: null,
      last_error: null,
    });

    this.writeYouTubeMarkdownToVault({
      sourceId,
      title,
      author,
      url: canonicalUrl,
      segments,
      comments,
    });

    return this.db.getSourceById(sourceId)!;
  }

  importRevisedTranscript(sourceId: string, revisedTranscriptText: string, revisedCommentsText?: string): SourceRecordRow {
    const src = this.db.getSourceById(sourceId);
    if (!src || src.kind !== 'youtube') {
      throw new Error('YouTube source not found.');
    }
    const nowIso = new Date().toISOString();
    const nextSegments = parseTranscriptText(revisedTranscriptText);
    const nextFormatted = nextSegments.length
      ? nextSegments.map((s) => `[${s.timestamp}] (${s.category}) ${s.text}`).join('\n')
      : revisedTranscriptText.trim();

    const prevComments = JSON.parse(src.comments_json || '[]') as ViewerComment[];
    const mergedComments = revisedCommentsText?.trim()
      ? parseViewerCommentsInput(revisedCommentsText)
      : prevComments;

    this.db.upsertSource({
      ...src,
      comments_json: JSON.stringify(mergedComments),
      last_checked_at: nowIso,
      status: 'Changes found',
      pending_diff_json: JSON.stringify({
        previousSummary: `${src.title} (Previous Transcript)`,
        nextSummary: `Revised Transcript (${nextSegments.length} timestamped segments)`,
        previousText: src.raw_text.slice(0, 2500),
        nextText: nextFormatted.slice(0, 2500),
        nextSegments,
        detectedAt: nowIso,
      }),
    });

    return this.db.getSourceById(sourceId)!;
  }

  acceptRevisedTranscript(sourceId: string): SourceRecordRow {
    const src = this.db.getSourceById(sourceId);
    if (!src) throw new Error('Source not found.');
    const nowIso = new Date().toISOString();
    const diff = src.pending_diff_json
      ? (JSON.parse(src.pending_diff_json) as { nextText?: string; nextSegments?: TranscriptSegment[] })
      : null;

    const existingCards = JSON.parse(src.cards_json || '[]') as SourceCard[];
    const nextSegments = diff?.nextSegments ?? JSON.parse(src.transcript_segments_json || '[]');
    const updatedCards = existingCards.map((c, idx) => ({
      ...c,
      lastUpdatedAt: nowIso,
      passage: nextSegments[idx]?.text || c.passage,
    }));

    this.db.upsertSource({
      ...src,
      raw_text: diff?.nextText || src.raw_text,
      transcript_segments_json: JSON.stringify(nextSegments),
      cards_json: JSON.stringify(updatedCards),
      pending_diff_json: null,
      status: 'Unchanged',
      last_updated_at: nowIso,
      last_checked_at: nowIso,
    });

    const comments = JSON.parse(src.comments_json || '[]') as ViewerComment[];
    this.writeYouTubeMarkdownToVault({
      sourceId: src.id,
      title: src.title,
      author: src.author,
      url: src.url,
      segments: nextSegments,
      comments,
    });

    return this.db.getSourceById(sourceId)!;
  }

  private writeYouTubeMarkdownToVault(params: {
    sourceId: string;
    title: string;
    author: string;
    url: string;
    segments: TranscriptSegment[];
    comments: ViewerComment[];
  }): void {
    const creatorLines =
      params.segments.length > 0
        ? params.segments
            .map(
              (s) =>
                `- [${s.timestamp}](${buildTimestampUrl(params.url, s.seconds)}) **(${s.category})** ${s.text}`
            )
            .join('\n')
        : '_No captions or transcript supplied yet._';

    const viewerLines =
      params.comments.length > 0
        ? params.comments
            .map(
              (c) =>
                `- **Viewer ${c.author}** (${c.likes} likes): ${c.text}${
                  c.replies.length > 0
                    ? '\n' + c.replies.map((r) => `  - Reply ${r.author}: ${r.text}`).join('\n')
                    : ''
                }`
            )
            .join('\n')
        : '_No viewer comments imported yet._';

    const body = [
      `# ${params.title}`,
      '',
      `Creator: ${params.author} · Video: ${params.url}`,
      '',
      '## Creator Transcript & Gameplay Cards',
      '',
      creatorLines,
      '',
      '## Viewer Comments (Separate Community Feedback)',
      '',
      viewerLines,
    ].join('\n');

    this.vault.saveNoteWithConflictCheck({
      relativePath: `Sources/YouTube/${slugifyFileName(params.title)}.md`,
      title: params.title,
      domainId: 'projects',
      tags: ['youtube', 'gameplay-research'],
      summary: `${params.segments.length} timestamped creator segments · ${params.comments.length} viewer comments`,
      body,
    });
  }
}
