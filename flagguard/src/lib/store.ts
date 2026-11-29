import fs from 'node:fs';
import path from 'node:path';
import type { FlagGuardState, FlagsmithConnectionConfig } from './types';

const BOOTSTRAP_FILE = process.env.BOOTSTRAP_FILE || '/bootstrap/config.json';
const DATA_FILE = process.env.DATA_FILE || path.join(process.cwd(), '.flagguard-data', 'state.json');

export function readBootstrapConnection(): Partial<FlagsmithConnectionConfig> {
  if (fs.existsSync(BOOTSTRAP_FILE)) {
    try {
      const raw = JSON.parse(fs.readFileSync(BOOTSTRAP_FILE, 'utf8'));
      const authHeader =
        raw.adminAuthHeader ||
        (raw.masterApiKey ? `Api-Key ${raw.masterApiKey}` : raw.userToken ? `Token ${raw.userToken}` : '');
      return {
        flagsmithUrl: (process.env.FLAGSMITH_URL || raw.flagsmithUrl || 'http://flagsmith:8000').replace(/\/$/, ''),
        flagsmithPublicUrl: (process.env.FLAGSMITH_PUBLIC_URL || 'http://localhost:8000').replace(/\/$/, ''),
        adminAuthHeader: process.env.FLAGSMITH_API_TOKEN
          ? `Api-Key ${process.env.FLAGSMITH_API_TOKEN}`
          : authHeader,
        projectId: raw.projectId ?? null,
        projectName: raw.projectName || 'FlagShop',
        environmentId: raw.environmentId ?? null,
        environmentName: raw.environmentName || 'Production',
        environmentApiKey: raw.environmentApiKey || '',
        canarySegmentId: raw.canarySegmentId ?? null,
        demoAdminEmail: raw.demoAdminEmail,
        demoAdminPassword: raw.demoAdminPassword,
      };
    } catch {
      // ignore invalid bootstrap file
    }
  }

  const envProjectId = process.env.FLAGSMITH_PROJECT_ID ? Number(process.env.FLAGSMITH_PROJECT_ID) : null;
  const envEnvironmentId = process.env.FLAGSMITH_ENVIRONMENT_ID
    ? Number(process.env.FLAGSMITH_ENVIRONMENT_ID)
    : null;

  return {
    flagsmithUrl: (process.env.FLAGSMITH_URL || 'http://localhost:8000').replace(/\/$/, ''),
    flagsmithPublicUrl: (process.env.FLAGSMITH_PUBLIC_URL || 'http://localhost:8000').replace(/\/$/, ''),
    adminAuthHeader: process.env.FLAGSMITH_API_TOKEN ? `Api-Key ${process.env.FLAGSMITH_API_TOKEN}` : '',
    projectId: Number.isFinite(envProjectId) ? envProjectId : null,
    projectName: process.env.FLAGSMITH_PROJECT_NAME || 'Flagsmith Project',
    environmentId: Number.isFinite(envEnvironmentId) ? envEnvironmentId : null,
    environmentName: process.env.FLAGSMITH_ENVIRONMENT_NAME || 'Production',
    environmentApiKey: process.env.FLAGSMITH_ENVIRONMENT_KEY || '',
    canarySegmentId: null,
  };
}

function createInitialState(): FlagGuardState {
  const boot = readBootstrapConnection();
  const demoUrl = (process.env.DEMO_APP_URL || 'http://localhost:4000').replace(/\/$/, '');
  const metricsEndpointUrl = process.env.METRICS_ENDPOINT_URL || `${demoUrl}/metrics?format=json`;
  const awsEnabled = Boolean(process.env.AWS_REGION && process.env.FLAGGUARD_DYNAMODB_TABLE);
  const lambdaUrl = process.env.FLAGGUARD_LAMBDA_URL || '';

  return {
    connection: {
      flagsmithUrl: boot.flagsmithUrl || 'http://localhost:8000',
      flagsmithPublicUrl: boot.flagsmithPublicUrl || 'http://localhost:8000',
      adminAuthHeader: boot.adminAuthHeader || '',
      projectId: boot.projectId ?? null,
      projectName: boot.projectName || 'FlagShop',
      environmentId: boot.environmentId ?? null,
      environmentName: boot.environmentName || 'Production',
      environmentApiKey: boot.environmentApiKey || '',
      canarySegmentId: boot.canarySegmentId ?? null,
      demoAdminEmail: boot.demoAdminEmail,
      demoAdminPassword: boot.demoAdminPassword,
    },
    metricSource: {
      type: awsEnabled && lambdaUrl ? 'cloudwatch' : 'http_json',
      endpointUrl: metricsEndpointUrl,
      awsRegion: process.env.AWS_REGION || 'ap-south-1',
      cloudWatchNamespace: 'FlagGuard/Workloads',
      cloudWatchErrorMetric: 'CheckoutErrorRate',
      cloudWatchLatencyMetric: 'CheckoutLatencyMs',
      promErrorMetric: 'flagshop_error_rate_pct',
      promLatencyMetric: 'flagshop_latency_p95_ms',
      promRequestsMetric: 'flagshop_requests_total',
      promErrorsCountMetric: 'flagshop_errors_5xx_total',
    },
    alerts: {
      slackWebhookUrl: process.env.SLACK_WEBHOOK_URL || '',
      discordWebhookUrl: process.env.DISCORD_WEBHOOK_URL || '',
      customWebhookUrl: '',
    },
    aws: {
      enabled: awsEnabled,
      region: process.env.AWS_REGION || 'ap-south-1',
      dynamoTable: process.env.FLAGGUARD_DYNAMODB_TABLE || 'flagguard-edge-cache',
      snsTopicArn: process.env.FLAGGUARD_SNS_TOPIC_ARN || '',
      eventBusName: process.env.FLAGGUARD_EVENT_BUS || 'flagguard-events',
      flagguardPublicUrl: process.env.FLAGGUARD_PUBLIC_URL || '',
      lambdaUrl,
      lastEdgeSyncAt: null,
      edgeSyncedCount: 0,
      lastLambdaReadMs: null,
      lastLambdaSource: null,
      discoveredWorkloads: [],
      bindings: [],
    },
    guardRules: [
      {
        id: 'rule-new-checkout-v2',
        featureName: 'new_checkout_v2',
        maxErrorRatePct: 5,
        maxP95LatencyMs: 450,
        minSampleRequests: 3,
        consecutiveBreachesRequired: 2,
        enabled: true,
        autoRollback: true,
        currentBreachStreak: 0,
        lastTriggeredAt: null,
      },
      {
        id: 'rule-ai-fraud-scorer',
        featureName: 'ai_fraud_scorer',
        maxErrorRatePct: 5,
        maxP95LatencyMs: 450,
        minSampleRequests: 3,
        consecutiveBreachesRequired: 2,
        enabled: true,
        autoRollback: true,
        currentBreachStreak: 0,
        lastTriggeredAt: null,
      },
      {
        id: 'rule-checkout-cta-experiment',
        featureName: 'checkout_cta_experiment',
        targetVariant: 'one_click_pay',
        maxErrorRatePct: 5,
        maxP95LatencyMs: 450,
        minSampleRequests: 3,
        consecutiveBreachesRequired: 2,
        enabled: true,
        autoRollback: true,
        currentBreachStreak: 0,
        lastTriggeredAt: null,
      },
    ],
    canaryRollouts: [
      {
        id: 'canary-express-shipping',
        featureName: 'express_shipping_banner',
        steps: [10, 25, 50, 100],
        currentStepIndex: 0,
        currentPercentage: 0,
        stepIntervalSeconds: 10,
        status: 'idle',
        lastSteppedAt: null,
        startedAt: null,
      },
    ],
    telemetryHistory: [],
    events: [],
    incidents: [],
    flags: [],
    simulatorRunning: true,
    engineRunning: true,
    lastTickAt: null,
    lastError: null,
  };
}

const globalForFlagGuard = globalThis as unknown as {
  __flagguardState?: FlagGuardState;
};

export function getState(): FlagGuardState {
  if (!globalForFlagGuard.__flagguardState) {
    let loaded: FlagGuardState | null = null;
    if (fs.existsSync(DATA_FILE)) {
      try {
        loaded = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) as FlagGuardState;
      } catch {
        loaded = null;
      }
    }
    const base = createInitialState();
    if (loaded) {
      const boot = readBootstrapConnection();
      const loadedRules = Array.isArray(loaded.guardRules) ? loaded.guardRules : base.guardRules;
      const hasExpRule = loadedRules.some((r) => r.featureName === 'checkout_cta_experiment');
      if (!hasExpRule) {
        loadedRules.push(base.guardRules[2]);
      }

      globalForFlagGuard.__flagguardState = {
        ...base,
        ...loaded,
        guardRules: loadedRules,
        metricSource: {
          ...base.metricSource,
          ...(loaded.metricSource || {}),
        },
        aws: {
          ...base.aws,
          ...(loaded.aws || {}),
          enabled: base.aws.enabled || Boolean(loaded.aws?.enabled),
          region: base.aws.region || loaded.aws?.region || 'ap-south-1',
          dynamoTable: base.aws.dynamoTable || loaded.aws?.dynamoTable || 'flagguard-edge-cache',
          snsTopicArn: base.aws.snsTopicArn || loaded.aws?.snsTopicArn || '',
          eventBusName: base.aws.eventBusName || loaded.aws?.eventBusName || 'flagguard-events',
          flagguardPublicUrl: base.aws.flagguardPublicUrl || loaded.aws?.flagguardPublicUrl || '',
          lambdaUrl: base.aws.lambdaUrl || loaded.aws?.lambdaUrl || '',
        },
        connection: {
          ...base.connection,
          ...loaded.connection,
          adminAuthHeader: loaded.connection?.adminAuthHeader || boot.adminAuthHeader || '',
          environmentApiKey: loaded.connection?.environmentApiKey || boot.environmentApiKey || '',
          projectId: loaded.connection?.projectId ?? boot.projectId ?? null,
          environmentId: loaded.connection?.environmentId ?? boot.environmentId ?? null,
          canarySegmentId: loaded.connection?.canarySegmentId ?? boot.canarySegmentId ?? null,
          demoAdminEmail: loaded.connection?.demoAdminEmail || boot.demoAdminEmail,
          demoAdminPassword: loaded.connection?.demoAdminPassword || boot.demoAdminPassword,
        },
      };
    } else {
      globalForFlagGuard.__flagguardState = base;
    }
  }
  return globalForFlagGuard.__flagguardState;
}

export function saveState(): void {
  const state = getState();
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2));
  } catch (err) {
    console.error('[flagguard/store] Failed to persist state:', err);
  }
}

export function refreshBootstrapIntoState(): void {
  const state = getState();
  const boot = readBootstrapConnection();
  if (boot.adminAuthHeader && !state.connection.adminAuthHeader) {
    state.connection = { ...state.connection, ...boot };
    saveState();
  }
}
