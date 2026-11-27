export interface CohortMetricSlice {
  key: string;
  flagName: string;
  variant: string;
  requests: number;
  errors5xx: number;
  errorRatePct: number;
  p95LatencyMs: number;
  avgLatencyMs: number;
}

export interface MetricsSnapshot {
  service: string;
  timestamp: string;
  windowSeconds: number;
  totalRequests: number;
  errors5xx: number;
  errorRatePct: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  rps: number;
  cohorts: Record<string, CohortMetricSlice>;
}

export interface FlagGuardTrackerOptions {
  windowMs?: number;
  serviceName?: string;
}

export interface FlagGuardTracker {
  record(entry: { status?: number; latencyMs?: number; flags?: Record<string, boolean | string | number> }): void;
  getMetricsSnapshot(): MetricsSnapshot;
  toPrometheusText(): string;
  middleware(getRequestFlags?: (req: unknown, res: unknown) => Record<string, boolean | string | number>): (req: unknown, res: unknown, next: () => void) => void;
  metricsHandler(): (req: { url?: string; headers?: Record<string, string | undefined> }, res: { writeHead(status: number, headers: Record<string, string>): void; end(body: string): void }) => void;
}

export function extractFlagsmithSnapshot(flagsObj: unknown, flagNames?: string[]): Record<string, boolean | string>;
export function createFlagGuardTracker(options?: FlagGuardTrackerOptions): FlagGuardTracker;
