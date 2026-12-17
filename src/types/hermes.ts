import type { ResearchControls, ResearchProgress } from './research';

export type HermesTaskState =
  | 'queued' | 'submitting' | 'running' | 'waiting_for_approval'
  | 'waiting_for_clarification' | 'stopping' | 'completed'
  | 'failed' | 'cancelled' | 'interrupted' | 'unknown';

export interface HermesRunCapabilities {
  connected: boolean;
  runs: boolean;
  stop: boolean;
  events: boolean;
  approval: boolean;
  message: string;
}

export interface HermesTaskEvent {
  at: string;
  message: string;
}

export interface HermesApproval {
  requestId: string;
  generation: number;
  description: string;
}

export interface HermesTask {
  id: string;
  status: HermesTaskState;
  prompt: string;
  workingFolder?: string;
  research?: ResearchControls;
  researchProgress?: ResearchProgress;
  sessionId: string;
  continuedFrom?: string;
  runId?: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  output?: string;
  outputTruncated?: boolean;
  error?: string;
  gatewayStatus?: string;
  runtime?: { provider?: string; model?: string };
  usage?: { inputTokens?: number; outputTokens?: number };
  approvals: HermesApproval[];
  history: HermesTaskEvent[];
}

export interface HermesTaskList {
  tasks: HermesTask[];
  connectionWarning?: string;
}

export interface HermesHostStats {
  ramUsedBytes: number;
  ramTotalBytes: number;
  cpuPercent: number | null;
  gpus: Array<{ name: string; usedMiB: number; totalMiB: number; utilization: number | null }>;
}
