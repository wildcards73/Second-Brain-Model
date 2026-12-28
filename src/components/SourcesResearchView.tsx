import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  MessageSquare,
  RefreshCw,
  Save,
  Sparkles,
  Upload,
  Video,
  X,
} from 'lucide-react';
import type {
  CrawlJobItem,
  SourceCardItem,
  SourceRecordItem,
  ViewerCommentItem,
} from '../types/brain';
import type { SelectedBackendTarget } from '../utils/aiProviderSync';
import { apiFetch } from '../utils/securityClient';
import { WebSearch } from './WebSearch';
import { DocumentImportPanel } from './DocumentImportPanel';
import { ImageAnalysisPanel } from './ImageAnalysisPanel';

interface SourcesResearchViewProps {
  activeBackendTarget?: SelectedBackendTarget;
  onVaultChanged?: () => void;
  onOpenVaultNote?: (relativePath: string) => void;
}

interface PendingDiffPayload {
  previousSummary?: string;
  nextSummary?: string;
  previousText?: string;
  nextText?: string;
  detectedAt: string;
}

interface SynthesizedNotesResult {
  notePath: string;
  title: string;
  summary: string;
  keyTakeaways: string[];
  sections: Array<{ heading: string; notes: string }>;
  usedProvider?: {
    providerId: string;
    providerName: string;
    modelId: string;
    locality: string;
  };
}

interface CloudSynthesisPreview {
  sourceIds: string[];
  providerName: string;
  modelId: string;
  destination: string;
  sourceCount: number;
  sources: string[];
}

export const SourcesResearchView: React.FC<SourcesResearchViewProps> = ({
  activeBackendTarget,
  onVaultChanged,
  onOpenVaultNote,
}) => {
  const [sourceMode,setSourceMode]=useState<'web'|'image'|'documents'>('web');
  const [sources, setSources] = useState<SourceRecordItem[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);

  // Web Crawler form state
  const importField = React.useRef<HTMLInputElement>(null);
  const urlCheck = React.useRef(0);
  const [webUrl, setWebUrl] = useState('');
  const [crawlMode, setCrawlMode] = useState<'page' | 'site'>('page');
  const [sameDomainOnly, setSameDomainOnly] = useState(true);
  const [maxDepth, setMaxDepth] = useState(2);
  const [maxPages, setMaxPages] = useState(15);
  const [existingMatch, setExistingMatch] = useState<SourceRecordItem | null>(null);
  const [activeJob, setActiveJob] = useState<CrawlJobItem | null>(null);
  const [crawling, setCrawling] = useState(false);
  const [showSkippedDetails, setShowSkippedDetails] = useState(false);
  const [showFullExtractedText, setShowFullExtractedText] = useState(false);

  // AI Research Notes synthesis state
  const [synthesizing, setSynthesizing] = useState(false);
  const [synthResult, setSynthResult] = useState<SynthesizedNotesResult | null>(null);
  const [cloudSynthPreview, setCloudSynthPreview] = useState<CloudSynthesisPreview | null>(null);

  // YouTube Research form state
  const [ytUrl, setYtUrl] = useState('');
  const [ytTitle, setYtTitle] = useState('');
  const [ytTranscript, setYtTranscript] = useState('');
  const [ytComments, setYtComments] = useState('');
  const [ytImporting, setYtImporting] = useState(false);

  // Revised transcript modal/drawer
  const [reviseOpen, setReviseOpen] = useState(false);
  const [revisedTranscriptDraft, setRevisedTranscriptDraft] = useState('');
  const [revisedCommentsDraft, setRevisedCommentsDraft] = useState('');

  // Card annotation drafts
  const [annotationDrafts, setAnnotationDrafts] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busySourceAction, setBusySourceAction] = useState(false);

  const loadSources = useCallback(async () => {
    try {
      const res = await apiFetch('/api/sources');
      if (!res.ok) return;
      const data = (await res.json()) as { sources: SourceRecordItem[] };
      setSources(data.sources);
      setSelectedSourceId((prev) => prev || data.sources[0]?.id || null);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadSources();
  }, [loadSources]);

  // Live background polling while a Deep Dive (Site) crawl job is running
  useEffect(() => {
    if (!activeJob || activeJob.status !== 'running') {
      return;
    }

    let cancelled = false;
    const poll = async () => {
      try {
        const res = await apiFetch(`/api/sources/web/crawl/${encodeURIComponent(activeJob.id)}`);
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          job: CrawlJobItem;
          sources: SourceRecordItem[];
        };
        if (cancelled) return;
        setActiveJob(data.job);
        if (Array.isArray(data.sources)) {
          setSources(data.sources);
        }
        if (data.job.sourceIds?.[0]) {
          setSelectedSourceId((prev) => prev || data.job.sourceIds[0]);
        }
        if (data.job.status !== 'running') {
          setCrawling(false);
          setNotice(
            `Deep dive ${data.job.status}: ${data.job.savedCount} page(s) saved across ${
              data.job.crawledPages?.length ?? data.job.savedCount
            } visited (${data.job.skipped.length} skipped, ${data.job.errors.length} errors).`
          );
          onVaultChanged?.();
        }
      } catch {
        // retry on next tick
      }
    };

    const timer = window.setInterval(() => {
      void poll();
    }, 650);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeJob?.id, activeJob?.status, onVaultChanged]);

  const selectedSource = sources.find((s) => s.id === selectedSourceId) ?? null;

  const parsedCards: SourceCardItem[] = selectedSource
    ? (() => {
        try {
          return JSON.parse(selectedSource.cards_json || '[]') as SourceCardItem[];
        } catch {
          return [];
        }
      })()
    : [];

  const parsedComments: ViewerCommentItem[] = selectedSource
    ? (() => {
        try {
          return JSON.parse(selectedSource.comments_json || '[]') as ViewerCommentItem[];
        } catch {
          return [];
        }
      })()
    : [];

  const pendingDiff: PendingDiffPayload | null = selectedSource?.pending_diff_json
    ? (() => {
        try {
          return JSON.parse(selectedSource.pending_diff_json) as PendingDiffPayload;
        } catch {
          return null;
        }
      })()
    : null;

  useEffect(() => {
    if (!selectedSource) return;
    const map: Record<string, string> = {};
    parsedCards.forEach((c) => {
      map[c.id] = c.annotations || '';
    });
    setAnnotationDrafts(map);
  }, [selectedSourceId, selectedSource?.cards_json]);

  const handleCheckExistingUrl = async (urlVal: string) => {
    const check = ++urlCheck.current;
    setExistingMatch(null);
    if (!urlVal.trim().startsWith('http')) return;
    try {
      const res = await apiFetch('/api/sources/web/check-existing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: urlVal.trim() }),
      });
      const data = await res.json();
      if (check === urlCheck.current) setExistingMatch(data.existing ?? null);
    } catch {
      if (check === urlCheck.current) setExistingMatch(null);
    }
  };

  const handleSelectCrawlMode = (mode: 'page' | 'site') => {
    setCrawlMode(mode);
    if (mode === 'site') {
      setMaxDepth((d) => (d < 2 ? 2 : d));
      setMaxPages((p) => (p < 10 ? 15 : p));
    }
  };

  const handleStartCrawl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!webUrl.trim()) return;
    setCrawling(true);
    setErrorMsg(null);
    setNotice(null);
    setSynthResult(null);
    setCloudSynthPreview(null);
    setShowSkippedDetails(false);

    try {
      const res = await apiFetch('/api/sources/web/crawl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: webUrl.trim(),
          scope: {
            mode: crawlMode,
            sameDomainOnly,
            maxDepth: crawlMode === 'site' ? maxDepth : 0,
            maxPages: crawlMode === 'site' ? maxPages : 1,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Web crawl failed.');
        setCrawling(false);
        return;
      }

      const job = data.job as CrawlJobItem;
      setActiveJob(job);
      if (Array.isArray(data.sources)) {
        setSources(data.sources as SourceRecordItem[]);
      }
      if (job.sourceIds?.[0]) {
        setSelectedSourceId(job.sourceIds[0]);
      }

      if (job.status === 'running') {
        setNotice(`Deep dive started across ${job.rootUrl} — crawling subpages live...`);
      } else {
        setCrawling(false);
        setNotice(
          `Crawl ${job.status}: ${job.savedCount} saved, ${job.skipped.length} skipped, ${job.errors.length} errors.`
        );
        onVaultChanged?.();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach web crawler.');
      setCrawling(false);
    }
  };

  const handleCancelCrawl = async () => {
    if (!activeJob) return;
    const res = await apiFetch(`/api/sources/web/crawl/${encodeURIComponent(activeJob.id)}/cancel`, {
      method: 'POST',
    });
    const data = await res.json();
    if (data.job) {
      setActiveJob(data.job as CrawlJobItem);
    }
    setCrawling(false);
    await loadSources();
    onVaultChanged?.();
  };

  const handleSynthesizeNotes = async (sourceIds: string[], confirmCloudSend = false) => {
    if (sourceIds.length === 0) return;
    setSynthesizing(true);
    setErrorMsg(null);
    setCloudSynthPreview(null);

    try {
      const res = await apiFetch('/api/sources/synthesize-notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceIds,
          providerId: activeBackendTarget?.canExecuteViaBackend
            ? activeBackendTarget.providerId
            : undefined,
          modelId: activeBackendTarget?.canExecuteViaBackend
            ? activeBackendTarget.modelId
            : undefined,
          customBaseUrl: activeBackendTarget?.customBaseUrl,
          confirmCloudSend,
        }),
      });
      const data = await res.json();
      if (res.status === 409 && data.requiresCloudConfirmation && data.preview) {
        setCloudSynthPreview({
          sourceIds,
          providerName: data.preview.providerName,
          modelId: data.preview.modelId,
          destination: data.preview.destination,
          sourceCount: data.preview.sourceCount,
          sources: Array.isArray(data.preview.sources) ? data.preview.sources : [],
        });
        return;
      }
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to synthesize research notes.');
        return;
      }

      const result = data as SynthesizedNotesResult;
      setSynthResult(result);
      setNotice(`Saved AI study notes to "${result.notePath}".`);
      onVaultChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to synthesize research notes.');
    } finally {
      setSynthesizing(false);
    }
  };

  const handleImportYouTube = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ytUrl.trim()) return;
    setYtImporting(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await apiFetch('/api/sources/youtube', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: ytUrl.trim(),
          titleOverride: ytTitle.trim() || undefined,
          transcriptText: ytTranscript,
          commentsText: ytComments,
          fetchOnlineIfPermitted: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to import YouTube source.');
        return;
      }
      setSources(data.sources as SourceRecordItem[]);
      setSelectedSourceId(data.source.id);
      setNotice(`Saved YouTube source "${data.source.title}" and timestamped cards.`);
      setYtUrl('');
      setYtTitle('');
      setYtTranscript('');
      setYtComments('');
      onVaultChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'YouTube import failed.');
    } finally {
      setYtImporting(false);
    }
  };

  const handleUploadSubtitleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setYtTranscript(String(reader.result || ''));
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleCheckUpdates = async (sourceId: string) => {
    setBusySourceAction(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch(`/api/sources/${encodeURIComponent(sourceId)}/check-updates`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Update check failed.');
        return;
      }
      await loadSources();
      setNotice(`Source checked: status is "${data.source.status}".`);
      onVaultChanged?.();
    } finally {
      setBusySourceAction(false);
    }
  };

  const handleResolveDiff = async (sourceId: string, decision: 'accept' | 'dismiss') => {
    setBusySourceAction(true);
    try {
      const res = await apiFetch(`/api/sources/${encodeURIComponent(sourceId)}/resolve-diff`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
      if (res.ok) {
        await loadSources();
        setNotice(
          decision === 'accept'
            ? 'Accepted source update while preserving your personal annotations.'
            : 'Dismissed update diff; kept existing source cards.'
        );
        onVaultChanged?.();
      }
    } finally {
      setBusySourceAction(false);
    }
  };

  const handleSaveCardAnnotation = async (sourceId: string, cardId: string) => {
    const text = annotationDrafts[cardId] ?? '';
    const res = await apiFetch(
      `/api/sources/${encodeURIComponent(sourceId)}/cards/${encodeURIComponent(cardId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ annotations: text }),
      }
    );
    if (res.ok) {
      await loadSources();
      setNotice('Saved personal annotation (kept separate from refreshed source snapshots).');
    }
  };

  const handleGenerateCardsLater = async (sourceId: string) => {
    setBusySourceAction(true);
    try {
      const res = await apiFetch(`/api/sources/${encodeURIComponent(sourceId)}/generate-cards`, {
        method: 'POST',
      });
      if (res.ok) {
        await loadSources();
        setNotice('Generated note cards from saved source material.');
      }
    } finally {
      setBusySourceAction(false);
    }
  };

  const handleStageRevisedTranscript = async () => {
    if (!selectedSource || !revisedTranscriptDraft.trim()) return;
    setBusySourceAction(true);
    try {
      const res = await apiFetch(
        `/api/sources/youtube/${encodeURIComponent(selectedSource.id)}/revise-transcript`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            transcriptText: revisedTranscriptDraft,
            commentsText: revisedCommentsDraft || undefined,
          }),
        }
      );
      if (res.ok) {
        setReviseOpen(false);
        await loadSources();
        setNotice('Staged revised transcript diff for review alongside your annotations.');
      }
    } finally {
      setBusySourceAction(false);
    }
  };

  const handleAcceptRevisedTranscript = async () => {
    if (!selectedSource) return;
    setBusySourceAction(true);
    try {
      const res = await apiFetch(
        `/api/sources/youtube/${encodeURIComponent(selectedSource.id)}/accept-transcript`,
        { method: 'POST' }
      );
      if (res.ok) {
        await loadSources();
        setNotice('Applied revised transcript and preserved your existing card annotations.');
        onVaultChanged?.();
      }
    } finally {
      setBusySourceAction(false);
    }
  };

  const activeAiLabel = activeBackendTarget?.canExecuteViaBackend
    ? activeBackendTarget.displayName
    : 'Selected AI';

  const sourceTabs=<div className="flex flex-wrap gap-2 border-b border-cyan-500/20 pb-2">
    {(['web','image','documents'] as const).map(mode => <button key={mode} type="button" aria-pressed={sourceMode===mode} onClick={()=>setSourceMode(mode)}
      className={'rounded-lg px-3 py-2 text-xs font-medium border '+(sourceMode===mode?'border-cyan-400/60 bg-cyan-500/15 text-cyan-100':'border-slate-700 text-slate-300')}>
      {{web:'Web & YouTube',image:'Image Analysis',documents:'Documents'}[mode]}
    </button>)}
  </div>;
  if(sourceMode!=='web')return <div className="h-full min-h-0 min-w-0 overflow-y-auto overflow-x-hidden p-4 space-y-4 bg-[#040c1a]/60">
    {sourceTabs}
    {sourceMode==='documents'
      ? <DocumentImportPanel onVaultChanged={onVaultChanged} onOpenVaultNote={onOpenVaultNote}/>
      : <ImageAnalysisPanel initialPageUrl={selectedSource?.kind==='web'?selectedSource.canonical_url:webUrl} onVaultChanged={onVaultChanged} onOpenVaultNote={onOpenVaultNote}/>}
  </div>;
  return (
    <div className="h-full overflow-y-auto p-4 space-y-4 bg-[#040c1a]/60">
      {sourceTabs}
      <WebSearch importing={crawling} onChoose={url => {
        handleSelectCrawlMode('page');
        setWebUrl(url);
        void handleCheckExistingUrl(url);
        importField.current?.focus();
        importField.current?.scrollIntoView({block: 'center'});
      }}/>
      {/* Import Forms Row */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Website Research & Crawler */}
        <form
          onSubmit={(e) => void handleStartCrawl(e)}
          className="p-3.5 rounded-lg border border-cyan-500/25 bg-[#051022]/95 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Globe className="w-4 h-4 text-cyan-300 shrink-0" />
              <h3 className="text-xs font-semibold tracking-wide text-white truncate">
                Website Research &amp; Deep Crawler
              </h3>
            </div>
            <span className="text-[11px] text-slate-400 shrink-0">
              robots.txt · Public URL Guard
            </span>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="url"
              ref={importField}
              value={webUrl}
              onChange={(e) => {
                setWebUrl(e.target.value);
                void handleCheckExistingUrl(e.target.value);
              }}
              placeholder="https://docs.example.com/guide"
              className="flex-1 min-w-0 px-3 py-1.5 rounded border border-cyan-500/35 bg-[#030916] text-xs text-white"
            />
            <button
              type="submit"
              disabled={crawling || !webUrl.trim()}
              className="px-3 py-1.5 rounded bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-[#031020] font-semibold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              {crawling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Globe className="w-3.5 h-3.5" />}
              <span>
                {crawling
                  ? 'Crawling...'
                  : crawlMode === 'site'
                    ? 'Deep Dive'
                    : existingMatch
                      ? 'Refresh Page'
                      : 'Import Page'}
              </span>
            </button>
          </div>

          {existingMatch && (
            <div className="p-2 rounded border border-cyan-400/40 bg-cyan-500/10 text-[11px] text-cyan-200 flex items-center justify-between gap-2">
              <span className="truncate">Already saved: &ldquo;{existingMatch.title}&rdquo;.</span>
              <button
                type="button"
                onClick={() => setSelectedSourceId(existingMatch.id)}
                className="underline cursor-pointer whitespace-nowrap shrink-0"
              >
                Inspect
              </button>
            </div>
          )}

          {/* Scope Settings Before Starting */}
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300 pt-1">
            <div className="flex items-center gap-1 p-0.5 rounded bg-[#030916] border border-cyan-500/20">
              <button
                type="button"
                onClick={() => handleSelectCrawlMode('page')}
                className={`px-2.5 py-0.5 rounded cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  crawlMode === 'page'
                    ? 'bg-cyan-500/25 text-white border border-cyan-400/50'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                This Page
              </button>
              <button
                type="button"
                onClick={() => handleSelectCrawlMode('site')}
                className={`px-2.5 py-0.5 rounded cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  crawlMode === 'site'
                    ? 'bg-cyan-500/25 text-white border border-cyan-400/50'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Deep Dive (Site)
              </button>
            </div>

            {crawlMode === 'site' && (
              <>
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sameDomainOnly}
                    onChange={(e) => setSameDomainOnly(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  <span>Same domain</span>
                </label>
                <label className="flex items-center gap-1">
                  <span>Depth</span>
                  <input
                    type="number"
                    min={1}
                    max={4}
                    value={maxDepth}
                    onChange={(e) => setMaxDepth(Math.min(4, Math.max(1, Number(e.target.value) || 2)))}
                    className="w-12 px-1.5 py-0.5 rounded border border-cyan-500/30 bg-[#030916] text-white font-mono tabular-nums"
                  />
                </label>
                <label className="flex items-center gap-1">
                  <span>Max pages</span>
                  <input
                    type="number"
                    min={1}
                    max={40}
                    value={maxPages}
                    onChange={(e) => setMaxPages(Math.min(40, Math.max(1, Number(e.target.value) || 15)))}
                    className="w-14 px-1.5 py-0.5 rounded border border-cyan-500/30 bg-[#030916] text-white font-mono tabular-nums"
                  />
                </label>
              </>
            )}
          </div>

          {activeJob && (
            <div className="p-2.5 rounded border border-cyan-500/25 bg-[#030916] text-[11px] text-slate-300 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-mono tabular-nums flex items-center gap-2 min-w-0">
                  {activeJob.status === 'running' && (
                    <Loader2 className="w-3.5 h-3.5 text-cyan-300 animate-spin shrink-0" />
                  )}
                  <span className="truncate">
                    Crawl {activeJob.status}: {activeJob.savedCount} saved · {activeJob.totalQueued}{' '}
                    discovered · {activeJob.skipped.length} skipped · {activeJob.errors.length} errors
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {activeJob.status === 'running' && (
                    <button
                      type="button"
                      onClick={() => void handleCancelCrawl()}
                      className="px-2 py-0.5 rounded border border-rose-400/50 text-rose-200 cursor-pointer whitespace-nowrap"
                    >
                      Cancel
                    </button>
                  )}
                  {activeJob.synthesisNotePath && onOpenVaultNote && (
                    <button
                      type="button"
                      onClick={() => onOpenVaultNote(activeJob.synthesisNotePath!)}
                      className="px-2 py-0.5 rounded border border-cyan-400/45 bg-cyan-500/15 text-cyan-100 cursor-pointer whitespace-nowrap"
                    >
                      Open Deep-Dive Index
                    </button>
                  )}
                  {activeJob.status !== 'running' && activeJob.sourceIds.length > 0 && (
                    <button
                      type="button"
                      disabled={synthesizing}
                      onClick={() => void handleSynthesizeNotes(activeJob.sourceIds)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-400/45 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-100 cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      {synthesizing ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <BookOpen className="w-3 h-3" />
                      )}
                      <span>Take AI Study Notes ({activeAiLabel})</span>
                    </button>
                  )}
                </div>
              </div>

              {activeJob.status === 'running' && activeJob.currentUrl && (
                <div className="text-[10px] font-mono text-cyan-300 truncate">
                  Reading: {activeJob.currentUrl}
                </div>
              )}

              {activeJob.crawledPages && activeJob.crawledPages.length > 0 && (
                <div className="max-h-36 overflow-y-auto divide-y divide-cyan-500/10 border-t border-cyan-500/15 pt-1.5 space-y-1">
                  {activeJob.crawledPages.map((pg) => (
                    <div
                      key={pg.sourceId}
                      className="pt-1 flex items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-white font-medium truncate">{pg.title}</div>
                        <div className="text-[10px] font-mono text-slate-400 tabular-nums truncate">
                          Depth {pg.depth} · {pg.cardCount} cards · {pg.url}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setSelectedSourceId(pg.sourceId)}
                          className="text-cyan-300 hover:text-cyan-100 underline cursor-pointer whitespace-nowrap"
                        >
                          Inspect
                        </button>
                        {pg.notePath && onOpenVaultNote && (
                          <button
                            type="button"
                            onClick={() => onOpenVaultNote(pg.notePath)}
                            className="text-slate-300 hover:text-white underline cursor-pointer whitespace-nowrap"
                          >
                            Note
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {(activeJob.skipped.length > 0 || activeJob.errors.length > 0) && (
                <div className="pt-1 border-t border-cyan-500/15">
                  <button
                    type="button"
                    onClick={() => setShowSkippedDetails((v) => !v)}
                    className="inline-flex items-center gap-1 text-[10px] text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    {showSkippedDetails ? (
                      <ChevronDown className="w-3 h-3" />
                    ) : (
                      <ChevronRight className="w-3 h-3" />
                    )}
                    <span>
                      View skipped/error details ({activeJob.skipped.length + activeJob.errors.length})
                    </span>
                  </button>
                  {showSkippedDetails && (
                    <div className="mt-1 max-h-24 overflow-y-auto space-y-1 text-[10px] font-mono text-slate-400">
                      {activeJob.errors.map((err, i) => (
                        <div key={`err-${i}`} className="text-rose-300 truncate">
                          Error: {err.error} — {err.url}
                        </div>
                      ))}
                      {activeJob.skipped.map((sk, i) => (
                        <div key={`sk-${i}`} className="truncate">
                          Skipped ({sk.reason}): {sk.url}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </form>

        {/* YouTube Video Notes & Viewer Reviews */}
        <form
          onSubmit={(e) => void handleImportYouTube(e)}
          className="p-3.5 rounded-lg border border-cyan-500/25 bg-[#051022]/95 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Video className="w-4 h-4 text-amber-300 shrink-0" />
              <h3 className="text-xs font-semibold tracking-wide text-white truncate">
                YouTube Video Notes &amp; Viewer Reviews
              </h3>
            </div>
            <label className="flex items-center gap-1 px-2 py-0.5 rounded border border-cyan-500/30 bg-[#030916] text-[11px] text-cyan-200 cursor-pointer hover:border-cyan-400 whitespace-nowrap shrink-0">
              <Upload className="w-3 h-3" />
              <span>Load .srt / .vtt</span>
              <input
                type="file"
                accept=".srt,.vtt,.txt"
                onChange={handleUploadSubtitleFile}
                className="hidden"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="url"
              value={ytUrl}
              onChange={(e) => setYtUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=..."
              className="px-2.5 py-1.5 rounded border border-cyan-500/35 bg-[#030916] text-xs text-white"
            />
            <input
              type="text"
              value={ytTitle}
              onChange={(e) => setYtTitle(e.target.value)}
              placeholder="Optional Title (offline/override)"
              className="px-2.5 py-1.5 rounded border border-cyan-500/35 bg-[#030916] text-xs text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <textarea
              rows={2}
              value={ytTranscript}
              onChange={(e) => setYtTranscript(e.target.value)}
              placeholder="Paste transcript ([02:15] ...) or upload .srt/.vtt"
              className="px-2.5 py-1.5 rounded border border-cyan-500/30 bg-[#030916] text-[11px] font-mono text-slate-100 resize-none"
            />
            <textarea
              rows={2}
              value={ytComments}
              onChange={(e) => setYtComments(e.target.value)}
              placeholder="Paste viewer comments/replies (@User: ...)"
              className="px-2.5 py-1.5 rounded border border-cyan-500/30 bg-[#030916] text-[11px] font-mono text-slate-100 resize-none"
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-slate-400">
              Viewer comments &amp; replies are strictly separated from creator transcript.
            </span>
            <button
              type="submit"
              disabled={ytImporting || !ytUrl.trim()}
              className="px-3 py-1.5 rounded bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap shrink-0"
            >
              {ytImporting ? 'Importing...' : 'Save Video Source'}
            </button>
          </div>
        </form>
      </div>

      {/* Inline Cloud Confirmation Banner before sending crawled material to a remote AI */}
      {cloudSynthPreview && (
        <div className="p-3 rounded-lg border border-amber-400/50 bg-amber-500/10 text-xs text-amber-100 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">
              Confirm sending {cloudSynthPreview.sourceCount} crawled source(s) to{' '}
              {cloudSynthPreview.providerName} ({cloudSynthPreview.modelId})
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={synthesizing}
                onClick={() => void handleSynthesizeNotes(cloudSynthPreview.sourceIds, true)}
                className="px-3 py-1 rounded bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold cursor-pointer whitespace-nowrap"
              >
                Approve &amp; Synthesize
              </button>
              <button
                type="button"
                onClick={() => setCloudSynthPreview(null)}
                className="px-3 py-1 rounded border border-slate-500 text-slate-200 cursor-pointer whitespace-nowrap"
              >
                Cancel
              </button>
            </div>
          </div>
          <div className="text-[11px] font-mono text-amber-200/80 space-y-0.5">
            {cloudSynthPreview.sources.slice(0, 5).map((line, i) => (
              <div key={i} className="truncate">
                · {line}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* AI Synthesized Research Study Notes Panel */}
      {synthResult && (
        <div className="p-3.5 rounded-lg border border-emerald-400/45 bg-[#051526] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-400/20 pb-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-emerald-200 flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{synthResult.title}</span>
              </div>
              {synthResult.usedProvider && (
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Synthesized with {synthResult.usedProvider.providerName} ·{' '}
                  {synthResult.usedProvider.modelId}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {onOpenVaultNote && (
                <button
                  type="button"
                  onClick={() => onOpenVaultNote(synthResult.notePath)}
                  className="px-3 py-1 rounded border border-emerald-400/50 bg-emerald-500/20 text-xs font-semibold text-emerald-100 cursor-pointer whitespace-nowrap"
                >
                  Open Study Note in Vault
                </button>
              )}
              <button
                type="button"
                onClick={() => setSynthResult(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
                aria-label="Close study notes preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          {synthResult.summary && (
            <p className="text-xs text-slate-200 leading-relaxed">{synthResult.summary}</p>
          )}
          {synthResult.keyTakeaways.length > 0 && (
            <ul className="space-y-1 text-xs text-slate-200 list-disc pl-4">
              {synthResult.keyTakeaways.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {notice && (
        <div className="p-2.5 rounded-lg border border-emerald-400/40 bg-emerald-500/10 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-2.5 rounded-lg border border-rose-400/40 bg-rose-500/10 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Saved Sources List + Side-by-Side Diff & Card Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 space-y-2">
          <div className="text-xs font-semibold tracking-wide text-slate-300 px-1 tabular-nums">
            Saved Sources ({sources.length})
          </div>
          <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
            {sources.map((src) => (
              <button
                key={src.id}
                type="button"
                onClick={() => setSelectedSourceId(src.id)}
                className={`w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                  selectedSourceId === src.id
                    ? 'border-cyan-300 bg-cyan-500/15'
                    : 'border-cyan-500/20 bg-[#051022]/90 hover:border-cyan-400/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white truncate flex items-center gap-1.5">
                    {src.kind === 'youtube' ? (
                      <Video className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    ) : (
                      <Globe className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                    )}
                    <span className="truncate">{src.title}</span>
                  </span>
                  <span
                    className={`text-[10px] font-mono shrink-0 ${
                      src.status === 'Changes found'
                        ? 'text-amber-300'
                        : src.status === 'Unavailable'
                          ? 'text-rose-300'
                          : 'text-emerald-300'
                    }`}
                  >
                    {src.status}
                  </span>
                </div>
                <div className="text-[10px] font-mono text-slate-400 truncate mt-1">
                  {src.note_path}
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Selected Source Details, Diff Viewer, Cards & Viewer Comments */}
        <div className="lg:col-span-8 p-4 rounded-lg border border-cyan-500/25 bg-[#051022]/95 space-y-4">
          {selectedSource ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-cyan-500/20 pb-3">
                <div className="min-w-0">
                  <h4 className="text-sm font-semibold text-white">{selectedSource.title}</h4>
                  <a
                    href={selectedSource.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[11px] font-mono text-cyan-300 hover:underline flex items-center gap-1 mt-0.5"
                  >
                    <span className="truncate max-w-md">{selectedSource.url}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                  <div className="flex flex-wrap gap-3 text-[10px] font-mono text-slate-400 mt-1.5 tabular-nums">
                    <span>Created: {new Date(selectedSource.created_at).toLocaleString()}</span>
                    <span>
                      Last updated: {new Date(selectedSource.last_updated_at).toLocaleString()}
                    </span>
                    <span>
                      Last checked: {new Date(selectedSource.last_checked_at).toLocaleString()}
                    </span>
                    <span className="text-cyan-200">Status: {selectedSource.status}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={synthesizing}
                    onClick={() => void handleSynthesizeNotes([selectedSource.id])}
                    className="flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-400/45 bg-emerald-500/15 hover:bg-emerald-500/25 text-xs text-emerald-100 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    {synthesizing ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <BookOpen className="w-3 h-3" />
                    )}
                    <span>Take AI Notes ({activeAiLabel})</span>
                  </button>
                  {selectedSource.kind === 'web' && (
                    <button
                      type="button"
                      disabled={busySourceAction}
                      onClick={() => void handleCheckUpdates(selectedSource.id)}
                      className="flex items-center gap-1 px-2.5 py-1 rounded border border-cyan-500/35 bg-[#061428] text-xs text-cyan-200 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Check for Updates</span>
                    </button>
                  )}
                  {selectedSource.kind === 'youtube' && (
                    <button
                      type="button"
                      onClick={() => {
                        setRevisedTranscriptDraft(selectedSource.raw_text);
                        setReviseOpen(true);
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 rounded border border-amber-400/45 bg-amber-500/15 text-xs text-amber-200 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Upload className="w-3 h-3" />
                      <span>Import revised transcript</span>
                    </button>
                  )}
                  {parsedCards.length === 0 && (
                    <button
                      type="button"
                      disabled={busySourceAction}
                      onClick={() => void handleGenerateCardsLater(selectedSource.id)}
                      className="flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-400/45 bg-emerald-500/15 text-xs text-emerald-200 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>Generate cards later</span>
                    </button>
                  )}
                  {onOpenVaultNote && selectedSource.note_path && (
                    <button
                      type="button"
                      onClick={() => onOpenVaultNote(selectedSource.note_path)}
                      className="flex items-center gap-1 px-2.5 py-1 rounded border border-cyan-400/40 text-xs text-white cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <FileText className="w-3 h-3" />
                      <span>Open Note</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Side-by-Side Diff Resolution Panel */}
              {pendingDiff && (
                <div className="p-3 rounded-lg border border-amber-400/45 bg-amber-500/10 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-amber-200">
                      {pendingDiff.nextSummary || 'Source update detected'} — Your personal card
                      annotations will be preserved
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          selectedSource.kind === 'youtube'
                            ? void handleAcceptRevisedTranscript()
                            : void handleResolveDiff(selectedSource.id, 'accept')
                        }
                        className="flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-500 text-slate-950 font-semibold text-xs cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Accept Update</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleResolveDiff(selectedSource.id, 'dismiss')}
                        className="flex items-center gap-1 px-2.5 py-1 rounded border border-slate-500 text-slate-200 text-xs cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Dismiss</span>
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] font-mono">
                    <div className="p-2 rounded border border-rose-400/30 bg-[#030916] text-slate-300 max-h-36 overflow-y-auto whitespace-pre-wrap">
                      <div className="text-rose-300 font-semibold mb-1">
                        {pendingDiff.previousSummary || 'Previous Version'}
                      </div>
                      {pendingDiff.previousText}
                    </div>
                    <div className="p-2 rounded border border-emerald-400/30 bg-[#030916] text-slate-200 max-h-36 overflow-y-auto whitespace-pre-wrap">
                      <div className="text-emerald-300 font-semibold mb-1">
                        {pendingDiff.nextSummary || 'Updated Version'}
                      </div>
                      {pendingDiff.nextText}
                    </div>
                  </div>
                </div>
              )}

              {/* Source Cards + Separate Personal Annotations */}
              <div className="space-y-2.5">
                <h5 className="text-xs font-semibold tracking-wide text-cyan-200 tabular-nums">
                  Source Cards ({parsedCards.length})
                </h5>
                <div className="grid grid-cols-1 gap-2.5">
                  {parsedCards.map((card) => (
                    <div
                      key={card.id}
                      className="p-3 rounded-lg border border-cyan-500/20 bg-[#030916] space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-semibold text-white">{card.title}</span>
                          {card.cardType && (
                            <>
                              <span className="text-slate-500" aria-hidden="true">·</span>
                              <span className="text-[11px] font-mono text-cyan-300">
                                {card.cardType}
                              </span>
                            </>
                          )}
                        </div>
                        <a
                          href={card.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] font-mono text-amber-200 hover:underline flex items-center gap-1"
                        >
                          <span>
                            {card.timestampLabel ? `Jump to ${card.timestampLabel}` : 'Open passage'}
                          </span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                      {card.sectionHeading && (
                        <div className="text-[11px] text-cyan-300/80">
                          Section: {card.sectionHeading}
                        </div>
                      )}
                      <p className="text-xs text-slate-200 leading-relaxed">{card.passage}</p>

                      {/* User Annotations (Strictly Separate) */}
                      <div className="pt-1.5 border-t border-cyan-500/15 flex items-center gap-2">
                        <input
                          type="text"
                          value={annotationDrafts[card.id] ?? ''}
                          onChange={(e) =>
                            setAnnotationDrafts((prev) => ({ ...prev, [card.id]: e.target.value }))
                          }
                          placeholder="Your personal annotation (preserved across refreshes)..."
                          className="flex-1 px-2.5 py-1 rounded border border-cyan-500/25 bg-[#051022] text-xs text-emerald-100"
                        />
                        <button
                          type="button"
                          onClick={() => void handleSaveCardAnnotation(selectedSource.id, card.id)}
                          className="px-2.5 py-1 rounded border border-emerald-400/40 bg-emerald-500/15 text-emerald-200 text-[11px] flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Save className="w-3 h-3" />
                          <span>Save Note</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Full Extracted Page Text Toggle */}
              {selectedSource.raw_text && (
                <div className="pt-2 border-t border-cyan-500/20">
                  <button
                    type="button"
                    onClick={() => setShowFullExtractedText((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-200 hover:text-white cursor-pointer tabular-nums"
                  >
                    {showFullExtractedText ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                    <span>
                      Extracted Full Page Text ({selectedSource.raw_text.length.toLocaleString()} chars)
                    </span>
                  </button>
                  {showFullExtractedText && (
                    <pre className="mt-2 p-3 rounded border border-cyan-500/20 bg-[#030916] text-[11px] font-mono text-slate-300 max-h-64 overflow-y-auto whitespace-pre-wrap leading-relaxed">
                      {selectedSource.raw_text}
                    </pre>
                  )}
                </div>
              )}

              {/* Viewer Comments Section (Strictly Separated from Creator Material) */}
              {parsedComments.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-cyan-500/20">
                  <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-amber-200 tabular-nums">
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>Viewer Comments &amp; Replies ({parsedComments.length})</span>
                  </div>
                  <div className="space-y-2">
                    {parsedComments.map((cmt) => (
                      <div
                        key={cmt.id}
                        className="p-2.5 rounded border border-amber-400/25 bg-[#030916] text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between text-[11px] text-amber-200">
                          <span className="font-semibold">{cmt.author} (Viewer)</span>
                          {cmt.timestampHint && (
                            <span className="font-mono text-slate-400">@{cmt.timestampHint}</span>
                          )}
                        </div>
                        <p className="text-slate-200">{cmt.text}</p>
                        {cmt.replies?.length > 0 && (
                          <div className="pl-3 border-l border-amber-400/30 space-y-1 text-[11px] text-slate-300">
                            {cmt.replies.map((r) => (
                              <div key={r.id}>
                                <strong className="text-cyan-200">{r.author}:</strong> {r.text}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="h-64 flex items-center justify-center text-xs text-slate-400">
              Select a saved web page or YouTube video source to inspect cards, timestamps, and
              refresh diffs.
            </div>
          )}
        </div>
      </div>

      {/* Revised Transcript Modal */}
      {reviseOpen && selectedSource && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="hud-panel w-full max-w-xl p-4 bg-[#040e1f] space-y-3">
            <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2">
              <h4 className="text-sm font-semibold text-white">
                Import Revised Transcript — {selectedSource.title}
              </h4>
              <button
                type="button"
                onClick={() => setReviseOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              rows={7}
              value={revisedTranscriptDraft}
              onChange={(e) => setRevisedTranscriptDraft(e.target.value)}
              placeholder="Paste updated transcript ([00:42] ...)"
              className="w-full p-2.5 rounded border border-cyan-500/30 bg-[#030916] text-xs font-mono text-white"
            />
            <textarea
              rows={3}
              value={revisedCommentsDraft}
              onChange={(e) => setRevisedCommentsDraft(e.target.value)}
              placeholder="Optional updated viewer comments (@User: ...)"
              className="w-full p-2.5 rounded border border-cyan-500/30 bg-[#030916] text-xs font-mono text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviseOpen(false)}
                className="px-3 py-1.5 rounded border border-slate-600 text-xs text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleStageRevisedTranscript()}
                className="px-3 py-1.5 rounded bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                Compare Diff
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
