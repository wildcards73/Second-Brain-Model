import type {
  ActivityEvent,
  BrainNode,
  BrainScanCluster,
  BrainScanConnectionMove,
  BrainState,
  LifeDomain,
} from '../types/brain';
import { getDomainDepth, isSubDomain, MAX_SUBDOMAIN_DEPTH } from './domainHierarchy';

export interface BrainScanMovedPath {
  nodeId: string;
  oldPath: string;
  newPath: string;
  subDomainId: string;
}

export interface ApplyBrainScanParams {
  clusters: BrainScanCluster[];
  connectionMoves?: BrainScanConnectionMove[];
  movedPaths?: BrainScanMovedPath[];
  timeLabel?: string;
  autoLockCreatedSubDomains?: boolean;
}

function getTimeLabelFallback(): string {
  const now = new Date();
  const h = String(now.getHours()).padStart(2, '0');
  const m = String(now.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

/**
 * Applies Brain Scan Sub-Domain clusters (up to 5 levels deep) and Domain/Connection moves
 * to the graph, bidirectionally moving structural connections to each node's appropriate Domain
 * or Sub-Domain hub and pruning unnecessary links to 'you', parent/ancestor hubs, or wrong hubs.
 */
export function applyBrainScanOrganization(
  prev: BrainState,
  params: ApplyBrainScanParams
): BrainState {
  const clusters = params.clusters ?? [];
  const connectionMoves = params.connectionMoves ?? [];
  const movedList = params.movedPaths ?? [];
  const organizedTimestamp = new Date().toISOString();

  const movedByNodeId = new Map(movedList.map((m) => [m.nodeId, m]));
  const movedByOldPath = new Map(movedList.map((m) => [m.oldPath, m]));

  const nextDomains: LifeDomain[] = [...prev.domains];
  const nextNodes: BrainNode[] = prev.nodes.map((n) => ({
    ...n,
    links: Array.from(new Set(n.links)).filter((l) => l !== n.id),
  }));

  const ensureHubForDomain = (domainId: string, visited = new Set<string>()): BrainNode => {
    const existingHubIdx = nextNodes.findIndex(
      (n) => n.kind === 'hub' && n.domainId === domainId
    );
    if (existingHubIdx >= 0) return nextNodes[existingHubIdx];

    const domain = nextDomains.find((d) => d.id === domainId);
    let parentHub: BrainNode | undefined;
    if (domain?.parentDomainId && !visited.has(domain.parentDomainId)) {
      visited.add(domainId);
      parentHub = ensureHubForDomain(domain.parentDomainId, visited);
    }

    const depth = getDomainDepth(domainId, nextDomains);
    const mainHubCount = nextNodes.filter((n) => n.kind === 'hub' && !n.isSubDomainHub).length;
    const angle = mainHubCount * 0.78 - Math.PI / 2;
    const stepRadiusX = Math.max(68, 105 - Math.max(0, depth - 1) * 9);
    const stepRadiusY = Math.max(54, 85 - Math.max(0, depth - 1) * 7);
    const hx = parentHub
      ? Math.round(Math.max(-390, Math.min(390, parentHub.x + Math.cos(angle) * stepRadiusX)))
      : Math.round(Math.cos(angle) * 185);
    const hy = parentHub
      ? Math.round(Math.max(-270, Math.min(270, parentHub.y + Math.sin(angle) * stepRadiusY)))
      : Math.round(Math.sin(angle) * 145);

    const newHubId = `hub-${domainId}`;
    const parentLinkId = parentHub ? parentHub.id : 'you';
    const createdHub: BrainNode = {
      id: newHubId,
      title: domain?.name || domainId,
      domainId,
      kind: 'hub',
      isSubDomainHub: isSubDomain(domain),
      summary: domain?.description || `Domain hub for ${domain?.name || domainId}`,
      content: `Primary domain anchor for ${domain?.name || domainId}.`,
      tags: ['hub', domainId],
      x: hx,
      y: hy,
      links: [parentLinkId],
      updatedAt: 'Today',
      importance: domain?.parentDomainId ? Math.max(4, 9 - depth) : 9,
      status: 'active',
    };
    nextNodes.push(createdHub);

    const parentIdx = nextNodes.findIndex((n) => n.id === parentLinkId);
    if (parentIdx >= 0 && !nextNodes[parentIdx].links.includes(newHubId)) {
      nextNodes[parentIdx] = {
        ...nextNodes[parentIdx],
        links: [...nextNodes[parentIdx].links, newHubId],
      };
    }

    return createdHub;
  };

  let cleanedLinksCount = 0;

  const cleanSubHubStructuralLinks = (subHubIdx: number, subDomainId: string, parentHubId: string) => {
    const subHub = nextNodes[subHubIdx];
    const directChildDomainIds = new Set(
      nextDomains.filter((d) => d.parentDomainId === subDomainId).map((d) => d.id)
    );
    const directChildHubIds = new Set(
      nextNodes
        .filter((n) => n.kind === 'hub' && directChildDomainIds.has(n.domainId))
        .map((n) => n.id)
    );
    const disallowedStructuralIds = new Set<string>(['you']);
    for (const n of nextNodes) {
      if (
        n.kind === 'hub' &&
        n.id !== subHub.id &&
        n.id !== parentHubId &&
        !directChildHubIds.has(n.id)
      ) {
        disallowedStructuralIds.add(n.id);
      }
    }

    const filtered = subHub.links.filter((l) => !disallowedStructuralIds.has(l));
    cleanedLinksCount += subHub.links.length - filtered.length;
    if (!filtered.includes(parentHubId)) {
      filtered.push(parentHubId);
    }
    nextNodes[subHubIdx] = {
      ...subHub,
      isSubDomainHub: true,
      links: Array.from(new Set(filtered)).filter((l) => l !== subHub.id),
    };

    for (let i = 0; i < nextNodes.length; i++) {
      const cand = nextNodes[i];
      if (cand.id === subHub.id) continue;
      if (cand.id === parentHubId) {
        if (!cand.links.includes(subHub.id)) {
          nextNodes[i] = { ...cand, links: [...cand.links, subHub.id] };
        }
      } else if (disallowedStructuralIds.has(cand.id) && cand.links.includes(subHub.id)) {
        nextNodes[i] = {
          ...cand,
          links: cand.links.filter((l) => l !== subHub.id),
        };
        cleanedLinksCount += 1;
      }
    }
  };

  const moveNodeConnectionsToTargetHub = (
    nodeIdx: number,
    targetDomainId: string,
    targetHubId: string,
    extraRemoveIds: string[] = [],
    coords?: { x: number; y: number },
    movedPath?: BrainScanMovedPath,
    markOrganized = false
  ) => {
    const existing = nextNodes[nodeIdx];
    const allHubIds = new Set(nextNodes.filter((n) => n.kind === 'hub').map((n) => n.id));
    const unnecessarySet = new Set<string>(['you', ...extraRemoveIds]);
    for (const hid of allHubIds) {
      if (hid !== targetHubId) unnecessarySet.add(hid);
    }

    // 1. Remove unnecessary links from the node itself, keep semantic satellite/bridge links + targetHubId
    const filteredNodeLinks = existing.links.filter((l) => !unnecessarySet.has(l));
    const removedFromNode = existing.links.length - filteredNodeLinks.length;
    cleanedLinksCount += removedFromNode;

    if (!filteredNodeLinks.includes(targetHubId)) {
      filteredNodeLinks.push(targetHubId);
    }

    nextNodes[nodeIdx] = {
      ...existing,
      domainId: targetDomainId,
      x: coords ? coords.x : existing.x,
      y: coords ? coords.y : existing.y,
      links: Array.from(new Set(filteredNodeLinks)).filter((l) => l !== existing.id),
      vaultRelativePath: movedPath?.newPath ?? existing.vaultRelativePath,
      locationTag: movedPath?.newPath ? `vault:${movedPath.newPath}` : existing.locationTag,
      ...(markOrganized
        ? {
            organizedByScanAt: organizedTimestamp,
            organizedDomainId: targetDomainId,
          }
        : {}),
    };

    // 2. Bidirectionally prune existing.id from 'you' and EVERY hub !== targetHubId,
    //    and ensure targetHub links cleanly to existing.id
    for (let i = 0; i < nextNodes.length; i++) {
      const candidate = nextNodes[i];
      if (candidate.id === existing.id) continue;

      if (candidate.id === targetHubId) {
        if (!candidate.links.includes(existing.id)) {
          nextNodes[i] = {
            ...candidate,
            links: [...candidate.links, existing.id],
          };
        }
      } else if (candidate.id === 'you' || candidate.kind === 'hub' || extraRemoveIds.includes(candidate.id)) {
        if (candidate.links.includes(existing.id)) {
          nextNodes[i] = {
            ...candidate,
            links: candidate.links.filter((l) => l !== existing.id),
          };
          cleanedLinksCount += 1;
        }
      }
    }
  };

  // Step 1: Apply Sub-Domain clusters (respecting max depth of 5)
  clusters.forEach((cluster, cIdx) => {
    const parentDomain = nextDomains.find((d) => d.id === cluster.mainDomainId);
    const parentDepth = parentDomain ? getDomainDepth(parentDomain.id, nextDomains) : 0;
    if (parentDepth >= MAX_SUBDOMAIN_DEPTH) {
      return;
    }

    if (!nextDomains.some((d) => d.id === cluster.subDomainId)) {
      nextDomains.push({
        id: cluster.subDomainId,
        name: cluster.subDomainTitle,
        color: parentDomain?.color ?? '#38bdf8',
        glowColor: parentDomain?.glowColor ?? 'rgba(56, 189, 248, 0.45)',
        description: `Sub-domain under ${cluster.mainDomainName}: ${cluster.rationale}`,
        baseCount: 0,
        parentDomainId: cluster.mainDomainId,
        isSubDomain: true,
        ...(params.autoLockCreatedSubDomains ? { scanLocked: true } : {}),
      });
    }

    const childDepth = parentDepth + 1;
    const subHubId = `hub-${cluster.subDomainId}`;
    const parentHub = ensureHubForDomain(cluster.mainDomainId);

    const baseAngle = Math.atan2(parentHub.y, parentHub.x);
    const spreadAngle =
      baseAngle + (cIdx % 2 === 0 ? 1 : -1) * (0.28 + Math.floor(cIdx / 2) * 0.25);
    const offsetX = Math.max(72, 110 - (childDepth - 1) * 9);
    const offsetY = Math.max(58, 90 - (childDepth - 1) * 7);
    const hubX = Math.round(
      Math.max(-390, Math.min(390, parentHub.x + Math.cos(spreadAngle) * offsetX))
    );
    const hubY = Math.round(
      Math.max(-270, Math.min(270, parentHub.y + Math.sin(spreadAngle) * offsetY))
    );

    let subHubIdx = nextNodes.findIndex((n) => n.id === subHubId);
    if (subHubIdx < 0) {
      nextNodes.push({
        id: subHubId,
        title: cluster.subDomainTitle,
        domainId: cluster.subDomainId,
        kind: 'hub',
        isSubDomainHub: true,
        summary: cluster.rationale,
        content: `Sub-domain (L${childDepth}) created by Brain Scan under ${cluster.mainDomainName} grouping ${cluster.notes.length} similar notes.`,
        tags: ['sub-domain', cluster.mainDomainId],
        x: hubX,
        y: hubY,
        links: [parentHub.id],
        updatedAt: 'Today',
        importance: Math.max(4, 9 - childDepth),
        status: 'active',
      });
      subHubIdx = nextNodes.length - 1;
    } else {
      nextNodes[subHubIdx] = {
        ...nextNodes[subHubIdx],
        title: cluster.subDomainTitle,
        isSubDomainHub: true,
      };
    }

    cleanSubHubStructuralLinks(subHubIdx, cluster.subDomainId, parentHub.id);

    // Move every note in the cluster cleanly to subHubId
    cluster.notes.forEach((noteRef, nIdx) => {
      const targetIdx = nextNodes.findIndex(
        (n) =>
          n.id === noteRef.nodeId ||
          (noteRef.vaultRelativePath && n.vaultRelativePath === noteRef.vaultRelativePath)
      );
      if (targetIdx < 0) return;

      const moved =
        movedByNodeId.get(noteRef.nodeId) ||
        (noteRef.vaultRelativePath ? movedByOldPath.get(noteRef.vaultRelativePath) : undefined);

      const satAngle = ((nIdx + 1) / Math.max(cluster.notes.length, 1)) * Math.PI * 2;
      const satRadius = Math.max(54, 72 - (childDepth - 1) * 4) + (nIdx % 2) * 16;
      const sx = Math.round(
        Math.max(-415, Math.min(415, nextNodes[subHubIdx].x + Math.cos(satAngle) * satRadius))
      );
      const sy = Math.round(
        Math.max(-295, Math.min(295, nextNodes[subHubIdx].y + Math.sin(satAngle) * satRadius))
      );

      moveNodeConnectionsToTargetHub(
        targetIdx,
        cluster.subDomainId,
        subHubId,
        noteRef.unnecessaryLinkIds ?? [],
        { x: sx, y: sy },
        moved,
        true
      );
    });
  });

  // Step 2: Apply Domain & Connection Moves
  connectionMoves.forEach((move, mIdx) => {
    const targetIdx = nextNodes.findIndex(
      (n) =>
        n.id === move.nodeId ||
        (move.vaultRelativePath && n.vaultRelativePath === move.vaultRelativePath)
    );
    if (targetIdx < 0) return;

    const existing = nextNodes[targetIdx];
    const targetHub = ensureHubForDomain(move.toDomainId);

    // Sub-domain hub cleanup (if a sub-domain hub itself was linked to 'you' or non-parent hubs)
    if (existing.kind === 'hub') {
      const dom = nextDomains.find((d) => d.id === existing.domainId);
      const parentHub = dom?.parentDomainId ? ensureHubForDomain(dom.parentDomainId) : undefined;
      if (parentHub && parentHub.id !== existing.id) {
        cleanSubHubStructuralLinks(targetIdx, existing.domainId, parentHub.id);
      }
      return;
    }

    const moved =
      movedByNodeId.get(move.nodeId) ||
      (move.vaultRelativePath ? movedByOldPath.get(move.vaultRelativePath) : undefined);

    const domainChanged = existing.domainId !== move.toDomainId;
    let coords: { x: number; y: number } | undefined;
    if (domainChanged) {
      const siblingCount = nextNodes.filter(
        (n) => n.domainId === move.toDomainId && n.kind !== 'hub'
      ).length;
      const baseAngle = Math.atan2(targetHub.y, targetHub.x);
      const satAngle = baseAngle + ((siblingCount + mIdx) * 0.85 - 0.9);
      const satRadius = 78 + ((siblingCount + mIdx) % 3) * 18;
      coords = {
        x: Math.round(Math.max(-415, Math.min(415, targetHub.x + Math.cos(satAngle) * satRadius))),
        y: Math.round(Math.max(-295, Math.min(295, targetHub.y + Math.sin(satAngle) * satRadius))),
      };
    }

    moveNodeConnectionsToTargetHub(
      targetIdx,
      move.toDomainId,
      targetHub.id,
      move.removeLinkIds,
      coords,
      moved,
      domainChanged
    );
  });

  const summaryParts: string[] = [];
  if (clusters.length > 0) {
    const names = clusters
      .slice(0, 2)
      .map((c) => c.subDomainTitle)
      .join(', ');
    summaryParts.push(`${clusters.length} sub-domain(s) (${names})`);
  }
  if (connectionMoves.length > 0) {
    summaryParts.push(`${connectionMoves.length} connection move(s)`);
  }
  if (cleanedLinksCount > 0) {
    summaryParts.push(`${cleanedLinksCount} unnecessary link(s) cleaned`);
  }

  const actEntry: ActivityEvent = {
    id: `act-${Date.now()}`,
    time: params.timeLabel ?? getTimeLabelFallback(),
    title: 'Brain Scan Organized',
    subtitle: summaryParts.join(' · ') || 'Connections aligned to Domains',
    category: 'Brain Scan',
  };

  return {
    ...prev,
    domains: nextDomains,
    nodes: nextNodes,
    activities: [actEntry, ...prev.activities].slice(0, 24),
  };
}
