export type FreshnessStatus = 'unreviewed' | 'due' | 'current' | 'changed';
export interface MaintenanceNote {
  id: string;
  title: string;
  path: string;
  contentHash: string;
  updatedAt: string;
  intervalDays: number;
  customInterval: boolean;
  sourceAttention: boolean;
  reviewedAt: string | null;
  dueAt: string | null;
  queued: boolean;
  status: FreshnessStatus;
}
export interface MaintenanceOverview {
  vaultId: string;
  sample: boolean;
  defaultDays: number;
  notes: MaintenanceNote[];
}
export interface MaintenanceSource {
  url: string;
  status: 'not_checked' | 'baseline' | 'unchanged' | 'changed' | 'unavailable';
  checkedAt: string | null;
  successfulAt: string | null;
}
export interface MaintenanceDetail {
  note: MaintenanceNote;
  body: string;
  sources: MaintenanceSource[];
  history: { at: string; outcome: 'reviewed' | 'appended' }[];
  networkAllowed: boolean;
}
export interface MaintenancePreview {
  token: string;
  at: string;
  append: string;
  acknowledgedSources: string[];
}
