export type CenterTab =
  | 'home'
  | 'knowledge-map'
  | 'ask-chat'
  | 'vault-search'
  | 'maintenance'
  | 'learning'
  | 'sources-web'
  | 'vision'
  | 'timeline'
  | 'projects'
  | 'goals'
  | 'agents'
  | 'tasks'
  | 'approvals'
  | 'context-engine'
  | 'insights'
  | 'settings'
  | 'analytics';

export type SettingsSection = 'providers' | 'connections' | 'mcp' | 'agent-defaults' | 'security' | 'storage' | 'plugins' | 'preferences';

export type MapViewMode = 'graph' | 'list' | 'map';

export type WorkspaceMode = 'my-brain' | 'simulation';

export interface LifeDomain {
  id: string;
  name: string;
  color: string;
  glowColor: string;
  description: string;
  baseCount: number;
  parentDomainId?: string;
  isSubDomain?: boolean;
  scanLocked?: boolean;
  privateLocalOnly?: boolean;
}

export interface NodeSnapshot {
  id: string;
  savedAt: string;
  title: string;
  domainId: string;
  summary: string;
  content: string;
  tags: string[];
  customColor?: string;
  note?: string;
}

export type TargetCopyFormat = 'auto' | 'markdown' | 'json' | 'text' | 'csv';
export type ResolvedCopyFormat = 'markdown' | 'json' | 'text' | 'csv';

export interface StoredCopyMeta {
  copyId: string;
  originalFileName: string;
  originalMimeType: string;
  originalSizeBytes: number;
  convertedFormat: ResolvedCopyFormat;
  convertedFileName: string;
  createdAt: string;
  hasOriginalBinary: boolean;
}

export interface BrainNode {
  id: string;
  title: string;
  domainId: string;
  kind: 'core' | 'hub' | 'satellite' | 'bridge';
  summary: string;
  content: string;
  personalProfile?: string;
  tags: string[];
  /** Normalized coordinates centered around 0,0 in range roughly [-460..460, -290..290] */
  x: number;
  y: number;
  links: string[];
  updatedAt: string;
  importance: number; // 1-10
  status?: 'active' | 'evergreen' | 'completed';
  customColor?: string;
  history?: NodeSnapshot[];
  ingestionMode?: 'ingest' | 'connected-reference' | 'manual' | 'vault-sync';
  storedCopy?: StoredCopyMeta;
  sourceFolderId?: string;
  sourceFolderName?: string;
  sourcePath?: string;
  vaultRelativePath?: string;
  /** Note links previously synced from Markdown metadata (not manual map edges). */
  vaultSyncedLinks?: string[];
  vaultSyncedDomainId?: string;
  sourceFileType?: string;
  sourceSizeBytes?: number;
  sourceLastModified?: number;
  locationTag?: string;
  analysisReady?: boolean;
  infoAssessment?: string;
  requiredInfoCriteria?: string;
  isSubDomainHub?: boolean;
  organizedByScanAt?: string;
  organizedDomainId?: string;
  privateLocalOnly?: boolean;
}

export interface ConnectedFolder {
  id: string;
  name: string;
  lastScannedAt: string;
  totalFilesFound: number;
  addedCount: number;
  ingestedFilePaths: string[];
  hasLiveHandle?: boolean;
  requiredInfoCriteria?: string;
}

export interface ActiveObjective {
  id: string;
  title: string;
  domainId: string;
  completed: boolean;
  progress: number;
  dueDate?: string;
}

export interface ActivityEvent {
  id: string;
  time: string;
  title: string;
  subtitle: string;
  category: string;
  nodeId?: string;
}

export interface UpcomingItem {
  id: string;
  time: string;
  title: string;
  domainId: string;
  completed: boolean;
}

export interface BrainAgent {
  id: string;
  name: string;
  role: string;
  personality?: string;
  status: 'Searching...' | 'Coding...' | 'Optimizing...' | 'Summarizing...' | 'Organizing...' | 'Idle' | 'Running...';
  currentTask: string;
  lastOutput?: string;
  lastRunAt?: string;
  accentColor: string;
}

export interface ContextSource {
  id: string;
  name: string;
  metricText: string;
  enabled: boolean;
  lastSyncedAt: string;
}

export interface BrainInsight {
  id: string;
  text: string;
  ctaLabel: string;
  relatedNodeId?: string;
  relatedDomainId?: string;
}

export interface BrainProject {
  id: string;
  name: string;
  domainId: string;
  status: 'Active' | 'Planning' | 'Shipped' | 'Completed';
  completed?: boolean;
  previousStatus?: 'Active' | 'Planning';
  previousProgress?: number;
  progress: number;
  summary: string;
  linkedNodeIds: string[];
  nextMilestone: string;
}

export interface UserProfile {
  missionTitle: string;
  missionSubtitle: string;
  headerMotto: string;
  sidebarQuote: string;
  focusScore: number;
  focusTrend: number[];
  weeklyGrowth: number;
  growthBars: number[];
}

export interface AiProvider {
  id: string;
  name: string;
  vendor: string;
  category: 'local' | 'cloud';
  modelLabel: string;
  description: string;
  launchUrl?: string;
  accentColor: string;
  isBuiltIn?: boolean;
}

export interface BrainState {
  profile: UserProfile;
  domains: LifeDomain[];
  nodes: BrainNode[];
  hiddenVaultPaths?: string[];
  objectives: ActiveObjective[];
  activities: ActivityEvent[];
  upcoming: UpcomingItem[];
  agents: BrainAgent[];
  contextSources: ContextSource[];
  insights: BrainInsight[];
  projects: BrainProject[];
  connectedFolders?: ConnectedFolder[];
  aiProviders?: AiProvider[];
  activeProviderId?: string;
  activeBackendProviderId?: BackendProviderId;
  activeBackendModelId?: string;
  activeCustomBaseUrl?: string;
}

export interface UsedAiProviderMeta {
  providerId: BackendProviderId;
  providerName: string;
  modelId: string;
  locality: 'local' | 'remote';
}

export interface GeminiQueryResult {
  answer: string;
  actionSteps: string[];
  usedProvider?: UsedAiProviderMeta;
  suggestedNode?: {
    title: string;
    domainId: string;
    summary: string;
    tags: string[];
    connectToTitles?: string[];
  };
}

export interface ConnectionSuggestion {
  targetNodeId: string;
  reason: string;
  relationshipType: string;
  confidence: number;
  shiftExcerpt?: string;
}

export interface SuggestedNewNode {
  title: string;
  domainId: string;
  summary: string;
  tags: string[];
  reason: string;
  shiftExcerpt?: string;
}

// ============================================================================
// LOCAL-FIRST SECOND BRAIN VAULT, CHAT, SOURCES, PLUGINS & TELEMETRY TYPES
// ============================================================================

export type BackendProviderId = 'ollama' | 'gemini' | 'openai' | 'anthropic' | 'custom' | 'hermes';

export interface VaultStatusInfo {
  vaultPath: string;
  isSampleVault: boolean;
  autoCreateFolders: boolean;
  folders: string[];
  docCount: number;
  searchableCount: number;
  nonSearchableCount: number;
}

export interface VaultDocSummary {
  id: string;
  relativePath: string;
  title: string;
  domainId: string;
  folder: string;
  summary: string;
  tags: string[];
  links: string[];
  annotations: string;
  sourceId?: string | null;
  fileType: string;
  searchable: boolean;
  updatedAt: string;
}

export interface FilingRuleItem {
  id: string;
  pattern: string;
  target_folder: string;
  domain_id: string;
  match_type: 'keyword' | 'prefix' | 'regex';
  source_plugin_id: string | null;
  enabled: number;
  created_at: string;
}

export interface QuickNoteSaveResult {
  relativePath: string;
  absolutePath: string;
  title: string;
  folder: string;
  domainId: string;
  reason: string;
  tags: string[];
  deduplicated: boolean;
  docId: string;
}

export interface VaultSearchHit {
  docId: string;
  relativePath: string;
  title: string;
  domainId: string;
  folder: string;
  summary: string;
  tags: string[];
  fileType: string;
  searchable: boolean;
  rank: number;
  snippet: string;
  matchedHeading?: string;
}

export interface VaultNoteDocument {
  relativePath: string;
  absolutePath: string;
  title: string;
  domainId: string;
  tags: string[];
  summary: string;
  body: string;
  annotations: string;
  contentHash: string;
  searchable: boolean;
  fileType: string;
  sizeBytes: number;
  rawContent: string;
}

export interface ProviderModelOption {
  id: string;
  label: string;
  providerId: BackendProviderId;
  providerName: string;
  locality: 'local' | 'remote';
  detected: boolean;
  recommended?: boolean;
  notes?: string;
  baseUrl?: string;
  runtimeName?: string;
  installedOnDisk?: boolean;
  sizeBytes?: number;
}

export interface LocalDiscoverySummary {
  runningRuntimes: Array<{
    name: string;
    baseUrl: string;
    modelCount: number;
    kind: 'ollama' | 'openai-compatible';
  }>;
  runningModelsCount: number;
  diskModelsCount: number;
  totalDetectedLocalModels: number;
  scannedLocations: string[];
}

export interface ProviderStatusItem {
  id: BackendProviderId;
  name: string;
  locality: 'local' | 'remote';
  credentialsConfigured: boolean;
  verified: boolean;
  reachable: boolean;
  baseUrl?: string;
  billingTierLabel: string;
  dashboardUrl?: string;
  statusMessage: string;
  actionHint?: string;
  nextStep?: string;
  scannedLocations?: string[];
  models: ProviderModelOption[];
}

export interface RetrievedPassageItem {
  citationId: number;
  docId: string;
  relativePath: string;
  title: string;
  heading?: string;
  snippet: string;
  sourceKind?: 'note' | 'web' | 'youtube';
  sourceUrl?: string;
  timestampSeconds?: number;
  timestampLabel?: string;
}

export interface UsageSummaryInfo {
  providerId: string;
  modelId: string | null;
  appMeasuredRequests: number;
  appMeasuredInputTokens: number;
  appMeasuredOutputTokens: number;
  providerReportedRemainingRequests: number | null;
  providerReportedLimitRequests: number | null;
  providerReportedRemainingTokens: number | null;
  providerReportedLimitTokens: number | null;
  resetAt: string | null;
  retryAfterSec: number | null;
  limitScope: string | null;
  lastUpdatedAt: string | null;
  sourceType: 'provider_reported' | 'measured_by_app' | 'unavailable';
}

export interface SourceCardItem {
  id: string;
  title: string;
  sectionHeading?: string;
  passage: string;
  sourceUrl: string;
  timestampSeconds?: number;
  timestampLabel?: string;
  cardType?: 'finding' | 'build' | 'tactic' | 'condition' | 'transcript-segment';
  annotations: string;
  createdAt: string;
  lastUpdatedAt: string;
}

export interface ViewerCommentItem {
  id: string;
  author: string;
  role: 'viewer' | 'creator';
  text: string;
  likes: number;
  timestampHint?: string;
  replies: Array<{ id: string; author: string; text: string }>;
}

export interface SourceRecordItem {
  id: string;
  kind: 'web' | 'youtube';
  url: string;
  canonical_url: string;
  title: string;
  status: 'Unchanged' | 'Changes found' | 'Unavailable' | 'Needs review';
  raw_text: string;
  cards_json: string;
  comments_json: string;
  pending_diff_json: string | null;
  created_at: string;
  last_updated_at: string;
  last_checked_at: string;
  vault_folder: string;
  note_path: string;
}

export interface CrawledPageSummaryItem {
  sourceId: string;
  url: string;
  title: string;
  depth: number;
  notePath: string;
  summary: string;
  cardCount: number;
}

export interface CrawlJobItem {
  id: string;
  rootUrl: string;
  status: 'running' | 'completed' | 'cancelled' | 'error';
  totalQueued: number;
  processedCount: number;
  savedCount: number;
  currentUrl?: string;
  crawledPages?: CrawledPageSummaryItem[];
  synthesisNotePath?: string;
  skipped: Array<{ url: string; reason: string }>;
  errors: Array<{ url: string; error: string }>;
  sourceIds: string[];
}

export interface PluginItem {
  id: string;
  name: string;
  version: string;
  pinned: number;
  enabled: number;
  source_url: string | null;
  manifest_json: string;
  permissions_json: string;
  installed_at: string;
}

export interface TroubleshootDiffLine {
  type: 'context' | 'remove' | 'add';
  oldLine?: number;
  newLine?: number;
  text: string;
}

export interface TroubleshootProposalItem {
  id: string;
  sessionId: string;
  filePath: string;
  summary: string;
  rationale: string;
  mode: 'patch' | 'create';
  patchValid: boolean;
  validationError: string | null;
  status: 'pending' | 'applied' | 'rejected';
  diffLines: TroubleshootDiffLine[];
  createdAt: string;
}

export interface TroubleshootRevisionItem {
  id: string;
  proposal_id: string;
  file_path: string;
  summary: string;
  file_existed: number;
  reverted: number;
  applied_at: string;
}

export interface TroubleshootRuntimeState {
  nodeVersion: string;
  nodeEnv: string;
  isProduction: boolean;
  distBuilt: boolean;
  pendingRebuildNeeded: boolean;
  pendingServerRestartNeeded: boolean;
  recentEvents: Array<{
    id: string;
    time: string;
    level: 'info' | 'warn' | 'error';
    source: string;
    message: string;
  }>;
}

export interface BrainScanNoteRef {
  nodeId: string;
  title: string;
  summary: string;
  tags: string[];
  vaultRelativePath?: string;
  source: 'graph' | 'vault' | 'both';
  currentDomainId?: string;
  unnecessaryLinkIds?: string[];
  unnecessaryLinkLabels?: string[];
}

export interface BrainScanCluster {
  clusterId: string;
  mainDomainId: string;
  mainDomainName: string;
  subDomainId: string;
  subDomainTitle: string;
  subDomainDepth?: number;
  parentPathLabel?: string;
  targetVaultFolder: string;
  rationale: string;
  notes: BrainScanNoteRef[];
  movedConnectionsCount?: number;
}

export interface BrainScanConnectionMove {
  moveId: string;
  nodeId: string;
  title: string;
  fromDomainId: string;
  fromDomainName: string;
  toDomainId: string;
  toDomainName: string;
  targetHubId: string;
  targetVaultFolder: string;
  vaultRelativePath?: string;
  removeLinkIds: string[];
  removeLinkLabels: string[];
  addLinkIds: string[];
  addLinkLabels: string[];
  rationale: string;
  source: 'graph' | 'vault' | 'both';
}

export type BrainScanScope =
  | 'main-only'
  | 'overcrowded-only'
  | 'deepen-subdomain'
  | 'all-levels';

export interface OvercrowdedSubDomainSummary {
  domainId: string;
  name: string;
  depth: number;
  parentPathLabel: string;
  noteCount: number;
  scanLocked: boolean;
}

export interface BrainScanResponse {
  clusters: BrainScanCluster[];
  connectionMoves?: BrainScanConnectionMove[];
  appliedScope?: BrainScanScope;
  overcrowdedSubDomains?: OvercrowdedSubDomainSummary[];
  stats: {
    totalNotesScanned: number;
    mainDomainsAnalyzed: number;
    proposedSubDomains: number;
    totalNotesGrouped: number;
    proposedConnectionMoves?: number;
    unnecessaryConnectionsToClean?: number;
    skippedLockedDomains?: number;
    skippedSubDomains?: number;
    skippedAlreadyOrganizedNotes?: number;
    overcrowdedThreshold?: number;
  };
  usedProvider?: UsedAiProviderMeta;
}

export interface AutoTagNoteProposal {
  nodeId: string;
  title: string;
  domainId: string;
  domainName: string;
  vaultRelativePath?: string;
  existingTags: string[];
  suggestedTags: string[];
  mergedTags: string[];
  reason: string;
}

export interface AutoTagLinkProposal {
  linkId: string;
  sourceNodeId: string;
  sourceTitle: string;
  sourceDomainId: string;
  sourceDomainName: string;
  sourceVaultRelativePath?: string;
  targetNodeId: string;
  targetTitle: string;
  targetDomainId: string;
  targetDomainName: string;
  targetVaultRelativePath?: string;
  sharedTags: string[];
  score: number;
  isCrossDomain: boolean;
  rationale: string;
}

export interface AutoTagTaxonomyItem {
  tag: string;
  count: number;
}

export interface AutoTagScanResponse {
  tagProposals: AutoTagNoteProposal[];
  linkProposals: AutoTagLinkProposal[];
  taxonomy: AutoTagTaxonomyItem[];
  stats: {
    totalNotesAnalyzed: number;
    notesNeedingTags: number;
    totalTagsProposed: number;
    totalLinksProposed: number;
    crossDomainLinksProposed: number;
    canonicalTagCount: number;
  };
  usedProvider?: UsedAiProviderMeta;
}

export interface SecurityPolicy {
  localOnlyTags: string[];
  localOnlyDomainIds: string[];
  localOnlyNodeIds: string[];
  blockAllCloudAi: boolean;
  redactSecretsBeforeCloud: boolean;
  requireMasterPasswordForBackups: boolean;
}

export interface MfaStatusInfo {
  enabled: boolean;
  method: 'none' | 'totp' | 'webauthn';
  totpEnrolled: boolean;
  recoveryCodesRemaining: number;
  readyForFutureEnrollment: boolean;
  supportedFutureMethods: Array<'totp' | 'webauthn'>;
}

export interface SecurityAuditEvent {
  id: string;
  event_type: string;
  severity: 'info' | 'warn' | 'critical';
  summary: string;
  details: string | null;
  created_at: string;
}

export interface SecurityStatusInfo {
  configured: boolean;
  locked: boolean;
  envOverrideActive: boolean;
  encryptedAtRest: boolean;
  idleTimeoutMinutes: number;
  remainingIdleSeconds: number | null;
  failedAttempts: number;
  lockoutRemainingSeconds: number;
  policy: SecurityPolicy;
  mfa: MfaStatusInfo;
}
