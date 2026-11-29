import fs from 'node:fs';
import path from 'node:path';

const FLAGSMITH_URL = (process.env.FLAGSMITH_URL || 'http://flagsmith:8000').replace(/\/$/, '');
const WEBHOOK_URL = process.env.FLAGGUARD_WEBHOOK_URL || 'http://flagguard.local:3000/api/webhooks/flagsmith';
const BOOTSTRAP_FILE = process.env.BOOTSTRAP_FILE || '/bootstrap/config.json';
const EMAIL = process.env.DEMO_ADMIN_EMAIL || 'demo@flagguard.dev';
const PASSWORD = process.env.DEMO_ADMIN_PASSWORD || 'ToggleWars!2026#Safe';
const WEBHOOK_SECRET = process.env.FLAGGUARD_WEBHOOK_SECRET || 'flagguard-webhook-secret';

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForFlagsmith() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${FLAGSMITH_URL}/health`);
      if (res.ok) {
        console.log('[seed] Flagsmith is healthy');
        return;
      }
    } catch {
      // retry
    }
    await sleep(2000);
  }
  throw new Error('Timed out waiting for Flagsmith health check');
}

async function api(method, urlPath, body, authHeader) {
  const headers = { 'Content-Type': 'application/json' };
  if (authHeader) headers['Authorization'] = authHeader;
  const res = await fetch(`${FLAGSMITH_URL}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { ok: res.ok, status: res.status, data };
}

async function ensureAuth() {
  let login = await api('POST', '/api/v1/auth/login/', { email: EMAIL, password: PASSWORD });
  if (!login.ok) {
    console.log('[seed] Registering demo Flagsmith admin user...');
    const reg = await api('POST', '/api/v1/auth/users/', {
      email: EMAIL,
      password: PASSWORD,
      re_password: PASSWORD,
      first_name: 'FlagGuard',
      last_name: 'Demo',
    });
    if (!reg.ok) {
      console.log(`[seed] Registration response (${reg.status}): ${JSON.stringify(reg.data)}`);
      if (reg.status !== 400) {
        throw new Error(`Failed to register user: ${reg.status} ${JSON.stringify(reg.data)}`);
      }
    }
    login = await api('POST', '/api/v1/auth/login/', { email: EMAIL, password: PASSWORD });
  }
  if (!login.ok || !login.data?.key) {
    throw new Error(`Failed to login to Flagsmith: ${login.status} ${JSON.stringify(login.data)}`);
  }
  return `Token ${login.data.key}`;
}

async function main() {
  await waitForFlagsmith();

  const userAuth = await ensureAuth();

  // 1. Ensure Organisation
  const orgsRes = await api('GET', '/api/v1/organisations/', undefined, userAuth);
  const orgList = orgsRes.data?.results || orgsRes.data || [];
  let org = orgList.find((o) => o.name === 'FlagGuard Demo') || orgList[0];
  if (!org) {
    const createdOrg = await api('POST', '/api/v1/organisations/', { name: 'FlagGuard Demo' }, userAuth);
    if (!createdOrg.ok) throw new Error(`Create org failed: ${JSON.stringify(createdOrg.data)}`);
    org = createdOrg.data;
  }
  console.log(`[seed] Organisation: ${org.name} (id=${org.id})`);

  // 2. Ensure Master API Key
  let masterApiKey = null;
  if (fs.existsSync(BOOTSTRAP_FILE)) {
    try {
      const prev = JSON.parse(fs.readFileSync(BOOTSTRAP_FILE, 'utf8'));
      if (prev.masterApiKey) masterApiKey = prev.masterApiKey;
    } catch {
      // ignore
    }
  }
  if (!masterApiKey) {
    const keyRes = await api(
      'POST',
      `/api/v1/organisations/${org.id}/master-api-keys/`,
      { name: 'FlagGuard Automation Key', organisation: org.id, is_admin: true },
      userAuth
    );
    if (keyRes.ok && keyRes.data?.key) {
      masterApiKey = keyRes.data.key;
      console.log('[seed] Created Master API Key');
    } else {
      console.log('[seed] Could not create Master API Key, using user Token auth');
    }
  }

  const adminAuth = masterApiKey ? `Api-Key ${masterApiKey}` : userAuth;

  // 3. Ensure Project
  const projRes = await api('GET', `/api/v1/projects/?organisation=${org.id}`, undefined, adminAuth);
  const projList = projRes.data?.results || projRes.data || [];
  let project = projList.find((p) => p.name === 'FlagShop') || projList[0];
  if (!project) {
    const createdProj = await api(
      'POST',
      '/api/v1/projects/',
      { name: 'FlagShop', organisation: org.id },
      adminAuth
    );
    if (!createdProj.ok) throw new Error(`Create project failed: ${JSON.stringify(createdProj.data)}`);
    project = createdProj.data;
  }
  console.log(`[seed] Project: ${project.name} (id=${project.id})`);

  // 4. Ensure Production Environment
  const envRes = await api('GET', `/api/v1/environments/?project=${project.id}`, undefined, adminAuth);
  const envList = envRes.data?.results || envRes.data || [];
  let prodEnv = envList.find((e) => e.name === 'Production') || envList[0];
  if (!prodEnv) {
    const createdEnv = await api(
      'POST',
      '/api/v1/environments/',
      { name: 'Production', project: project.id },
      adminAuth
    );
    prodEnv = createdEnv.data;
  }
  console.log(`[seed] Production Environment: ${prodEnv.name} (key=${prodEnv.api_key})`);

  // 4b. Ensure Server-Side Environment API Key for demo-app SDK
  let serverApiKey = prodEnv.api_key;
  const sdkKeysRes = await api(
    'GET',
    `/api/v1/environments/${prodEnv.api_key}/api-keys/`,
    undefined,
    adminAuth
  );
  const existingSdkKeys = sdkKeysRes.data?.results || sdkKeysRes.data || [];
  const existingDemoKey = Array.isArray(existingSdkKeys)
    ? existingSdkKeys.find((k) => k.name === 'FlagShop Server SDK')
    : null;
  if (existingDemoKey?.key) {
    serverApiKey = existingDemoKey.key;
  } else {
    const createdSdkKey = await api(
      'POST',
      `/api/v1/environments/${prodEnv.api_key}/api-keys/`,
      { name: 'FlagShop Server SDK' },
      adminAuth
    );
    if (createdSdkKey.ok && createdSdkKey.data?.key) {
      serverApiKey = createdSdkKey.data.key;
      console.log('[seed] Created Server-Side SDK Key for FlagShop');
    }
  }

  // 5. Ensure Demo Features (Standard + Multivariate Experiment)
  const desiredFeatures = [
    {
      name: 'new_checkout_v2',
      description: 'New v2 checkout flow (triggers simulated 5xx payment gateway errors when enabled)',
      initial_value: 'v2-stripe-beta',
      default_enabled: false,
      type: 'STANDARD',
    },
    {
      name: 'ai_fraud_scorer',
      description: 'ML fraud scoring middleware (adds latency spikes when enabled under load)',
      initial_value: 'strict',
      default_enabled: false,
      type: 'STANDARD',
    },
    {
      name: 'express_shipping_banner',
      description: 'Safe UI promo banner for free express shipping',
      initial_value: 'Free Express Shipping Today!',
      default_enabled: true,
      type: 'STANDARD',
    },
    {
      name: 'checkout_cta_experiment',
      description: 'Multivariate flag rollout comparing control vs one_click_pay checkout variants (monitored by FlagGuard per-variant health guardrails)',
      initial_value: 'control',
      default_enabled: true,
      type: 'MULTIVARIATE',
      multivariate_options: [
        {
          type: 'unicode',
          string_value: 'one_click_pay',
          default_percentage_allocation: 0,
        },
      ],
    },
  ];

  const featRes = await api('GET', `/api/v1/projects/${project.id}/features/`, undefined, adminAuth);
  const existingFeatures = featRes.data?.results || featRes.data || [];

  const featuresByName = {};
  for (const def of desiredFeatures) {
    let feat = existingFeatures.find((f) => f.name === def.name);
    if (!feat) {
      const payload = {
        name: def.name,
        description: def.description,
        initial_value: def.initial_value,
        default_enabled: def.default_enabled,
        type: def.type,
      };
      if (def.multivariate_options) {
        payload.multivariate_options = def.multivariate_options;
      }
      const created = await api(
        'POST',
        `/api/v1/projects/${project.id}/features/`,
        payload,
        adminAuth
      );
      if (!created.ok) {
        throw new Error(`Create feature ${def.name} failed: ${JSON.stringify(created.data)}`);
      }
      feat = created.data;
      console.log(`[seed] Created feature: ${feat.name} (${def.type})`);
    }
    featuresByName[feat.name] = feat;
  }

  // 6. Ensure Canary Segment (% split)
  const segRes = await api('GET', `/api/v1/projects/${project.id}/segments/`, undefined, adminAuth);
  const existingSegments = segRes.data?.results || segRes.data || [];
  let canarySegment = existingSegments.find((s) => s.name === 'canary_rollout');
  if (!canarySegment) {
    const createdSeg = await api(
      'POST',
      `/api/v1/projects/${project.id}/segments/`,
      {
        name: 'canary_rollout',
        description: 'Managed by FlagGuard for progressive canary rollouts',
        project: project.id,
        rules: [
          {
            type: 'ALL',
            rules: [],
            conditions: [{ operator: 'PERCENTAGE_SPLIT', property: null, value: '10' }],
          },
        ],
      },
      adminAuth
    );
    if (createdSeg.ok) {
      canarySegment = createdSeg.data;
      console.log(`[seed] Created Canary Segment (id=${canarySegment.id})`);
    } else {
      console.log(`[seed] Note: segment creation returned ${createdSeg.status}: ${JSON.stringify(createdSeg.data)}`);
    }
  }

  // 7. Ensure Environment Webhook pointing to FlagGuard
  const whRes = await api(
    'GET',
    `/api/v1/environments/${prodEnv.api_key}/webhooks/`,
    undefined,
    adminAuth
  );
  const existingWebhooks = whRes.data?.results || whRes.data || [];
  const hasWebhook = existingWebhooks.some((w) => w.url === WEBHOOK_URL);
  if (!hasWebhook) {
    const createdWh = await api(
      'POST',
      `/api/v1/environments/${prodEnv.api_key}/webhooks/`,
      {
        url: WEBHOOK_URL,
        enabled: true,
        secret: WEBHOOK_SECRET,
      },
      adminAuth
    );
    if (createdWh.ok) {
      console.log(`[seed] Registered Flagsmith webhook -> ${WEBHOOK_URL}`);
    } else {
      console.log(`[seed] Webhook registration warning: ${createdWh.status} ${JSON.stringify(createdWh.data)}`);
    }
  }

  // 8. Write shared bootstrap config
  fs.mkdirSync(path.dirname(BOOTSTRAP_FILE), { recursive: true });
  const config = {
    flagsmithUrl: FLAGSMITH_URL,
    organisationId: org.id,
    organisationName: org.name,
    projectId: project.id,
    projectName: project.name,
    environmentId: prodEnv.id,
    environmentName: prodEnv.name,
    environmentApiKey: prodEnv.api_key,
    serverApiKey,
    masterApiKey,
    userToken: userAuth.replace('Token ', ''),
    adminAuthHeader: adminAuth,
    demoAdminEmail: EMAIL,
    demoAdminPassword: PASSWORD,
    canarySegmentId: canarySegment?.id || null,
    features: Object.fromEntries(
      Object.entries(featuresByName).map(([name, f]) => [name, { id: f.id, name: f.name }])
    ),
    seededAt: new Date().toISOString(),
  };
  fs.writeFileSync(BOOTSTRAP_FILE, JSON.stringify(config, null, 2));
  console.log(`[seed] Wrote bootstrap config to ${BOOTSTRAP_FILE}`);
}

main().catch((err) => {
  console.error('[seed] Fatal error:', err);
  process.exit(1);
});
