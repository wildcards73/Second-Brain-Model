import type { HomeTask, HomeReviewSummary } from './home';
import type { HermesApproval } from './hermes';
import type { OrganizerBatch } from './organizerChanges';
import type { MaintenancePreview } from './maintenance';

export type ApprovalFocus = { kind: 'hermes' | 'organizer' | 'maintenance'; id: string };
export interface MaintenanceApprovalDraft {
  id: string; title: string; path: string; vaultId: string; contentHash: string;
  findings: string; sources: string[]; preview: MaintenancePreview;
}
export interface ApprovalSummary {
  asOf: string;
  sample: boolean;
  vaultId: string;
  hermes: (HomeTask & { approvals: HermesApproval[] })[];
  organizer: HomeReviewSummary & { history: { taskId: string; status: OrganizerBatch['status']; updatedAt: string }[] };
  maintenance: { id: string; title: string; path: string }[];
  maintenanceHistory: { id: string; title: string; at: string; outcome: 'reviewed' | 'appended' }[];
}
