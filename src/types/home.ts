import type { HermesTaskState } from './hermes';

export interface HomeTask {
  id: string;
  title: string;
  profileLabel: string;
  status: HermesTaskState;
  updatedAt: string;
}
export interface HomeOrganizerReview {
  taskId: string;
  proposalCount: number;
  updatedAt: string;
}
export interface HomeReviewSummary {
  items: HomeOrganizerReview[];
  moreCandidates: boolean;
  recoveryCount?: number;
  available: boolean;
}
export interface HomeNote {
  id: string;
  title: string;
  path: string;
  updatedAt: string;
}
export interface HomeMaintenanceNote extends HomeNote { queued: boolean; status: 'unreviewed' | 'due' | 'changed' | 'current'; sourceAttention: boolean; }
export interface HomeSummary {
  asOf: string;
  sample: boolean;
  tasks: {
    activeCount: number; queuedCount: number; attentionCount: number;
    active: HomeTask[]; queued: HomeTask[]; recent: HomeTask[];
  } | null;
  reviews: HomeReviewSummary;
  maintenance: { total: number; needsReview: number; queued: number; reviewed: number; items: HomeMaintenanceNote[] };
  recentNotes: HomeNote[];
}
