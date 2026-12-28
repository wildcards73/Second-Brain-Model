export function browserResults(entries: {href:string; title:string}[], limit:number) {
  const seen = new Set<string>();
  const results: {url:string; title:string; snippet:string}[] = [];
  for (const entry of entries) {
    if (results.length >= limit) break;
    try {
      const raw = entry.href.trim();
      if (!/^(https?:)?\/\//i.test(raw) || raw.length > 4096) continue;
      let url = new URL(raw, 'https://duckduckgo.com/');
      if (/(^|\.)duckduckgo\.com$/.test(url.hostname) && /^\/l\/?$/.test(url.pathname))
        url = new URL(url.searchParams.get('uddg') || '');
      const host = url.hostname.replace(/\.$/, '');
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
          !host.includes('.') || /^[\d.]+$/.test(host) || /(^|\.)(duckduckgo\.com|localhost|local|internal|home|lan|arpa)$/.test(host)) continue;
      url.hash = '';
      if (seen.has(url.href)) continue;
      seen.add(url.href);
      const title = entry.title.replace(/\s+/g,' ').trim().slice(0,200);
      results.push({url:url.href, title:title || host, snippet:'From browser · Check the destination before importing.'});
    } catch { /* Ignore non-URL clipboard entries. */ }
  }
  return results;
}

// Template contents stay inert. Never insert clipboard markup into the live page.
export function pastedLinks(html:string, plain:string, limit:number) {
  if (html && html.length <= 1000000) {
    const template = document.createElement('template');
    template.innerHTML = html;
    const links = Array.from(template.content.querySelectorAll('a[href]'));
    const titles = links.filter(a=>a.matches('[data-testid="result-title-a"],.result__a,.result-link') || a.closest('h2,h3'));
    const results = browserResults((titles.length ? titles : links).map(a=>({
      href:a.getAttribute('href') || '', title:a.textContent || '',
    })),limit);
    if (results.length) return results;
  }
  return browserResults(plain.slice(0,64000).split(/\r?\n/).map(href=>({href,title:''})),limit);
}
