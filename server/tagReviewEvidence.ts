/** Select a bounded, diverse sample while retaining section headings. */
export function selectTagReviewEvidence(content: string, limit = 6000): { text: string; truncated: boolean } {
  const normalized = content.replace(/\r\n/g, '\n').trim();
  if (normalized.length <= limit) return { text: normalized, truncated: false };
  // Saved web articles contain short cards followed by fuller extracted content.
  const extracted = normalized.match(/^## Extracted Content\s*$/m);
  const source = extracted?.index !== undefined ? normalized.slice(extracted.index) : normalized;
  const sections = source.split(/(?=^#{1,4}\s)/m).map((s) => s.trim()).filter(Boolean);
  if (sections.length < 2) {
    const chunkSize = Math.floor(limit / 3);
    return { text: [source.slice(0, chunkSize), source.slice(Math.floor(source.length / 2), Math.floor(source.length / 2) + chunkSize), source.slice(-chunkSize)].join('\n\n…\n\n').slice(0, limit), truncated: true };
  }
  const maxSections = Math.max(1, Math.floor(limit / 200));
  const selected = sections.length > maxSections
    ? Array.from({ length: maxSections }, (_, i) => sections[Math.floor(i * (sections.length - 1) / Math.max(1, maxSections - 1))])
    : sections;
  const budget = Math.max(1, Math.floor((limit - (selected.length - 1) * 2) / selected.length));
  const samples = selected.map((section) => section.slice(0, budget));
  return { text: samples.join('\n\n').slice(0, limit), truncated: true };
}
