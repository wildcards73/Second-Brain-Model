import * as d3 from 'd3';
import { BrainNode, LifeDomain } from '../types/brain';

export const DENSITY_VIEWBOX = {
  minX: -470,
  minY: -330,
  width: 940,
  height: 660,
} as const;

export const DENSITY_PALETTE = [
  '#06284d',
  '#0284c7',
  '#06b6d4',
  '#10b981',
  '#facc15',
  '#fb7185',
];

export interface DensityPoint {
  x: number;
  y: number;
  weight: number;
}

export interface KnowledgeHubSummary {
  nodeId: string;
  title: string;
  domainId: string;
  domainName: string;
  domainColor: string;
  kind: BrainNode['kind'];
  degree: number;
  crossDomainLinks: number;
  hubScore: number;
  x: number;
  y: number;
}

export interface DomainDensityStat {
  domainId: string;
  domainName: string;
  color: string;
  nodeCount: number;
  totalLinks: number;
  internalLinks: number;
  crossDomainLinks: number;
  concentrationShare: number;
  centroid: { x: number; y: number };
  topHubId: string | null;
  topHubTitle: string | null;
}

export interface NetworkDensityAnalysis {
  contours: d3.ContourMultiPolygon[];
  maxContourValue: number;
  maxNodeDegree: number;
  totalEdges: number;
  crossDomainEdgeCount: number;
  topHubs: KnowledgeHubSummary[];
  domainStats: DomainDensityStat[];
  colorLegendStops: Array<{ offsetPct: number; color: string }>;
}

export function createDensityColorScale(maxValue: number) {
  return d3
    .scaleSequential(d3.interpolateRgbBasis(DENSITY_PALETTE))
    .domain([0, Math.max(1e-6, maxValue)]);
}

export function computeNetworkDensityAnalysis(
  nodes: BrainNode[],
  domains: LifeDomain[],
  options?: {
    bandwidth?: number;
    thresholds?: number;
    selectedDomainIds?: Set<string> | null;
  }
): NetworkDensityAnalysis {
  const domainMap = new Map<string, LifeDomain>();
  for (const d of domains) {
    domainMap.set(d.id, d);
  }

  const nodeMap = new Map<string, BrainNode>();
  for (const n of nodes) {
    nodeMap.set(n.id, n);
  }

  // Build deduplicated bidirectional adjacency per node
  const adjacency = new Map<string, Set<string>>();
  for (const n of nodes) {
    adjacency.set(n.id, new Set());
  }

  const uniqueEdges: Array<{ from: BrainNode; to: BrainNode }> = [];
  const seenEdgeKeys = new Set<string>();

  for (const node of nodes) {
    for (const targetId of node.links) {
      if (targetId === node.id || !nodeMap.has(targetId)) continue;
      adjacency.get(node.id)?.add(targetId);
      adjacency.get(targetId)?.add(node.id);

      const key = [node.id, targetId].sort().join('::');
      if (!seenEdgeKeys.has(key)) {
        seenEdgeKeys.add(key);
        const target = nodeMap.get(targetId);
        if (target) {
          uniqueEdges.push({ from: node, to: target });
        }
      }
    }
  }

  const filterSet = options?.selectedDomainIds ?? null;
  const isNodeIncluded = (n: BrainNode) =>
    !filterSet || n.kind === 'core' || filterSet.has(n.domainId);

  const nonCoreEdges = uniqueEdges.filter(
    (e) =>
      e.from.kind !== 'core' &&
      e.to.kind !== 'core' &&
      (isNodeIncluded(e.from) || isNodeIncluded(e.to))
  );

  let crossDomainEdgeCount = 0;
  for (const edge of nonCoreEdges) {
    if (edge.from.domainId !== edge.to.domainId) {
      crossDomainEdgeCount += 1;
    }
  }

  // Build weighted spatial sample points for D3 contourDensity
  const samplePoints: DensityPoint[] = [];
  let maxNodeDegree = 0;

  for (const node of nodes) {
    if (node.kind === 'core') continue;
    if (!isNodeIncluded(node)) continue;

    const neighbors = adjacency.get(node.id) ?? new Set<string>();
    let nonCoreDegree = 0;
    let crossLinks = 0;
    neighbors.forEach((nbrId) => {
      const nbr = nodeMap.get(nbrId);
      if (!nbr || nbr.kind === 'core') return;
      nonCoreDegree += 1;
      if (nbr.domainId !== node.domainId) {
        crossLinks += 1;
      }
    });

    const totalDegree = neighbors.size;
    if (totalDegree > maxNodeDegree) maxNodeDegree = totalDegree;

    const nodeWeight =
      0.5 +
      nonCoreDegree * 1.4 +
      crossLinks * 1.1 +
      (node.kind === 'hub' ? 0.6 : 0);

    samplePoints.push({
      x: node.x - DENSITY_VIEWBOX.minX,
      y: node.y - DENSITY_VIEWBOX.minY,
      weight: nodeWeight,
    });
  }

  // Add midpoint & quarter-point density samples along non-core edges so link corridors glow
  for (const edge of nonCoreEdges) {
    const isCross = edge.from.domainId !== edge.to.domainId;
    const edgeWeight = isCross ? 1.55 : 1.05;
    for (const t of [0.28, 0.5, 0.72]) {
      samplePoints.push({
        x: edge.from.x + (edge.to.x - edge.from.x) * t - DENSITY_VIEWBOX.minX,
        y: edge.from.y + (edge.to.y - edge.from.y) * t - DENSITY_VIEWBOX.minY,
        weight: edgeWeight,
      });
    }
  }

  const bandwidth = options?.bandwidth ?? 44;
  const thresholds = options?.thresholds ?? 12;

  const contours =
    samplePoints.length > 0
      ? d3
          .contourDensity<DensityPoint>()
          .x((d) => d.x)
          .y((d) => d.y)
          .weight((d) => d.weight)
          .size([DENSITY_VIEWBOX.width, DENSITY_VIEWBOX.height])
          .cellSize(8)
          .bandwidth(bandwidth)
          .thresholds(thresholds)(samplePoints)
      : [];

  const maxContourValue = d3.max(contours, (c) => c.value) ?? 0;

  // Rank top knowledge hubs (non-core nodes)
  const hubCandidates: KnowledgeHubSummary[] = [];
  for (const node of nodes) {
    if (node.kind === 'core') continue;
    if (!isNodeIncluded(node)) continue;

    const neighbors = adjacency.get(node.id) ?? new Set<string>();
    const degree = neighbors.size;
    if (degree === 0) continue;

    let crossDomainLinks = 0;
    neighbors.forEach((nbrId) => {
      const nbr = nodeMap.get(nbrId);
      if (nbr && nbr.kind !== 'core' && nbr.domainId !== node.domainId) {
        crossDomainLinks += 1;
      }
    });

    const domain = domainMap.get(node.domainId);
    const hubScore = Number(
      (
        degree * 2 +
        crossDomainLinks * 2.5 +
        (node.kind === 'bridge' ? 1.2 : 0) +
        (node.importance ?? 5) * 0.2
      ).toFixed(2)
    );

    hubCandidates.push({
      nodeId: node.id,
      title: node.title,
      domainId: node.domainId,
      domainName: domain?.name ?? node.domainId,
      domainColor: node.customColor ?? domain?.color ?? '#38bdf8',
      kind: node.kind,
      degree,
      crossDomainLinks,
      hubScore,
      x: node.x,
      y: node.y,
    });
  }

  const topHubs = hubCandidates
    .sort((a, b) => b.hubScore - a.hubScore || b.degree - a.degree)
    .slice(0, 5);

  // Domain-level link concentration & weighted centroids
  const domainAccum = new Map<
    string,
    {
      nodeCount: number;
      totalLinks: number;
      internalLinks: number;
      crossDomainLinks: number;
      weightedX: number;
      weightedY: number;
      totalWeight: number;
      topHubId: string | null;
      topHubTitle: string | null;
      topHubDegree: number;
    }
  >();

  for (const node of nodes) {
    if (node.kind === 'core') continue;
    if (!isNodeIncluded(node)) continue;

    const neighbors = adjacency.get(node.id) ?? new Set<string>();
    let internal = 0;
    let cross = 0;
    neighbors.forEach((nbrId) => {
      const nbr = nodeMap.get(nbrId);
      if (!nbr) return;
      if (nbr.domainId === node.domainId) {
        internal += 1;
      } else if (nbr.kind !== 'core') {
        cross += 1;
      }
    });
    const linkTotal = neighbors.size;
    const weight = Math.max(1, linkTotal);

    const existing = domainAccum.get(node.domainId) ?? {
      nodeCount: 0,
      totalLinks: 0,
      internalLinks: 0,
      crossDomainLinks: 0,
      weightedX: 0,
      weightedY: 0,
      totalWeight: 0,
      topHubId: null,
      topHubTitle: null,
      topHubDegree: -1,
    };

    existing.nodeCount += 1;
    existing.totalLinks += linkTotal;
    existing.internalLinks += internal;
    existing.crossDomainLinks += cross;
    existing.weightedX += node.x * weight;
    existing.weightedY += node.y * weight;
    existing.totalWeight += weight;

    if (linkTotal > existing.topHubDegree) {
      existing.topHubDegree = linkTotal;
      existing.topHubId = node.id;
      existing.topHubTitle = node.title;
    }

    domainAccum.set(node.domainId, existing);
  }

  const sumDomainLinks = Array.from(domainAccum.values()).reduce(
    (sum, item) => sum + item.totalLinks,
    0
  );

  const domainStats: DomainDensityStat[] = Array.from(domainAccum.entries())
    .map(([domainId, acc]) => {
      const domain = domainMap.get(domainId);
      return {
        domainId,
        domainName: domain?.name ?? domainId,
        color: domain?.color ?? '#38bdf8',
        nodeCount: acc.nodeCount,
        totalLinks: acc.totalLinks,
        internalLinks: acc.internalLinks,
        crossDomainLinks: acc.crossDomainLinks,
        concentrationShare:
          sumDomainLinks > 0
            ? Math.round((acc.totalLinks / sumDomainLinks) * 100)
            : 0,
        centroid: {
          x: acc.totalWeight > 0 ? acc.weightedX / acc.totalWeight : 0,
          y: acc.totalWeight > 0 ? acc.weightedY / acc.totalWeight : 0,
        },
        topHubId: acc.topHubId,
        topHubTitle: acc.topHubTitle,
      };
    })
    .sort((a, b) => b.totalLinks - a.totalLinks || b.nodeCount - a.nodeCount);

  const colorLegendStops = [0, 20, 40, 60, 80, 100].map((pct) => {
    const scale = createDensityColorScale(100);
    return {
      offsetPct: pct,
      color: scale(pct),
    };
  });

  return {
    contours,
    maxContourValue,
    maxNodeDegree,
    totalEdges: uniqueEdges.length,
    crossDomainEdgeCount,
    topHubs,
    domainStats,
    colorLegendStops,
  };
}
