import type {
  ActivityEvent,
  BrainNode,
  BrainScanCluster,
  BrainScanConnectionMove,
  BrainState,
  LifeDomain,
} from '../types/brain';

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
}

function getTimeLabelFallback(): string {
  const now = new Date();
  const h = String(now.getHours()).padStart(2, '0');
  const m = String(now.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

/**
 * Applies Brain Scan Sub-Domain clusters and Domain/Connection moves to the graph,
 * bidirectionally moving structural connections to each node's appropriate Domain
 * or Sub-Domain hub and pruning unnecessary links to 'you', parent hubs, or wrong hubs.
 */
export function applyBrainScanOrganization(
  prev: BrainState,
  params: ApplyBrainScanParams
): BrainState {
  const clusters = params.clusters ?? [];
  const connectionMoves = params.connectionMoves ?? [];
  const movedList = params.movedPaths ?? [];

  const movedByNodeId = new Map(movedList.map((m) => [m.nodeId, m]));
  const movedByOldPath = new Map(movedList.map((m) => [m.oldPath, m]));

  const nextDomains: LifeDomain[] = [...prev.domains];
  const nextNodes: BrainNode[] = prev.nodes.map((n) => ({
    ...n,
    links: Array.from(new Set(n.links)).filter((l) => l !== n.id),
  }));

  const ensureHubForDomain = (domainId: string): BrainNode => {
    const existingHubIdx = nextNodes.findIndex(
      (n) => n.kind === 'hub' && n.domainId === domainId
    );
    if (existingHubIdx >= 0) return nextNodes[existingHubIdx];

    const domain = nextDomains.find((d) => d.id === domainId);
    const parentHub = domain?.parentDomainId
      ? nextNodes.find((n) => n.kind === 'hub' && n.domainId === domain.parentDomainId)
      : undefined;
    const mainHubCount = nextNodes.filter((n) => n.kind === 'hub' && !n.isSubDomainHub).length;
    const angle = mainHubCount * 0.78 - Math.PI / 2;
    const hx = parentHub
      ? Math.round(Math.max(-390, Math.min(390, parentHub.x + Math.cos(angle) * 105)))
      : Math.round(Math.cos(angle) * 185);
    const hy = parentHub
      ? Math.round(Math.max(-270, Math.min(270, parentHub.y + Math.sin(angle) * 85)))
      : Math.round(Math.sin(angle) * 145);

    const newHubId = `hub-${domainId}`;
    const parentLinkId = parentHub ? parentHub.id : 'you';
    const createdHub: BrainNode = {
      id: newHubId,
      title: domain?.name || domainId,
      domainId,
      kind: 'hub',
      isSubDomainHub: Boolean(domain?.parentDomainId || domain?.isSubDomain),
      summary: domain?.description || `Domain hub for ${domain?.name || domainId}`,
      content: `Primary domain anchor for ${domain?.name || domainId}.`,
      tags: ['hub', domainId],
      x: hx,
      y: hy,
      links: [parentLinkId],
      updatedAt: 'Today',
      importance: domain?.parentDomainId ? 8 : 9,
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

  const moveNodeConnectionsToTargetHub = (
    nodeIdx: number,
    targetDomainId: string,
    targetHubId: string,
    extraRemoveIds: string[] = [],
    coords?: { x: number; y: number },
    movedPath?: BrainScanMovedPath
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

  // Step 1: Apply Sub-Domain clusters
  clusters.forEach((cluster, cIdx) => {
    const parentDomain = nextDomains.find((d) => d.id === cluster.mainDomainId);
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
      });
    }

    const subHubId = `hub-${cluster.subDomainId}`;
    const parentHub = ensureHubForDomain(cluster.mainDomainId);
    const parentHubIdx = nextNodes.findIndex((n) => n.id === parentHub.id);

    const baseAngle = Math.atan2(parentHub.y, parentHub.x);
    const spreadAngle =
      baseAngle + (cIdx % 2 === 0 ? 1 : -1) * (0.28 + Math.floor(cIdx / 2) * 0.25);
    const hubX = Math.round(
      Math.max(-390, Math.min(390, parentHub.x + Math.cos(spreadAngle) * 110))
    );
    const hubY = Math.round(
      Math.max(-270, Math.min(270, parentHub.y + Math.sin(spreadAngle) * 90))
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
        content: `Sub-domain created by Brain Scan under ${cluster.mainDomainName} grouping ${cluster.notes.length} similar notes.`,
        tags: ['sub-domain', cluster.mainDomainId],
        x: hubX,
        y: hubY,
        links: [parentHub.id],
        updatedAt: 'Today',
        importance: 8,
        status: 'active',
      });
      subHubIdx = nextNodes.length - 1;
    } else {
      const cleanedSubHubLinks = nextNodes[subHubIdx].links.filter((l) => l !== 'you');
      if (!cleanedSubHubLinks.includes(parentHub.id)) {
        cleanedSubHubLinks.push(parentHub.id);
      }
      nextNodes[subHubIdx] = {
        ...nextNodes[subHubIdx],
        title: cluster.subDomainTitle,
        isSubDomainHub: true,
        links: Array.from(new Set(cleanedSubHubLinks)),
      };
    }

    // Ensure parentHub links to subHub and 'you' does NOT directly link to subHub
    if (parentHubIdx >= 0 && !nextNodes[parentHubIdx].links.includes(subHubId)) {
      nextNodes[parentHubIdx] = {
        ...nextNodes[parentHubIdx],
        links: [...nextNodes[parentHubIdx].links, subHubId],
      };
    }
    const youIdx = nextNodes.findIndex((n) => n.id === 'you');
    if (youIdx >= 0 && nextNodes[youIdx].links.includes(subHubId)) {
      nextNodes[youIdx] = {
        ...nextNodes[youIdx],
        links: nextNodes[youIdx].links.filter((l) => l !== subHubId),
      };
      cleanedLinksCount += 1;
    }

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
      const satRadius = 72 + (nIdx % 2) * 18;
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
        moved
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

    // Sub-domain hub cleanup (if a sub-domain hub itself was linked to 'you')
    if (existing.kind === 'hub') {
      const dom = nextDomains.find((d) => d.id === existing.domainId);
      const parentHub = dom?.parentDomainId ? ensureHubForDomain(dom.parentDomainId) : undefined;
      if (parentHub && parentHub.id !== existing.id) {
        const nextHubLinks = existing.links.filter((l) => l !== 'you');
        if (!nextHubLinks.includes(parentHub.id)) nextHubLinks.push(parentHub.id);
        nextNodes[targetIdx] = {
          ...existing,
          links: Array.from(new Set(nextHubLinks)),
        };
        const pIdx = nextNodes.findIndex((n) => n.id === parentHub.id);
        if (pIdx >= 0 && !nextNodes[pIdx].links.includes(existing.id)) {
          nextNodes[pIdx] = {
            ...nextNodes[pIdx],
            links: [...nextNodes[pIdx].links, existing.id],
          };
        }
        const youIdx = nextNodes.findIndex((n) => n.id === 'you');
        if (youIdx >= 0 && nextNodes[youIdx].links.includes(existing.id)) {
          nextNodes[youIdx] = {
            ...nextNodes[youIdx],
            links: nextNodes[youIdx].links.filter((l) => l !== existing.id),
          };
          cleanedLinksCount += 1;
        }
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
      moved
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
