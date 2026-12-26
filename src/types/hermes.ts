import type { ResearchControls, ResearchProgress, ResearchStorageVerification } from './research';

export type HermesTaskState =
  | 'queued' | 'submitting' | 'running' | 'waiting_for_approval'
  | 'waiting_for_clarification' | 'stopping' | 'completed'
  | 'failed' | 'cancelled' | 'interrupted' | 'unknown';

export type HermesToolScope = 'unrestricted' | 'research' | 'knowledge' | 'profile_research' | 'profile_knowledge' | 'profile_organizer' | 'tutor' | 'tutor_web';
export type HermesProfilePurpose = 'general' | 'research' | 'knowledge' | 'learning' | 'learning_web' | 'development' | 'mobile' | 'custom';
export interface HermesProfile {
  id: string;
  name: string;
  label: string;
  purpose: HermesProfilePurpose;
  routing: 'default' | 'shared' | 'standalone';
  endpoint: string;
  keyConfigured: boolean;
}
export interface HermesProfiles {
  profiles: HermesProfile[];
  researchDefault: string | null;
}
export interface HermesToolInventory {
  available: boolean;
  toolNames: string[];
  enabledToolsets: string[];
}
export interface HermesRunCapabilities {
  connected: boolean;
  runs: boolean;
  stop: boolean;
  events: boolean;
  approval: boolean;
  message: string;
  inventory?: HermesToolInventory;
  profileId?: string;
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

export interface OrganizerReviewVerification {
  status: 'verified' | 'partial' | 'missing';
  statusChecked: boolean;
  sessionBound?: boolean;
  inventoryChecked: boolean;
  inventoryNoteCount: number;
  rejectedUnlinkedTools?: string[];
  noteBudgetBlocked?: boolean;
  readNoteIds: string[];
  truncatedNoteIds: string[];
  emptyInventory: boolean;
  unknownNoteIds: string[];
  lastActivityAt?: string;
}

export interface HermesTask {
  id: string;
  status: HermesTaskState;
  prompt: string;
  workingFolder?: string;
  research?: ResearchControls;
  researchProgress?: ResearchProgress;
  storageVerification?: ResearchStorageVerification;
  organizerVerification?: OrganizerReviewVerification;
  organizerHandoff?: { profileId: string; profileLabel: string; status: 'waiting' | 'queued' | 'skipped'; taskId?: string; message?: string };
  researchSource?: { taskId: string; noteId: string };
  toolScope?: HermesToolScope;
  profileId?: string;
  profileLabel?: string;
  admittedToolCount?: number;
  sessionId: string;
  tutorParentId?: string;
  localAssessment?: boolean;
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
