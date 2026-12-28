import { load } from 'cheerio';
import type { Express } from 'express';
import { safePublicFetch } from './crawler.ts';

const endpoint = 'https://html.duckduckgo.com/html/';
const maxBytes = 1024 * 1024;

class SearchFailure extends Error {}

export function searchFailureMessage(error: unknown): string {
  if (error instanceof SearchFailure) return error.message;
  const code = (error as NodeJS.ErrnoException)?.code || '';
  const message = error instanceof Error ? error.message : '';
  if (['EAI_AGAIN','ENOTFOUND'].includes(code) || message.startsWith('Unable to resolve public host'))
    return 'DNS could not resolve html.duckduckgo.com. Check DNS or network filtering.';
  if (/^Blocked (URL|connection)/.test(message))
    return 'The public URL guard blocked a private or unresolved DuckDuckGo address. Check local DNS filtering.';
  if (message === 'Too many HTTP redirects.')
    return 'DuckDuckGo redirected the search. Use the browser link to continue.';
  if (/CERT|TLS|SSL|ISSUER/.test(code))
    return 'Could not verify the secure connection to DuckDuckGo. Check the system clock and network certificates.';
  if (['ABORT_ERR','ETIMEDOUT'].includes(code) || (error instanceof Error && ['AbortError','TimeoutError'].includes(error.name)))
    return 'The DuckDuckGo search timed out. Try again later.';
  if (['ECONNRESET','ECONNREFUSED','ENETUNREACH','EHOSTUNREACH'].includes(code))
    return 'Could not connect to DuckDuckGo (' + code + '). Check network or proxy settings.';
  return 'The server could not complete the DuckDuckGo search. Try the browser link below.';
}

function destination(href: string) {
  try {
    let url = new URL(href, endpoint);
    if (['duckduckgo.com','www.duckduckgo.com','html.duckduckgo.com'].includes(url.hostname)
      && /^\/l\/?$/.test(url.pathname)) {
      url = new URL(url.searchParams.get('uddg') || '');
    }
    // Don't resolve result hosts here. Only the selected import should perform DNS lookups.
    const host = url.hostname.replace(/\.$/, '');
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
        !host.includes('.') || /^[\d.]+$/.test(host) || /(^|\.)(duckduckgo\.com|localhost|local|internal|home|lan|arpa)$/.test(host)) return;
    url.hash = '';
    return url.href;
  } catch { return; }
}

export function parseSearchResults(html: string, limit: number) {
  const $ = load(html);
  if ($('#challenge-form,.anomaly-modal,form[action*="anomaly.js"]').length) throw new SearchFailure('DuckDuckGo requested human verification. Open the search in your browser.');
  const results: {title: string; url: string; snippet: string}[] = [];
  const seen = new Set<string>();
  $('a.result__a, a.result-link').each((_, node) => {
    if (results.length >= limit) return false;
    const link = $(node);
    if (link.closest('.result--ad,.result--sponsored,.result-sponsored').length) return;
    const row = link.closest('.result');
    const url = destination(link.attr('href') || '');
    const title = link.text().replace(/\s+/g, ' ').trim().slice(0, 250);
    if (!url || !title || seen.has(url)) return;
    seen.add(url);
    const summary = row.length ? row.find('.result__snippet') : link.closest('tr').next().find('.result-snippet');
    const snippet = summary.first().text().replace(/\s+/g, ' ').trim().slice(0, 550);
    results.push({title, url, snippet});
  });
  if (!results.length && !$('.no-results,.result--no-result').length) throw new SearchFailure('DuckDuckGo returned a page without recognizable search results. Try the browser link below.');
  return results;
}

export async function searchWeb(query: string, limit: number, request = safePublicFetch) {
  const target = new URL(endpoint);
  target.searchParams.set('q', query);
  const {response} = await request(target.href, {timeoutMs: 12000, maxRedirects: 0});
  const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (![200, 202].includes(response.status) || !response.body || !['text/html','application/xhtml+xml'].includes(mime || '')) {
    await response.body?.cancel();
    if (response.status === 429) throw new SearchFailure('DuckDuckGo rate limited the search (HTTP 429). Wait before trying again.');
    if (response.status === 202 || response.status === 403)
      throw new SearchFailure('DuckDuckGo did not provide results (HTTP ' + response.status + '). Open the browser link to check for a verification prompt.');
    if (response.status !== 200) throw new SearchFailure('DuckDuckGo returned HTTP ' + response.status + '. Try the browser link below.');
    throw new SearchFailure('DuckDuckGo returned an empty or unsupported document. Try the browser link below.');
  }
  const html = await readLimited(response.body);
  if (response.status === 202) {
    if (/challenge-form|anomaly-modal|anomaly\.js/i.test(html))
      throw new SearchFailure('DuckDuckGo requested human verification (HTTP 202). Use the browser link below.');
    try {
      const results = parseSearchResults(html, limit);
      if (results.length) return results;
    } catch { /* An accepted request can still have no usable results. */ }
    throw new SearchFailure('DuckDuckGo accepted the request without usable results (HTTP 202). Use the browser link below.');
  }
  return parseSearchResults(html, limit);
}

async function readLimited(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new SearchFailure('Response too large for search. Use the browser link below.');
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  return Buffer.concat(chunks).toString('utf8');
}

// A single fixed loopback destination, separate from the public page crawler.
// Never accept an endpoint from a browser, follow redirects or forward session headers.
export async function searchSearx(query: string, limit: number, request = fetch) {
  const target = new URL('http://127.0.0.1:8888/search');
  target.searchParams.set('q', query);
  target.searchParams.set('format', 'json');
  const response = await request(target.href, {
    redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(15000),
    headers: {Accept: 'application/json'},
  });
  if (!response.ok || !response.body || !/^application\/json\b/i.test(response.headers.get('content-type') || '')) {
    await response.body?.cancel();
    if (response.status === 403) throw new SearchFailure('SearXNG refused the request. Check that JSON is enabled in settings.yml.');
    throw new SearchFailure('Expected JSON from SearXNG on port 8888 (HTTP ' + response.status + '). Check the container.');
  }
  const raw = await readLimited(response.body);
  let data;
  try { data = JSON.parse(raw); } catch { throw new SearchFailure('SearXNG returned invalid JSON. Check the container.'); }
  if (!Array.isArray(data?.results)) throw new SearchFailure('SearXNG did not return a results list.');
  const seen = new Set<string>();
  const results = [];
  const clean = (value: unknown, size: number) => typeof value === 'string' ? value.replace(/\s+/g,' ').trim().slice(0,size) : '';
  for (const item of data.results) {
    if (results.length >= limit) break;
    if (typeof item?.url !== 'string' || item.url.length > 4096 || !/^https?:\/\//i.test(item.url)) continue;
    const url = destination(item.url);
    const title = clean(item.title, 250);
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    results.push({url, title, snippet: clean(item.content, 550), engine: clean(item.engine, 80)});
  }
  if (!results.length && data.unresponsive_engines?.length)
    throw new SearchFailure('SearXNG is running but returned no usable results and reported engine failures. Check your internet connection or try later.');
  return results;
}

export function installWebSearch(app: Express, strictLocal: () => boolean, search = searchSearx) {
  let busy = false;
  let nextSearch = 0;
  app.post('/api/sources/web/search', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (strictLocal()) return res.status(403).json({error: 'Web search is disabled in strict local-only mode.'});
    const provider = req.body?.provider ?? 'searxng';
    if (provider !== 'searxng' && provider !== 'duckduckgo')
      return res.status(400).json({error: 'Unsupported search provider.'});
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    const limit = req.body?.limit ?? 5;
    if (!query || query.length > 300 || /[\x00-\x1f]/.test(query) || ![3,5,10].includes(limit)) {
      return res.status(400).json({error: 'Enter a single-line search up to 300 characters and choose 3, 5 or 10 results.'});
    }
    if (busy || Date.now() < nextSearch) return res.status(429).json({error: 'Wait a moment before searching again.'});
    busy = true;
    nextSearch = Date.now() + 2000;
    try {
      const results = provider === 'searxng' ? await search(query, limit) : await searchWeb(query, limit);
      res.json({provider, results});
    } catch (error) {
      const message = provider === 'duckduckgo' || error instanceof SearchFailure
        ? searchFailureMessage(error)
        : error instanceof Error && error.name === 'TimeoutError'
          ? 'SearXNG took longer than 15 seconds. Try again later.'
          : 'Could not reach SearXNG on 127.0.0.1:8888. Start Docker Desktop and the secondbrain-search container.';
      res.status(502).json({error: message});
    } finally { busy = false; }
  });
}
