export type ResearchDepth = 'quick' | 'standard' | 'deep';

export interface ResearchControls {
  depth: ResearchDepth;
  maxSources: number;
  maxPages: number;
  maxMinutes: number;
  maxToolCalls: number;
  allowedDomains: string[];
  checkExisting: boolean;
  saveProgress: boolean;
  stopWhenDone: boolean;
}

export interface ResearchProgress {
  deadlineAt: string;
  observedToolCalls: number;
  telemetry: 'pending' | 'observing' | 'incomplete' | 'unavailable' | 'finished';
  stopReason?: 'time_limit' | 'tool_limit';
  stopRequestedAt?: string;
  gatewayStatus?: string;
  warning?: string;
}

export const researchPresets: Record<ResearchDepth, Pick<ResearchControls, 'maxSources' | 'maxPages' | 'maxMinutes' | 'maxToolCalls'>> = {
  quick: { maxSources: 3, maxPages: 3, maxMinutes: 5, maxToolCalls: 25 },
  standard: { maxSources: 5, maxPages: 10, maxMinutes: 10, maxToolCalls: 40 },
  deep: { maxSources: 12, maxPages: 25, maxMinutes: 30, maxToolCalls: 100 },
};

export const defaultResearchControls = (): ResearchControls => ({
  depth: 'quick', ...researchPresets.quick, allowedDomains: [],
  checkExisting: true, saveProgress: true, stopWhenDone: true,
});
