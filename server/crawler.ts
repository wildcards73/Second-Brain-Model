import dns from 'dns/promises';
import net from 'net';
import http from 'http';
import https from 'https';
import { Readable } from 'stream';
import * as cheerio from 'cheerio';
import { LocalBrainDatabase, type SourceRecordRow } from './db.ts';
import { serializeMarkdownNote, slugifyFileName, VaultManager } from './vaultManager.ts';

export interface SourceCard {
  id: string;
  title: string;
  sectionHeading: string;
  passage: string;
  annotations: string;
  timestampSeconds?: number;
  timestampLabel?: string;
  createdAt: string;
  lastUpdatedAt: string;
}

export interface CrawlScopeConfig {
  mode: 'page' | 'site';
  sameDomainOnly: boolean;
  maxDepth: number;
  maxPages: number;
  respectRobots: boolean;
  delayMs: number;
  generateCardsNow: boolean;
}

export interface CrawledPageSummary {
  sourceId: string;
  url: string;
  title: string;
  depth: number;
  notePath: string;
  summary: string;
  cardCount: number;
}

export interface CrawlJobState {
  id: string;
  startUrl: string;
  scope: CrawlScopeConfig;
  status: 'running' | 'completed' | 'cancelled' | 'error';
  processedCount: number;
  discoveredCount: number;
  currentUrl?: string;
  savedSourceIds: string[];
  crawledPages: CrawledPageSummary[];
  synthesisNotePath?: string;
  skipped: Array<{ url: string; reason: string }>;
  errors: Array<{ url: string; message: string }>;
  startedAt: string;
  finishedAt?: string;
  cancelled: boolean;
}

export function isPrivateOrReservedIp(ipRaw: string): boolean {
  let ip = ipRaw.trim().toLowerCase();
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }

  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (version === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // ULA fc00::/7
    if (ip.startsWith('fe80') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return true; // link-local fe80::/10
    }
    if (ip.startsWith('ff')) return true; // multicast
    return false;
  }

  return true;
}

export async function assertPublicHttpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Blocked non-HTTP protocol: ${parsed.protocol}`);
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    throw new Error(`Blocked non-public hostname: ${host}`);
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error(`Blocked private or loopback IP address: ${host}`);
    }
    return parsed;
  }

  const records = await dns.lookup(host, { all: true });
  if (!records || records.length === 0) {
    throw new Error(`Unable to resolve public host: ${host}`);
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error(`Blocked URL resolving to private/local IP (${rec.address})`);
    }
  }

  return parsed;
}

export function normalizeCanonicalUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  parsed.hash = '';
  for (const param of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid']) {
    parsed.searchParams.delete(param);
  }
  const cleanPath = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, '') : '/';
  parsed.pathname = cleanPath;
  return parsed.toString();
}

export function normalizeHostnameKey(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/^www\./, '');
}

const SKIP_EXTENSION_RE =
  /\.(?:png|jpe?g|gif|svg|webp|ico|bmp|tiff|pdf|zip|tar|gz|rar|7z|mp4|webm|mp3|wav|ogg|css|js|mjs|cjs|json|xml|rss|atom|woff2?|ttf|eot|blend|fbx|obj|exe|dmg)(?:$|\?)/i;

const LOW_VALUE_PATH_RE =
  /\/(?:login|signin|sign-in|signup|sign-up|register|logout|cart|checkout|privacy-policy|privacy|terms-of-service|terms|cookie-policy|wp-login\.php|wp-admin|feed)(?:\/|$)/i;

function isNavigableArticleUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    if (SKIP_EXTENSION_RE.test(parsed.pathname)) return false;
    if (LOW_VALUE_PATH_RE.test(parsed.pathname)) return false;
    return true;
  } catch {
    return false;
  }
}

export async function safePublicFetch(
  rawUrl: string,
  options: { timeoutMs?: number; headers?: Record<string, string>; maxRedirects?: number } = {}
): Promise<{ response: Response; finalUrl: string }> {
  let currentUrl = (await assertPublicHttpUrl(rawUrl)).toString();
  const maxRedirects = options.maxRedirects ?? 5;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const parsed = new URL(currentUrl);
    const res = await new Promise<Response>((resolve, reject) => {
      const request = (parsed.protocol === 'https:' ? https : http).request(parsed, {
      method: 'GET',
      agent: false,
      lookup: (hostname, lookupOptions, callback) => {
        dns.lookup(hostname, { all: true }).then((records) => {
          if (!records.length || records.some((record) => isPrivateOrReservedIp(record.address))) {
            callback(new Error('Blocked connection to private or unresolved address.'), '', 0);
            return;
          }
          const record = records[0];
          if (typeof lookupOptions === 'object' && lookupOptions.all) {
            (callback as any)(null, records);
          } else callback(null, record.address, record.family);
        }, (error) => callback(error, '', 0));
      },
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; SecondBrainOS-ResearchCrawler/1.0; +local-research)',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        ...(options.headers ?? {}),
        'Accept-Encoding': 'identity',
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? 12000),
      }, (incoming) => {
        const headers = new Headers();
        for (const [key, value] of Object.entries(incoming.headers)) {
          if (Array.isArray(value)) value.forEach((v) => headers.append(key, v));
          else if (value !== undefined) headers.set(key, value);
        }
        const status = incoming.statusCode ?? 500;
        const body = [204, 205, 304].includes(status) ? null : Readable.toWeb(incoming) as ReadableStream;
        resolve(new Response(body, { status, statusText: incoming.statusMessage, headers }));
      });
      request.on('error', reject);
      request.end();
    });

    if (res.status >= 300 && res.status < 400) {
      if (hop === maxRedirects) {
        await res.body?.cancel();
        throw new Error('Too many HTTP redirects.');
      }
      const location = res.headers.get('location');
      if (!location) {
        throw new Error(`Redirect (${res.status}) missing Location header.`);
      }
      const nextUrl = new URL(location, currentUrl).toString();
      await res.body?.cancel();
      await assertPublicHttpUrl(nextUrl);
      currentUrl = nextUrl;
      continue;
    }

    return { response: res, finalUrl: currentUrl };
  }

  throw new Error('Too many HTTP redirects.');
}

interface RobotsPolicy {
  disallow: string[];
  crawlDelayMs: number;
}

function parseRobotsTxt(text: string): RobotsPolicy {
  const lines = text.split(/\r?\n/);
  let inMatchingBlock = false;
  let specificBlockFound = false;
  const disallow: string[] = [];
  let crawlDelayMs = 0;

  for (const rawLine of lines) {
    const line = rawLine.split('#')[0].trim();
    if (!line) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();

    if (key === 'user-agent') {
      const agent = val.toLowerCase();
      if (agent === 'secondbrainos' || agent === 'secondbrainos-researchcrawler') {
        inMatchingBlock = true;
        specificBlockFound = true;
      } else if (agent === '*' && !specificBlockFound) {
        inMatchingBlock = true;
      } else {
        inMatchingBlock = false;
      }
    } else if (inMatchingBlock) {
      if (key === 'disallow' && val) {
        disallow.push(val);
      } else if (key === 'crawl-delay') {
        const sec = Number(val);
        if (Number.isFinite(sec) && sec > 0) {
          crawlDelayMs = Math.min(5000, Math.round(sec * 1000));
        }
      }
    }
  }

  return { disallow, crawlDelayMs };
}

function isAllowedByRobots(pathname: string, policy: RobotsPolicy): boolean {
  for (const rule of policy.disallow) {
    if (rule === '/') return false;
    if (pathname.startsWith(rule)) return false;
  }
  return true;
}

export function extractReadablePage(html: string, pageUrl: string): {
  title: string;
  description: string;
  sections: Array<{ heading: string; text: string }>;
  rawText: string;
  links: string[];
} {
  const $ = cheerio.load(html);
  const title =
    $('meta[property="og:title"]').attr('content')?.trim() ||
    $('h1').first().text().replace(/\s+/g, ' ').trim() ||
    $('title').first().text().replace(/\s+/g, ' ').trim() ||
    pageUrl;

  const description =
    $('meta[name="description"]').attr('content')?.trim() ||
    $('meta[property="og:description"]').attr('content')?.trim() ||
    '';

  const links: string[] = [];
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (
      !href ||
      href.startsWith('#') ||
      href.startsWith('javascript:') ||
      href.startsWith('mailto:') ||
      href.startsWith('tel:')
    ) {
      return;
    }
    try {
      const abs = new URL(href, pageUrl);
      if (abs.protocol === 'http:' || abs.protocol === 'https:') {
        const canonical = normalizeCanonicalUrl(abs.toString());
        if (isNavigableArticleUrl(canonical)) {
          links.push(canonical);
        }
      }
    } catch {
      // Ignore malformed link
    }
  });

  // Extract JSON-LD structured text before stripping scripts (helpful on modern/JS-rendered pages)
  const ldBodies: string[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const rawJson = $(el).html();
      if (!rawJson) return;
      const parsed = JSON.parse(rawJson) as Record<string, unknown> | Array<Record<string, unknown>>;
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (typeof item.articleBody === 'string' && item.articleBody.trim().length > 40) {
          ldBodies.push(item.articleBody.trim());
        } else if (typeof item.description === 'string' && item.description.trim().length > 40) {
          ldBodies.push(item.description.trim());
        }
      }
    } catch {
      // Ignore invalid JSON-LD
    }
  });

  // Remove navigation clutter before reading article body
  $('script, style, noscript, nav, header, footer, aside, form, iframe, svg').remove();

  // Prefer <main> (captures multiple <article> cards), then single <article>, then <body>
  const mainEl = $('main').first();
  const articleEls = $('article');
  let root = $('body');
  if (mainEl.length > 0 && mainEl.text().replace(/\s+/g, ' ').trim().length >= 250) {
    root = mainEl;
  } else if (articleEls.length === 1 && articleEls.first().text().replace(/\s+/g, ' ').trim().length >= 250) {
    root = articleEls.first();
  }

  const extractFromContainer = (container: ReturnType<typeof $>): Array<{ heading: string; text: string }> => {
    const out: Array<{ heading: string; text: string }> = [];
    let currentHeading = 'Overview';
    let buffer: string[] = [];
    const seenChunk = new Set<string>();

    container
      .find('h1, h2, h3, h4, p, li, blockquote, pre, dt, dd, figcaption, td, th')
      .each((_, el) => {
        const tag = (el as { tagName?: string }).tagName?.toLowerCase() ?? '';
        const txt = $(el).text().replace(/\s+/g, ' ').trim();
        if (!txt) return;

        if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
          if (buffer.length > 0) {
            out.push({ heading: currentHeading, text: buffer.join(' ') });
            buffer = [];
          }
          currentHeading = txt;
        } else if (txt.length >= 10) {
          const normKey = txt.toLowerCase();
          if (!seenChunk.has(normKey)) {
            seenChunk.add(normKey);
            buffer.push(txt);
          }
        }
      });

    if (buffer.length > 0) {
      out.push({ heading: currentHeading, text: buffer.join(' ') });
    }
    return out;
  };

  let sections = extractFromContainer(root);
  const totalSectionChars = sections.reduce((acc, s) => acc + s.text.length, 0);
  if (totalSectionChars < 180 && root !== $('body')) {
    const bodySections = extractFromContainer($('body'));
    if (bodySections.reduce((acc, s) => acc + s.text.length, 0) > totalSectionChars) {
      sections = bodySections;
    }
  }

  if (sections.length === 0) {
    const fallback = ($('body').text() || '').replace(/\s+/g, ' ').trim();
    if (fallback.length >= 20) {
      sections.push({ heading: 'Extracted Page Content', text: fallback.slice(0, 12000) });
    } else if (ldBodies.length > 0) {
      sections.push({ heading: 'Structured Page Summary', text: ldBodies.join('\n\n').slice(0, 12000) });
    } else if (description) {
      sections.push({ heading: 'Page Meta Description', text: description });
    }
  } else if (description && !sections[0].text.includes(description.slice(0, 40))) {
    sections.unshift({ heading: 'Page Summary', text: description });
  }

  const rawText = sections.map((s) => `## ${s.heading}\n${s.text}`).join('\n\n').slice(0, 32000);
  return { title, description, sections, rawText, links: Array.from(new Set(links)) };
}

export function buildLocalCardsFromSections(
  title: string,
  sections: Array<{ heading: string; text: string }>,
  nowIso: string
): SourceCard[] {
  return sections
    .filter((s) => s.text.trim().length > 20)
    .slice(0, 12)
    .map((sec, idx) => ({
      id: `card-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
      title: sec.heading === 'Overview' ? `${title} — Key Summary` : sec.heading,
      sectionHeading: sec.heading,
      passage: sec.text.slice(0, 650),
      annotations: '',
      createdAt: nowIso,
      lastUpdatedAt: nowIso,
    }));
}

export class WebCrawlerService {
  private readonly db: LocalBrainDatabase;
  private readonly vault: VaultManager;
  private readonly jobs = new Map<string, CrawlJobState>();
  private readonly robotsCache = new Map<string, RobotsPolicy>();

  constructor(db: LocalBrainDatabase, vault: VaultManager) {
    this.db = db;
    this.vault = vault;
  }

  getJob(jobId: string): CrawlJobState | null {
    return this.jobs.get(jobId) ?? null;
  }

  cancelJob(jobId: string): boolean {
    const job = this.jobs.get(jobId);
    if (!job || job.status !== 'running') return false;
    job.cancelled = true;
    job.status = 'cancelled';
    job.finishedAt = new Date().toISOString();
    return true;
  }

  checkExistingUrl(rawUrl: string): SourceRecordRow | null {
    try {
      const canonical = normalizeCanonicalUrl(rawUrl);
      return this.db.getSourceByCanonicalUrl(canonical);
    } catch {
      return null;
    }
  }

  private async getRobotsPolicy(origin: string): Promise<RobotsPolicy> {
    if (this.robotsCache.has(origin)) {
      return this.robotsCache.get(origin)!;
    }
    try {
      const { response } = await safePublicFetch(`${origin}/robots.txt`, { timeoutMs: 4000 });
      if (response.ok) {
        const ct = (response.headers.get('content-type') || '').toLowerCase();
        if (!ct.includes('html')) {
          const text = await response.text();
          const policy = parseRobotsTxt(text);
          this.robotsCache.set(origin, policy);
          return policy;
        }
      }
    } catch {
      // Missing or unreachable robots.txt permits default crawl
    }
    const empty: RobotsPolicy = { disallow: [], crawlDelayMs: 0 };
    this.robotsCache.set(origin, empty);
    return empty;
  }

  async startCrawl(rawUrl: string, partialScope?: Partial<CrawlScopeConfig>): Promise<CrawlJobState> {
    const validStart = await assertPublicHttpUrl(rawUrl);
    const canonicalStart = normalizeCanonicalUrl(validStart.toString());

    const scope: CrawlScopeConfig = {
      mode: partialScope?.mode === 'site' ? 'site' : 'page',
      sameDomainOnly: partialScope?.sameDomainOnly ?? true,
      maxDepth: partialScope?.mode === 'page' ? 0 : Math.min(4, Math.max(1, partialScope?.maxDepth ?? 2)),
      maxPages: partialScope?.mode === 'page' ? 1 : Math.min(40, Math.max(1, partialScope?.maxPages ?? 15)),
      respectRobots: partialScope?.respectRobots ?? true,
      delayMs: Math.max(200, partialScope?.delayMs ?? 350),
      generateCardsNow: partialScope?.generateCardsNow ?? true,
    };

    const job: CrawlJobState = {
      id: `crawl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      startUrl: canonicalStart,
      scope,
      status: 'running',
      processedCount: 0,
      discoveredCount: 1,
      currentUrl: canonicalStart,
      savedSourceIds: [],
      crawledPages: [],
      skipped: [],
      errors: [],
      startedAt: new Date().toISOString(),
      cancelled: false,
    };
    this.jobs.set(job.id, job);

    if (scope.mode === 'page') {
      await this.runCrawlLoop(job, validStart);
    } else {
      void this.runCrawlLoop(job, validStart);
    }

    return job;
  }

  private scoreChildLink(childUrl: string, startUrlObj: URL): number {
    try {
      const u = new URL(childUrl);
      let score = 0;
      const startPrefix = startUrlObj.pathname.replace(/\/+$/, '');
      if (startPrefix && startPrefix !== '/' && u.pathname.startsWith(startPrefix)) {
        score += 5; // Stay inside the docs/section subtree first
      }
      if (/\/(?:docs?|guides?|articles?|wiki|tutorials?|reference|learn|blog|posts?)\b/i.test(u.pathname)) {
        score += 4;
      }
      if (/\/(?:tag|tags|category|categories|author|archive|page)\b/i.test(u.pathname)) {
        score -= 2;
      }
      const segments = u.pathname.split('/').filter(Boolean).length;
      if (segments >= 1 && segments <= 5) score += 2;
      if (u.search) score -= 1;
      return score;
    } catch {
      return 0;
    }
  }

  private async runCrawlLoop(job: CrawlJobState, validStart: URL): Promise<void> {
    const startUrlObj = new URL(job.startUrl);
    let allowedDomainKey = normalizeHostnameKey(validStart.hostname);
    const queue: Array<{ url: string; depth: number }> = [{ url: job.startUrl, depth: 0 }];
    const visited = new Set<string>([job.startUrl]);

    try {
      while (queue.length > 0 && job.savedSourceIds.length < job.scope.maxPages) {
        if (job.cancelled) break;

        const next = queue.shift()!;
        job.currentUrl = next.url;

        let parsed: URL;
        try {
          parsed = await assertPublicHttpUrl(next.url);
        } catch (err) {
          job.skipped.push({
            url: next.url,
            reason: err instanceof Error ? err.message : 'Blocked URL',
          });
          job.processedCount += 1;
          continue;
        }

        if (job.scope.sameDomainOnly && normalizeHostnameKey(parsed.hostname) !== allowedDomainKey) {
          job.skipped.push({ url: next.url, reason: 'Outside allowed domain' });
          job.processedCount += 1;
          continue;
        }

        let effectiveDelay = job.scope.delayMs;
        if (job.scope.respectRobots) {
          const policy = await this.getRobotsPolicy(parsed.origin);
          if (!isAllowedByRobots(parsed.pathname, policy)) {
            job.skipped.push({ url: next.url, reason: 'Blocked by robots.txt' });
            job.processedCount += 1;
            continue;
          }
          if (policy.crawlDelayMs > effectiveDelay) {
            effectiveDelay = policy.crawlDelayMs;
          }
        }

        try {
          const { response, finalUrl } = await safePublicFetch(next.url);
          if (next.depth === 0) {
            allowedDomainKey = normalizeHostnameKey(new URL(finalUrl).hostname);
          }

          if (response.status === 401 || response.status === 403 || response.status === 429) {
            job.skipped.push({
              url: next.url,
              reason: `Access restriction / rate limit (HTTP ${response.status})`,
            });
            job.processedCount += 1;
            continue;
          }
          if (!response.ok) {
            job.errors.push({ url: next.url, message: `HTTP ${response.status}` });
            job.processedCount += 1;
            continue;
          }

          const contentType = (response.headers.get('content-type') || '').toLowerCase();
          if (
            !contentType.includes('text/html') &&
            !contentType.includes('application/xhtml+xml') &&
            !contentType.includes('text/plain')
          ) {
            job.skipped.push({ url: next.url, reason: `Unsupported content type: ${contentType}` });
            job.processedCount += 1;
            continue;
          }

          const rawBody = await response.text();
          const extracted = contentType.includes('text/plain')
            ? {
                title: new URL(finalUrl).pathname.split('/').filter(Boolean).pop() || finalUrl,
                description: rawBody.slice(0, 200),
                sections: [{ heading: 'Document Content', text: rawBody.slice(0, 24000) }],
                rawText: rawBody.slice(0, 32000),
                links: [] as string[],
              }
            : extractReadablePage(rawBody, finalUrl);

          const canonical = normalizeCanonicalUrl(finalUrl);
          visited.add(canonical);
          const nowIso = new Date().toISOString();

          let savedId = '';
          let savedNotePath = '';
          let savedCardCount = 0;

          const existing = this.db.getSourceByCanonicalUrl(canonical);
          if (existing) {
            const changed = existing.raw_text.trim() !== extracted.rawText.trim();
            this.db.upsertSource({
              ...existing,
              last_checked_at: nowIso,
              status: changed ? 'Changes found' : 'Unchanged',
              pending_diff_json: changed
                ? JSON.stringify({
                    previousSummary: `${existing.title} (${existing.raw_text.length} chars)`,
                    nextSummary: `${extracted.title} (${extracted.rawText.length} chars)`,
                    previousText: existing.raw_text.slice(0, 2000),
                    nextText: extracted.rawText.slice(0, 2000),
                    nextSections: extracted.sections,
                    detectedAt: nowIso,
                  })
                : existing.pending_diff_json,
            });
            savedId = existing.id;
            const existingCards = JSON.parse(existing.cards_json || '[]') as SourceCard[];
            savedCardCount = existingCards.length;
            const existingDoc = this.db.getVaultDocBySourceId(existing.id);
            savedNotePath = existingDoc?.relative_path ?? '';
            job.savedSourceIds.push(existing.id);
          } else {
            const sourceId = `src-web-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            const cards = job.scope.generateCardsNow
              ? buildLocalCardsFromSections(extracted.title, extracted.sections, nowIso)
              : [];

            this.db.upsertSource({
              id: sourceId,
              kind: 'web',
              url: finalUrl,
              canonical_url: canonical,
              title: extracted.title,
              author: parsed.hostname,
              created_at: nowIso,
              last_updated_at: nowIso,
              last_checked_at: nowIso,
              status: 'Unchanged',
              raw_text: extracted.rawText,
              sections_json: JSON.stringify(extracted.sections),
              comments_json: '[]',
              transcript_segments_json: '[]',
              pending_diff_json: null,
              cards_json: JSON.stringify(cards),
              etag: response.headers.get('etag'),
              last_modified: response.headers.get('last-modified'),
              last_error: null,
            });

            savedNotePath = this.writeSourceMarkdownToVault({
              sourceId,
              title: extracted.title,
              url: finalUrl,
              canonicalUrl: canonical,
              rawText: extracted.rawText,
              cards,
              discoveredLinks: extracted.links,
              depth: next.depth,
              nowIso,
            });
            savedId = sourceId;
            savedCardCount = cards.length;
            job.savedSourceIds.push(sourceId);
          }

          job.crawledPages.push({
            sourceId: savedId,
            url: finalUrl,
            title: extracted.title,
            depth: next.depth,
            notePath: savedNotePath,
            summary: extracted.description || extracted.rawText.slice(0, 180),
            cardCount: savedCardCount,
          });

          if (job.scope.mode === 'site' && next.depth < job.scope.maxDepth) {
            const scoredLinks = extracted.links
              .filter((childUrl) => !visited.has(childUrl))
              .map((childUrl) => ({
                url: childUrl,
                score: this.scoreChildLink(childUrl, startUrlObj),
              }))
              .sort((a, b) => b.score - a.score);

            for (const { url: childUrl } of scoredLinks) {
              if (visited.size >= job.scope.maxPages * 10) break;
              try {
                const childParsed = new URL(childUrl);
                if (
                  job.scope.sameDomainOnly &&
                  normalizeHostnameKey(childParsed.hostname) !== allowedDomainKey
                ) {
                  continue;
                }
                if (!visited.has(childUrl)) {
                  visited.add(childUrl);
                  queue.push({ url: childUrl, depth: next.depth + 1 });
                  job.discoveredCount += 1;
                }
              } catch {
                // ignore bad links
              }
            }
          }
        } catch (err) {
          job.errors.push({
            url: next.url,
            message: err instanceof Error ? err.message : 'Fetch error',
          });
        }

        job.processedCount += 1;
        if (queue.length > 0 && !job.cancelled && job.savedSourceIds.length < job.scope.maxPages) {
          await new Promise((r) => setTimeout(r, effectiveDelay));
        }
      }

      if (job.scope.mode === 'site' && job.crawledPages.length >= 2) {
        job.synthesisNotePath = this.writeSiteDeepDiveSummaryToVault(job);
      }

      if (!job.cancelled) {
        job.currentUrl = undefined;
        job.status = 'completed';
        job.finishedAt = new Date().toISOString();
      }
    } catch {
      if (!job.cancelled) {
        job.currentUrl = undefined;
        job.status = 'error';
        job.finishedAt = new Date().toISOString();
      }
    }
  }

  private resolveUniqueWebNotePath(title: string, sourceId: string): string {
    const baseSlug = slugifyFileName(title);
    const primary = `Sources/Web/${baseSlug}.md`;
    const existing = this.db.getVaultDocByRelativePath(primary);
    if (!existing || existing.source_id === sourceId) {
      return primary;
    }
    const suffix = sourceId.slice(-4);
    return `Sources/Web/${baseSlug}-${suffix}.md`;
  }

  writeSourceMarkdownToVault(params: {
    sourceId: string;
    title: string;
    url: string;
    canonicalUrl?: string;
    rawText: string;
    cards: SourceCard[];
    discoveredLinks?: string[];
    depth?: number;
    nowIso: string;
  }): string {
    const cardsBlock =
      params.cards.length > 0
        ? params.cards
            .map(
              (c) =>
                `### ${c.title}\nSection: ${c.sectionHeading}\n\n> ${c.passage}${
                  c.annotations ? `\n\nAnnotation: ${c.annotations}` : ''
                }`
            )
            .join('\n\n')
        : 'No note cards generated yet — open Sources & Web to generate cards.';

    const subpageLinksBlock =
      params.discoveredLinks && params.discoveredLinks.length > 0
        ? `\n\n## Linked Pages Discovered (${Math.min(params.discoveredLinks.length, 20)})\n\n${params.discoveredLinks
            .slice(0, 20)
            .map((l) => `- ${l}`)
            .join('\n')}`
        : '';

    const depthLabel = typeof params.depth === 'number' ? `\nCrawl Depth: ${params.depth}` : '';
    const body = `# ${params.title}\n\nSource URL: ${params.url}${depthLabel}\n\n## Note Cards\n\n${cardsBlock}\n\n## Extracted Content\n\n${params.rawText.slice(0, 22000)}${subpageLinksBlock}`;
    const relativePath = this.resolveUniqueWebNotePath(params.title, params.sourceId);

    this.vault.saveNoteWithConflictCheck({
      relativePath,
      title: params.title,
      domainId: 'learning',
      tags: ['web-source', 'research'],
      summary: `Saved web source (${params.cards.length} cards) from ${params.url}`,
      sourceId: params.sourceId,
      body,
    });
    return relativePath;
  }

  writeSiteDeepDiveSummaryToVault(job: CrawlJobState): string {
    const parsedRoot = new URL(job.startUrl);
    const hostSlug = slugifyFileName(parsedRoot.hostname.replace(/^www\./, ''));
    const relativePath = `Sources/Web/${hostSlug}-deep-dive-notes.md`;

    const pageIndexLines = job.crawledPages
      .map(
        (p, i) =>
          `${i + 1}. **[[${p.title}]]** (depth ${p.depth} · ${p.cardCount} cards) — ${p.url}\n   - Vault note: \`${p.notePath}\`\n   - Summary: ${p.summary.replace(/\s+/g, ' ').slice(0, 220)}`
      )
      .join('\n');

    const body = [
      `# Deep Research Notes: ${parsedRoot.hostname}`,
      '',
      `Root URL: ${job.startUrl}`,
      `Pages Crawled: ${job.crawledPages.length} (Max Depth ${job.scope.maxDepth})`,
      `Completed: ${new Date().toISOString()}`,
      '',
      '## Crawled Pages & Extracted Notes',
      '',
      pageIndexLines,
    ].join('\n');

    this.vault.saveNoteWithConflictCheck({
      relativePath,
      title: `Deep Research Notes — ${parsedRoot.hostname}`,
      domainId: 'learning',
      tags: ['web-source', 'deep-dive', 'research'],
      summary: `Deep crawl across ${job.crawledPages.length} pages starting at ${job.startUrl}`,
      body,
    });
    return relativePath;
  }

  generateCardsLater(sourceId: string): SourceCard[] {
    const src = this.db.getSourceById(sourceId);
    if (!src) throw new Error('Source not found.');
    const sections = JSON.parse(src.sections_json || '[]') as Array<{ heading: string; text: string }>;
    const existing = JSON.parse(src.cards_json || '[]') as SourceCard[];
    if (existing.length > 0) return existing;

    const nowIso = new Date().toISOString();
    const cards = buildLocalCardsFromSections(src.title, sections, nowIso);
    this.db.upsertSource({
      ...src,
      cards_json: JSON.stringify(cards),
      last_updated_at: nowIso,
    });
    return cards;
  }

  async checkSourceForUpdates(sourceId: string): Promise<SourceRecordRow> {
    const src = this.db.getSourceById(sourceId);
    if (!src) throw new Error('Source not found.');
    const nowIso = new Date().toISOString();

    if (src.url.endsWith('.invalid') || src.url.includes('.invalid/')) {
      // Sample source stays deterministic offline unless user applies its pending diff
      this.db.upsertSource({ ...src, last_checked_at: nowIso });
      return this.db.getSourceById(sourceId)!;
    }

    try {
      const { response, finalUrl } = await safePublicFetch(src.url);
      if (!response.ok) {
        this.db.upsertSource({
          ...src,
          last_checked_at: nowIso,
          status: 'Unavailable',
          last_error: `HTTP ${response.status} during check`,
        });
        return this.db.getSourceById(sourceId)!;
      }

      const html = await response.text();
      const extracted = extractReadablePage(html, finalUrl);
      const changed = extracted.rawText.trim() !== src.raw_text.trim();

      this.db.upsertSource({
        ...src,
        last_checked_at: nowIso,
        status: changed ? 'Changes found' : 'Unchanged',
        last_error: null,
        pending_diff_json: changed
          ? JSON.stringify({
              previousSummary: `${src.title} (${src.raw_text.length} chars)`,
              nextSummary: `${extracted.title} (${extracted.rawText.length} chars)`,
              previousText: src.raw_text.slice(0, 2500),
              nextText: extracted.rawText.slice(0, 2500),
              nextSections: extracted.sections,
              detectedAt: nowIso,
            })
          : null,
      });
      return this.db.getSourceById(sourceId)!;
    } catch (err) {
      this.db.upsertSource({
        ...src,
        last_checked_at: nowIso,
        status: 'Unavailable',
        last_error: err instanceof Error ? err.message : 'Unable to reach source',
      });
      return this.db.getSourceById(sourceId)!;
    }
  }

  resolveSourceDiff(sourceId: string, decision: 'accept' | 'dismiss'): SourceRecordRow {
    const src = this.db.getSourceById(sourceId);
    if (!src) throw new Error('Source not found.');
    const nowIso = new Date().toISOString();

    if (decision === 'dismiss') {
      this.db.upsertSource({
        ...src,
        status: 'Unchanged',
        pending_diff_json: null,
        last_checked_at: nowIso,
      });
      return this.db.getSourceById(sourceId)!;
    }

    const diff = src.pending_diff_json
      ? (JSON.parse(src.pending_diff_json) as {
          nextText?: string;
          nextSections?: Array<{ heading: string; text: string }>;
        })
      : null;
    const existingCards = JSON.parse(src.cards_json || '[]') as SourceCard[];
    // Preserve user annotations across refresh!
    const refreshedCards = existingCards.map((card, idx) => ({
      ...card,
      lastUpdatedAt: nowIso,
      passage:
        idx === 0 && diff?.nextText
          ? diff.nextText.slice(0, 320)
          : card.passage,
    }));

    this.db.upsertSource({
      ...src,
      raw_text: diff?.nextText || src.raw_text,
      sections_json: diff?.nextSections ? JSON.stringify(diff.nextSections) : src.sections_json,
      cards_json: JSON.stringify(refreshedCards),
      pending_diff_json: null,
      status: 'Unchanged',
      last_updated_at: nowIso,
      last_checked_at: nowIso,
    });
    return this.db.getSourceById(sourceId)!;
  }

  updateCardAnnotation(sourceId: string, cardId: string, annotations: string): SourceRecordRow {
    const src = this.db.getSourceById(sourceId);
    if (!src) throw new Error('Source not found.');
    const cards = JSON.parse(src.cards_json || '[]') as SourceCard[];
    const updated = cards.map((c) => (c.id === cardId ? { ...c, annotations } : c));
    this.db.upsertSource({
      ...src,
      cards_json: JSON.stringify(updated),
    });
    return this.db.getSourceById(sourceId)!;
  }
}
