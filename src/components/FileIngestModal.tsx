import React, { useState } from 'react';
import {
  X,
  Upload,
  Sparkles,
  Loader2,
  FileText,
  CheckCircle2,
  Trash2,
  FolderInput,
  Plus,
  Archive,
  RefreshCw,
} from 'lucide-react';
import {
  BrainNode,
  LifeDomain,
  ResolvedCopyFormat,
  StoredCopyMeta,
  TargetCopyFormat,
} from '../types/brain';
import type { SelectedBackendTarget } from '../utils/aiProviderSync';
import {
  FileEncodingKind,
  readBrowserFilePayload,
} from '../utils/universalFileReader';
import {
  getConvertedMimeType,
  saveStoredFileCopy,
} from '../utils/fileStorage';
import { flattenDomainTree } from '../utils/domainHierarchy';

export interface StagedIngestFile {
  id: string;
  fileName: string;
  mimeType: string;
  formatLabel: string;
  size: number;
  encoding: FileEncodingKind;
  data: string;
  content: string;
  title: string;
  domainId: string;
  summary: string;
  tags: string[];
  connectToIds: string[];
  targetFormat: TargetCopyFormat;
  convertedFormat: ResolvedCopyFormat;
  convertedFileName: string;
  rationale?: string;
  sorted: boolean;
  rawFile?: File;
}

export interface IngestCommitItem {
  title: string;
  domainId: string;
  summary: string;
  content: string;
  tags: string[];
  connectToIds: string[];
  ingestionMode: 'ingest';
  storedCopy: StoredCopyMeta;
}

interface FileIngestModalProps {
  domains: LifeDomain[];
  nodes: BrainNode[];
  activeBackendTarget?: SelectedBackendTarget;
  onClose: () => void;
  onSwitchToConnectFolder?: () => void;
  onCommitNodes: (items: IngestCommitItem[]) => void;
}

const FORMAT_EXT: Record<ResolvedCopyFormat, string> = {
  markdown: 'md',
  json: 'json',
  text: 'txt',
  csv: 'csv',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function inferDefaultResolvedFormat(
  fileName: string,
  target: TargetCopyFormat
): ResolvedCopyFormat {
  if (target !== 'auto') return target;
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.json') || lower.endsWith('.jsonl')) return 'json';
  if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.xlsx')) return 'csv';
  if (lower.endsWith('.log') || lower.endsWith('.txt')) return 'text';
  return 'markdown';
}

function buildLocalConvertedContent(file: StagedIngestFile): string {
  const fmt = file.convertedFormat;
  const baseBody =
    file.encoding === 'text'
      ? file.content
      : `[Binary / Media File Copy Preserved]\nOriginal File: ${file.fileName}\nFormat: ${file.formatLabel} (${file.mimeType})\nSize: ${formatBytes(file.size)}\n\nNote: Run "Convert & Auto-Sort with AI" to transcribe, OCR, or convert embedded contents into structured ${fmt.toUpperCase()}.`;

  if (fmt === 'json' && file.encoding === 'text') {
    try {
      return JSON.stringify(JSON.parse(file.content), null, 2);
    } catch {
      return JSON.stringify(
        {
          title: file.title,
          originalFileName: file.fileName,
          mimeType: file.mimeType,
          summary: file.summary,
          content: file.content,
        },
        null,
        2
      );
    }
  }
  return baseBody;
}

export const FileIngestModal: React.FC<FileIngestModalProps> = ({
  domains,
  nodes,
  activeBackendTarget,
  onClose,
  onSwitchToConnectFolder,
  onCommitNodes,
}) => {
  const [stagedFiles, setStagedFiles] = useState<StagedIngestFile[]>([]);
  const [defaultTargetFormat, setDefaultTargetFormat] =
    useState<TargetCopyFormat>('auto');
  const [isDragging, setIsDragging] = useState(false);
  const [isSorting, setIsSorting] = useState(false);
  const [sortProgress, setSortProgress] = useState('');
  const [isCommitting, setIsCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteName, setPasteName] = useState('');
  const [pasteContent, setPasteContent] = useState('');

  const defaultDomainId =
    domains.find((d) => d.id === 'learning')?.id ?? domains[0]?.id ?? 'learning';

  const readFilesIntoStage = async (fileList: FileList | File[]) => {
    setError(null);
    const filesArray = Array.from(fileList).slice(0, 16);
    const loaded: StagedIngestFile[] = [];

    for (const file of filesArray) {
      try {
        const payload = await readBrowserFilePayload(file);
        const cleanTitle = file.name.replace(/\.[^.]+$/, '');
        const resolvedFmt = inferDefaultResolvedFormat(
          file.name,
          defaultTargetFormat
        );
        const convertedFileName = `${cleanTitle || 'ingested'}.${FORMAT_EXT[resolvedFmt]}`;

        loaded.push({
          id: `ingest-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          fileName: payload.fileName,
          mimeType: payload.mimeType,
          formatLabel: payload.formatLabel,
          size: payload.size,
          encoding: payload.encoding,
          data: payload.data,
          content:
            payload.encoding === 'text'
              ? payload.data.slice(0, 12000)
              : `Original file: ${payload.fileName} (${payload.formatLabel}, ${formatBytes(payload.size)})`,
          title: cleanTitle || 'Untitled File',
          domainId: defaultDomainId,
          summary:
            payload.encoding === 'text'
              ? `Ingested ${payload.formatLabel} (${formatBytes(payload.size)})`
              : `Staged ${payload.formatLabel} (${formatBytes(payload.size)}) — click Convert & Auto-Sort to extract & convert copy`,
          tags: ['ingested', payload.formatLabel.replace(/^\./, '').toLowerCase()],
          connectToIds: [],
          targetFormat: defaultTargetFormat,
          convertedFormat: resolvedFmt,
          convertedFileName,
          sorted: false,
          rawFile: file,
        });
      } catch (err: unknown) {
        setError(
          err instanceof Error
            ? `Failed to read ${file.name}: ${err.message}`
            : `Could not read ${file.name}.`
        );
      }
    }

    if (loaded.length > 0) {
      setStagedFiles((prev) => [...prev, ...loaded]);
    }
  };

  const handleAutoSort = async () => {
    if (stagedFiles.length === 0) return;
    if (activeBackendTarget && !activeBackendTarget.canExecuteViaBackend) {
      setError(activeBackendTarget.reasonIfUnsupported || 'Selected assistant is web-only.');
      return;
    }

    setIsSorting(true);
    setError(null);
    setSortProgress('');

    // Build payload-aware chunks so binary/multimodal files stay well within request limits
    const batches: StagedIngestFile[][] = [];
    let currentBatch: StagedIngestFile[] = [];
    let currentBytes = 0;

    for (const f of stagedFiles) {
      const weight = f.data.length;
      if (
        currentBatch.length > 0 &&
        (currentBatch.length >= 4 || currentBytes + weight > 6 * 1024 * 1024)
      ) {
        batches.push(currentBatch);
        currentBatch = [];
        currentBytes = 0;
      }
      currentBatch.push(f);
      currentBytes += weight;
    }
    if (currentBatch.length > 0) batches.push(currentBatch);

    try {
      for (let bIdx = 0; bIdx < batches.length; bIdx++) {
        const chunk = batches[bIdx];
        setSortProgress(
          batches.length > 1
            ? `Reading & Converting batch ${bIdx + 1}/${batches.length}...`
            : `Reading & Converting ${chunk.length} ${chunk.length === 1 ? 'file' : 'files'}...`
        );

        const response = await fetch('/api/brain/ingest-files', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            providerId: activeBackendTarget?.providerId,
            modelId: activeBackendTarget?.modelId,
            customBaseUrl: activeBackendTarget?.customBaseUrl,
            defaultTargetFormat,
            files: chunk.map((f) => ({
              id: f.id,
              fileName: f.fileName,
              mimeType: f.mimeType,
              size: f.size,
              encoding: f.encoding,
              data: f.data,
              targetFormat: f.targetFormat,
            })),
            domains: domains.map((d) => ({
              id: d.id,
              name: d.name,
              description: d.description,
            })),
            existingNodes: nodes
              .filter((n) => n.kind !== 'core')
              .map((n) => ({
                id: n.id,
                title: n.title,
                domainId: n.domainId,
                summary: n.summary,
              })),
          }),
        });

        const data = await response.json();
        if (!response.ok) {
          setError(data.error || `Auto-sort & conversion failed (${response.status}).`);
          return;
        }

        const sortedMap = new Map<
          string,
          {
            fileId: string;
            title: string;
            domainId: string;
            summary: string;
            tags: string[];
            connectToIds: string[];
            rationale: string;
            convertedFormat: ResolvedCopyFormat;
            convertedFileName: string;
            convertedContent: string;
          }
        >();
        for (const item of data.sortedFiles ?? []) {
          sortedMap.set(item.fileId, item);
        }

        setStagedFiles((prev) =>
          prev.map((f) => {
            const match = sortedMap.get(f.id);
            if (!match) return f;
            return {
              ...f,
              title: match.title || f.title,
              domainId: match.domainId || f.domainId,
              summary: match.summary || f.summary,
              content: match.convertedContent || f.content,
              tags: match.tags?.length ? match.tags : f.tags,
              connectToIds: match.connectToIds ?? [],
              rationale: match.rationale,
              convertedFormat: match.convertedFormat || f.convertedFormat,
              convertedFileName: match.convertedFileName || f.convertedFileName,
              sorted: true,
            };
          })
        );
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Unable to read and convert files.'
      );
    } finally {
      setIsSorting(false);
      setSortProgress('');
    }
  };

  const handleAddPastedSnippet = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pasteContent.trim()) return;
    const cleanName = pasteName.trim() || `Note-${stagedFiles.length + 1}.md`;
    const resolvedFmt = inferDefaultResolvedFormat(cleanName, defaultTargetFormat);
    const cleanTitle = cleanName.replace(/\.[^.]+$/, '');
    const snippetText = pasteContent.trim();

    setStagedFiles((prev) => [
      ...prev,
      {
        id: `ingest-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        fileName: cleanName,
        mimeType: 'text/markdown',
        formatLabel: '.MD',
        size: snippetText.length,
        encoding: 'text',
        data: snippetText,
        content: snippetText.slice(0, 12000),
        title: cleanTitle,
        domainId: defaultDomainId,
        summary: snippetText.slice(0, 140),
        tags: ['ingested'],
        connectToIds: [],
        targetFormat: defaultTargetFormat,
        convertedFormat: resolvedFmt,
        convertedFileName: `${cleanTitle}.${FORMAT_EXT[resolvedFmt]}`,
        sorted: false,
      },
    ]);
    setPasteName('');
    setPasteContent('');
    setShowPasteBox(false);
  };

  const handleCommitAll = async () => {
    if (stagedFiles.length === 0 || isCommitting) return;
    setIsCommitting(true);
    setError(null);

    try {
      const committedItems: IngestCommitItem[] = [];
      const createdAt = new Date().toLocaleString();

      for (const f of stagedFiles) {
        const copyId = `copy-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const finalConvertedContent = f.sorted
          ? f.content
          : buildLocalConvertedContent(f);
        const resolvedFmt = f.convertedFormat;
        const convertedMimeType = getConvertedMimeType(resolvedFmt);
        const convertedFileName =
          f.convertedFileName ||
          `${f.fileName.replace(/\.[^.]+$/, '')}.${FORMAT_EXT[resolvedFmt]}`;

        await saveStoredFileCopy({
          copyId,
          originalFileName: f.fileName,
          originalMimeType: f.mimeType,
          originalBlob: f.rawFile,
          convertedFormat: resolvedFmt,
          convertedFileName,
          convertedContent: finalConvertedContent,
          convertedMimeType,
          createdAt,
        });

        committedItems.push({
          title: f.title.trim() || f.fileName,
          domainId: f.domainId,
          summary: f.summary.trim() || `Ingested copy from ${f.fileName}`,
          content: finalConvertedContent,
          tags: Array.from(
            new Set([
              ...f.tags,
              `copy:${resolvedFmt}`,
            ])
          ),
          connectToIds: f.connectToIds,
          ingestionMode: 'ingest',
          storedCopy: {
            copyId,
            originalFileName: f.fileName,
            originalMimeType: f.mimeType,
            originalSizeBytes: f.size,
            convertedFormat: resolvedFmt,
            convertedFileName,
            createdAt,
            hasOriginalBinary: Boolean(f.rawFile),
          },
        });
      }

      onCommitNodes(committedItems);
      onClose();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Failed to store ingested file copies.'
      );
    } finally {
      setIsCommitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2.5">
        <div className="flex items-center gap-2">
          <FolderInput className="w-4 h-4 text-cyan-300" />
          <h3 className="text-base font-semibold text-white">
            Universal File Ingest &amp; Copy Converter
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-slate-400 hover:text-white cursor-pointer"
          aria-label="Close file ingestion modal"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <p className="text-xs text-slate-300 leading-relaxed">
        Drop <strong className="text-white">any type of file</strong> (PDF, Word/Excel/PowerPoint, images, audio, video, code, archives, text, or binary). Second Brain OS reads the file, <strong className="text-cyan-200">converts it to your chosen copy format</strong>, and keeps both the converted copy and original file stored locally.
      </p>

      {/* Default Target Copy Format Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-cyan-500/25 bg-[#051022]/90 px-3 py-2">
        <div className="flex items-center gap-2 text-xs text-cyan-200">
          <Archive className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
          <span>Convert &amp; Keep Copy Format:</span>
        </div>
        <select
          value={defaultTargetFormat}
          onChange={(e) => {
            const nextFmt = e.target.value as TargetCopyFormat;
            setDefaultTargetFormat(nextFmt);
            setStagedFiles((prev) =>
              prev.map((item) => {
                const resolved = inferDefaultResolvedFormat(item.fileName, nextFmt);
                return {
                  ...item,
                  targetFormat: nextFmt,
                  convertedFormat: resolved,
                  convertedFileName: `${item.fileName.replace(/\.[^.]+$/, '')}.${FORMAT_EXT[resolved]}`,
                };
              })
            );
          }}
          className="rounded border border-cyan-500/35 bg-[#040d1d] px-2.5 py-1 text-xs text-white focus:outline-none focus:border-cyan-300"
        >
          <option value="auto">Auto (Best Knowledge Format)</option>
          <option value="markdown">Markdown (.md)</option>
          <option value="json">Structured JSON (.json)</option>
          <option value="text">Plain Text (.txt)</option>
          <option value="csv">CSV Table (.csv)</option>
        </select>
      </div>

      {/* Drag & Drop + Universal Picker Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (e.dataTransfer.files?.length) {
            void readFilesIntoStage(e.dataTransfer.files);
          }
        }}
        className={`rounded-xl border border-dashed p-5 transition-colors flex flex-col items-center justify-center gap-2 text-center ${
          isDragging
            ? 'border-cyan-300 bg-cyan-500/15'
            : 'border-cyan-400/45 bg-[#051022] hover:bg-cyan-500/5'
        }`}
      >
        <Upload className="w-6 h-6 text-cyan-300" />
        <div className="text-xs font-medium text-cyan-100">
          Drag &amp; drop any file type here, or browse from disk
        </div>
        <div className="text-[11px] text-slate-400">
          Supports PDF, DOCX, XLSX, PPTX, images, audio, video, code, ZIP, markdown, CSV &amp; binary files
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
          <label className="px-3 py-1.5 rounded-lg border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-xs font-medium text-cyan-100 cursor-pointer">
            <span>Select Any Files</span>
            <input
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void readFilesIntoStage(e.target.files);
                  e.target.value = '';
                }
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => setShowPasteBox((v) => !v)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-cyan-500/30 bg-[#071832] hover:border-cyan-400 text-xs text-slate-200 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Paste Snippet</span>
          </button>
          {onSwitchToConnectFolder && (
            <button
              type="button"
              onClick={onSwitchToConnectFolder}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-cyan-500/30 bg-[#071832] hover:border-cyan-400 text-xs text-cyan-200 cursor-pointer"
            >
              <FolderInput className="w-3.5 h-3.5" />
              <span>Connect Folder (Summary &amp; Link)</span>
            </button>
          )}
        </div>
      </div>

      {/* Optional Paste Snippet Drawer */}
      {showPasteBox && (
        <form
          onSubmit={handleAddPastedSnippet}
          className="rounded-lg border border-cyan-500/30 bg-[#051022] p-3 space-y-2"
        >
          <input
            type="text"
            value={pasteName}
            onChange={(e) => setPasteName(e.target.value)}
            placeholder="Snippet filename (e.g., meeting-notes.md)"
            className="w-full rounded border border-cyan-500/30 bg-[#040d1d] px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
          />
          <textarea
            rows={3}
            value={pasteContent}
            onChange={(e) => setPasteContent(e.target.value)}
            placeholder="Paste raw text, notes, JSON, CSV, or markdown..."
            className="w-full rounded border border-cyan-500/30 bg-[#040d1d] px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowPasteBox(false)}
              className="text-xs text-slate-400 hover:text-slate-200 px-2 py-1 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-3 py-1 rounded border border-cyan-400/50 bg-cyan-500/20 text-xs font-medium text-cyan-100 cursor-pointer"
            >
              Add to Queue
            </button>
          </div>
        </form>
      )}

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Staged & Sorted Queue */}
      {stagedFiles.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-cyan-200">
              Ingestion Queue ({stagedFiles.length}{' '}
              {stagedFiles.length === 1 ? 'file' : 'files'})
            </span>
            <button
              type="button"
              onClick={() => void handleAutoSort()}
              disabled={isSorting}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-400/55 bg-cyan-500/20 hover:bg-cyan-500/35 text-xs font-semibold text-white disabled:opacity-55 cursor-pointer"
            >
              {isSorting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-cyan-300" />
              )}
              <span>
                {isSorting
                  ? sortProgress || 'Reading & Converting...'
                  : 'Read, Convert & Auto-Sort with AI'}
              </span>
            </button>
          </div>

          <ul className="space-y-2 max-h-64 overflow-y-auto pr-1">
            {stagedFiles.map((file) => {
              const domain = domains.find((d) => d.id === file.domainId);
              const linkedTitles = file.connectToIds
                .map((id) => nodes.find((n) => n.id === id)?.title)
                .filter(Boolean);

              return (
                <li
                  key={file.id}
                  className="rounded-lg border border-cyan-500/25 bg-[#051022]/90 p-3 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <FileText className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                      <input
                        type="text"
                        value={file.title}
                        onChange={(e) =>
                          setStagedFiles((prev) =>
                            prev.map((item) =>
                              item.id === file.id
                                ? { ...item, title: e.target.value }
                                : item
                            )
                          )
                        }
                        className="flex-1 min-w-0 bg-transparent text-xs font-semibold text-white border-b border-transparent focus:border-cyan-400 focus:outline-none"
                      />
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {file.sorted ? (
                        <span className="inline-flex items-center gap-1 text-[10px] text-emerald-300 font-medium">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Converted (.{FORMAT_EXT[file.convertedFormat]})</span>
                        </span>
                      ) : (
                        file.encoding !== 'text' && (
                          <span className="inline-flex items-center gap-1 text-[10px] text-amber-300 font-medium">
                            <RefreshCw className="w-3 h-3" />
                            <span>Needs AI Convert</span>
                          </span>
                        )
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setStagedFiles((prev) =>
                            prev.filter((item) => item.id !== file.id)
                          )
                        }
                        title="Remove file"
                        className="text-slate-400 hover:text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center gap-1.5">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: domain?.color ?? '#38bdf8' }}
                      />
                      <select
                        value={file.domainId}
                        onChange={(e) =>
                          setStagedFiles((prev) =>
                            prev.map((item) =>
                              item.id === file.id
                                ? { ...item, domainId: e.target.value }
                                : item
                            )
                          )
                        }
                        className="rounded border border-cyan-500/30 bg-[#040d1d] px-2 py-0.5 text-[11px] text-slate-100 focus:outline-none focus:border-cyan-300"
                      >
                        {flattenDomainTree(domains).map(({ domain: d, indentLabel }) => (
                          <option key={d.id} value={d.id}>
                            {indentLabel}
                          </option>
                        ))}
                      </select>
                    </div>

                    <select
                      value={file.targetFormat}
                      onChange={(e) => {
                        const nextFmt = e.target.value as TargetCopyFormat;
                        const resolved = inferDefaultResolvedFormat(
                          file.fileName,
                          nextFmt
                        );
                        setStagedFiles((prev) =>
                          prev.map((item) =>
                            item.id === file.id
                              ? {
                                  ...item,
                                  targetFormat: nextFmt,
                                  convertedFormat: resolved,
                                  convertedFileName: `${item.fileName.replace(/\.[^.]+$/, '')}.${FORMAT_EXT[resolved]}`,
                                }
                              : item
                          )
                        );
                      }}
                      title="Target converted copy format"
                      className="rounded border border-cyan-500/30 bg-[#040d1d] px-2 py-0.5 text-[11px] text-cyan-200 focus:outline-none focus:border-cyan-300"
                    >
                      <option value="auto">Copy: Auto</option>
                      <option value="markdown">Copy: .md</option>
                      <option value="json">Copy: .json</option>
                      <option value="text">Copy: .txt</option>
                      <option value="csv">Copy: .csv</option>
                    </select>

                    <span className="text-[10px] font-mono text-slate-400">
                      {file.fileName} ({file.formatLabel} · {formatBytes(file.size)})
                    </span>
                  </div>

                  <p className="text-[11px] text-slate-300/90 leading-snug">
                    {file.summary}
                  </p>

                  {(file.rationale || linkedTitles.length > 0) && (
                    <div className="text-[10px] text-cyan-200/80 border-t border-cyan-500/15 pt-1.5 space-y-0.5">
                      {file.rationale && <div>Why: {file.rationale}</div>}
                      {linkedTitles.length > 0 && (
                        <div>Auto-links: {linkedTitles.join(' · ')}</div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-2 border-t border-cyan-500/20">
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={stagedFiles.length === 0 || isSorting || isCommitting}
          onClick={() => void handleCommitAll()}
          className="px-4 py-1.5 rounded-lg border border-cyan-300/60 bg-cyan-500/25 hover:bg-cyan-500/40 text-xs font-semibold text-white disabled:opacity-45 cursor-pointer"
        >
          {isCommitting
            ? 'Storing Copies...'
            : `Keep Copies & Commit ${stagedFiles.length > 0 ? `(${stagedFiles.length}) ` : ''}to Map`}
        </button>
      </div>
    </div>
  );
};
