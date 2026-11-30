import React, { useMemo, useRef, useState } from 'react';
import {
  X,
  FolderSync,
  FolderOpen,
  Sparkles,
  Loader2,
  FileText,
  CheckCircle2,
  Trash2,
  RefreshCw,
  Search,
  Check,
  AlertCircle,
  Link2,
  MapPin,
  ShieldCheck,
  AlertTriangle,
  FolderPlus,
} from 'lucide-react';
import { BrainNode, ConnectedFolder, LifeDomain } from '../types/brain';
import type { SelectedBackendTarget } from '../utils/aiProviderSync';
import { apiFetch } from '../utils/securityClient';
import {
  canUseNativeDirectoryPicker,
  deleteDirectoryHandle,
  FolderScanResult,
  loadDirectoryHandle,
  saveDirectoryHandle,
  ScannedFolderFile,
  scanFromDataTransfer,
  scanFromDirectoryHandle,
  scanFromFileList,
} from '../utils/folderScanner';
import { cacheSessionFile } from '../utils/universalFileReader';
import {
  canCreateChildSubDomain,
  flattenDomainTree,
  getDomainPathLabel,
  MAX_SUBDOMAIN_DEPTH,
} from '../utils/domainHierarchy';
import {
  scanFilesForDomainSuggestions,
  type SuggestedNewDomain,
} from '../utils/domainSuggestion';
import {
  parseBackendErrorResponse,
  parseClientIngestionError,
  type ParsedIngestionError,
} from '../utils/ingestionErrorParser';

export interface AnalyzedFolderItem extends ScannedFolderFile {
  selected: boolean;
  alreadyAdded: boolean;
  analyzed: boolean;
  title: string;
  domainId: string;
  suggestedNewDomain?: SuggestedNewDomain;
  summary: string;
  detectedFormat: string;
  tags: string[];
  locationTag: string;
  analysisReady: boolean;
  infoAssessment: string;
  connectToIds: string[];
  relatedFileIds: string[];
  priority: 'high' | 'medium' | 'low';
  rationale?: string;
}

export interface FolderOverviewSummary {
  detectedTheme: string;
  summary: string;
  recommendedDomainId: string;
  suggestedNewDomain?: SuggestedNewDomain;
  isLocalPreliminary?: boolean;
}

export interface FolderCommitPayload {
  folder: {
    id: string;
    name: string;
    totalFilesFound: number;
    hasLiveHandle: boolean;
    scannedRelativePaths: string[];
    requiredInfoCriteria?: string;
  };
  items: Array<{
    fileId: string;
    relativePath: string;
    title: string;
    domainId: string;
    summary: string;
    content: string;
    tags: string[];
    connectToIds: string[];
    relatedFileIds: string[];
    sourceFileType: string;
    sourceSizeBytes: number;
    sourceLastModified: number;
    locationTag: string;
    analysisReady: boolean;
    infoAssessment: string;
    requiredInfoCriteria?: string;
  }>;
}

interface FolderConnectModalProps {
  domains: LifeDomain[];
  nodes: BrainNode[];
  connectedFolders: ConnectedFolder[];
  activeBackendTarget?: SelectedBackendTarget;
  onClose: () => void;
  onSwitchToFileIngest: () => void;
  onRemoveConnectedFolder: (folderId: string) => void;
  onAddDomain?: (
    name: string,
    color: string,
    description: string,
    parentDomainId?: string
  ) => LifeDomain | null;
  onCommitFolderNodes: (payload: FolderCommitPayload) => void;
  onReportError?: (error: ParsedIngestionError) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const FolderConnectModal: React.FC<FolderConnectModalProps> = ({
  domains,
  nodes,
  connectedFolders,
  activeBackendTarget,
  onClose,
  onSwitchToFileIngest,
  onRemoveConnectedFolder,
  onAddDomain,
  onCommitFolderNodes,
  onReportError,
}) => {
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [activeFolderName, setActiveFolderName] = useState<string>('');
  const [hasLiveHandle, setHasLiveHandle] = useState(false);
  const [requiredInfoCriteria, setRequiredInfoCriteria] = useState('');
  const [scanStats, setScanStats] = useState<{
    totalSeen: number;
    skippedCount: number;
  } | null>(null);

  const [items, setItems] = useState<AnalyzedFolderItem[]>([]);
  const [folderOverview, setFolderOverview] =
    useState<FolderOverviewSummary | null>(null);
  const [filterText, setFilterText] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisProgress, setAnalysisProgress] = useState('');
  const [error, setError] = useState<ParsedIngestionError | null>(null);
  const [showNewDomainForm, setShowNewDomainForm] = useState(false);
  const [customDomName, setCustomDomName] = useState('');
  const [customDomDesc, setCustomDomDesc] = useState('');
  const [customDomColor, setCustomDomColor] = useState('#38bdf8');
  const [customDomParentId, setCustomDomParentId] = useState('');

  const reportModalError = (parsed: ParsedIngestionError, notifyToast = true) => {
    setError(parsed);
    if (notifyToast) {
      onReportError?.(parsed);
    }
  };

  const defaultDomainId =
    domains.find((d) => d.id === 'learning')?.id ?? domains[0]?.id ?? '';

  const applyScanResult = (
    result: FolderScanResult,
    existingFolder?: ConnectedFolder,
    liveHandleFlag = false
  ) => {
    const matchedFolder =
      existingFolder ??
      connectedFolders.find(
        (cf) => cf.name.toLowerCase() === result.folderName.toLowerCase()
      );
    const folderId =
      matchedFolder?.id ??
      `folder-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    if (matchedFolder?.requiredInfoCriteria && !requiredInfoCriteria) {
      setRequiredInfoCriteria(matchedFolder.requiredInfoCriteria);
    }

    const knownPaths = new Set<string>([
      ...(matchedFolder?.ingestedFilePaths ?? []),
      ...nodes
        .filter((n) => n.sourceFolderId === folderId && n.sourcePath)
        .map((n) => n.sourcePath as string),
    ]);

    const localScan = scanFilesForDomainSuggestions(
      result.files.map((file) => ({
        id: file.id,
        fileName: file.fileName,
        relativePath: file.relativePath,
        formatLabel: file.formatLabel,
        contentPreview: file.encoding === 'text' ? file.data : '',
      })),
      domains,
      { folderName: result.folderName }
    );

    const staged: AnalyzedFolderItem[] = result.files.map((file) => {
      if (file.rawFile) {
        cacheSessionFile(folderId, file.relativePath, file.rawFile);
      }

      const alreadyAdded = knownPaths.has(file.relativePath);
      const cleanTitle = file.fileName.replace(/\.[^.]+$/, '');
      const locationTag = `loc:${result.folderName}/${file.relativePath}`;
      const subParts = file.relativePath.split('/');
      const subTag =
        subParts.length > 1
          ? subParts[0].toLowerCase().replace(/[^a-z0-9-]+/g, '-')
          : '';
      const hasSubstantiveData = file.size > 0 && file.encoding !== 'metadata-only';
      const decision = localScan.perFile.get(file.id);

      return {
        ...file,
        selected: !alreadyAdded,
        alreadyAdded,
        analyzed: false,
        title: cleanTitle || file.fileName,
        domainId: decision ? decision.matchedDomainId ?? '' : defaultDomainId,
        suggestedNewDomain: decision?.suggestedNewDomain,
        rationale: decision?.rationale,
        summary: `Connected reference at ${result.folderName}/${file.relativePath} (${file.formatLabel}, ${formatBytes(file.size)})`,
        detectedFormat: file.formatLabel,
        tags: [
          'folder-ref',
          ...(subTag ? [subTag] : []),
          hasSubstantiveData ? 'analysis-ready' : 'needs-info',
          locationTag,
        ],
        locationTag,
        analysisReady: hasSubstantiveData,
        infoAssessment: hasSubstantiveData
          ? 'File readable; click Read & Tag Selected for full AI summary and info check.'
          : 'Large binary metadata only; verify or tag required context.',
        connectToIds: [],
        relatedFileIds: [],
        priority: 'medium',
      };
    });

    const primarySuggestion =
      !localScan.recommendedExistingDomainId && localScan.suggestedNewDomains[0]
        ? localScan.suggestedNewDomains[0]
        : localScan.suggestedNewDomains.length > 0 &&
            localScan.suggestedNewDomains[0].fileIds.length >= Math.ceil(result.files.length / 2)
          ? localScan.suggestedNewDomains[0]
          : undefined;

    const preliminaryOverview: FolderOverviewSummary | null =
      staged.length > 0
        ? {
            detectedTheme: primarySuggestion
              ? `${result.folderName} · Suggested New Domain`
              : `${result.folderName} · Local Domain Scan`,
            summary:
              localScan.recommendedReason ||
              `Scanned ${staged.length} files in "${result.folderName}". Run Read, Summarize & Tag for full AI synthesis.`,
            recommendedDomainId: localScan.recommendedExistingDomainId ?? '',
            ...(primarySuggestion ? { suggestedNewDomain: primarySuggestion } : {}),
            isLocalPreliminary: true,
          }
        : null;

    setActiveFolderId(folderId);
    setActiveFolderName(result.folderName);
    setHasLiveHandle(liveHandleFlag || Boolean(matchedFolder?.hasLiveHandle));
    setScanStats({
      totalSeen: result.totalSeen,
      skippedCount: result.skippedCount,
    });
    setFolderOverview(preliminaryOverview);
    setItems(staged);

    if (staged.length === 0) {
      reportModalError(
        {
          title: 'Path Not Found',
          message: `No readable files were found inside "${result.folderName}" (system junk and build directories like node_modules/.git are skipped automatically).`,
          troubleshootingSteps: [
            'Verify the selected directory contains supported knowledge, code, document, or media files.',
          ],
        },
        false
      );
    }
  };

  const handleConnectNewFolder = async (targetFolder?: ConnectedFolder) => {
    setError(null);
    if (canUseNativeDirectoryPicker()) {
      try {
        setIsScanning(true);
        const win = window as unknown as {
          showDirectoryPicker: (opts?: { mode?: 'read' }) => Promise<{
            name: string;
            kind: 'directory';
          }>;
        };
        const dirHandle = await win.showDirectoryPicker({ mode: 'read' });
        const result = await scanFromDirectoryHandle(dirHandle);
        const folderId =
          targetFolder?.id ??
          connectedFolders.find(
            (cf) => cf.name.toLowerCase() === result.folderName.toLowerCase()
          )?.id ??
          `folder-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        await saveDirectoryHandle(folderId, dirHandle);
        applyScanResult(
          result,
          {
            ...(targetFolder ?? {
              id: folderId,
              name: result.folderName,
              lastScannedAt: '',
              totalFilesFound: 0,
              addedCount: 0,
              ingestedFilePaths: [],
            }),
            id: folderId,
          },
          true
        );
        return;
      } catch (err: unknown) {
        const errName = (err as { name?: string })?.name;
        if (errName === 'AbortError') {
          return;
        }
        reportModalError(parseClientIngestionError(err, 'Folder Access Failed'));
        return;
      } finally {
        setIsScanning(false);
      }
    }

    folderInputRef.current?.click();
  };

  const handleRescanConnectedFolder = async (folder: ConnectedFolder) => {
    setError(null);
    const savedHandle = await loadDirectoryHandle(folder.id);
    if (savedHandle && canUseNativeDirectoryPicker()) {
      try {
        setIsScanning(true);
        const result = await scanFromDirectoryHandle(savedHandle);
        applyScanResult(result, folder, true);
        return;
      } catch (err: unknown) {
        const parsed = parseClientIngestionError(err, 'Folder Re-scan Failed');
        reportModalError({
          ...parsed,
          message:
            parsed.message ||
            `Re-scan permission for "${folder.name}" failed. Re-select the folder below.`,
        });
      } finally {
        setIsScanning(false);
      }
    }

    folderInputRef.current?.click();
  };

  const handleFolderInputChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setError(null);
    setIsScanning(true);
    try {
      const result = await scanFromFileList(fileList);
      applyScanResult(result);
    } catch (err: unknown) {
      reportModalError(parseClientIngestionError(err, 'Folder Scan Failed'));
    } finally {
      setIsScanning(false);
      e.target.value = '';
    }
  };

  const handleFolderDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    setError(null);
    setIsScanning(true);
    try {
      const result = await scanFromDataTransfer(e.dataTransfer);
      applyScanResult(result);
    } catch (err: unknown) {
      reportModalError(parseClientIngestionError(err, 'Folder Drop Failed'));
    } finally {
      setIsScanning(false);
    }
  };

  const selectedItems = useMemo(
    () => items.filter((item) => item.selected),
    [items]
  );

  const visibleItems = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.relativePath.toLowerCase().includes(q) ||
        item.detectedFormat.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [items, filterText]);

  const handleAnalyzeSelected = async () => {
    const targets = selectedItems;
    if (targets.length === 0) return;
    if (activeBackendTarget && !activeBackendTarget.canExecuteViaBackend) {
      reportModalError({
        title: 'AI Engine Not Ready',
        message: activeBackendTarget.reasonIfUnsupported || 'Selected assistant is web-only.',
        troubleshootingSteps: [
          'Open AI Router or the Top Header engine selector to choose an active local or cloud AI model.',
        ],
      });
      return;
    }

    setIsAnalyzing(true);
    setError(null);
    setAnalysisProgress('');

<<<<<<< HEAD
    // Keep requests manageable for local models as well as the HTTP payload limit.
=======
    const isLocalEngine =
      activeBackendTarget?.providerId === 'ollama' ||
      activeBackendTarget?.providerId === 'custom';
    const maxBatchFiles = isLocalEngine ? 3 : 5;
    const maxBatchBytes = isLocalEngine ? 3 * 1024 * 1024 : 6 * 1024 * 1024;

    // Payload-aware chunking so local LLMs and binary/media files remain reliable per HTTP batch
>>>>>>> da709b12c20a1139bb9bb8aaa1ccf92128861162
    const batches: AnalyzedFolderItem[][] = [];
    let currentBatch: AnalyzedFolderItem[] = [];
    let currentBytes = 0;

    for (const item of targets) {
      const weight = item.data.length;
      const isImage = item.mimeType.startsWith('image/') && item.mimeType !== 'image/svg+xml';
      if (
        currentBatch.length > 0 &&
<<<<<<< HEAD
        (isImage || currentBatch.some((f) => f.mimeType.startsWith('image/') && f.mimeType !== 'image/svg+xml') || currentBatch.length >= 3 || currentBytes + weight > 6 * 1024 * 1024)
=======
        (currentBatch.length >= maxBatchFiles || currentBytes + weight > maxBatchBytes)
>>>>>>> da709b12c20a1139bb9bb8aaa1ccf92128861162
      ) {
        batches.push(currentBatch);
        currentBatch = [];
        currentBytes = 0;
      }
      currentBatch.push(item);
      currentBytes += weight;
    }
    if (currentBatch.length > 0) batches.push(currentBatch);

    let latestOverview: FolderOverviewSummary | null = folderOverview;

    try {
      for (let batchIdx = 0; batchIdx < batches.length; batchIdx++) {
        const chunk = batches[batchIdx];
        setAnalysisProgress(
          batches.length > 1
            ? `Reading & Tagging batch ${batchIdx + 1}/${batches.length}...`
            : `Reading & Tagging ${chunk.length} files...`
        );

        const controller = new AbortController();
        const timeoutTimer = window.setTimeout(() => controller.abort(), 195_000);
        let response: Response;
        try {
          response = await apiFetch('/api/brain/analyze-folder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              providerId: activeBackendTarget?.providerId,
              modelId: activeBackendTarget?.modelId,
              customBaseUrl: activeBackendTarget?.customBaseUrl,
              folderName: activeFolderName,
              requiredInfoCriteria: requiredInfoCriteria.trim() || undefined,
              files: chunk.map((f) => ({
                id: f.id,
                fileName: f.fileName,
                relativePath: f.relativePath,
                mimeType: f.mimeType,
                size: f.size,
                encoding: f.encoding,
                data: f.data,
              })),
              domains: domains.map((d) => ({
                id: d.id,
                name: d.name,
                description: d.description,
                ...(d.parentDomainId ? { parentDomainId: d.parentDomainId } : {}),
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
        } finally {
          window.clearTimeout(timeoutTimer);
        }

        if (!response.ok) {
<<<<<<< HEAD
          const jsonFailure = /invalid or incomplete JSON|expected.+(?:array|JSON)|unexpected (?:end|token).*(?:JSON|position)/i.test(String(data.error));
          if (jsonFailure && chunk.length > 1) {
            const midpoint = Math.ceil(chunk.length / 2);
            batches.splice(batchIdx, 1, chunk.slice(0, midpoint), chunk.slice(midpoint));
            batchIdx -= 1;
            continue;
          }
          setError(`${data.error || `Folder analysis failed (${response.status}).`} Batch ${batchIdx + 1}: ${chunk.map((f) => f.relativePath).join(', ')}. Earlier completed batches remain available.`);
=======
          const parsedErr = await parseBackendErrorResponse(
            response,
            'Folder analysis failed'
          );
          reportModalError(parsedErr);
          return;
        }

        const rawBody = await response.text();
        let data: {
          folderOverview?: FolderOverviewSummary;
          analyzedFiles?: Array<{
            fileId: string;
            title: string;
            domainId: string;
            suggestedNewDomain?: SuggestedNewDomain;
            summary: string;
            detectedFormat: string;
            tags: string[];
            locationTag: string;
            analysisReady: boolean;
            infoAssessment: string;
            connectToIds: string[];
            relatedFileIds: string[];
            priority: 'high' | 'medium' | 'low';
            rationale: string;
          }>;
        };
        try {
          data = JSON.parse(rawBody);
        } catch {
          reportModalError({
            title: 'Invalid Server Response',
            message: 'Folder analysis returned an unreadable non-JSON response.',
            details: rawBody.slice(0, 160),
            troubleshootingSteps: [
              'Check the local Second Brain server terminal output and retry.',
            ],
          });
>>>>>>> da709b12c20a1139bb9bb8aaa1ccf92128861162
          return;
        }

        if (batchIdx === 0 && data.folderOverview) {
          latestOverview = {
            ...(data.folderOverview as FolderOverviewSummary),
            isLocalPreliminary: false,
          };
          setFolderOverview(latestOverview);
        }

        const analyzedMap = new Map<
          string,
          {
            fileId: string;
            title: string;
            domainId: string;
            suggestedNewDomain?: SuggestedNewDomain;
            summary: string;
            detectedFormat: string;
            tags: string[];
            locationTag: string;
            analysisReady: boolean;
            infoAssessment: string;
            connectToIds: string[];
            relatedFileIds: string[];
            priority: 'high' | 'medium' | 'low';
            rationale: string;
          }
        >();
        for (const entry of data.analyzedFiles ?? []) {
          analyzedMap.set(entry.fileId, entry);
        }

        setItems((prev) =>
          prev.map((item) => {
            const match = analyzedMap.get(item.id);
            if (!match) return item;
            return {
              ...item,
              analyzed: true,
              title: match.title || item.title,
              domainId:
                match.suggestedNewDomain && !match.domainId
                  ? ''
                  : match.domainId || item.domainId,
              suggestedNewDomain: match.suggestedNewDomain,
              summary: match.summary || item.summary,
              detectedFormat: match.detectedFormat || item.detectedFormat,
              tags: match.tags?.length ? match.tags : item.tags,
              locationTag: match.locationTag || item.locationTag,
              analysisReady: Boolean(match.analysisReady),
              infoAssessment: match.infoAssessment || item.infoAssessment,
              connectToIds: match.connectToIds ?? [],
              relatedFileIds: match.relatedFileIds ?? [],
              priority: match.priority ?? 'medium',
              rationale: match.rationale,
            };
          })
        );
      }
    } catch (err: unknown) {
      reportModalError(parseClientIngestionError(err, 'Folder Analysis Failed'));
    } finally {
      setIsAnalyzing(false);
      setAnalysisProgress('');
    }
  };

  const handleCreateAndApplySuggestedDomain = (
    suggestion: SuggestedNewDomain,
    options?: { onlyFileId?: string; applyToAllMissing?: boolean }
  ) => {
    if (!onAddDomain) return;
    const created = onAddDomain(
      suggestion.name,
      suggestion.color,
      suggestion.description,
      suggestion.parentDomainId
    );
    if (!created) return;

    setFolderOverview((prev) => {
      if (!prev) return prev;
      if (prev.suggestedNewDomain?.tempKey === suggestion.tempKey || options?.applyToAllMissing) {
        return {
          ...prev,
          recommendedDomainId: created.id,
          suggestedNewDomain: undefined,
        };
      }
      return prev;
    });

    setItems((prev) =>
      prev.map((item) => {
        const shouldAssign = options?.onlyFileId
          ? item.id === options.onlyFileId
          : item.suggestedNewDomain?.tempKey === suggestion.tempKey ||
            (options?.applyToAllMissing && !item.domainId);
        if (!shouldAssign) return item;
        return {
          ...item,
          domainId: created.id,
          suggestedNewDomain: undefined,
          rationale: `Assigned to newly created domain "${created.name}".`,
        };
      })
    );
  };

  const handleCreateCustomDomain = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddDomain || !customDomName.trim()) return;
    if (customDomParentId && !canCreateChildSubDomain(customDomParentId, domains)) return;
    const created = onAddDomain(
      customDomName.trim(),
      customDomColor,
      customDomDesc.trim(),
      customDomParentId || undefined
    );
    if (!created) return;

    setFolderOverview((prev) =>
      prev
        ? {
            ...prev,
            recommendedDomainId: created.id,
            suggestedNewDomain: undefined,
          }
        : prev
    );
    setItems((prev) =>
      prev.map((item) =>
        item.selected || !item.domainId || item.suggestedNewDomain
          ? {
              ...item,
              domainId: created.id,
              suggestedNewDomain: undefined,
              rationale: `Assigned to newly created domain "${created.name}".`,
            }
          : item
      )
    );
    setCustomDomName('');
    setCustomDomDesc('');
    setCustomDomParentId('');
    setShowNewDomainForm(false);
  };

  const handleToggleAnalysisReady = (fileId: string) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== fileId) return item;
        const nextReady = !item.analysisReady;
        const cleanedTags = item.tags.filter(
          (t) => t !== 'analysis-ready' && t !== 'needs-info'
        );
        return {
          ...item,
          analysisReady: nextReady,
          tags: [
            ...cleanedTags,
            nextReady ? 'analysis-ready' : 'needs-info',
          ],
        };
      })
    );
  };

  const handleCommit = () => {
    if (!activeFolderId || selectedItems.length === 0) {
      reportModalError({
        title: 'Folder Commit Blocked',
        message: 'Select a valid folder and at least one file before committing.',
      });
      return;
    }

    try {
      const cleanFolder = activeFolderName || 'Connected Folder';
      const autoCreatedByTempKey = new Map<string, string>();
      let fallbackCreatedId = '';

      const resolvedItems = selectedItems.map((item) => {
        let resolvedDomainId = item.domainId;
        const domainExists = Boolean(
          resolvedDomainId && domains.some((d) => d.id === resolvedDomainId)
        );

        if (!domainExists && onAddDomain) {
          const suggestion =
            item.suggestedNewDomain ?? folderOverview?.suggestedNewDomain;
          if (suggestion) {
            const cachedId = autoCreatedByTempKey.get(suggestion.tempKey);
            if (cachedId) {
              resolvedDomainId = cachedId;
            } else {
              const created = onAddDomain(
                suggestion.name,
                suggestion.color,
                suggestion.description,
                suggestion.parentDomainId
              );
              if (created) {
                autoCreatedByTempKey.set(suggestion.tempKey, created.id);
                resolvedDomainId = created.id;
              }
            }
          }
        }

        if (!resolvedDomainId) {
          if (defaultDomainId) {
            resolvedDomainId = defaultDomainId;
          } else if (onAddDomain) {
            if (!fallbackCreatedId) {
              const created = onAddDomain(
                cleanFolder,
                '#38bdf8',
                `Life domain for connected folder "${cleanFolder}".`
              );
              fallbackCreatedId = created?.id ?? 'general';
            }
            resolvedDomainId = fallbackCreatedId;
          } else {
            resolvedDomainId = 'general';
          }
        }

        const referenceContent = [
          `Connected File Reference (Live Location Link — no duplicate copy stored)`,
          `Location: ${cleanFolder}/${item.relativePath}`,
          `Location Tag: ${item.locationTag}`,
          `Format: ${item.detectedFormat} (${item.mimeType}) · ${formatBytes(item.size)}`,
          `Analysis Readiness: ${item.analysisReady ? 'Ready — tagged with required information' : 'Needs additional info tag before analysis'}`,
          item.infoAssessment ? `Info Assessment: ${item.infoAssessment}` : '',
          '',
          `Summary:`,
          item.summary,
        ]
          .filter(Boolean)
          .join('\n');

        return {
          fileId: item.id,
          relativePath: item.relativePath,
          title: item.title.trim() || item.fileName,
          domainId: resolvedDomainId,
          summary:
            item.summary.trim() ||
            `Connected reference at ${cleanFolder}/${item.relativePath}`,
          content: referenceContent,
          tags: item.tags,
          connectToIds: item.connectToIds,
          relatedFileIds: item.relatedFileIds,
          sourceFileType: item.detectedFormat || item.formatLabel,
          sourceSizeBytes: item.size,
          sourceLastModified: item.lastModified,
          locationTag: item.locationTag,
          analysisReady: item.analysisReady,
          infoAssessment: item.infoAssessment,
          requiredInfoCriteria: requiredInfoCriteria.trim() || undefined,
        };
      });

      onCommitFolderNodes({
        folder: {
          id: activeFolderId,
          name: cleanFolder,
          totalFilesFound: items.length,
          hasLiveHandle,
          scannedRelativePaths: selectedItems.map((i) => i.relativePath),
          requiredInfoCriteria: requiredInfoCriteria.trim() || undefined,
        },
        items: resolvedItems,
      });
      onClose();
    } catch (err: unknown) {
      reportModalError(parseClientIngestionError(err, 'Folder Commit Failed'));
    }
  };

  const newCount = items.filter((i) => !i.alreadyAdded).length;
  const analyzedCount = selectedItems.filter((i) => i.analyzed).length;

  return (
    <div className="space-y-4">
      {/* Hidden webkitdirectory input (sync click works inside iframes & all browsers) */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        onChange={handleFolderInputChange}
        className="hidden"
        {...({
          webkitdirectory: '',
          directory: '',
        } as React.InputHTMLAttributes<HTMLInputElement>)}
      />

      {/* Modal Header */}
      <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2.5">
        <div className="flex items-center gap-2">
          <FolderSync className="w-4 h-4 text-cyan-300" />
          <h3 className="text-base font-semibold text-white">
            Connect Folder (Summarize &amp; Tag Location)
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-slate-400 hover:text-white cursor-pointer"
          aria-label="Close folder connection modal"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
        <p className="leading-relaxed">
          Reads <strong className="text-white">any file type</strong> in a folder, creates a lightweight summary, and tags its exact location + required info readiness so matching files can be opened for deep analysis on demand.
        </p>
        <button
          type="button"
          onClick={onSwitchToFileIngest}
          className="text-[11px] text-cyan-300 hover:text-cyan-100 underline-offset-2 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
        >
          Or ingest &amp; convert full copies →
        </button>
      </div>

      {/* Connected Folders Registry */}
      {connectedFolders.length > 0 && (
        <div className="space-y-2">
          <div className="text-[11px] font-semibold tracking-wider text-cyan-300 uppercase">
            Connected Folders ({connectedFolders.length})
          </div>
          <ul className="divide-y divide-cyan-500/15 rounded-lg border border-cyan-500/25 bg-[#051022]/85">
            {connectedFolders.map((folder) => (
              <li
                key={folder.id}
                className="flex items-center justify-between gap-3 px-3 py-2"
              >
                <div className="min-w-0 flex items-center gap-2.5">
                  <FolderOpen className="w-4 h-4 text-cyan-300 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">
                      {folder.name}
                    </div>
                    <div className="text-[11px] text-slate-400 tabular-nums">
                      {folder.addedCount} tagged · {folder.totalFilesFound} scanned · Last sync {folder.lastScannedAt}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleRescanConnectedFolder(folder)}
                    disabled={isScanning}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-cyan-500/35 bg-[#071832] hover:border-cyan-300 text-[11px] font-medium text-cyan-200 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Re-scan</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void deleteDirectoryHandle(folder.id);
                      onRemoveConnectedFolder(folder.id);
                    }}
                    title="Disconnect folder"
                    className="p-1 text-slate-400 hover:text-rose-300 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Optional Required Information Filter for Analysis */}
      <div className="rounded-lg border border-cyan-500/25 bg-[#051022]/85 px-3 py-2.5 space-y-1.5">
        <label className="block text-[11px] font-medium text-cyan-200">
          Required Information to Unlock Analysis (optional)
        </label>
        <input
          type="text"
          value={requiredInfoCriteria}
          onChange={(e) => setRequiredInfoCriteria(e.target.value)}
          placeholder="e.g., architecture specs, financial metrics, API schemas, or leave blank for auto-check"
          className="w-full rounded border border-cyan-500/30 bg-[#040d1d] px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-300"
        />
      </div>

      {/* Dropzone & Folder Picker */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => void handleFolderDrop(e)}
        className={`rounded-xl border border-dashed p-5 transition-colors flex flex-col items-center justify-center gap-2.5 text-center ${
          isDragging
            ? 'border-cyan-300 bg-cyan-500/15'
            : 'border-cyan-400/45 bg-[#051022] hover:bg-cyan-500/5'
        }`}
      >
        {isScanning ? (
          <Loader2 className="w-6 h-6 text-cyan-300 animate-spin" />
        ) : (
          <FolderOpen className="w-6 h-6 text-cyan-300" />
        )}

        <div className="text-xs font-medium text-cyan-100">
          {isScanning
            ? 'Scanning all files in folder...'
            : 'Drag & drop a folder here, or select a pre-existing directory'}
        </div>

        <div className="text-[11px] text-slate-400">
          Reads PDF, DOCX, XLSX, PPTX, images, audio, video, code, archives &amp; text · Skips node_modules &amp; .git
        </div>

        <button
          type="button"
          onClick={() => void handleConnectNewFolder()}
          disabled={isScanning}
          className="mt-0.5 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-cyan-400/55 bg-cyan-500/20 hover:bg-cyan-500/35 text-xs font-semibold text-white cursor-pointer disabled:opacity-55"
        >
          <FolderSync className="w-3.5 h-3.5 text-cyan-200" />
          <span>{activeFolderName ? 'Choose Another Folder' : 'Connect Folder'}</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/45 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-100 space-y-1.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="font-semibold text-rose-200 flex flex-wrap items-center gap-2">
                  <span>{error.title}</span>
                  {error.errorCode && (
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-400/30 text-rose-200">
                      {error.errorCode}
                    </span>
                  )}
                </div>
                <p className="text-rose-100/95 leading-relaxed mt-0.5 break-words">
                  {error.message}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setError(null)}
              className="text-rose-300/80 hover:text-white shrink-0 cursor-pointer"
              aria-label="Dismiss folder error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {error.details && (
            <div className="ml-6 font-mono text-[11px] text-rose-200/80 bg-[#1a0810]/70 border border-rose-500/25 rounded px-2 py-1 break-all">
              {error.details}
            </div>
          )}
          {error.troubleshootingSteps && error.troubleshootingSteps.length > 0 && (
            <ul className="ml-6 list-disc pl-4 space-y-0.5 text-[11px] text-rose-100/85">
              {error.troubleshootingSteps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Scanned Folder Preview & Analysis */}
      {items.length > 0 && (
        <div className="space-y-3 pt-1">
          {/* Folder Scan Header Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-500/20 pb-2">
            <div>
              <div className="text-xs font-semibold text-white">
                {activeFolderName}
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums">
                {items.length} files indexed · {newCount} new · {items.length - newCount} already tagged
                {scanStats && scanStats.skippedCount > 0
                  ? ` · ${scanStats.skippedCount} system/ignored skipped`
                  : ''}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {onAddDomain && (
                <button
                  type="button"
                  onClick={() => setShowNewDomainForm((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-cyan-500/35 bg-[#071832] hover:border-cyan-300 text-[11px] font-medium text-cyan-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>New Domain</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleAnalyzeSelected()}
                disabled={isAnalyzing || selectedItems.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-cyan-400/60 bg-cyan-500/25 hover:bg-cyan-500/40 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                {isAnalyzing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-cyan-200" />
                )}
                <span>
                  {isAnalyzing
                    ? analysisProgress || 'Reading & Tagging...'
                    : `Read, Summarize & Tag (${selectedItems.length})`}
                </span>
              </button>
            </div>
          </div>

          {/* Domain Recommendation & Folder Synthesis Overview */}
          {(folderOverview || items.some((i) => i.suggestedNewDomain && !i.domainId)) && (() => {
            const extraSuggestionsMap = new Map<string, { suggestion: SuggestedNewDomain; count: number }>();
            for (const it of items) {
              if (it.suggestedNewDomain && !it.domainId) {
                if (folderOverview?.suggestedNewDomain?.tempKey === it.suggestedNewDomain.tempKey) {
                  continue;
                }
                const existing = extraSuggestionsMap.get(it.suggestedNewDomain.tempKey);
                if (existing) {
                  existing.count += 1;
                } else {
                  extraSuggestionsMap.set(it.suggestedNewDomain.tempKey, {
                    suggestion: it.suggestedNewDomain,
                    count: 1,
                  });
                }
              }
            }
            const extraSuggestions = Array.from(extraSuggestionsMap.values());
            const recExisting = folderOverview?.recommendedDomainId
              ? domains.find((d) => d.id === folderOverview.recommendedDomainId)
              : undefined;
            const primarySuggestion = folderOverview?.suggestedNewDomain;
            const primaryParentLabel = primarySuggestion?.parentDomainId
              ? getDomainPathLabel(primarySuggestion.parentDomainId, domains)
              : null;

            return (
              <div className="rounded-lg border border-cyan-400/35 bg-cyan-500/10 p-3 space-y-2">
                {folderOverview && (
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-cyan-100">
                        {folderOverview.detectedTheme}
                      </span>
                      {recExisting && (
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[11px] text-cyan-200">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: recExisting.color }}
                            />
                            <span>
                              Recommended Domain:{' '}
                              <strong className="text-white">
                                {getDomainPathLabel(recExisting.id, domains)}
                              </strong>
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setItems((prev) =>
                                prev.map((it) =>
                                  it.selected
                                    ? {
                                        ...it,
                                        domainId: recExisting.id,
                                        suggestedNewDomain: undefined,
                                      }
                                    : it
                                )
                              )
                            }
                            className="px-2 py-0.5 rounded border border-cyan-400/45 bg-cyan-500/20 hover:bg-cyan-500/35 text-[10px] font-semibold text-white cursor-pointer whitespace-nowrap shrink-0"
                          >
                            Apply to Selected
                          </button>
                        </div>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-200 leading-relaxed">
                      {folderOverview.summary}
                    </p>
                  </div>
                )}

                {primarySuggestion && (
                  <div className="rounded-md border border-emerald-400/40 bg-emerald-500/10 px-2.5 py-2 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: primarySuggestion.color }}
                        />
                        <span className="text-[11px] font-medium text-emerald-200 whitespace-nowrap">
                          {primaryParentLabel ? 'Suggested Sub-Domain:' : 'Suggested New Domain:'}
                        </span>
                        <input
                          type="text"
                          value={primarySuggestion.name}
                          onChange={(e) => {
                            const nextName = e.target.value;
                            setFolderOverview((prev) =>
                              prev?.suggestedNewDomain
                                ? {
                                    ...prev,
                                    suggestedNewDomain: {
                                      ...prev.suggestedNewDomain,
                                      name: nextName,
                                    },
                                  }
                                : prev
                            );
                            setItems((prev) =>
                              prev.map((it) =>
                                it.suggestedNewDomain?.tempKey === primarySuggestion.tempKey
                                  ? {
                                      ...it,
                                      suggestedNewDomain: {
                                        ...it.suggestedNewDomain,
                                        name: nextName,
                                      },
                                    }
                                  : it
                              )
                            );
                          }}
                          aria-label="Suggested folder domain name"
                          className="min-w-[130px] flex-1 max-w-[230px] rounded border border-emerald-400/45 bg-[#040d1d] px-2 py-0.5 text-xs font-semibold text-white focus:outline-none focus:border-emerald-300"
                        />
                      </div>
                      {onAddDomain && (
                        <button
                          type="button"
                          onClick={() =>
                            handleCreateAndApplySuggestedDomain(primarySuggestion, {
                              applyToAllMissing: true,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-400/60 bg-emerald-500/25 hover:bg-emerald-500/40 text-[11px] font-semibold text-white cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <FolderPlus className="w-3 h-3" />
                          <span>Create &amp; Apply to Folder</span>
                        </button>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-300 leading-snug">
                      {primaryParentLabel && (
                        <span className="text-emerald-300">Under {primaryParentLabel} · </span>
                      )}
                      {primarySuggestion.reason}
                    </div>
                  </div>
                )}

                {extraSuggestions.map(({ suggestion, count }) => {
                  const pLabel = suggestion.parentDomainId
                    ? getDomainPathLabel(suggestion.parentDomainId, domains)
                    : null;
                  return (
                    <div
                      key={suggestion.tempKey}
                      className="rounded-md border border-emerald-400/30 bg-emerald-500/5 px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="text-[11px] text-slate-200 min-w-0">
                        <span className="text-emerald-200 font-medium">
                          {pLabel ? `Sub-Domain under ${pLabel}: ` : 'Additional Domain: '}
                        </span>
                        <strong className="text-white">{suggestion.name}</strong>{' '}
                        <span className="text-slate-400 tabular-nums">({count} files)</span>
                      </div>
                      {onAddDomain && (
                        <button
                          type="button"
                          onClick={() => handleCreateAndApplySuggestedDomain(suggestion)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-400/50 bg-emerald-500/20 hover:bg-emerald-500/35 text-[10px] font-semibold text-white cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <FolderPlus className="w-3 h-3" />
                          <span>Create &amp; Assign</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })()}

          {/* Inline Custom Domain Creator */}
          {showNewDomainForm && onAddDomain && (
            <form
              onSubmit={handleCreateCustomDomain}
              className="rounded-lg border border-cyan-400/40 bg-[#051022] p-3 space-y-2"
            >
              <div className="flex items-center justify-between text-xs font-semibold text-cyan-200">
                <span>Create Life Domain or Sub-Domain (up to L{MAX_SUBDOMAIN_DEPTH})</span>
                <button
                  type="button"
                  onClick={() => setShowNewDomainForm(false)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  required
                  value={customDomName}
                  onChange={(e) => setCustomDomName(e.target.value)}
                  placeholder="Domain name..."
                  className="flex-1 min-w-[140px] rounded border border-cyan-500/30 bg-[#040d1d] px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
                />
                <select
                  value={customDomParentId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setCustomDomParentId(pid);
                    const p = domains.find((d) => d.id === pid);
                    if (p) setCustomDomColor(p.color);
                  }}
                  className="rounded border border-cyan-500/30 bg-[#040d1d] px-2 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
                >
                  <option value="">Main Domain (Top Level)</option>
                  {flattenDomainTree(domains).map(({ domain: d, depth, indentLabel }) => {
                    const atMax = depth >= MAX_SUBDOMAIN_DEPTH;
                    return (
                      <option key={d.id} value={d.id} disabled={atMax}>
                        {indentLabel}{atMax ? ' — Max L5' : ''}
                      </option>
                    );
                  })}
                </select>
                <input
                  type="color"
                  value={customDomColor}
                  onChange={(e) => setCustomDomColor(e.target.value)}
                  className="w-9 h-7 rounded border border-cyan-500/30 bg-[#040d1d] cursor-pointer"
                />
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customDomDesc}
                  onChange={(e) => setCustomDomDesc(e.target.value)}
                  placeholder="Focus description (optional)..."
                  className="flex-1 rounded border border-cyan-500/30 bg-[#040d1d] px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded border border-cyan-400/50 bg-cyan-500/25 hover:bg-cyan-500/40 text-xs font-semibold text-white cursor-pointer whitespace-nowrap shrink-0"
                >
                  Create &amp; Apply
                </button>
              </div>
            </form>
          )}

          {/* Filter & Bulk Selection Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Filter by file name, location, format, or tag..."
                className="w-full rounded-lg border border-cyan-500/25 bg-[#040d1d] pl-8 pr-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
              />
            </div>

            <div className="flex items-center gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() =>
                  setItems((prev) => prev.map((i) => ({ ...i, selected: true })))
                }
                className="px-2 py-1 rounded border border-cyan-500/25 bg-[#061428] hover:border-cyan-400 text-slate-200 cursor-pointer"
              >
                Select All
              </button>
              <button
                type="button"
                onClick={() =>
                  setItems((prev) =>
                    prev.map((i) => ({ ...i, selected: !i.alreadyAdded }))
                  )
                }
                className="px-2 py-1 rounded border border-cyan-500/25 bg-[#061428] hover:border-cyan-400 text-slate-200 cursor-pointer"
              >
                New Only
              </button>
              <button
                type="button"
                onClick={() =>
                  setItems((prev) => prev.map((i) => ({ ...i, selected: false })))
                }
                className="px-2 py-1 rounded border border-cyan-500/25 bg-[#061428] hover:border-cyan-400 text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>

          {/* Scanned / Analyzed File List */}
          <ul className="space-y-2 max-h-64 overflow-y-auto pr-1">
            {visibleItems.map((item) => {
              const domain = domains.find((d) => d.id === item.domainId);
              const existingLinkTitles = item.connectToIds
                .map((id) => nodes.find((n) => n.id === id)?.title)
                .filter(Boolean);
              const siblingLinkTitles = item.relatedFileIds
                .map((id) => items.find((other) => other.id === id)?.title)
                .filter(Boolean);

              return (
                <li
                  key={item.id}
                  className={`rounded-lg border p-3 space-y-1.5 transition-colors ${
                    item.selected
                      ? 'border-cyan-500/35 bg-[#051022]/95'
                      : 'border-slate-800 bg-[#040b18]/70 opacity-65'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() =>
                          setItems((prev) =>
                            prev.map((f) =>
                              f.id === item.id ? { ...f, selected: !f.selected } : f
                            )
                          )
                        }
                        aria-label={`Toggle ${item.fileName}`}
                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 cursor-pointer ${
                          item.selected
                            ? 'border-cyan-400 bg-cyan-500/30 text-cyan-100'
                            : 'border-slate-600 bg-transparent text-transparent'
                        }`}
                      >
                        <Check className="w-3 h-3 stroke-[3]" />
                      </button>

                      <FileText className="w-3.5 h-3.5 text-cyan-300 shrink-0" />

                      <input
                        type="text"
                        value={item.title}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((f) =>
                              f.id === item.id ? { ...f, title: e.target.value } : f
                            )
                          )
                        }
                        className="flex-1 min-w-0 bg-transparent text-xs font-semibold text-white border-b border-transparent focus:border-cyan-400 focus:outline-none"
                      />
                    </div>

                    <div className="flex items-center gap-2 shrink-0 text-[10px]">
                      <button
                        type="button"
                        onClick={() => handleToggleAnalysisReady(item.id)}
                        title="Toggle whether this file is tagged as having the required information for analysis"
                        className={`inline-flex items-center gap-1 font-medium cursor-pointer ${
                          item.analysisReady ? 'text-emerald-300' : 'text-amber-300'
                        }`}
                      >
                        {item.analysisReady ? (
                          <ShieldCheck className="w-3 h-3" />
                        ) : (
                          <AlertTriangle className="w-3 h-3" />
                        )}
                        <span>{item.analysisReady ? 'Analysis-Ready' : 'Needs Info'}</span>
                      </button>
                      {item.alreadyAdded && (
                        <span className="text-amber-300 font-medium">
                          Already Tagged
                        </span>
                      )}
                      {item.analyzed && (
                        <span className="inline-flex items-center gap-1 text-cyan-300 font-medium">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Summarized</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pl-6">
                    <div className="inline-flex items-center gap-1.5">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{
                          backgroundColor:
                            domain?.color ?? item.suggestedNewDomain?.color ?? '#38bdf8',
                        }}
                      />
                      <select
                        value={item.domainId}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((f) =>
                              f.id === item.id
                                ? {
                                    ...f,
                                    domainId: e.target.value,
                                    suggestedNewDomain: e.target.value
                                      ? undefined
                                      : f.suggestedNewDomain,
                                  }
                                : f
                            )
                          )
                        }
                        className="rounded border border-cyan-500/30 bg-[#040d1d] px-2 py-0.5 text-[11px] text-slate-100 focus:outline-none focus:border-cyan-300"
                      >
                        {item.suggestedNewDomain && !item.domainId && (
                          <option value="">
                            New Domain: {item.suggestedNewDomain.name}
                          </option>
                        )}
                        {domains.length === 0 && !item.suggestedNewDomain && (
                          <option value="">
                            {activeFolderName || 'Folder Domain'} (auto-create)
                          </option>
                        )}
                        {flattenDomainTree(domains).map(({ domain: d, indentLabel }) => (
                          <option key={d.id} value={d.id}>
                            {indentLabel}
                          </option>
                        ))}
                      </select>
                      {item.suggestedNewDomain && !item.domainId && onAddDomain && (
                        <button
                          type="button"
                          onClick={() =>
                            handleCreateAndApplySuggestedDomain(
                              item.suggestedNewDomain!,
                              { onlyFileId: item.id }
                            )
                          }
                          className="px-1.5 py-0.5 rounded border border-emerald-400/50 bg-emerald-500/20 hover:bg-emerald-500/35 text-[10px] font-medium text-emerald-100 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          + Create
                        </button>
                      )}
                    </div>

                    <span className="inline-flex items-center gap-1 text-[10px] font-mono text-cyan-200/85 truncate">
                      <MapPin className="w-3 h-3 text-cyan-400 shrink-0" />
                      <span>
                        {item.locationTag} · {item.detectedFormat} · {formatBytes(item.size)}
                      </span>
                    </span>
                  </div>

                  <p className="text-[11px] text-slate-300/90 leading-snug pl-6">
                    {item.summary}
                  </p>

                  {(item.analyzed || item.rationale) && (
                    <div className="text-[10px] text-cyan-200/80 pl-6 pt-1 border-t border-cyan-500/15 space-y-0.5">
                      {item.analyzed && item.infoAssessment && (
                        <div className="text-slate-300">
                          Info Check: {item.infoAssessment}
                        </div>
                      )}
                      {item.analyzed && item.tags.length > 0 && (
                        <div className="text-slate-400">
                          Tags: {item.tags.filter((t) => !t.startsWith('loc:')).join(' · ')}
                        </div>
                      )}
                      {item.rationale && <div>Why: {item.rationale}</div>}
                      {item.analyzed &&
                        (existingLinkTitles.length > 0 ||
                          siblingLinkTitles.length > 0) && (
                          <div className="inline-flex items-center gap-1 flex-wrap text-cyan-200">
                            <Link2 className="w-3 h-3 shrink-0" />
                            <span>
                              Links:{' '}
                              {[...existingLinkTitles, ...siblingLinkTitles].join(
                                ' · '
                              )}
                            </span>
                          </div>
                        )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Footer Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-cyan-500/20">
        <div className="text-[11px] text-slate-400 tabular-nums">
          {items.length > 0
            ? `${selectedItems.length} selected (${analyzedCount} summarized & location-tagged)`
            : 'Connect a folder to summarize files & tag their locations'}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={selectedItems.length === 0 || isAnalyzing}
            onClick={handleCommit}
            className="px-4 py-1.5 rounded-lg border border-cyan-300/60 bg-cyan-500/25 hover:bg-cyan-500/40 text-xs font-semibold text-white disabled:opacity-45 cursor-pointer"
          >
            Connect &amp; Add {selectedItems.length > 0 ? `(${selectedItems.length}) ` : ''}References
          </button>
        </div>
      </div>
    </div>
  );
};
