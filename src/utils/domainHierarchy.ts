import type { BrainNode, LifeDomain } from '../types/brain';

/** Remove a hub and reconnect its directly attached nodes to its parent hub or core. */
export function removeHubAndReconnect(nodes: BrainNode[], domains: LifeDomain[], hubId: string): BrainNode[] {
  const hub = nodes.find((n) => n.id === hubId && n.kind === 'hub');
  if (!hub) return nodes;
  const domain = domains.find((d) => d.id === hub.domainId);
  let parentDomainId = domain?.parentDomainId;
  let parent: BrainNode | undefined;
  const visited = new Set<string>();
  while (parentDomainId && !visited.has(parentDomainId)) {
    visited.add(parentDomainId);
    parent = nodes.find((n) => n.kind === 'hub' && n.id !== hubId && n.domainId === parentDomainId);
    if (parent) break;
    parentDomainId = domains.find((d) => d.id === parentDomainId)?.parentDomainId;
  }
  parent ??= nodes.find((n) => n.kind === 'core');
  const parentId = parent?.id;
  const connected = new Set(nodes.filter((n) => n.id !== hubId &&
    (hub.links.includes(n.id) || n.links.includes(hubId))).map((n) => n.id));
  if (parentId) connected.delete(parentId);
  const output = nodes.filter((n) => n.id !== hubId).map((n) => {
    const links = n.links.filter((id) => id !== hubId);
    if (parentId && connected.has(n.id) && n.id !== parentId && !links.includes(parentId)) links.push(parentId);
    if (n.id === parentId) for (const id of connected) if (id !== parentId && !links.includes(id)) links.push(id);
    return { ...n, links };
  });
  return output;
}

export function removeLifeDomain(nodes: BrainNode[], domains: LifeDomain[], domainId: string): { nodes: BrainNode[]; domains: LifeDomain[] } {
  const domain = domains.find((d) => d.id === domainId);
  if (!domain) return { nodes, domains };
  const parentId = domains.some((d) => d.id === domain.parentDomainId) ? domain.parentDomainId : undefined;
  const hub = nodes.find((n) => n.kind === 'hub' && n.domainId === domainId);
  const parentHub = parentId ? nodes.find((n) => n.kind === 'hub' && n.domainId === parentId) : undefined;
  const target = parentHub ?? nodes.find((n) => n.kind === 'core');
  const affectedIds = new Set(nodes.filter((n) => n.id !== hub?.id && (n.domainId === domainId ||
    (n.kind === 'hub' && domains.some((d) => d.id === n.domainId && d.parentDomainId === domainId)))).map((n) => n.id));
  let nextNodes = hub ? removeHubAndReconnect(nodes, domains, hub.id) : nodes;
  nextNodes = nextNodes.map((n) => {
    const links = [...n.links];
    if (target && affectedIds.has(n.id) && n.id !== target.id && !links.includes(target.id)) links.push(target.id);
    if (target && n.id === target.id) for (const id of affectedIds) if (id !== n.id && !links.includes(id)) links.push(id);
    return { ...n, ...(n.domainId === domainId && n.kind !== 'core' ? { domainId: parentId ?? '' } : {}), links };
  });
  return {
    nodes: nextNodes,
    domains: domains.filter((d) => d.id !== domainId).map((d) => d.parentDomainId === domainId
      ? { ...d, parentDomainId: parentId, isSubDomain: Boolean(parentId) } : d),
  };
}

export const MAX_SUBDOMAIN_DEPTH = 5;

export interface DomainTreeItem {
  domain: LifeDomain;
  depth: number;
  pathLabel: string;
  indentLabel: string;
}

export function isSubDomain(
  domain: Pick<LifeDomain, 'parentDomainId' | 'isSubDomain'> | undefined
): boolean {
  return Boolean(domain && (domain.parentDomainId || domain.isSubDomain));
}

export function getDomainDepth(
  domainId: string,
  domains: Array<Pick<LifeDomain, 'id' | 'parentDomainId' | 'isSubDomain'>>
): number {
  const byId = new Map(domains.map((d) => [d.id, d]));
  let current = byId.get(domainId);
  if (!current) return 0;

  let depth = 0;
  const visited = new Set<string>([current.id]);
  while (current?.parentDomainId) {
    const parent = byId.get(current.parentDomainId);
    if (!parent || visited.has(parent.id)) {
      depth += 1;
      break;
    }
    visited.add(parent.id);
    depth += 1;
    current = parent;
  }

  if (depth === 0 && current?.isSubDomain) {
    return 1;
  }
  return depth;
}

export function canCreateChildSubDomain(
  parentDomainId: string | undefined | null,
  domains: Array<Pick<LifeDomain, 'id' | 'parentDomainId' | 'isSubDomain'>>
): boolean {
  if (!parentDomainId) return true;
  const parent = domains.find((d) => d.id === parentDomainId);
  if (!parent) return false;
  return getDomainDepth(parent.id, domains) < MAX_SUBDOMAIN_DEPTH;
}

export function getDomainAncestors(
  domainId: string,
  domains: LifeDomain[]
): LifeDomain[] {
  const byId = new Map(domains.map((d) => [d.id, d]));
  const ancestors: LifeDomain[] = [];
  let current = byId.get(domainId);
  const visited = new Set<string>(current ? [current.id] : []);

  while (current?.parentDomainId) {
    const parent = byId.get(current.parentDomainId);
    if (!parent || visited.has(parent.id)) break;
    visited.add(parent.id);
    ancestors.push(parent);
    current = parent;
  }

  return ancestors;
}

export function getRootMainDomain(
  domainId: string,
  domains: LifeDomain[]
): LifeDomain | undefined {
  const byId = new Map(domains.map((d) => [d.id, d]));
  const self = byId.get(domainId);
  if (!self) return undefined;
  const ancestors = getDomainAncestors(domainId, domains);
  return ancestors.length > 0 ? ancestors[ancestors.length - 1] : self;
}

export function getDomainDescendantIds(
  rootDomainId: string,
  domains: Array<Pick<LifeDomain, 'id' | 'parentDomainId'>>
): Set<string> {
  const result = new Set<string>([rootDomainId]);
  const queue = [rootDomainId];

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    for (const d of domains) {
      if (d.parentDomainId === currentId && !result.has(d.id)) {
        result.add(d.id);
        queue.push(d.id);
      }
    }
  }

  return result;
}

export function getDomainPathLabel(
  domainId: string,
  domains: LifeDomain[],
  separator = ' › '
): string {
  const current = domains.find((d) => d.id === domainId);
  if (!current) return domainId;
  const ancestors = getDomainAncestors(domainId, domains).reverse();
  return [...ancestors, current].map((d) => d.name).join(separator);
}

export function flattenDomainTree(domains: LifeDomain[]): DomainTreeItem[] {
  const childrenByParent = new Map<string, LifeDomain[]>();
  const domainById = new Map(domains.map((d) => [d.id, d]));

  for (const d of domains) {
    if (d.parentDomainId && domainById.has(d.parentDomainId)) {
      const list = childrenByParent.get(d.parentDomainId) ?? [];
      list.push(d);
      childrenByParent.set(d.parentDomainId, list);
    }
  }

  const visited = new Set<string>();
  const flattened: DomainTreeItem[] = [];

  const visit = (domain: LifeDomain, depth: number) => {
    if (visited.has(domain.id)) return;
    visited.add(domain.id);
    const pathLabel = getDomainPathLabel(domain.id, domains);
    const indentPrefix = depth > 0 ? `${'— '.repeat(depth)}` : '';
    const indentLabel =
      depth > 0 ? `${indentPrefix}${domain.name} (L${depth})` : domain.name;
    flattened.push({ domain, depth, pathLabel, indentLabel });

    const children = childrenByParent.get(domain.id) ?? [];
    for (const child of children) {
      visit(child, depth + 1);
    }
  };

  // Primary root domains first
  for (const d of domains) {
    if (!d.parentDomainId && !d.isSubDomain) {
      visit(d, 0);
    }
  }

  // Fallback for any orphaned sub-domains
  for (const d of domains) {
    if (!visited.has(d.id)) {
      visit(d, getDomainDepth(d.id, domains));
    }
  }

  return flattened;
}

export function isSubDomainHubNode(
  node: Pick<BrainNode, 'kind' | 'domainId' | 'isSubDomainHub'> | undefined,
  domains: Array<Pick<LifeDomain, 'id' | 'parentDomainId' | 'isSubDomain'>>
): boolean {
  if (!node || node.kind !== 'hub') return false;
  if (node.isSubDomainHub) return true;
  const dom = domains.find((d) => d.id === node.domainId);
  return isSubDomain(dom);
}

function addUniqueLink(links: string[], id: string): string[] {
  return links.includes(id) ? links : [...links, id];
}

function removeLinks(links: string[], removeSet: Set<string>): string[] {
  if (removeSet.size === 0) return links;
  return links.filter((l) => !removeSet.has(l));
}

/**
 * Bidirectionally anchors a regular node (`satellite` / `bridge`) to a single Sub-Domain hub
 * and removes unnecessary structural connections ('you', parent/ancestor hubs, other domain hubs)
 * from both the node and every removed structural node while keeping genuine note-to-note links.
 */
function anchorNoteCleanlyToHub(
  nodes: BrainNode[],
  nodeId: string,
  targetHubId: string,
  options?: { pruneToSingleHub?: boolean; syncDomainId?: string }
): BrainNode[] {
  const hubIds = new Set(nodes.filter((n) => n.kind === 'hub').map((n) => n.id));
  const pruneToSingleHub = options?.pruneToSingleHub ?? true;

  const removeFromNote = new Set<string>();
  if (pruneToSingleHub) {
    removeFromNote.add('you');
    for (const hid of hubIds) {
      if (hid !== targetHubId) removeFromNote.add(hid);
    }
  }

  return nodes.map((n) => {
    if (n.id === nodeId) {
      const cleaned = removeLinks(n.links, removeFromNote);
      const nextLinks = addUniqueLink(cleaned, targetHubId).filter((l) => l !== n.id);
      return {
        ...n,
        domainId: options?.syncDomainId ?? n.domainId,
        links: Array.from(new Set(nextLinks)),
      };
    }

    if (n.id === targetHubId) {
      return {
        ...n,
        links: Array.from(new Set(addUniqueLink(n.links, nodeId))),
      };
    }

    if (removeFromNote.has(n.id)) {
      return {
        ...n,
        links: n.links.filter((l) => l !== nodeId),
      };
    }

    return n;
  });
}

/**
 * Cleans structural links on a Sub-Domain hub itself so it links upward ONLY to its immediate
 * parent hub (never directly to 'you' or non-parent/non-child hubs) and keeps its attached notes
 * and direct child sub-domain hubs intact.
 */
function cleanSubDomainHubLinks(
  nodes: BrainNode[],
  domains: LifeDomain[],
  subHubId: string
): BrainNode[] {
  const subHub = nodes.find((n) => n.id === subHubId);
  if (!subHub || subHub.kind !== 'hub') return nodes;

  const dom = domains.find((d) => d.id === subHub.domainId);
  if (!isSubDomain(dom) || !dom?.parentDomainId) return nodes;

  const parentHub = nodes.find((n) => n.kind === 'hub' && n.domainId === dom.parentDomainId);
  const directChildDomainIds = new Set(
    domains.filter((d) => d.parentDomainId === dom.id).map((d) => d.id)
  );
  const directChildHubIds = new Set(
    nodes
      .filter((n) => n.kind === 'hub' && directChildDomainIds.has(n.domainId))
      .map((n) => n.id)
  );

  const removeHubIds = new Set<string>(['you']);
  for (const n of nodes) {
    if (
      n.kind === 'hub' &&
      n.id !== subHubId &&
      n.id !== parentHub?.id &&
      !directChildHubIds.has(n.id)
    ) {
      removeHubIds.add(n.id);
    }
  }

  return nodes.map((n) => {
    if (n.id === subHubId) {
      const filtered = removeLinks(n.links, removeHubIds);
      const withParent = parentHub ? addUniqueLink(filtered, parentHub.id) : filtered;
      return {
        ...n,
        isSubDomainHub: true,
        links: Array.from(new Set(withParent)).filter((l) => l !== subHubId),
      };
    }

    if (parentHub && n.id === parentHub.id) {
      return {
        ...n,
        links: Array.from(new Set(addUniqueLink(n.links, subHubId))),
      };
    }

    if (removeHubIds.has(n.id)) {
      return {
        ...n,
        links: n.links.filter((l) => l !== subHubId),
      };
    }

    return n;
  });
}

/**
 * Toggles a connection between two nodes. Whenever a new connection is made to a Sub-Domain hub,
 * extra structural connections ('you', parent/ancestor hubs, other domain hubs) are automatically
 * pruned from both sides so only the clean Sub-Domain connection (and genuine note-to-note links) remain.
 */
export function toggleNodeLinkWithSubDomainCleanup(
  nodes: BrainNode[],
  domains: LifeDomain[],
  sourceId: string,
  targetId: string
): BrainNode[] {
  if (sourceId === targetId) return nodes;
  const source = nodes.find((n) => n.id === sourceId);
  const target = nodes.find((n) => n.id === targetId);
  if (!source || !target) return nodes;

  const alreadyLinked = source.links.includes(targetId);
  if (alreadyLinked) {
    return nodes.map((n) => {
      if (n.id === sourceId) {
        return { ...n, links: n.links.filter((l) => l !== targetId) };
      }
      if (n.id === targetId) {
        return { ...n, links: n.links.filter((l) => l !== sourceId) };
      }
      return n;
    });
  }

  const sourceIsSubHub = isSubDomainHubNode(source, domains);
  const targetIsSubHub = isSubDomainHubNode(target, domains);

  // Regular node connecting to a Sub-Domain hub (in either argument order)
  if (targetIsSubHub && source.kind !== 'hub' && source.kind !== 'core') {
    return anchorNoteCleanlyToHub(nodes, source.id, target.id, {
      pruneToSingleHub: true,
      syncDomainId: target.domainId,
    });
  }
  if (sourceIsSubHub && target.kind !== 'hub' && target.kind !== 'core') {
    return anchorNoteCleanlyToHub(nodes, target.id, source.id, {
      pruneToSingleHub: true,
      syncDomainId: source.domainId,
    });
  }

  // Sub-Domain hub connecting to another hub or core: enforce clean parent-only hierarchy
  if (sourceIsSubHub && (target.kind === 'hub' || target.kind === 'core')) {
    return cleanSubDomainHubLinks(nodes, domains, source.id);
  }
  if (targetIsSubHub && (source.kind === 'hub' || source.kind === 'core')) {
    return cleanSubDomainHubLinks(nodes, domains, target.id);
  }

  // Standard bidirectional link add (e.g., note-to-note or note-to-main-hub)
  return nodes.map((n) => {
    if (n.id === sourceId) {
      return { ...n, links: addUniqueLink(n.links, targetId) };
    }
    if (n.id === targetId) {
      return { ...n, links: addUniqueLink(n.links, sourceId) };
    }
    return n;
  });
}

/**
 * Enforces clean structural connections for one or more nodes after save/create/batch-ingest:
 * - If a node belongs to or connects to a Sub-Domain hub, connects it cleanly to that Sub-Domain
 *   hub and removes unnecessary links ('you', parent/ancestor hubs, other hubs) bidirectionally.
 * - If a node's domainId changed from previousDomainId to another Main Domain, swaps the old hub cleanly.
 */
export function enforceCleanSubDomainLinksForNodes(
  nodes: BrainNode[],
  domains: LifeDomain[],
  nodeIds: string[],
  options?: { previousDomainByNodeId?: Map<string, string> }
): BrainNode[] {
  let nextNodes = nodes;
  const domainById = new Map(domains.map((d) => [d.id, d]));

  for (const nodeId of nodeIds) {
    const current = nextNodes.find((n) => n.id === nodeId);
    if (!current || current.kind === 'core') continue;

    if (current.kind === 'hub') {
      if (isSubDomainHubNode(current, domains)) {
        nextNodes = cleanSubDomainHubLinks(nextNodes, domains, current.id);
      }
      continue;
    }

    const currentDom = domainById.get(current.domainId);
    const domainHub = nextNodes.find(
      (n) => n.kind === 'hub' && n.domainId === current.domainId
    );
    const linkedSubHub = nextNodes.find(
      (n) =>
        current.links.includes(n.id) &&
        isSubDomainHubNode(n, domains)
    );

    if (isSubDomain(currentDom) && domainHub) {
      nextNodes = anchorNoteCleanlyToHub(nextNodes, current.id, domainHub.id, {
        pruneToSingleHub: true,
        syncDomainId: current.domainId,
      });
      continue;
    }

    if (linkedSubHub) {
      nextNodes = anchorNoteCleanlyToHub(nextNodes, current.id, linkedSubHub.id, {
        pruneToSingleHub: true,
        syncDomainId: linkedSubHub.domainId,
      });
      continue;
    }

    const prevDomId = options?.previousDomainByNodeId?.get(current.id);
    if (prevDomId && prevDomId !== current.domainId) {
      const oldHub = nextNodes.find(
        (n) => n.kind === 'hub' && n.domainId === prevDomId
      );
      if (domainHub) {
        nextNodes = nextNodes.map((n) => {
          if (n.id === current.id) {
            const withoutOld = oldHub
              ? n.links.filter((l) => l !== oldHub.id)
              : n.links;
            return {
              ...n,
              links: Array.from(new Set(addUniqueLink(withoutOld, domainHub.id))),
            };
          }
          if (oldHub && n.id === oldHub.id) {
            return { ...n, links: n.links.filter((l) => l !== current.id) };
          }
          if (n.id === domainHub.id) {
            return { ...n, links: Array.from(new Set(addUniqueLink(n.links, current.id))) };
          }
          return n;
        });
      }
    }
  }

  return nextNodes;
}
