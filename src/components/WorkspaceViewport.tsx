import React from 'react';
import type { CenterTab, WorkspaceMode } from '../types/brain';

interface WorkspaceViewportProps {
  active: CenterTab;
  workspaceMode: WorkspaceMode;
  programToolsOpen: boolean;
  page: React.ReactNode;
  agents: React.ReactNode;
  programTools: React.ReactNode;
}

/**
 * Three independent, uniquely keyed layers.
 *
 * Standard pages are replaced on destination changes. The agent workspace
 * retains its draft when hidden; the program tools retain their own state.
 * The persistent layers never share a React key with the current page.
 */
export function WorkspaceViewport({
  active, workspaceMode, programToolsOpen, page, agents, programTools,
}: WorkspaceViewportProps) {
  const agentActive = active === 'agents' || active === 'tasks';
  const toolsActive = active === 'ask-chat' && programToolsOpen;
  const pageActive = !agentActive && !toolsActive;
  const layerClass = 'absolute inset-0 min-h-0 min-w-0 overflow-hidden';

  return (
    <div className="absolute inset-0 min-h-0 min-w-0 overflow-hidden" data-workspace-viewport={active}>
      <div key={`page:${workspaceMode}:${active}`} data-workspace-layer="page"
        hidden={!pageActive} className={layerClass + (!pageActive ? ' hidden' : '')}>
        {!agentActive && page}
      </div>
      <div key={`agents:${workspaceMode}`} data-workspace-layer="agents"
        hidden={!agentActive} className={layerClass + (!agentActive ? ' hidden' : '')}>
        {agents}
      </div>
      <div key={`program-tools:${workspaceMode}`} data-workspace-layer="program-tools"
        hidden={!toolsActive} className={layerClass + (!toolsActive ? ' hidden' : '')}>
        {programTools}
      </div>
    </div>
  );
}
