export interface ShiftStripResult {
  nextContent: string;
  removed: boolean;
}

export function stripExcerptFromText(
  sourceContent: string,
  excerpt: string
): ShiftStripResult {
  const cleanSource = sourceContent.replace(/\r\n/g, '\n');
  const trimmedExcerpt = excerpt.replace(/\r\n/g, '\n').trim();
  if (!cleanSource.trim() || !trimmedExcerpt) {
    return { nextContent: sourceContent, removed: false };
  }

  // 1. Exact block match
  const exactIndex = cleanSource.indexOf(trimmedExcerpt);
  if (exactIndex !== -1) {
    const before = cleanSource.slice(0, exactIndex);
    const after = cleanSource.slice(exactIndex + trimmedExcerpt.length);
    const joined = `${before}\n${after}`.replace(/\n{3,}/g, '\n\n').trim();
    return { nextContent: joined, removed: true };
  }

  // 2. Line-by-line match (handles minor indentation/spacing differences)
  const excerptLines = trimmedExcerpt
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (excerptLines.length === 0) {
    return { nextContent: sourceContent, removed: false };
  }

  const remainingToRemove = [...excerptLines];
  const sourceLines = cleanSource.split('\n');
  const keptLines: string[] = [];
  let removedCount = 0;

  for (const line of sourceLines) {
    const trimmedLine = line.trim();
    const matchIdx = trimmedLine
      ? remainingToRemove.findIndex((target) => target === trimmedLine)
      : -1;
    if (matchIdx !== -1) {
      remainingToRemove.splice(matchIdx, 1);
      removedCount += 1;
    } else {
      keptLines.push(line);
    }
  }

  if (removedCount > 0) {
    return {
      nextContent: keptLines.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
      removed: true,
    };
  }

  return { nextContent: sourceContent, removed: false };
}

export function appendShiftedExcerptToText(
  targetContent: string,
  excerpt: string,
  sourceNodeTitle: string
): string {
  const cleanTarget = targetContent.replace(/\r\n/g, '\n').trim();
  const cleanExcerpt = excerpt.replace(/\r\n/g, '\n').trim();
  if (!cleanExcerpt) return targetContent;

  const section = `### Shifted from ${sourceNodeTitle}\n${cleanExcerpt}`;
  if (!cleanTarget) return cleanExcerpt;
  return `${cleanTarget}\n\n${section}`;
}
