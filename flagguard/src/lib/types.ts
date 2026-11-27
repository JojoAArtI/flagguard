export type MetricSourceType = 'http_json' | 'prometheus' | 'cloudwatch';

export interface FlagsmithConnectionConfig {
  flagsmithUrl: string;
  flagsmithPublicUrl: string;
  adminAuthHeader: string;
  projectId: number | null;
  projectName: string;
  environmentId: number | null;
  environmentName: string;
  environmentApiKey: string;
  canarySegmentId: number | null;
  demoAdminEmail?: string;
  demoAdminPassword?: string;
}

export interface MetricSourceConfig {
  type: MetricSourceType;
  endpointUrl: string;
  awsRegion?: string;
  cloudWatchNamespace?: string;
  cloudWatchErrorMetric?: string;
  cloudWatchLatencyMetric?: string;
  promErrorMetric?: string;
  promLatencyMetric?: string;
  promRequestsMetric?: string;
  promErrorsCountMetric?: string;
}

export interface AlertConfig {
  slackWebhookUrl: string;
  discordWebhookUrl: string;
  customWebhookUrl: string;
}

export interface AwsWorkload {
  kind: 'lambda' | 'ecs';
  name: string;
  arn: string;
  runtimeOrStatus: string;
  functionUrl?: string;
}

export interface AwsAlarmBinding {
  id: string;
  featureName: string;
  workloadKind: 'lambda' | 'ecs';
  workloadName: string;
  alarmName: string;
  thresholdPct: number;
  snsTopicArn: string;
  alarmState: string;
  metricMode?: 'flagguard_custom' | 'aws_native';
  createdAt: string;
}

export interface AwsConfigState {
  enabled: boolean;
  region: string;
  dynamoTable: string;
  snsTopicArn: string;
  eventBusName: string;
  flagguardPublicUrl: string;
  lambdaUrl: string;
  lastEdgeSyncAt: string | null;
  edgeSyncedCount: number;
  lastLambdaReadMs: number | null;
  lastLambdaSource: string | null;
  discoveredWorkloads: AwsWorkload[];
  bindings: AwsAlarmBinding[];
}

export interface GuardRule {
  id: string;
  featureName: string;
  targetVariant?: string;
  maxErrorRatePct: number;
  maxP95LatencyMs: number;
  minSampleRequests: number;
  consecutiveBreachesRequired: number;
  enabled: boolean;
  autoRollback: boolean;
  currentBreachStreak: number;
  lastTriggeredAt: string | null;
}

export interface CanaryRollout {
  id: string;
  featureName: string;
  steps: number[];
  currentStepIndex: number;
  currentPercentage: number;
  stepIntervalSeconds: number;
  status: 'idle' | 'running' | 'completed' | 'rolled_back';
  lastSteppedAt: string | null;
  startedAt: string | null;
}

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

export interface MetricSample {
  timestamp: string;
  errorRatePct: number;
  p95LatencyMs: number;
  avgLatencyMs: number;
  totalRequests: number;
  errors5xx: number;
  source: MetricSourceType;
  cohorts?: Record<string, CohortMetricSlice>;
}

export interface FlagEvent {
  id: string;
  timestamp: string;
  type:
    | 'FLAG_ENABLED'
    | 'FLAG_DISABLED'
    | 'CANARY_STEP'
    | 'AUTO_ROLLBACK'
    | 'WEBHOOK_RECEIVED'
    | 'AWS_EDGE_SYNC'
    | 'AWS_ALARM_PROVISIONED';
  featureName: string;
  message: string;
  actor: string;
}

export type AttributionMode =
  | 'cohort_isolated'
  | 'change_correlated'
  | 'global_threshold'
  | 'external_alert';

export interface BaselineDelta {
  beforeErrorPct: number;
  afterErrorPct: number;
  beforeP95Ms: number;
  afterP95Ms: number;
}

export interface IncidentRecord {
  id: string;
  timestamp: string;
  featureName: string;
  variant?: string;
  reason: string;
  errorRatePct: number;
  p95LatencyMs: number;
  actionTaken: string;
  resolved: boolean;
  notifiedChannels: string[];
  attributionMode?: AttributionMode;
  attributionEvidence?: string;
  baselineDelta?: BaselineDelta;
}

export interface FlagVariantSummary {
  optionId: number;
  value: string;
  percentageAllocation: number;
  featureStateValueId?: number;
}

export interface FlagStateSummary {
  featureId: number;
  featureStateId: number;
  name: string;
  description: string;
  enabled: boolean;
  value: string | number | boolean | null;
  type?: 'STANDARD' | 'MULTIVARIATE';
  variants?: FlagVariantSummary[];
}

export interface FlagGuardState {
  connection: FlagsmithConnectionConfig;
  metricSource: MetricSourceConfig;
  alerts: AlertConfig;
  aws: AwsConfigState;
  guardRules: GuardRule[];
  canaryRollouts: CanaryRollout[];
  telemetryHistory: MetricSample[];
  events: FlagEvent[];
  incidents: IncidentRecord[];
  flags: FlagStateSummary[];
  simulatorRunning: boolean;
  engineRunning: boolean;
  lastTickAt: string | null;
  lastError: string | null;
  auth?: {
    required: boolean;
    authenticated: boolean;
  };
}
