import React, { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import {
  Brain,
  Minus,
  Plus,
  Crosshair,
  Sparkles,
  Search,
  ArrowUpRight,
  Orbit,
  Waves,
  Flame,
} from 'lucide-react';
import * as d3 from 'd3';
import { BrainNode, LifeDomain, MapViewMode, WorkspaceMode } from '../types/brain';
import {
  computeNetworkDensityAnalysis,
  createDensityColorScale,
  DENSITY_VIEWBOX,
} from '../utils/networkDensity';
import { getDomainDescendantIds, getDomainPathLabel } from '../utils/domainHierarchy';
import { normalizeTag } from '../utils/autoTagger';
import type { SelectedBackendTarget } from '../utils/aiProviderSync';
import { loadDirectoryHandle } from '../utils/folderScanner';
import { cacheSessionFile, getSessionFile, readBrowserFilePayload, resolveFileFromDirectoryHandle, type DirectoryHandleForRead, type UniversalFilePayload } from '../utils/universalFileReader';

function ListTagEditor({ node, domains, nodes, target, onSave }: {
  node: BrainNode; domains: LifeDomain[]; nodes: BrainNode[]; target: SelectedBackendTarget;
  onSave: (node: BrainNode, tags: string[]) => Promise<void>;
}) {
  const [draft, setDraft] = useState(node.tags.join(', '));
  const [review, setReview] = useState<{ proposedTags: string[]; keep: string[]; add: string[]; remove: string[]; reason: string; evidenceInfo?: { source: string; truncated: boolean }; usedProvider?: { providerName: string; modelId: string } } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [needsFile, setNeedsFile] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => { setDraft(node.tags.join(', ')); }, [node.id, node.tags.join('\u0000')]);
  const tags = () => Array.from(new Set(draft.split(',').map((t) => normalizeTag(t)).filter(Boolean)));
  const save = async () => {
    setBusy(true); setMessage('');
    try { await onSave(node, tags()); setMessage('Saved'); }
    catch (err) { setMessage(err instanceof Error ? err.message : 'Unable to save tags'); }
    finally { setBusy(false); }
  };
  const check = async (pickedFile?: File) => {
    if (!target.canExecuteViaBackend) { setMessage(target.reasonIfUnsupported || 'Select an available AI model.'); return; }
    setBusy(true); setMessage(''); setReview(null);
    try {
      let sourceContent: string | undefined;
      let sourceFile: UniversalFilePayload | undefined;
      if (node.ingestionMode === 'connected-reference' && !node.vaultRelativePath) {
        if (!node.sourceFolderId || !node.sourcePath) throw new Error('The source location is missing. Reconnect the folder to review this file.');
        let file = pickedFile ?? getSessionFile(node.sourceFolderId, node.sourcePath);
        if (!file) {
          const handle = await loadDirectoryHandle(node.sourceFolderId) as DirectoryHandleForRead | null;
          if (handle) {
            try { file = await resolveFileFromDirectoryHandle(handle, node.sourcePath); }
            catch { /* Offer manual file selection when the handle is unavailable. */ }
          }
          if (!file) { setNeedsFile(true); throw new Error('The source file is unavailable. Select it below to review its content.'); }
        }
        const expectedName = node.sourcePath.replace(/\\/g, '/').split('/').pop();
        if (pickedFile && expectedName && pickedFile.name !== expectedName) { setNeedsFile(true); throw new Error(`Select the source file named "${expectedName}".`); }
        cacheSessionFile(node.sourceFolderId, node.sourcePath, file);
        setNeedsFile(false);
        const extracted = await readBrowserFilePayload(file, node.sourcePath);
        if (extracted.encoding === 'text') sourceContent = extracted.data;
        else if (extracted.encoding === 'base64' && extracted.mimeType.startsWith('image/')) sourceFile = extracted;
        else throw new Error('Tag review needs readable text or a supported image. This file could not be prepared for review.');
      }
      const payload = {
        providerId: target.providerId, modelId: target.modelId, customBaseUrl: target.customBaseUrl,
        node: { ...node, tags: tags() },
        sourceContent,
        sourceFile,
        domains: domains.map(({ id, name }) => ({ id, name })),
        candidateNodes: nodes.filter((n) => n.kind !== 'core' && n.kind !== 'hub').slice(0, 80).map(({ id, title, domainId, kind, tags, links }) => ({ id, title, domainId, kind, tags, links })),
      };
      const request = (confirmCloudSend: boolean) => fetch('/api/brain/tag-review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, confirmCloudSend }) });
      let response = await request(false);
      let result = await response.json();
      if (response.status === 409 && result.requiresCloudConfirmation) {
        if (!window.confirm(`Send this note's content${sourceFile ? ', including the source image,' : ''} and tag vocabulary to ${result.preview?.providerName || target.displayName} for review?`)) return;
        response = await request(true); result = await response.json();
      }
      if (!response.ok) throw new Error(result.error || 'AI tag check failed');
      if (result.status === 'needs-information') { setMessage(result.reason); return; }
      setReview(result);
    } catch (err) { setMessage(err instanceof Error ? err.message : 'AI tag check failed'); }
    finally { setBusy(false); }
  };
  return <div className="min-w-[230px] space-y-1" onClick={(e) => e.stopPropagation()}>
    <input ref={fileInput} type="file" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void check(file); }} />
    <input aria-label={`Applied tags for ${node.title}`} value={draft} onChange={(e) => { setDraft(e.target.value); setMessage(''); }} placeholder="Comma-separated tags" className="w-full rounded border border-cyan-500/30 bg-[#030916] px-2 py-1 text-xs text-white" />
    <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void save()} className="text-cyan-200 hover:text-white disabled:opacity-50">Save tags</button><button type="button" disabled={busy} onClick={() => void check()} className="text-purple-200 hover:text-white disabled:opacity-50">{busy ? 'Working…' : 'AI tag check'}</button></div>
    {review && <div className="rounded border border-cyan-500/30 p-2 space-y-1 text-[11px] text-slate-200">
      <div className="text-cyan-200">Proposed: {review.proposedTags.join(', ') || '(none)'}</div>
      <div>Keep: {review.keep.join(', ') || 'none'} · Add: {review.add.join(', ') || 'none'} · Remove: {review.remove.join(', ') || 'none'}</div>
      <div>{review.reason}</div>
      {review.usedProvider && <div className="text-slate-400">{review.usedProvider.providerName} · {review.usedProvider.modelId}</div>}
      {review.evidenceInfo && <div className="text-slate-400">Content: {review.evidenceInfo.source}{review.evidenceInfo.truncated ? ' · representative excerpts' : ''}</div>}
      <div className="flex gap-2"><button type="button" className="text-cyan-200" onClick={() => { setDraft(review.proposedTags.join(', ')); setReview(null); setMessage('Review the edit box, then save tags.'); }}>Use proposal</button><button type="button" className="text-slate-400" onClick={() => setReview(null)}>Dismiss</button></div>
    </div>}
    {message && <div role="status" className="text-[11px] text-amber-200">{message}</div>}
    {needsFile && <button type="button" disabled={busy} onClick={() => fileInput.current?.click()} className="text-xs text-cyan-200 underline">Select source file</button>}
  </div>;
}

interface KnowledgeMapCanvasProps {
  nodes: BrainNode[];
  domains: LifeDomain[];
  viewMode: MapViewMode;
  selectedDomainFilter: string | null;
  onClearDomainFilter: () => void;
  searchQuery: string;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
  onMoveNodes: (positions: Array<{ id: string; x: number; y: number }>) => void;
  onClearConnections: () => void;
  activeBackendTarget: SelectedBackendTarget;
  onSaveTags: (node: BrainNode, tags: string[]) => Promise<void>;
  onQuickCreateInDomain: (domainId: string) => void;
  workspaceMode?: WorkspaceMode;
  onAddFirstNote?: () => void;
  onAddFirstDomain?: () => void;
  onOpenVaultTab?: () => void;
  onOpenSimulationTab?: () => void;
}

export const KnowledgeMapCanvas: React.FC<KnowledgeMapCanvasProps> = ({
  nodes,
  domains,
  viewMode,
  selectedDomainFilter,
  onClearDomainFilter,
  searchQuery,
  selectedNodeId,
  onSelectNode,
  onMoveNodes,
  onClearConnections,
  activeBackendTarget,
  onSaveTags,
  onQuickCreateInDomain,
  workspaceMode,
  onAddFirstNote,
  onAddFirstDomain,
  onOpenVaultTab,
  onOpenSimulationTab,
}) => {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [is3D, setIs3D] = useState(false);
  const [nodeLimit, setNodeLimit] = useState<'all' | 30 | 20>('all');
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [listFilter, setListFilter] = useState('');
  const [isLivingMotion, setIsLivingMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  });
  const [motionState, setMotionState] = useState({ angle: 0, phase: 0 });
  const [showNetworkDensity, setShowNetworkDensity] = useState(false);
  const [densityBandwidth, setDensityBandwidth] = useState(44);

  const svgRef = useRef<SVGSVGElement>(null);
  const densityLayerRef = useRef<SVGGElement>(null);
  const motionRef = useRef({
    angle: 0,
    phase: 0,
    lastTs: 0,
    hovered: false,
    dragging: false,
  });
  const springRef = useRef<
    Map<string, { dx: number; dy: number; vx: number; vy: number }>
  >(new Map());
  const dragState = useRef<{
    type: 'pan' | 'node';
    nodeId?: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    group?: Array<{ id: string; x: number; y: number }>;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    motionRef.current.hovered = Boolean(hoveredNodeId);
  }, [hoveredNodeId]);

  const triggerSpringBounce = useCallback(
    (centerNodeId?: string, strength = 1) => {
      const springs = springRef.current;
      const nodesById = new Map(nodes.map((n) => [n.id, n]));
      const centerNode = centerNodeId ? nodesById.get(centerNodeId) : null;

      nodes.forEach((n, idx) => {
        if (n.kind === 'core') return;
        const existing = springs.get(n.id) ?? { dx: 0, dy: 0, vx: 0, vy: 0 };

        if (centerNode) {
          const isDirect =
            n.id === centerNode.id || centerNode.links.includes(n.id);
          if (!isDirect) return;
          const dx = n.x - centerNode.x;
          const dy = n.y - centerNode.y;
          const dist = Math.max(24, Math.hypot(dx, dy));
          const impulse = (n.id === centerNode.id ? 4.5 : 3.2) * strength;
          const angle =
            n.id === centerNode.id ? (idx * 1.7) % (Math.PI * 2) : Math.atan2(dy, dx);
          existing.vx += Math.cos(angle) * impulse;
          existing.vy += Math.sin(angle) * impulse;
          if (n.id === centerNode.id && dist > 0) {
            existing.dy -= 2.5 * strength;
          }
        } else {
          const radAngle = Math.atan2(n.y, n.x);
          const radialPulse = (n.kind === 'hub' ? 3.2 : 4.6) * strength;
          const tangential = (idx % 2 === 0 ? 1 : -1) * 1.8 * strength;
          existing.vx +=
            Math.cos(radAngle) * radialPulse - Math.sin(radAngle) * tangential;
          existing.vy +=
            Math.sin(radAngle) * radialPulse + Math.cos(radAngle) * tangential;
        }
        springs.set(n.id, existing);
      });
    },
    [nodes]
  );

  useEffect(() => {
    if (viewMode !== 'graph' || !isLivingMotion) return;
    let rafId = 0;
    motionRef.current.lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - motionRef.current.lastTs) / 1000));
      motionRef.current.lastTs = now;

      // Pause angular drift while hovering or dragging a node so clicks/drags stay effortless
      const pauseRotation =
        motionRef.current.hovered || motionRef.current.dragging;
      if (!pauseRotation) {
        motionRef.current.angle =
          (motionRef.current.angle + dt * 0.065) % (Math.PI * 2);
      }
      motionRef.current.phase += dt * 2.1;

      // Step damped spring bounce offsets
      const springs = springRef.current;
      springs.forEach((sp, id) => {
        const ax = -sp.dx * 18 - sp.vx * 3.8;
        const ay = -sp.dy * 18 - sp.vy * 3.8;
        sp.vx += ax * dt;
        sp.vy += ay * dt;
        sp.dx += sp.vx * dt;
        sp.dy += sp.vy * dt;

        // Soft boundary bounce if displaced outside cosmic ellipse
        const node = nodes.find((n) => n.id === id);
        if (node) {
          const testX = node.x + sp.dx;
          const testY = node.y + sp.dy;
          if (Math.abs(testX) > 425) sp.vx *= -0.75;
          if (Math.abs(testY) > 300) sp.vy *= -0.75;
        }

        if (
          Math.abs(sp.dx) < 0.02 &&
          Math.abs(sp.dy) < 0.02 &&
          Math.abs(sp.vx) < 0.02 &&
          Math.abs(sp.vy) < 0.02
        ) {
          springs.delete(id);
        }
      });

      setMotionState({
        angle: motionRef.current.angle,
        phase: motionRef.current.phase,
      });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [viewMode, isLivingMotion, nodes]);

  const domainMap = useMemo(() => {
    const map = new Map<string, LifeDomain>();
    for (const d of domains) map.set(d.id, d);
    return map;
  }, [domains]);

  const selectedFilterIds = useMemo(() => {
    if (!selectedDomainFilter) return null;
    return getDomainDescendantIds(selectedDomainFilter, domains);
  }, [selectedDomainFilter, domains]);

  const visibleNodes = useMemo(() => {
    let list = [...nodes];
    if (nodeLimit !== 'all') {
      const sorted = [...list].sort((a, b) => {
        if (a.kind === 'core') return -1;
        if (b.kind === 'core') return 1;
        if (a.kind === 'hub' && b.kind !== 'hub') return -1;
        if (b.kind === 'hub' && a.kind !== 'hub') return 1;
        return b.importance - a.importance;
      });
      list = sorted.slice(0, nodeLimit);
    }
    return list;
  }, [nodes, nodeLimit]);

  const visibleIdSet = useMemo(
    () => new Set(visibleNodes.map((n) => n.id)),
    [visibleNodes]
  );

  const nodeMap = useMemo(() => {
    const map = new Map<string, BrainNode>();
    for (const n of visibleNodes) map.set(n.id, n);
    return map;
  }, [visibleNodes]);

  // Deduplicated edges
  const edges = useMemo(() => {
    const seen = new Set<string>();
    const result: { from: BrainNode; to: BrainNode; key: string }[] = [];
    for (const node of visibleNodes) {
      for (const targetId of node.links) {
        if (!visibleIdSet.has(targetId)) continue;
        const target = nodeMap.get(targetId);
        if (!target) continue;
        const key = [node.id, target.id].sort().join('::');
        if (!seen.has(key)) {
          seen.add(key);
          result.push({ from: node, to: target, key });
        }
      }
    }
    return result;
  }, [visibleNodes, visibleIdSet, nodeMap]);

  // Compute live rotated + bouncing coordinates for every visible node
  const animatedPositions = useMemo(() => {
    const posMap = new Map<string, { x: number; y: number }>();
    const cosA = isLivingMotion ? Math.cos(motionState.angle) : 1;
    const sinA = isLivingMotion ? Math.sin(motionState.angle) : 0;

    visibleNodes.forEach((node, idx) => {
      if (!isLivingMotion) {
        posMap.set(node.id, { x: node.x, y: node.y });
        return;
      }

      if (node.kind === 'core') {
        const coreBobY = Math.sin(motionState.phase * 0.9) * 2.5;
        posMap.set(node.id, { x: node.x, y: node.y + coreBobY });
        return;
      }

      // Rotate base position smoothly around YOU core
      const rotX = node.x * cosA - node.y * sinA;
      const rotY = node.x * sinA + node.y * cosA;

      // Bouncing harmonic wave seeded per node
      const seed = idx * 1.37 + (node.title.length % 5) * 0.6;
      const amp = node.kind === 'hub' ? 4.2 : node.kind === 'bridge' ? 5.2 : 6.4;
      const bounceY = Math.abs(Math.sin(motionState.phase * 0.85 + seed)) * -amp + amp * 0.45;
      const swayX = Math.cos(motionState.phase * 0.65 + seed * 1.2) * (amp * 0.55);

      const spring = springRef.current.get(node.id);
      const spX = spring ? spring.dx * 10 : 0;
      const spY = spring ? spring.dy * 10 : 0;

      posMap.set(node.id, {
        x: rotX + swayX + spX,
        y: rotY + bounceY + spY,
      });
    });

    return posMap;
  }, [visibleNodes, isLivingMotion, motionState]);

  const getNodePos = (node: BrainNode) =>
    animatedPositions.get(node.id) ?? { x: node.x, y: node.y };

  const activeHighlightId = hoveredNodeId || selectedNodeId;
  const highlightedIds = useMemo(() => {
    if (!activeHighlightId) return null;
    const active = nodeMap.get(activeHighlightId);
    if (!active) return null;
    return new Set([active.id, ...active.links]);
  }, [activeHighlightId, nodeMap]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const isNodeFocused = (node: BrainNode) => {
    if (highlightedIds) {
      return highlightedIds.has(node.id);
    }
    if (selectedFilterIds) {
      return node.kind === 'core' || selectedFilterIds.has(node.domainId);
    }
    if (normalizedQuery) {
      return (
        node.kind === 'core' ||
        node.title.toLowerCase().includes(normalizedQuery) ||
        node.tags.some((t) => t.toLowerCase().includes(normalizedQuery))
      );
    }
    return true;
  };

  const densityAnalysis = useMemo(() => {
    if (!showNetworkDensity || viewMode !== 'graph') return null;
    return computeNetworkDensityAnalysis(visibleNodes, domains, {
      bandwidth: densityBandwidth,
      thresholds: 12,
      selectedDomainIds: selectedFilterIds,
    });
  }, [showNetworkDensity, viewMode, visibleNodes, domains, densityBandwidth, selectedFilterIds]);

  useEffect(() => {
    const groupEl = densityLayerRef.current;
    if (!groupEl) return;
    const layer = d3.select(groupEl);

    if (viewMode !== 'graph' || !showNetworkDensity || !densityAnalysis) {
      layer.selectAll('*').remove();
      return;
    }

    const colorScale = createDensityColorScale(densityAnalysis.maxContourValue);
    const geoPath = d3.geoPath();

    // 1. D3 Contour Density Heatmap Polygons
    const contourGroup = layer
      .selectAll<SVGGElement, number>('g.density-contours')
      .data([1])
      .join('g')
      .attr('class', 'density-contours')
      .attr('transform', `translate(${DENSITY_VIEWBOX.minX}, ${DENSITY_VIEWBOX.minY})`)
      .attr('filter', 'url(#densityHeatmapBlur)')
      .attr('pointer-events', 'none');

    contourGroup
      .selectAll<SVGPathElement, d3.ContourMultiPolygon>('path.density-contour')
      .data(densityAnalysis.contours)
      .join('path')
      .attr('class', 'density-contour')
      .attr('d', (d) => geoPath(d) ?? '')
      .attr('fill', (d) => colorScale(d.value))
      .attr('fill-opacity', (_d, i, list) => {
        const ratio = (i + 1) / Math.max(1, list.length);
        return (0.09 + ratio * 0.17).toFixed(3);
      })
      .attr('stroke', (d) => colorScale(d.value))
      .attr('stroke-opacity', (_d, i, list) => {
        const ratio = (i + 1) / Math.max(1, list.length);
        return (0.16 + ratio * 0.28).toFixed(3);
      })
      .attr('stroke-width', 0.8);

    // 2. D3 Knowledge Hub Target Rings
    const hubRadiusScale = d3
      .scaleSqrt()
      .domain([1, Math.max(2, densityAnalysis.maxNodeDegree)])
      .range([15, 29]);

    const hubGroup = layer
      .selectAll<SVGGElement, number>('g.density-hub-rings')
      .data([1])
      .join('g')
      .attr('class', 'density-hub-rings')
      .attr('pointer-events', 'none');

    const hubItems = hubGroup
      .selectAll<SVGGElement, (typeof densityAnalysis.topHubs)[number]>('g.density-hub-ring')
      .data(densityAnalysis.topHubs, (d) => d.nodeId)
      .join('g')
      .attr('class', 'density-hub-ring')
      .attr('transform', (d) => `translate(${d.x}, ${d.y})`);

    hubItems
      .selectAll<SVGCircleElement, (typeof densityAnalysis.topHubs)[number]>('circle.hub-halo')
      .data((d) => [d])
      .join('circle')
      .attr('class', 'hub-halo')
      .attr('r', (d) => hubRadiusScale(d.degree))
      .attr('fill', 'none')
      .attr('stroke', '#facc15')
      .attr('stroke-width', 1.4)
      .attr('stroke-dasharray', '4 3')
      .attr('stroke-opacity', 0.8);

    hubItems
      .selectAll<SVGTextElement, (typeof densityAnalysis.topHubs)[number]>('text.hub-rank')
      .data((d, idx) => [{ ...d, rank: idx + 1 }])
      .join('text')
      .attr('class', 'hub-rank')
      .attr('x', (d) => hubRadiusScale(d.degree) + 4)
      .attr('y', (d) => -hubRadiusScale(d.degree) + 6)
      .attr('fill', '#fde68a')
      .attr('font-size', '9.5')
      .attr('font-weight', '700')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text((d) => `#${d.rank} · ${d.degree}L`);

    // 3. Domain Concentration Centroid Indicators
    const centroidGroup = layer
      .selectAll<SVGGElement, number>('g.density-domain-centroids')
      .data([1])
      .join('g')
      .attr('class', 'density-domain-centroids')
      .attr('pointer-events', 'none');

    const activeStats = densityAnalysis.domainStats.filter((s) => s.totalLinks > 0);
    const centroidNodes = centroidGroup
      .selectAll<SVGGElement, (typeof activeStats)[number]>('g.domain-centroid')
      .data(activeStats, (d) => d.domainId)
      .join('g')
      .attr('class', 'domain-centroid')
      .attr('transform', (d) => `translate(${d.centroid.x}, ${d.centroid.y})`);

    centroidNodes
      .selectAll<SVGCircleElement, (typeof activeStats)[number]>('circle.centroid-ring')
      .data((d) => [d])
      .join('circle')
      .attr('class', 'centroid-ring')
      .attr('r', (d) => 10 + Math.min(26, d.concentrationShare * 0.65))
      .attr('fill', (d) => d.color)
      .attr('fill-opacity', 0.08)
      .attr('stroke', (d) => d.color)
      .attr('stroke-opacity', 0.42)
      .attr('stroke-width', 1);

    centroidNodes
      .selectAll<SVGTextElement, (typeof activeStats)[number]>('text.centroid-share')
      .data((d) => [d])
      .join('text')
      .attr('class', 'centroid-share')
      .attr('y', (d) => -(14 + Math.min(26, d.concentrationShare * 0.65)))
      .attr('text-anchor', 'middle')
      .attr('fill', '#e2e8f0')
      .attr('font-size', '9')
      .attr('font-weight', '600')
      .attr('font-family', 'JetBrains Mono, monospace')
      .style('text-shadow', '0 1px 4px rgba(3, 8, 18, 0.95)')
      .text((d) => `${d.domainName}: ${d.concentrationShare}%`);
  }, [viewMode, showNetworkDensity, densityAnalysis]);

  // Pointer interactions for pan & node drag
  const handlePointerDownCanvas = (e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.target as HTMLElement).closest('[data-node-id]')) return;
    dragState.current = {
      type: 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: pan.x,
      origY: pan.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerDownNode = (
    e: React.PointerEvent<SVGGElement>,
    node: BrainNode
  ) => {
    e.stopPropagation();
    motionRef.current.dragging = true;
    // Move direct, same-domain neighbors, but never pull the core or another hub
    // through a semantic link. A domain hub carries its own connected notes.
    const group = nodes.filter((other) =>
      other.id === node.id || (
        node.kind !== 'core' && other.kind !== 'core' && other.kind !== 'hub' &&
        other.domainId === node.domainId &&
        (node.links.includes(other.id) || other.links.includes(node.id))
      )
    ).map(({ id, x, y }) => ({ id, x, y }));
    dragState.current = {
      type: 'node',
      nodeId: node.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: node.x,
      origY: node.y,
      group,
      moved: false,
    };
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const ds = dragState.current;
    if (!ds) return;
    const dx = e.clientX - ds.startClientX;
    const dy = e.clientY - ds.startClientY;
    if (Math.hypot(dx, dy) > 4) {
      ds.moved = true;
    }
    if (ds.type === 'pan') {
      setPan({ x: ds.origX + dx, y: ds.origY + dy });
    } else if (ds.type === 'node' && ds.nodeId && ds.moved) {
      // Scale screen delta into SVG coordinate units (~940x640 viewBox)
      const rect = svgRef.current?.getBoundingClientRect();
      const scaleX = rect ? 940 / rect.width / zoom : 1 / zoom;
      const scaleY = rect ? 640 / rect.height / zoom : 1 / zoom;
      const rdx = dx * scaleX;
      const rdy = dy * scaleY;

      // Inverse-rotate cursor delta when constellation rotation is active
      const ang = isLivingMotion ? motionRef.current.angle : 0;
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);
      const baseDx = rdx * cosA + rdy * sinA;
      const baseDy = -rdx * sinA + rdy * cosA;

      onMoveNodes((ds.group ?? [{ id: ds.nodeId, x: ds.origX, y: ds.origY }]).map((item) => ({
        id: item.id,
        x: Math.round(item.x + baseDx),
        y: Math.round(item.y + baseDy),
      })));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const ds = dragState.current;
    motionRef.current.dragging = false;
    if (ds && ds.type === 'node' && ds.nodeId) {
      if (!ds.moved) {
        if (isLivingMotion) {
          triggerSpringBounce(ds.nodeId, 0.9);
        }
        onSelectNode(ds.nodeId);
      } else if (isLivingMotion) {
        triggerSpringBounce(ds.nodeId, 1.15);
      }
    }
    dragState.current = null;
    if (svgRef.current?.hasPointerCapture(e.pointerId)) {
      svgRef.current.releasePointerCapture(e.pointerId);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.08 : -0.08;
    setZoom((z) => Number(Math.min(1.85, Math.max(0.55, z + delta)).toFixed(2)));
  };

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  // LIST VIEW MODE
  if (viewMode === 'list') {
    const q = (listFilter || searchQuery).trim().toLowerCase();
    const filtered = nodes.filter((n) => {
      if (selectedFilterIds && !selectedFilterIds.has(n.domainId)) return false;
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.summary.toLowerCase().includes(q) ||
        n.tags.some((t) => t.toLowerCase().includes(q))
      );
    });

    return (
      <div className="flex flex-col h-full p-4 gap-3 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-3.5 h-3.5 text-cyan-300/80 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={listFilter}
              onChange={(e) => setListFilter(e.target.value)}
              placeholder="Filter knowledge nodes by title, summary, or tag..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-cyan-500/30 bg-[#051022] text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-300"
            />
          </div>
          {selectedDomainFilter && (
            <button
              type="button"
              onClick={onClearDomainFilter}
              className="px-2.5 py-1 rounded border border-cyan-400/40 bg-cyan-500/15 text-xs text-cyan-200 cursor-pointer"
            >
              Clear Domain Filter ×
            </button>
          )}
        </div>

        <div className="flex-1 overflow-auto rounded-lg border border-cyan-500/20 bg-[#040d1d]/80">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-[#07162e] border-b border-cyan-500/25 text-[11px] text-cyan-200/90">
              <tr>
                <th className="py-2.5 px-3 font-semibold">Node</th>
                <th className="py-2.5 px-3 font-semibold">Domain</th>
                <th className="py-2.5 px-3 font-semibold hidden md:table-cell">Summary</th>
                <th className="py-2.5 px-3 font-semibold">Applied Tags</th>
                <th className="py-2.5 px-3 font-semibold text-right">Links</th>
                <th className="py-2.5 px-3 font-semibold text-right">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cyan-500/10 text-xs">
              {filtered.map((node) => {
                const domain = domainMap.get(node.domainId);
                return (
                  <tr
                    key={node.id}
                    onClick={() => onSelectNode(node.id)}
                    className="hover:bg-cyan-500/10 transition-colors cursor-pointer"
                  >
                    <td className="py-2 px-3 font-medium text-white whitespace-nowrap">
                      {node.title}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 text-slate-300">
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: node.customColor ?? domain?.color ?? '#38bdf8' }}
                        />
                        {domain
                          ? getDomainPathLabel(domain.id, domains, ' / ')
                          : node.domainId}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-slate-400 hidden md:table-cell max-w-md truncate">
                      {node.summary}
                    </td>
                    <td className="py-2 px-3"><ListTagEditor node={node} domains={domains} nodes={nodes} target={activeBackendTarget} onSave={onSaveTags} /></td>
                    <td className="py-2 px-3 text-right font-mono text-cyan-300 tabular-nums">
                      {node.links.length}
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-slate-400 whitespace-nowrap">
                      {node.updatedAt}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // MAP (CLUSTER MATRIX) VIEW MODE
  if (viewMode === 'map') {
    const visibleDomains = selectedFilterIds
      ? domains.filter((d) => selectedFilterIds.has(d.id))
      : domains;

    return (
      <div className="h-full overflow-y-auto p-4">
        {visibleDomains.length === 0 ? (
          <div className="rounded-xl border border-cyan-500/25 bg-[#051022]/85 p-6 text-center space-y-3 max-w-lg mx-auto mt-8">
            <h3 className="text-sm font-semibold text-white">Your Personal Brain Is Empty</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Add your first domain or capture a note to start building clusters, or switch to the Simulation tab to test with sample data.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {onAddFirstDomain && (
                <button
                  type="button"
                  onClick={onAddFirstDomain}
                  className="px-3 py-1.5 rounded-lg border border-cyan-400/50 bg-cyan-500/20 hover:bg-cyan-500/30 text-xs font-medium text-white cursor-pointer whitespace-nowrap"
                >
                  Add First Domain
                </button>
              )}
              {onAddFirstNote && (
                <button
                  type="button"
                  onClick={onAddFirstNote}
                  className="px-3 py-1.5 rounded-lg border border-cyan-500/35 bg-[#061326] hover:border-cyan-300 text-xs font-medium text-cyan-200 cursor-pointer whitespace-nowrap"
                >
                  Add First Note
                </button>
              )}
            </div>
          </div>
        ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {visibleDomains.map((domain) => {
            const parentDomain = domain.parentDomainId
              ? domainMap.get(domain.parentDomainId)
              : undefined;
            const domainNodes = nodes.filter(
              (n) => n.domainId === domain.id && n.kind !== 'core' && !n.isSubDomainHub
            );
            return (
              <div
                key={domain.id}
                className="rounded-xl border border-cyan-500/25 bg-[#051022]/85 p-3.5 flex flex-col gap-2.5"
              >
                <div className="flex items-center justify-between gap-2 border-b border-cyan-500/15 pb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{
                        backgroundColor: domain.color,
                        boxShadow: `0 0 10px ${domain.glowColor}`,
                      }}
                    />
                    <h3 className="text-sm font-semibold text-white truncate">
                      {parentDomain ? (
                        <>
                          <span className="text-cyan-300/80 font-normal">
                            {getDomainPathLabel(parentDomain.id, domains, ' / ')} /{' '}
                          </span>
                          {domain.name}
                        </>
                      ) : (
                        domain.name
                      )}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => onQuickCreateInDomain(domain.id)}
                    className="text-[11px] text-cyan-300 hover:text-cyan-100 font-medium cursor-pointer shrink-0"
                  >
                    + Add Node
                  </button>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  {domain.description}
                </p>
                <div className="flex flex-wrap gap-1.5 mt-1">
                  {domainNodes.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => onSelectNode(n.id)}
                      className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-cyan-500/25 bg-[#081934] hover:border-cyan-300 text-xs text-slate-200 transition-colors cursor-pointer"
                    >
                      {n.customColor && (
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: n.customColor }}
                        />
                      )}
                      <span>{n.title}</span>
                      <ArrowUpRight className="w-3 h-3 text-cyan-300/75" />
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        )}
      </div>
    );
  }

  // GRAPH VIEW MODE (Default Hero Visual Anchor matching reference image)
  return (
    <div
      onWheel={handleWheel}
      className="relative w-full h-full min-h-[470px] overflow-hidden select-none hud-grid-bg"
    >
      {/* Blank Brain Quick-Start Guide (non-blocking top banner so central YOU orb stays clear) */}
      {nodes.filter((n) => n.kind !== 'core').length === 0 && domains.length === 0 && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 w-[92%] max-w-2xl rounded-xl border border-cyan-400/40 bg-[#051124]/92 backdrop-blur-md px-4 py-3 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white">
              {workspaceMode === 'my-brain' ? 'Blank Brain Ready' : 'Empty Knowledge Map'}
            </div>
            <p className="text-[11px] text-slate-300/85 mt-0.5">
              Start clean with your own notes, domains, or local folder — or open Simulation to test.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {onAddFirstNote && (
              <button
                type="button"
                onClick={onAddFirstNote}
                className="px-2.5 py-1 rounded-md border border-cyan-300/60 bg-cyan-500/25 hover:bg-cyan-500/40 text-[11px] font-semibold text-white cursor-pointer whitespace-nowrap"
              >
                + First Note
              </button>
            )}
            {onAddFirstDomain && (
              <button
                type="button"
                onClick={onAddFirstDomain}
                className="px-2.5 py-1 rounded-md border border-cyan-500/35 bg-[#061326] hover:border-cyan-300 text-[11px] font-medium text-cyan-200 cursor-pointer whitespace-nowrap"
              >
                + Domain
              </button>
            )}
            {onOpenVaultTab && (
              <button
                type="button"
                onClick={onOpenVaultTab}
                className="px-2.5 py-1 rounded-md border border-cyan-500/35 bg-[#061326] hover:border-cyan-300 text-[11px] font-medium text-cyan-200 cursor-pointer whitespace-nowrap"
              >
                Open Folder
              </button>
            )}
            {workspaceMode === 'my-brain' && onOpenSimulationTab && (
              <button
                type="button"
                onClick={onOpenSimulationTab}
                className="px-2.5 py-1 rounded-md border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 text-[11px] font-medium text-amber-100 cursor-pointer whitespace-nowrap"
              >
                Simulation Tab
              </button>
            )}
          </div>
        </div>
      )}

      {/* Top-Left Network Density Overlay Toggle, Domain Filter & Hub Inspector */}
      <button type="button" onClick={onClearConnections} className="absolute top-3 right-3 z-10 rounded border border-rose-400/40 bg-[#071326] px-2 py-1 text-xs text-rose-200 hover:bg-rose-900/40" title="Remove graph connections while keeping nodes and notes">
        Clear connections
      </button>
      <div className="absolute top-3 left-3 z-20 flex flex-col items-start gap-2 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2 pointer-events-auto">
          <button
            type="button"
            aria-pressed={showNetworkDensity}
            onClick={() => setShowNetworkDensity((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium backdrop-blur-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              showNetworkDensity
                ? 'border-amber-300/70 bg-amber-500/20 text-amber-100 shadow-lg'
                : 'border-cyan-500/35 bg-[#061326]/90 text-slate-200 hover:border-cyan-300 hover:text-white'
            }`}
          >
            <Flame className={`w-3.5 h-3.5 ${showNetworkDensity ? 'text-amber-300' : 'text-cyan-300'}`} />
            <span>Network Density</span>
          </button>

          {selectedDomainFilter && (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-cyan-400/45 bg-[#061326]/90 backdrop-blur-md text-xs text-cyan-100">
              <span
                className="w-2 h-2 rounded-full"
                style={{
                  backgroundColor:
                    domainMap.get(selectedDomainFilter)?.color ?? '#38bdf8',
                }}
              />
              <span>
                Domain: <strong>{domainMap.get(selectedDomainFilter)?.name}</strong>
              </span>
              <button
                type="button"
                onClick={onClearDomainFilter}
                className="ml-1 text-cyan-300 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
              >
                Reset ×
              </button>
            </div>
          )}
        </div>

        {showNetworkDensity && densityAnalysis && (
          <div className="pointer-events-auto w-72 max-h-[calc(100vh-15rem)] overflow-y-auto rounded-xl border border-cyan-500/35 bg-[#051022]/92 backdrop-blur-md p-3 shadow-xl space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-white">Link Concentration Heatmap</h3>
                <p className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                  {densityAnalysis.totalEdges} links · {densityAnalysis.crossDomainEdgeCount} cross-domain
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNetworkDensity(false)}
                className="text-[11px] text-slate-400 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
              >
                Hide
              </button>
            </div>

            {/* D3 Heatmap Scale Legend */}
            <div className="space-y-1">
              <div
                className="h-2 w-full rounded-full border border-cyan-500/25"
                style={{
                  background: `linear-gradient(90deg, ${densityAnalysis.colorLegendStops
                    .map((s) => `${s.color} ${s.offsetPct}%`)
                    .join(', ')})`,
                }}
              />
              <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono tabular-nums">
                <span>Sparse (0)</span>
                <span>Peak Hub ({densityAnalysis.maxNodeDegree} links)</span>
              </div>
            </div>

            {/* Smoothing Bandwidth Slider */}
            <div className="flex items-center justify-between gap-2 border-t border-cyan-500/15 pt-2">
              <label htmlFor="density-spread-slider" className="text-[11px] text-slate-300">
                Heatmap Spread
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="density-spread-slider"
                  type="range"
                  min={24}
                  max={68}
                  step={2}
                  value={densityBandwidth}
                  onChange={(e) => setDensityBandwidth(Number(e.target.value))}
                  className="w-24 accent-amber-400 cursor-pointer"
                />
                <span className="text-[10px] font-mono tabular-nums text-cyan-300 w-9 text-right">
                  {densityBandwidth}px
                </span>
              </div>
            </div>

            {/* Top Knowledge Hubs */}
            <div className="border-t border-cyan-500/15 pt-2 space-y-1.5">
              <div className="text-[11px] font-semibold text-amber-200">
                Top Knowledge Hubs
              </div>
              {densityAnalysis.topHubs.length === 0 ? (
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Add notes and link nodes across domains to highlight density peaks and knowledge hubs.
                </p>
              ) : (
                <ul className="space-y-1">
                  {densityAnalysis.topHubs.map((hub, idx) => (
                    <li key={hub.nodeId}>
                      <button
                        type="button"
                        onClick={() => onSelectNode(hub.nodeId)}
                        onMouseEnter={() => setHoveredNodeId(hub.nodeId)}
                        onMouseLeave={() => setHoveredNodeId(null)}
                        className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-cyan-500/10 transition-colors flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium text-white truncate">
                            <span className="font-mono text-amber-300 tabular-nums mr-1.5">
                              #{idx + 1}
                            </span>
                            {hub.title}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate">
                            {hub.domainName} · {hub.crossDomainLinks} cross-domain
                          </div>
                        </div>
                        <span className="text-[11px] font-mono text-amber-300 tabular-nums whitespace-nowrap shrink-0">
                          {hub.degree} links
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Domain Link Concentration */}
            {densityAnalysis.domainStats.length > 0 && (
              <div className="border-t border-cyan-500/15 pt-2 space-y-1.5">
                <div className="text-[11px] font-semibold text-cyan-200">
                  Domain Link Concentration
                </div>
                <ul className="space-y-1.5">
                  {densityAnalysis.domainStats.map((stat) => (
                    <li key={stat.domainId}>
                      <button
                        type="button"
                        onClick={() => {
                          if (stat.topHubId) onSelectNode(stat.topHubId);
                        }}
                        className="w-full text-left space-y-1 hover:bg-cyan-500/5 rounded px-1 py-0.5 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-slate-200 truncate">{stat.domainName}</span>
                          <span className="font-mono text-slate-300 tabular-nums whitespace-nowrap shrink-0">
                            {stat.concentrationShare}% · {stat.totalLinks}L
                          </span>
                        </div>
                        <div className="h-1 w-full rounded-full bg-slate-800/90 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-200"
                            style={{
                              width: `${Math.max(4, stat.concentrationShare)}%`,
                              backgroundColor: stat.color,
                            }}
                          />
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Main Constellation SVG */}
      <div
        className="w-full h-full transition-transform duration-300 ease-out"
        style={{
          transform: is3D
            ? 'perspective(1100px) rotateX(16deg) scale(0.95)'
            : 'none',
        }}
      >
        <svg
          ref={svgRef}
          viewBox="-470 -330 940 660"
          className="w-full h-full cursor-grab active:cursor-grabbing"
          onPointerDown={handlePointerDownCanvas}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
        >
          <defs>
            <radialGradient id="coreAura" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="rgba(56, 189, 248, 0.55)" />
              <stop offset="45%" stopColor="rgba(14, 165, 233, 0.16)" />
              <stop offset="100%" stopColor="rgba(3, 8, 18, 0)" />
            </radialGradient>

            <radialGradient id="cosmicSphere" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="rgba(14, 165, 233, 0.12)" />
              <stop offset="68%" stopColor="rgba(14, 165, 233, 0.04)" />
              <stop offset="100%" stopColor="rgba(3, 8, 18, 0)" />
            </radialGradient>

            <filter id="nodeGlow" x="-60%" y="-60%" width="220%" height="220%">
              <feGaussianBlur stdDeviation="4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>

            <filter id="densityHeatmapBlur" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="5" />
            </filter>
          </defs>

          <g
            transform={`translate(${pan.x * 0.85}, ${pan.y * 0.85}) scale(${zoom})`}
          >
            {/* Outer Cosmic Sphere Aura */}
            <circle cx="0" cy="0" r="370" fill="url(#cosmicSphere)" />

            {/* D3-Rendered Network Density Heatmap Overlay */}
            <g
              ref={densityLayerRef}
              transform={
                isLivingMotion
                  ? `rotate(${(motionState.angle * 180) / Math.PI})`
                  : undefined
              }
            />

            {/* Concentric Radar Orbital Rings (counter-rotate subtly when live) */}
            <circle
              cx="0"
              cy="0"
              r="112"
              fill="none"
              stroke="rgba(56, 189, 248, 0.14)"
              strokeDasharray="3 5"
              strokeWidth="1"
              transform={
                isLivingMotion
                  ? `rotate(${(-motionState.angle * 180) / Math.PI * 1.4})`
                  : undefined
              }
            />
            <circle
              cx="0"
              cy="0"
              r="210"
              fill="none"
              stroke="rgba(56, 189, 248, 0.12)"
              strokeWidth="1"
            />
            <circle
              cx="0"
              cy="0"
              r="315"
              fill="none"
              stroke="rgba(56, 189, 248, 0.14)"
              strokeDasharray="2 6"
              strokeWidth="1"
              transform={
                isLivingMotion
                  ? `rotate(${(motionState.angle * 180) / Math.PI * 0.9})`
                  : undefined
              }
            />
            <ellipse
              cx="0"
              cy="0"
              rx="410"
              ry="295"
              fill="none"
              stroke="rgba(56, 189, 248, 0.1)"
              strokeWidth="1"
            />

            {/* Primary Semantic Links */}
            <g>
              {edges.map(({ from, to, key }) => {
                const fromPos = getNodePos(from);
                const toPos = getNodePos(to);
                const anchorNode = from.kind === 'core' ? to : from;
                const domain = domainMap.get(anchorNode.domainId);
                const strokeColor = anchorNode.customColor ?? domain?.color ?? '#38bdf8';
                const isEdgeActive =
                  highlightedIds &&
                  highlightedIds.has(from.id) &&
                  highlightedIds.has(to.id);
                const isDimmed =
                  (highlightedIds && !isEdgeActive) ||
                  (selectedFilterIds &&
                    !selectedFilterIds.has(from.domainId) &&
                    !selectedFilterIds.has(to.domainId));

                return (
                  <line
                    key={key}
                    x1={fromPos.x}
                    y1={fromPos.y}
                    x2={toPos.x}
                    y2={toPos.y}
                    stroke={strokeColor}
                    strokeWidth={isEdgeActive ? 2.1 : from.kind === 'core' ? 1.4 : 1.05}
                    strokeOpacity={isDimmed ? 0.1 : isEdgeActive ? 0.92 : 0.45}
                  />
                );
              })}
            </g>

            {/* Knowledge Nodes */}
            {visibleNodes.map((node) => {
              const domain = domainMap.get(node.domainId);
              const color = node.customColor ?? domain?.color ?? '#38bdf8';
              const focused = isNodeFocused(node);
              const isSelected = selectedNodeId === node.id;
              const isHovered = hoveredNodeId === node.id;
              const pos = getNodePos(node);

              // CENTRAL "YOU" CORE ORB
              if (node.kind === 'core') {
                const auraRadius = isLivingMotion
                  ? 68 + Math.sin(motionState.phase * 1.4) * 5
                  : 68;
                return (
                  <g
                    key={node.id}
                    data-node-id={node.id}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    onPointerDown={(e) => handlePointerDownNode(e, node)}
                    onMouseEnter={() => setHoveredNodeId(node.id)}
                    onMouseLeave={() => setHoveredNodeId(null)}
                    className="cursor-pointer"
                  >
                    <circle cx="0" cy="0" r={auraRadius} fill="url(#coreAura)" />
                    <circle
                      cx="0"
                      cy="0"
                      r="44"
                      fill="#04152d"
                      stroke={node.customColor ?? '#38bdf8'}
                      strokeWidth={isSelected || isHovered ? '2.5' : '1.8'}
                      filter="url(#nodeGlow)"
                    />
                    <circle
                      cx="0"
                      cy="0"
                      r="36"
                      fill="none"
                      stroke="rgba(186, 230, 253, 0.35)"
                      strokeWidth="1"
                    />
                    <foreignObject x="-16" y="-26" width="32" height="28">
                      <div className="w-full h-full flex items-center justify-center">
                        <Brain className="w-6 h-6 text-cyan-200" />
                      </div>
                    </foreignObject>
                    <text
                      x="0"
                      y="20"
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="14"
                      fontWeight="700"
                      letterSpacing="0.14em"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      YOU
                    </text>
                  </g>
                );
              }

              // DOMAIN HUB NODES (Glowing rounded HUD capsules matching reference)
              if (node.kind === 'hub') {
                const isSubHub = Boolean(node.isSubDomainHub);
                const labelWidth = isSubHub
                  ? Math.max(82, node.title.length * 7.2 + 28)
                  : Math.max(96, node.title.length * 8.2 + 34);
                const capsuleHeight = isSubHub ? 28 : 34;
                const haloHeight = isSubHub ? 36 : 42;
                return (
                  <g
                    key={node.id}
                    data-node-id={node.id}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    onPointerDown={(e) => handlePointerDownNode(e, node)}
                    onMouseEnter={() => setHoveredNodeId(node.id)}
                    onMouseLeave={() => setHoveredNodeId(null)}
                    opacity={focused ? 1 : 0.25}
                    className="cursor-pointer transition-opacity duration-150"
                  >
                    <rect
                      x={-labelWidth / 2 - 4}
                      y={-haloHeight / 2}
                      width={labelWidth + 8}
                      height={haloHeight}
                      rx={haloHeight / 2}
                      fill={color}
                      opacity={isSelected || isHovered ? 0.28 : isSubHub ? 0.11 : 0.14}
                      filter="url(#nodeGlow)"
                    />
                    <rect
                      x={-labelWidth / 2}
                      y={-capsuleHeight / 2}
                      width={labelWidth}
                      height={capsuleHeight}
                      rx={capsuleHeight / 2}
                      fill="#061428"
                      fillOpacity="0.92"
                      stroke={color}
                      strokeDasharray={isSubHub ? '4 2.5' : undefined}
                      strokeWidth={isSelected || isHovered ? '2.2' : isSubHub ? '1.2' : '1.4'}
                    />
                    <circle
                      cx={-labelWidth / 2 + (isSubHub ? 14 : 16)}
                      cy="0"
                      r={isSubHub ? 5.5 : 7.5}
                      fill={color}
                      fillOpacity="0.25"
                      stroke={color}
                      strokeWidth="1.2"
                    />
                    <circle
                      cx={-labelWidth / 2 + (isSubHub ? 14 : 16)}
                      cy="0"
                      r={isSubHub ? 2.2 : 3}
                      fill="#ffffff"
                    />
                    <text
                      x={-labelWidth / 2 + (isSubHub ? 25 : 30)}
                      y={isSubHub ? '3.8' : '4.5'}
                      fill="#f8fafc"
                      fontSize={isSubHub ? '11' : '12.5'}
                      fontWeight="600"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      {node.title}
                    </text>
                  </g>
                );
              }

              // SATELLITE & BRIDGE NODES (Glowing star points + crisp labels)
              const isRightHalf = pos.x >= 0;
              const isBridge = node.kind === 'bridge';
              return (
                <g
                  key={node.id}
                  data-node-id={node.id}
                  transform={`translate(${pos.x}, ${pos.y})`}
                  onPointerDown={(e) => handlePointerDownNode(e, node)}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                  opacity={focused ? 1 : 0.22}
                  className="cursor-pointer transition-opacity duration-150"
                >
                  <circle
                    cx="0"
                    cy="0"
                    r={isHovered || isSelected ? 14 : isBridge ? 10 : 8}
                    fill={color}
                    opacity={isHovered || isSelected ? 0.45 : 0.28}
                    filter="url(#nodeGlow)"
                  />
                  <circle
                    cx="0"
                    cy="0"
                    r={isHovered || isSelected ? 5.5 : isBridge ? 4.5 : 3.8}
                    fill="#ffffff"
                    stroke={color}
                    strokeWidth="2"
                  />
                  <text
                    x={isRightHalf ? 10 : -10}
                    y="3.5"
                    textAnchor={isRightHalf ? 'start' : 'end'}
                    fill={isHovered || isSelected ? '#ffffff' : '#dbeafe'}
                    fontSize={isBridge ? '10.5' : '11'}
                    fontWeight={isHovered || isSelected ? '600' : '500'}
                    style={{
                      textShadow: '0 1px 4px rgba(3, 8, 18, 0.95)',
                    }}
                  >
                    {node.title}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      {/* Bottom-Left Zoom Controls Pill matching reference */}
      <div className="absolute bottom-3 left-3 z-20 flex items-center gap-1 px-2.5 py-1 rounded-full border border-cyan-500/35 bg-[#061326]/90 backdrop-blur-md text-xs text-slate-200 shadow-lg">
        <button
          type="button"
          onClick={() =>
            setZoom((z) => Number(Math.max(0.55, z - 0.15).toFixed(2)))
          }
          title="Zoom out"
          className="p-1 text-cyan-300 hover:text-white cursor-pointer"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <span className="px-2 font-mono text-[11px] tabular-nums">
          Zoom: {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() =>
            setZoom((z) => Number(Math.min(1.85, z + 0.15).toFixed(2)))
          }
          title="Zoom in"
          className="p-1 text-cyan-300 hover:text-white cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Bottom-Right Floating Graph Controls matching reference (Orbit, Bounce, 3D, 30, 20, Fit, Center) */}
      <div className="absolute bottom-3 right-3 z-20 flex flex-col gap-1.5">
        <button
          type="button"
          onClick={() => {
            setIsLivingMotion((prev) => {
              const next = !prev;
              if (next) triggerSpringBounce(undefined, 0.85);
              return next;
            });
          }}
          title={isLivingMotion ? 'Pause rotating & bouncing orbit' : 'Enable rotating & bouncing orbit'}
          className={`w-10 h-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
            isLivingMotion
              ? 'border-cyan-300 bg-cyan-500/25 text-white'
              : 'border-cyan-500/35 bg-[#061326]/90 text-slate-300 hover:border-cyan-400 hover:text-white'
          }`}
        >
          <Orbit className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            if (!isLivingMotion) setIsLivingMotion(true);
            triggerSpringBounce(undefined, 1.35);
          }}
          title="Trigger elastic bounce pulse"
          className="w-10 h-8 rounded-lg border border-cyan-500/35 bg-[#061326]/90 hover:border-cyan-400 flex items-center justify-center text-cyan-300 hover:text-white transition-colors cursor-pointer"
        >
          <Waves className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => setIs3D((v) => !v)}
          title="Toggle 3D perspective tilt"
          className={`w-10 h-8 rounded-lg border text-[11px] font-mono font-semibold transition-colors cursor-pointer ${
            is3D
              ? 'border-cyan-300 bg-cyan-500/25 text-white'
              : 'border-cyan-500/35 bg-[#061326]/90 text-slate-300 hover:border-cyan-400 hover:text-white'
          }`}
        >
          3D
        </button>
        <button
          type="button"
          onClick={() => setNodeLimit((v) => (v === 30 ? 'all' : 30))}
          title="Show top 30 core nodes"
          className={`w-10 h-8 rounded-lg border text-[11px] font-mono font-semibold transition-colors cursor-pointer ${
            nodeLimit === 30
              ? 'border-cyan-300 bg-cyan-500/25 text-white'
              : 'border-cyan-500/35 bg-[#061326]/90 text-slate-300 hover:border-cyan-400 hover:text-white'
          }`}
        >
          30
        </button>
        <button
          type="button"
          onClick={() => setNodeLimit((v) => (v === 20 ? 'all' : 20))}
          title="Show top 20 core nodes"
          className={`w-10 h-8 rounded-lg border text-[11px] font-mono font-semibold transition-colors cursor-pointer ${
            nodeLimit === 20
              ? 'border-cyan-300 bg-cyan-500/25 text-white'
              : 'border-cyan-500/35 bg-[#061326]/90 text-slate-300 hover:border-cyan-400 hover:text-white'
          }`}
        >
          20
        </button>
        <button
          type="button"
          onClick={resetView}
          title="Fit constellation to viewport"
          className="w-10 h-8 rounded-lg border border-cyan-500/35 bg-[#061326]/90 hover:border-cyan-400 text-[11px] font-medium text-slate-200 hover:text-white transition-colors cursor-pointer"
        >
          Fit
        </button>
        <button
          type="button"
          onClick={() => {
            resetView();
            onSelectNode('you');
          }}
          title="Recenter on YOU"
          className="w-10 h-8 rounded-lg border border-cyan-500/35 bg-[#061326]/90 hover:border-cyan-400 flex items-center justify-center text-cyan-300 hover:text-white transition-colors cursor-pointer"
        >
          <Crosshair className="w-4 h-4" />
        </button>
      </div>

      {/* Subtle Bottom-Center Tip */}
      <div className="hidden sm:flex absolute bottom-3 left-1/2 -translate-x-1/2 z-10 items-center gap-1.5 px-3 py-1 rounded-full bg-[#040c1a]/75 border border-cyan-500/20 text-[10px] text-slate-400 pointer-events-none">
        <Sparkles className="w-3 h-3 text-cyan-300/80" />
        <span>Click any node to inspect &amp; link · Drag nodes to arrange</span>
      </div>
    </div>
  );
};
