import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  fetchEnvironmentFlags,
  resolveFlagsmithMetadata,
  setMultivariateVariantAllocation,
  testFlagsmithConnection,
  updateCanarySegmentPercentage,
} from '../src/lib/flagsmith-admin.ts';
import type { FlagsmithConnectionConfig } from '../src/lib/types.ts';

function createMockFlagsmithServer() {
  const requests: Array<{ method: string; url: string; body: unknown }> = [];
  const segments = new Map<number, { id: number; name: string; rules: unknown }>();
  const featureSegments: Array<{ id: number; feature: number; segment: number; environment: number; priority: number }> = [];
  const featureStates = [
    {
      id: 501,
      enabled: true,
      feature: 11,
      feature_state_value: 'control',
      feature_segment: null,
      identity: null,
      multivariate_feature_state_values: [
        { id: 901, multivariate_feature_option: 701, percentage_allocation: 50 },
      ],
    },
    {
      id: 502,
      enabled: false,
      feature: 12,
      feature_state_value: 'banner',
      feature_segment: null,
      identity: null,
    },
  ];
  const features = [
    {
      id: 11,
      name: 'checkout_cta_experiment',
      description: 'Multivariate rollout safety test',
      type: 'MULTIVARIATE',
      multivariate_options: [{ id: 701, string_value: 'one_click_pay', default_percentage_allocation: 0 }],
    },
    {
      id: 12,
      name: 'express_shipping_banner',
      description: 'Standard banner',
      type: 'STANDARD',
    },
  ];

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    const body = raw ? JSON.parse(raw) : null;
    const url = req.url || '/';
    requests.push({ method: req.method || 'GET', url, body });

    res.setHeader('Content-Type', 'application/json');

    if (req.method === 'GET' && url === '/api/v1/environments/env_attach_key/') {
      res.end(JSON.stringify({ id: 77, name: 'Staging', api_key: 'env_attach_key', project: 42 }));
      return;
    }
    if (req.method === 'GET' && url === '/api/v1/projects/42/') {
      res.end(JSON.stringify({ id: 42, name: 'ExternalShop' }));
      return;
    }
    if (req.method === 'GET' && url.startsWith('/api/v1/environments/env_attach_key/featurestates/?')) {
      res.end(JSON.stringify({ results: featureStates }));
      return;
    }
    if (req.method === 'GET' && url === '/api/v1/environments/env_attach_key/featurestates/501/') {
      res.end(JSON.stringify(featureStates[0]));
      return;
    }
    if (req.method === 'PUT' && url === '/api/v1/environments/env_attach_key/featurestates/501/') {
      featureStates[0].multivariate_feature_state_values = body.multivariate_feature_state_values;
      res.end(JSON.stringify(featureStates[0]));
      return;
    }
    if (req.method === 'GET' && url.startsWith('/api/v1/projects/42/features/')) {
      res.end(JSON.stringify({ results: features }));
      return;
    }
    if (req.method === 'GET' && url.startsWith('/api/v1/projects/42/segments/')) {
      res.end(JSON.stringify({ results: Array.from(segments.values()) }));
      return;
    }
    if (req.method === 'POST' && url === '/api/v1/projects/42/segments/') {
      const id = 300 + segments.size + 1;
      const seg = { id, name: body.name, rules: body.rules };
      segments.set(id, seg);
      res.statusCode = 201;
      res.end(JSON.stringify(seg));
      return;
    }
    if (req.method === 'PUT' && url.startsWith('/api/v1/projects/42/segments/')) {
      const id = Number(url.split('/').filter(Boolean).pop());
      const seg = { id, name: body.name, rules: body.rules };
      segments.set(id, seg);
      res.end(JSON.stringify(seg));
      return;
    }
    if (req.method === 'GET' && url.startsWith('/api/v1/features/feature-segments/')) {
      res.end(JSON.stringify({ results: featureSegments }));
      return;
    }
    if (req.method === 'POST' && url === '/api/v1/features/feature-segments/') {
      const link = { id: 800 + featureSegments.length + 1, ...body };
      featureSegments.push(link);
      res.statusCode = 201;
      res.end(JSON.stringify(link));
      return;
    }
    if (req.method === 'POST' && url === '/api/v1/features/featurestates/') {
      const fsObj = { id: 900 + featureStates.length, ...body };
      featureStates.push(fsObj);
      res.statusCode = 201;
      res.end(JSON.stringify(fsObj));
      return;
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ detail: `Unhandled ${req.method} ${url}` }));
  });

  return { server, requests, segments, featureStates };
}

test('standalone attach auto-discovers projectId and environmentId and updates canary segments', async () => {
  const { server, requests, segments } = createMockFlagsmithServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');

  try {
    const conn: FlagsmithConnectionConfig = {
      flagsmithUrl: `http://127.0.0.1:${addr.port}`,
      flagsmithPublicUrl: `http://127.0.0.1:${addr.port}`,
      adminAuthHeader: 'Api-Key mock_master_key',
      projectId: null,
      projectName: 'Flagsmith Project',
      environmentId: null,
      environmentName: 'Production',
      environmentApiKey: 'env_attach_key',
      canarySegmentId: null,
    };

    // 1. Metadata auto-discovery on testFlagsmithConnection
    const testRes = await testFlagsmithConnection(conn);
    assert.equal(testRes.ok, true);
    assert.equal(conn.projectId, 42);
    assert.equal(conn.projectName, 'ExternalShop');
    assert.equal(conn.environmentId, 77);
    assert.equal(conn.environmentName, 'Staging');
    assert.equal(testRes.flagCount, 2);

    // 2. Fetch flags using discovered projectId
    const flags = await fetchEnvironmentFlags(conn);
    assert.equal(flags.length, 2);
    assert.equal(flags[0].name, 'checkout_cta_experiment');
    assert.equal(flags[0].type, 'MULTIVARIATE');

    // 3. Canary segment creation & update works without pre-seeded IDs
    await updateCanarySegmentPercentage(conn, 12, 25, 'express_shipping_banner');
    assert.equal(segments.size, 1);
    const createdSeg = Array.from(segments.values())[0];
    assert.equal(createdSeg.name, 'canary_express_shipping_banner');
    assert.ok(
      requests.some(
        (r) =>
          r.method === 'PUT' &&
          r.url === `/api/v1/projects/42/segments/${createdSeg.id}/`
      )
    );

    // 4. Multivariate variant allocation uses discovered environmentId (77)
    const updated = await setMultivariateVariantAllocation(conn, 'checkout_cta_experiment', 'one_click_pay', 0);
    assert.equal(updated.variants?.[0].percentageAllocation, 0);
    const putReq = requests.find(
      (r) => r.method === 'PUT' && r.url === '/api/v1/environments/env_attach_key/featurestates/501/'
    );
    assert.equal((putReq?.body as { environment?: number })?.environment, 77);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('resolveFlagsmithMetadata fails explicitly instead of skipping when credentials are incomplete', async () => {
  const brokenConn: FlagsmithConnectionConfig = {
    flagsmithUrl: 'http://127.0.0.1:9',
    flagsmithPublicUrl: 'http://127.0.0.1:9',
    adminAuthHeader: '',
    projectId: null,
    projectName: 'Unknown',
    environmentId: null,
    environmentName: 'Production',
    environmentApiKey: '',
    canarySegmentId: null,
  };

  await assert.rejects(() => resolveFlagsmithMetadata(brokenConn));
  await assert.rejects(() => updateCanarySegmentPercentage(brokenConn, 1, 10, 'my_flag'));
});
