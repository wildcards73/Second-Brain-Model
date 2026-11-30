import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { RotateCcw, Compass } from 'lucide-react';
import { BrainNode, LifeDomain } from '../types/brain';

interface NodeRelationshipMapProps {
  centerNode: BrainNode;
  allNodes: BrainNode[];
  domains: LifeDomain[];
  onSelectNode: (nodeId: string) => void;
}

interface SimNode extends d3.SimulationNodeDatum {
  id: string;
  title: string;
  domainId: string;
  domainName: string;
  color: string;
  isCenter: boolean;
  totalLinks: number;
}

interface SimLink extends d3.SimulationLinkDatum<SimNode> {
  source: string | SimNode;
  target: string | SimNode;
  isDirect: boolean;
}

export const NodeRelationshipMap: React.FC<NodeRelationshipMapProps> = ({
  centerNode,
  allNodes,
  domains,
  onSelectNode,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const zoomBehaviorRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const [hoveredInfo, setHoveredInfo] = useState<{
    title: string;
    domainName: string;
    color: string;
    totalLinks: number;
    isCenter: boolean;
  } | null>(null);

  const { simNodes, simLinks, clusterEdgeCount } = useMemo(() => {
    const domainById = new Map(domains.map((d) => [d.id, d]));
    const nodeById = new Map(allNodes.map((n) => [n.id, n]));

    // Direct neighbors (both outgoing links and any incoming references)
    const neighborIdSet = new Set<string>(centerNode.links);
    for (const candidate of allNodes) {
      if (candidate.id !== centerNode.id && candidate.links.includes(centerNode.id)) {
        neighborIdSet.add(candidate.id);
      }
    }
    neighborIdSet.delete(centerNode.id);

    const clusterIds = [centerNode.id, ...Array.from(neighborIdSet)].filter((id) =>
      nodeById.has(id)
    );
    const clusterIdSet = new Set(clusterIds);

    const width = 440;
    const height = 240;
    const cx = width / 2;
    const cy = height / 2;

    const nodesList: SimNode[] = clusterIds.map((id, idx) => {
      const raw = nodeById.get(id)!;
      const dom = domainById.get(raw.domainId);
      const isCenter = id === centerNode.id;
      const angle = (idx / Math.max(clusterIds.length - 1, 1)) * Math.PI * 2;
      return {
        id: raw.id,
        title: raw.title,
        domainId: raw.domainId,
        domainName: dom?.name ?? raw.domainId,
        color: raw.customColor ?? dom?.color ?? '#38bdf8',
        isCenter,
        totalLinks: raw.links.length,
        x: isCenter ? cx : cx + Math.cos(angle) * 78,
        y: isCenter ? cy : cy + Math.sin(angle) * 68,
        fx: isCenter ? cx : undefined,
        fy: isCenter ? cy : undefined,
      };
    });

    const seenEdges = new Set<string>();
    const linksList: SimLink[] = [];
    let interClusterCount = 0;

    for (const id of clusterIds) {
      const sourceNode = nodeById.get(id);
      if (!sourceNode) continue;
      for (const targetId of sourceNode.links) {
        if (!clusterIdSet.has(targetId) || targetId === id) continue;
        const key = [id, targetId].sort().join('::');
        if (seenEdges.has(key)) continue;
        seenEdges.add(key);
        const isDirect = id === centerNode.id || targetId === centerNode.id;
        if (!isDirect) interClusterCount += 1;
        linksList.push({
          source: id,
          target: targetId,
          isDirect,
        });
      }
    }

    return {
      simNodes: nodesList,
      simLinks: linksList,
      clusterEdgeCount: interClusterCount,
    };
  }, [centerNode, allNodes, domains]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const width = 440;
    const height = 240;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const defs = svg.append('defs');
    const filter = defs
      .append('filter')
      .attr('id', 'rel-map-glow')
      .attr('x', '-50%')
      .attr('y', '-50%')
      .attr('width', '200%')
      .attr('height', '200%');
    filter
      .append('feGaussianBlur')
      .attr('stdDeviation', '3')
      .attr('result', 'coloredBlur');
    const feMerge = filter.append('feMerge');
    feMerge.append('feMergeNode').attr('in', 'coloredBlur');
    feMerge.append('feMergeNode').attr('in', 'SourceGraphic');

    const rootGroup = svg.append('g').attr('class', 'rel-map-root');

    // Subtle concentric orbital radar rings centered on focal node
    const ringsGroup = rootGroup.append('g').attr('pointer-events', 'none');
    [48, 86, 124].forEach((r, i) => {
      ringsGroup
        .append('circle')
        .attr('cx', width / 2)
        .attr('cy', height / 2)
        .attr('r', r)
        .attr('fill', 'none')
        .attr('stroke', 'rgba(56, 189, 248, 0.14)')
        .attr('stroke-width', 1)
        .attr('stroke-dasharray', i % 2 === 0 ? '3 4' : 'none');
    });

    const zoomBehavior = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.65, 2.4])
      .on('zoom', (event) => {
        rootGroup.attr('transform', event.transform.toString());
      });

    zoomBehaviorRef.current = zoomBehavior;
    svg.call(zoomBehavior);

    const nodesCopy: SimNode[] = simNodes.map((n) => ({ ...n }));
    const linksCopy: SimLink[] = simLinks.map((l) => ({ ...l }));

    const simulation = d3
      .forceSimulation<SimNode>(nodesCopy)
      .force(
        'link',
        d3
          .forceLink<SimNode, SimLink>(linksCopy)
          .id((d) => d.id)
          .distance((d) => (d.isDirect ? 78 : 64))
          .strength((d) => (d.isDirect ? 0.9 : 0.35))
      )
      .force('charge', d3.forceManyBody().strength(-190))
      .force('center', d3.forceCenter(width / 2, height / 2))
      .force(
        'collide',
        d3.forceCollide<SimNode>().radius((d) => (d.isCenter ? 28 : 22))
      );

    const linkSelection = rootGroup
      .append('g')
      .selectAll<SVGLineElement, SimLink>('line')
      .data(linksCopy)
      .join('line')
      .attr('stroke', (d) => {
        if (!d.isDirect) return 'rgba(148, 163, 184, 0.35)';
        const s = d.source as SimNode;
        const t = d.target as SimNode;
        return s.isCenter ? t.color : s.color;
      })
      .attr('stroke-width', (d) => (d.isDirect ? 1.6 : 1))
      .attr('stroke-dasharray', (d) => (d.isDirect ? 'none' : '3 3'))
      .attr('stroke-opacity', (d) => (d.isDirect ? 0.7 : 0.45));

    const nodeSelection = rootGroup
      .append('g')
      .selectAll<SVGGElement, SimNode>('g')
      .data(nodesCopy)
      .join('g')
      .attr('cursor', (d) => (d.isCenter ? 'grab' : 'pointer'));

    // Outer halo circle
    nodeSelection
      .append('circle')
      .attr('r', (d) => (d.isCenter ? 19 : 11))
      .attr('fill', (d) => d.color)
      .attr('fill-opacity', (d) => (d.isCenter ? 0.22 : 0.16))
      .attr('filter', 'url(#rel-map-glow)');

    // Core orb
    nodeSelection
      .append('circle')
      .attr('r', (d) => (d.isCenter ? 10 : 6))
      .attr('fill', (d) => (d.isCenter ? '#061a36' : '#ffffff'))
      .attr('stroke', (d) => d.color)
      .attr('stroke-width', (d) => (d.isCenter ? 2.4 : 2));

    // Inner dot on center node
    nodeSelection
      .filter((d) => d.isCenter)
      .append('circle')
      .attr('r', 3.5)
      .attr('fill', '#e0f2fe');

    // Crisp node labels
    nodeSelection
      .append('text')
      .text((d) => (d.title.length > 18 ? `${d.title.slice(0, 17)}…` : d.title))
      .attr('x', 0)
      .attr('y', (d) => (d.isCenter ? 23 : 17))
      .attr('text-anchor', 'middle')
      .attr('fill', (d) => (d.isCenter ? '#ffffff' : '#dbeafe'))
      .attr('font-size', (d) => (d.isCenter ? '10.5px' : '9.5px'))
      .attr('font-weight', (d) => (d.isCenter ? '700' : '500'))
      .style('pointer-events', 'none')
      .style('text-shadow', '0 1px 4px rgba(3, 8, 18, 0.95)');

    // Hover & click interactions
    nodeSelection
      .on('mouseenter', (_event, d) => {
        setHoveredInfo({
          title: d.title,
          domainName: d.domainName,
          color: d.color,
          totalLinks: d.totalLinks,
          isCenter: d.isCenter,
        });

        linkSelection
          .attr('stroke-opacity', (l) => {
            const s = (l.source as SimNode).id;
            const t = (l.target as SimNode).id;
            return s === d.id || t === d.id ? 0.95 : 0.14;
          })
          .attr('stroke-width', (l) => {
            const s = (l.source as SimNode).id;
            const t = (l.target as SimNode).id;
            return s === d.id || t === d.id ? 2.2 : 1;
          });
      })
      .on('mouseleave', () => {
        setHoveredInfo(null);
        linkSelection
          .attr('stroke-opacity', (l) => (l.isDirect ? 0.7 : 0.45))
          .attr('stroke-width', (l) => (l.isDirect ? 1.6 : 1));
      })
      .on('click', (event, d) => {
        if (event.defaultPrevented) return;
        if (!d.isCenter) {
          onSelectNode(d.id);
        }
      });

    // D3 Drag behavior
    const dragBehavior = d3
      .drag<SVGGElement, SimNode>()
      .on('start', (event, d) => {
        if (!event.active) simulation.alphaTarget(0.3).restart();
        d.fx = d.x;
        d.fy = d.y;
      })
      .on('drag', (event, d) => {
        d.fx = event.x;
        d.fy = event.y;
      })
      .on('end', (event, d) => {
        if (!event.active) simulation.alphaTarget(0);
        if (!d.isCenter) {
          d.fx = null;
          d.fy = null;
        }
      });

    nodeSelection.call(dragBehavior);

    simulation.on('tick', () => {
      linkSelection
        .attr('x1', (d) => (d.source as SimNode).x ?? 0)
        .attr('y1', (d) => (d.source as SimNode).y ?? 0)
        .attr('x2', (d) => (d.target as SimNode).x ?? 0)
        .attr('y2', (d) => (d.target as SimNode).y ?? 0);

      nodeSelection.attr('transform', (d) => `translate(${d.x ?? 0}, ${d.y ?? 0})`);
    });

    return () => {
      simulation.stop();
    };
  }, [simNodes, simLinks, onSelectNode]);

  const handleResetZoom = () => {
    if (!svgRef.current || !zoomBehaviorRef.current) return;
    d3.select(svgRef.current)
      .transition()
      .duration(220)
      .call(zoomBehaviorRef.current.transform, d3.zoomIdentity);
  };

  const neighborCount = Math.max(0, simNodes.length - 1);

  return (
    <div className="rounded-lg border border-cyan-500/30 bg-[#040d1d]/90 overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-cyan-500/20 bg-[#061327]">
        <div className="flex items-center gap-1.5 min-w-0">
          <Compass className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
          <span className="text-[11px] font-semibold text-cyan-200 tracking-wide">
            Relationship Map
          </span>
          <span className="text-[10px] font-mono text-slate-400 tabular-nums">
            · {neighborCount} {neighborCount === 1 ? 'neighbor' : 'neighbors'}
            {clusterEdgeCount > 0 ? ` · ${clusterEdgeCount} cluster links` : ''}
          </span>
        </div>
        <button
          type="button"
          onClick={handleResetZoom}
          title="Reset Relationship Map view"
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-cyan-500/30 bg-[#040d1d] hover:border-cyan-400 text-[10px] text-cyan-200 cursor-pointer shrink-0"
        >
          <RotateCcw className="w-2.5 h-2.5" />
          <span>Reset</span>
        </button>
      </div>

      <div className="relative hud-grid-bg">
        {neighborCount === 0 ? (
          <div className="h-[180px] flex items-center justify-center px-4 text-center text-xs text-slate-400">
            No direct neighbors linked yet. Use Suggest Connections or search below to build this node&apos;s cluster.
          </div>
        ) : (
          <svg
            ref={svgRef}
            viewBox="0 0 440 240"
            className="w-full h-[235px] block select-none"
          />
        )}

        <div className="flex items-center justify-between px-3 py-1.5 border-t border-cyan-500/15 bg-[#040b18]/90 text-[10px] text-slate-400 min-h-[26px]">
          {hoveredInfo ? (
            <div className="flex items-center gap-2 text-slate-200 truncate">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: hoveredInfo.color }}
              />
              <span className="font-semibold truncate">{hoveredInfo.title}</span>
              <span className="text-slate-400">
                · {hoveredInfo.domainName} · {hoveredInfo.totalLinks} links
                {!hoveredInfo.isCenter ? ' (click to inspect)' : ''}
              </span>
            </div>
          ) : (
            <span>Click a neighbor to inspect · Drag nodes or scroll to zoom</span>
          )}
        </div>
      </div>
    </div>
  );
};
