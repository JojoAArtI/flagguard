import { DynamoDBClient, QueryCommand } from '@aws-sdk/client-dynamodb';
import { CloudWatchClient, PutMetricDataCommand } from '@aws-sdk/client-cloudwatch';

const REGION = process.env.AWS_REGION || 'ap-south-1';
const TABLE_NAME = process.env.FLAGGUARD_EDGE_TABLE || 'flagguard-edge-cache';
const ENV_KEY = process.env.FLAGSMITH_ENV_KEY || 'default';
const FLAGSMITH_API_URL = process.env.FLAGSMITH_API_URL || '';

const ddb = new DynamoDBClient({ region: REGION });
const cw = new CloudWatchClient({ region: REGION });

async function readFlagsFromDynamoEdge() {
  const start = Date.now();
  const res = await ddb.send(
    new QueryCommand({
      TableName: TABLE_NAME,
      KeyConditionExpression: 'env_key = :ek',
      ExpressionAttributeValues: { ':ek': { S: ENV_KEY } },
    })
  );
  const items = res.Items || [];
  if (items.length === 0) return null;

  const map = {};
  const values = {};
  for (const item of items) {
    const name = item.feature_name?.S;
    if (name) {
      map[name] = Boolean(item.enabled?.BOOL);
      if (item.feature_value?.S !== undefined) {
        values[name] = item.feature_value.S;
      }
    }
  }
  return {
    source: 'dynamodb-edge-cache',
    readMs: Date.now() - start,
    flags: map,
    values,
  };
}

async function readFlagsFromFlagsmithFallback() {
  if (!FLAGSMITH_API_URL || !ENV_KEY) return { source: 'defaults', readMs: 0, flags: {}, values: {} };
  const start = Date.now();
  const res = await fetch(`${FLAGSMITH_API_URL.replace(/\/$/, '')}/flags/`, {
    headers: { 'X-Environment-Key': ENV_KEY },
  });
  if (!res.ok) throw new Error(`Flagsmith API ${res.status}`);
  const arr = await res.json();
  const map = {};
  const values = {};
  for (const f of arr) {
    if (f?.feature?.name) {
      map[f.feature.name] = Boolean(f.enabled);
      if (f.feature_state_value !== undefined && f.feature_state_value !== null) {
        values[f.feature.name] = String(f.feature_state_value);
      }
    }
  }
  return {
    source: 'flagsmith-api-fallback',
    readMs: Date.now() - start,
    flags: map,
    values,
  };
}

async function emitCloudWatchMetric(errorOccurred, latencyMs) {
  await cw
    .send(
      new PutMetricDataCommand({
        Namespace: 'FlagGuard/Workloads',
        MetricData: [
          {
            MetricName: 'CheckoutErrorRate',
            Dimensions: [{ Name: 'FunctionName', Value: process.env.AWS_LAMBDA_FUNCTION_NAME || 'flagshop-checkout-prod' }],
            Value: errorOccurred ? 100 : 0,
            Unit: 'Percent',
            StorageResolution: 1,
          },
          {
            MetricName: 'CheckoutLatencyMs',
            Dimensions: [{ Name: 'FunctionName', Value: process.env.AWS_LAMBDA_FUNCTION_NAME || 'flagshop-checkout-prod' }],
            Value: latencyMs,
            Unit: 'Milliseconds',
            StorageResolution: 1,
          },
        ],
      })
    )
    .catch(() => null);
}

export const handler = async (event) => {
  const reqStart = Date.now();

  let edgeResult = await readFlagsFromDynamoEdge().catch(() => null);
  if (!edgeResult) {
    edgeResult = await readFlagsFromFlagsmithFallback().catch(() => ({
      source: 'defaults',
      readMs: 0,
      flags: { new_checkout_v2: false, ai_fraud_scorer: false, express_shipping_banner: true },
      values: {},
    }));
  }

  const flags = edgeResult.flags;
  let latencyMs = 30 + Math.floor(Math.random() * 45);
  let statusCode = 200;
  let errorMsg = null;

  if (flags.new_checkout_v2) {
    latencyMs += 160;
    if (Math.random() < 0.45) {
      statusCode = 502;
      errorMsg = 'PaymentGatewayTimeoutException in Lambda checkout_v2';
    }
  }

  if (flags.ai_fraud_scorer) {
    latencyMs += 550;
    if (Math.random() < 0.2 && statusCode === 200) {
      statusCode = 504;
      errorMsg = 'FraudScorerInferenceTimeout in Lambda';
    }
  }

  await new Promise((r) => setTimeout(r, Math.min(latencyMs, 900)));
  const totalMs = Date.now() - reqStart;
  await emitCloudWatchMetric(statusCode >= 500, totalMs);

  const body = {
    ok: statusCode === 200,
    statusCode,
    service: 'flagshop-checkout-prod (AWS Lambda)',
    flagSource: edgeResult.source,
    edgeCacheReadMs: edgeResult.readMs,
    totalLatencyMs: totalMs,
    flags,
    values: edgeResult.values || {},
    error: errorMsg,
  };

  if (statusCode >= 500 && event?.queryStringParameters?.nativeError === '1') {
    throw new Error(errorMsg || 'Lambda checkout error');
  }

  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
};
