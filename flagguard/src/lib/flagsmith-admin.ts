import type { FlagStateSummary, FlagVariantSummary, FlagsmithConnectionConfig } from './types';

interface RawMultivariateOption {
  id: number;
  string_value?: string | null;
  integer_value?: number | null;
  boolean_value?: boolean | null;
  default_percentage_allocation?: number;
}

interface RawFeature {
  id: number;
  name: string;
  description?: string;
  type?: 'STANDARD' | 'MULTIVARIATE';
  multivariate_options?: RawMultivariateOption[];
}

interface RawMvFeatureStateValue {
  id?: number;
  multivariate_feature_option: number | RawMultivariateOption;
  percentage_allocation: number;
}

interface RawFeatureState {
  id: number;
  enabled: boolean;
  feature: number | RawFeature;
  feature_state_value?: unknown;
  feature_segment?: number | null;
  identity?: number | null;
  multivariate_feature_state_values?: RawMvFeatureStateValue[];
}

async function flagsmithFetch<T>(
  conn: FlagsmithConnectionConfig,
  urlPath: string,
  init?: RequestInit
): Promise<T> {
  if (!conn.flagsmithUrl || !conn.adminAuthHeader) {
    throw new Error('Flagsmith connection is not configured (missing URL or admin auth token).');
  }
  const url = `${conn.flagsmithUrl.replace(/\/$/, '')}${urlPath}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: conn.adminAuthHeader,
      ...(init?.headers || {}),
    },
    cache: 'no-store',
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Flagsmith API ${init?.method || 'GET'} ${urlPath} failed (${res.status}): ${text.slice(0, 300)}`);
  }
  return (text ? JSON.parse(text) : null) as T;
}

function resolveOptionValue(opt: RawMultivariateOption | undefined): string {
  if (!opt) return 'variant';
  if (opt.string_value !== null && opt.string_value !== undefined) return String(opt.string_value);
  if (opt.integer_value !== null && opt.integer_value !== undefined) return String(opt.integer_value);
  if (opt.boolean_value !== null && opt.boolean_value !== undefined) return String(opt.boolean_value);
  return `option_${opt.id}`;
}

interface RawEnvironment {
  id: number;
  name: string;
  api_key: string;
  project: number | { id: number; name?: string };
}

interface RawProject {
  id: number;
  name: string;
}

interface RawOrganisation {
  id: number;
  name: string;
}

/**
 * Discovers projectId, projectName, environmentId, and environmentName from Flagsmith
 * when attaching FlagGuard standalone without a /bootstrap/config.json file.
 * Mutates and returns `conn` so resolved IDs persist across engine ticks and canary rollouts.
 */
export async function resolveFlagsmithMetadata(
  conn: FlagsmithConnectionConfig,
  forceRefresh = false
): Promise<FlagsmithConnectionConfig> {
  if (!conn.flagsmithUrl || !conn.adminAuthHeader || !conn.environmentApiKey) {
    throw new Error('Flagsmith connection requires flagsmithUrl, adminAuthHeader, and environmentApiKey.');
  }

  if (!forceRefresh && conn.projectId && conn.environmentId) {
    return conn;
  }

  let envObj: RawEnvironment | null = null;

  // Primary lookup: GET /api/v1/environments/{environment_api_key}/
  try {
    envObj = await flagsmithFetch<RawEnvironment>(
      conn,
      `/api/v1/environments/${encodeURIComponent(conn.environmentApiKey)}/`
    );
  } catch {
    envObj = null;
  }

  // Fallback lookup: scan organisations -> projects -> environments matching api_key
  if (!envObj?.id) {
    const orgPayload = await flagsmithFetch<{ results?: RawOrganisation[] } | RawOrganisation[]>(
      conn,
      `/api/v1/organisations/?page_size=100`
    );
    const orgs = Array.isArray(orgPayload) ? orgPayload : orgPayload.results || [];
    for (const org of orgs) {
      const projPayload = await flagsmithFetch<{ results?: RawProject[] } | RawProject[]>(
        conn,
        `/api/v1/projects/?organisation=${org.id}&page_size=100`
      );
      const projects = Array.isArray(projPayload) ? projPayload : projPayload.results || [];
      for (const proj of projects) {
        const envListPayload = await flagsmithFetch<{ results?: RawEnvironment[] } | RawEnvironment[]>(
          conn,
          `/api/v1/environments/?project=${proj.id}&page_size=100`
        );
        const envs = Array.isArray(envListPayload) ? envListPayload : envListPayload.results || [];
        const match = envs.find((e) => e.api_key === conn.environmentApiKey);
        if (match) {
          envObj = { ...match, project: { id: proj.id, name: proj.name } };
          break;
        }
      }
      if (envObj) break;
    }
  }

  if (!envObj?.id) {
    throw new Error(
      `Could not resolve Flagsmith environment for API key "${conn.environmentApiKey.slice(0, 8)}...". Verify FLAGSMITH_ENVIRONMENT_KEY and FLAGSMITH_API_TOKEN.`
    );
  }

  const projectId =
    typeof envObj.project === 'object' ? envObj.project.id : Number(envObj.project);
  if (!Number.isFinite(projectId) || projectId <= 0) {
    throw new Error(`Resolved Flagsmith environment "${envObj.name}" (${envObj.id}) has no valid project ID.`);
  }

  conn.environmentId = envObj.id;
  if (envObj.name) conn.environmentName = envObj.name;
  conn.projectId = projectId;

  if (typeof envObj.project === 'object' && envObj.project.name) {
    conn.projectName = envObj.project.name;
  } else {
    try {
      const proj = await flagsmithFetch<RawProject>(conn, `/api/v1/projects/${projectId}/`);
      if (proj?.name) conn.projectName = proj.name;
    } catch {
      // Keep existing projectName if project detail fetch is restricted
    }
  }

  return conn;
}

export async function fetchEnvironmentFlags(conn: FlagsmithConnectionConfig): Promise<FlagStateSummary[]> {
  if (!conn.environmentApiKey) return [];
  if (!conn.projectId || !conn.environmentId) {
    await resolveFlagsmithMetadata(conn);
  }

  const [fsPayload, featuresPayload] = await Promise.all([
    flagsmithFetch<{ results?: RawFeatureState[] } | RawFeatureState[]>(
      conn,
      `/api/v1/environments/${encodeURIComponent(conn.environmentApiKey)}/featurestates/?page_size=100`
    ),
    conn.projectId
      ? flagsmithFetch<{ results?: RawFeature[] } | RawFeature[]>(
          conn,
          `/api/v1/projects/${conn.projectId}/features/?page_size=100`
        )
      : Promise.resolve([]),
  ]);

  const featureStates = Array.isArray(fsPayload) ? fsPayload : fsPayload.results || [];
  const features = Array.isArray(featuresPayload) ? featuresPayload : featuresPayload.results || [];
  const featureById = new Map<number, RawFeature>(features.map((f) => [f.id, f]));

  // Only include environment-level feature states (not segment/identity overrides)
  return featureStates
    .filter((fs) => !fs.feature_segment && !fs.identity)
    .map((fs) => {
      const embeddedFeature = typeof fs.feature === 'object' ? fs.feature : undefined;
      const featureId = embeddedFeature ? embeddedFeature.id : (fs.feature as number);
      const featureObj = featureById.get(featureId) || embeddedFeature;

      const val =
        fs.feature_state_value && typeof fs.feature_state_value === 'object'
          ? (fs.feature_state_value as { string_value?: string }).string_value ?? JSON.stringify(fs.feature_state_value)
          : (fs.feature_state_value as string | number | boolean | null) ?? null;

      const mvOptionsById = new Map<number, RawMultivariateOption>(
        (featureObj?.multivariate_options || []).map((o) => [o.id, o])
      );

      let variants: FlagVariantSummary[] | undefined;
      if (
        (featureObj?.type === 'MULTIVARIATE' || (fs.multivariate_feature_state_values?.length || 0) > 0) &&
        Array.isArray(fs.multivariate_feature_state_values) &&
        fs.multivariate_feature_state_values.length > 0
      ) {
        variants = fs.multivariate_feature_state_values.map((mv) => {
          const optObj =
            typeof mv.multivariate_feature_option === 'object'
              ? mv.multivariate_feature_option
              : mvOptionsById.get(mv.multivariate_feature_option);
          const optId =
            typeof mv.multivariate_feature_option === 'object'
              ? mv.multivariate_feature_option.id
              : mv.multivariate_feature_option;
          return {
            optionId: optId,
            value: resolveOptionValue(optObj),
            percentageAllocation: Number(mv.percentage_allocation ?? 0),
            featureStateValueId: mv.id,
          };
        });
      }

      return {
        featureId,
        featureStateId: fs.id,
        name: featureObj?.name || `feature_${featureId}`,
        description: featureObj?.description || '',
        enabled: Boolean(fs.enabled),
        value: val,
        type: featureObj?.type || (variants && variants.length > 0 ? 'MULTIVARIATE' : 'STANDARD'),
        variants,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function setFeatureStateEnabled(
  conn: FlagsmithConnectionConfig,
  featureStateId: number,
  enabled: boolean
): Promise<void> {
  await flagsmithFetch(
    conn,
    `/api/v1/environments/${encodeURIComponent(conn.environmentApiKey)}/featurestates/${featureStateId}/`,
    {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }
  );
}

export async function setFeatureEnabledByName(
  conn: FlagsmithConnectionConfig,
  featureName: string,
  enabled: boolean
): Promise<FlagStateSummary> {
  const flags = await fetchEnvironmentFlags(conn);
  const target = flags.find((f) => f.name === featureName);
  if (!target) {
    throw new Error(`Feature "${featureName}" not found in Flagsmith environment ${conn.environmentName}`);
  }
  await setFeatureStateEnabled(conn, target.featureStateId, enabled);
  return { ...target, enabled };
}

/**
 * Updates percentage allocations for a multivariate flag in the target environment.
 * Used both to roll back a toxic experiment variant to 0% (preserving control traffic)
 * and to activate multivariate demos.
 */
export async function setMultivariateVariantAllocation(
  conn: FlagsmithConnectionConfig,
  featureName: string,
  variantValue: string,
  percentageAllocation: number
): Promise<FlagStateSummary> {
  if (!conn.projectId || !conn.environmentId) {
    await resolveFlagsmithMetadata(conn);
  }
  const flags = await fetchEnvironmentFlags(conn);
  const target = flags.find((f) => f.name === featureName);
  if (!target) {
    throw new Error(`Feature "${featureName}" not found in Flagsmith environment ${conn.environmentName}`);
  }

  const clampedPct = Math.max(0, Math.min(100, percentageAllocation));
  const fsDetail = await flagsmithFetch<RawFeatureState>(
    conn,
    `/api/v1/environments/${encodeURIComponent(conn.environmentApiKey)}/featurestates/${target.featureStateId}/`
  );

  const mvList = fsDetail.multivariate_feature_state_values || [];
  if (mvList.length === 0) {
    throw new Error(`Feature "${featureName}" has no multivariate options configured in Flagsmith.`);
  }

  const targetVariant = target.variants?.find((v) => v.value === variantValue);
  if (!targetVariant) {
    throw new Error(`Variant "${variantValue}" not found on multivariate feature "${featureName}".`);
  }

  const updatedMv = mvList.map((mv) => {
    const optId =
      typeof mv.multivariate_feature_option === 'object'
        ? mv.multivariate_feature_option.id
        : mv.multivariate_feature_option;
    return {
      ...(mv.id ? { id: mv.id } : {}),
      multivariate_feature_option: optId,
      percentage_allocation: optId === targetVariant.optionId ? clampedPct : mv.percentage_allocation,
    };
  });

  await flagsmithFetch(
    conn,
    `/api/v1/environments/${encodeURIComponent(conn.environmentApiKey)}/featurestates/${target.featureStateId}/`,
    {
      method: 'PUT',
      body: JSON.stringify({
        enabled: true,
        feature: target.featureId,
        environment: conn.environmentId,
        feature_state_value: fsDetail.feature_state_value ?? target.value ?? 'control',
        multivariate_feature_state_values: updatedMv,
      }),
    }
  );

  const refreshed = await fetchEnvironmentFlags(conn);
  return refreshed.find((f) => f.name === featureName) || target;
}

async function ensureFlagCanarySegmentId(
  conn: FlagsmithConnectionConfig,
  featureName: string
): Promise<number | null> {
  if (!conn.projectId) return conn.canarySegmentId;

  const segmentName = `canary_${featureName}`.slice(0, 100);
  const segPayload = await flagsmithFetch<{ results?: Array<{ id: number; name: string }> } | Array<{ id: number; name: string }>>(
    conn,
    `/api/v1/projects/${conn.projectId}/segments/?page_size=100`
  );
  const existingList = Array.isArray(segPayload) ? segPayload : segPayload.results || [];
  const exact = existingList.find((s) => s.name === segmentName);
  if (exact) return exact.id;

  try {
    const created = await flagsmithFetch<{ id: number }>(
      conn,
      `/api/v1/projects/${conn.projectId}/segments/`,
      {
        method: 'POST',
        body: JSON.stringify({
          name: segmentName,
          description: `FlagGuard per-flag canary segment for ${featureName}`,
          project: conn.projectId,
          rules: [
            {
              type: 'ALL',
              rules: [],
              conditions: [{ operator: 'PERCENTAGE_SPLIT', property: null, value: '0' }],
            },
          ],
        }),
      }
    );
    return created.id;
  } catch {
    return conn.canarySegmentId;
  }
}

/**
 * Updates a dedicated per-flag PERCENTAGE_SPLIT segment in Flagsmith and syncs
 * the segment override's enabled state so 0% rollbacks/resets cleanly turn off exposure.
 */
export async function updateCanarySegmentPercentage(
  conn: FlagsmithConnectionConfig,
  featureId: number,
  percentage: number,
  featureName?: string
): Promise<void> {
  if (!conn.projectId || !conn.environmentId) {
    await resolveFlagsmithMetadata(conn);
  }
  if (!conn.projectId || !conn.environmentId) {
    throw new Error('Cannot update canary segment: Flagsmith projectId and environmentId could not be resolved.');
  }

  const segmentId = featureName
    ? await ensureFlagCanarySegmentId(conn, featureName)
    : conn.canarySegmentId;
  if (!segmentId) {
    throw new Error(`Cannot update canary segment for "${featureName || featureId}": failed to resolve or create segment.`);
  }

  const segmentName = featureName ? `canary_${featureName}`.slice(0, 100) : 'canary_rollout';

  // 1. Update percentage split on the flag's canary segment
  await flagsmithFetch(conn, `/api/v1/projects/${conn.projectId}/segments/${segmentId}/`, {
    method: 'PUT',
    body: JSON.stringify({
      name: segmentName,
      project: conn.projectId,
      rules: [
        {
          type: 'ALL',
          rules: [],
          conditions: [
            {
              operator: 'PERCENTAGE_SPLIT',
              property: null,
              value: String(percentage),
            },
          ],
        },
      ],
    }),
  });

  // 2. Ensure a feature-segment override exists and keep its featurestate enabled state synchronized
  try {
    const existing = await flagsmithFetch<{ results?: Array<{ id: number; feature: number; segment: number; environment: number }> }>(
      conn,
      `/api/v1/features/feature-segments/?environment=${conn.environmentId}&feature=${featureId}`
    );
    const list = Array.isArray(existing) ? existing : existing.results || [];
    let fsLink = list.find((item) => item.segment === segmentId);

    if (!fsLink) {
      fsLink = await flagsmithFetch(conn, `/api/v1/features/feature-segments/`, {
        method: 'POST',
        body: JSON.stringify({
          feature: featureId,
          segment: segmentId,
          environment: conn.environmentId,
          priority: 0,
        }),
      });
      await flagsmithFetch(conn, `/api/v1/features/featurestates/`, {
        method: 'POST',
        body: JSON.stringify({
          enabled: percentage > 0,
          feature: featureId,
          environment: conn.environmentId,
          feature_segment: fsLink.id,
        }),
      });
    } else {
      const segFsPayload = await flagsmithFetch<{ results?: RawFeatureState[] } | RawFeatureState[]>(
        conn,
        `/api/v1/environments/${encodeURIComponent(conn.environmentApiKey)}/featurestates/?page_size=100`
      );
      const segFsList = Array.isArray(segFsPayload) ? segFsPayload : segFsPayload.results || [];
      const matchingFs = segFsList.find((fs) => fs.feature_segment === fsLink!.id);
      if (matchingFs) {
        await setFeatureStateEnabled(conn, matchingFs.id, percentage > 0);
      }
    }
  } catch {
    // Non-fatal if segment override already managed
  }
}

export async function testFlagsmithConnection(conn: FlagsmithConnectionConfig): Promise<{
  ok: boolean;
  flagCount: number;
  projectId?: number | null;
  environmentId?: number | null;
  projectName?: string;
  environmentName?: string;
  error?: string;
}> {
  try {
    await resolveFlagsmithMetadata(conn, true);
    const flags = await fetchEnvironmentFlags(conn);
    return {
      ok: true,
      flagCount: flags.length,
      projectId: conn.projectId,
      environmentId: conn.environmentId,
      projectName: conn.projectName,
      environmentName: conn.environmentName,
    };
  } catch (err) {
    return { ok: false, flagCount: 0, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function registerFlagsmithEnvironmentWebhook(
  conn: FlagsmithConnectionConfig,
  webhookUrl: string,
  secret: string
): Promise<{ created: boolean; url: string }> {
  if (!conn.environmentApiKey) {
    throw new Error('environmentApiKey is required to register a Flagsmith webhook.');
  }
  const existing = await flagsmithFetch<{ results?: Array<{ url: string }> } | Array<{ url: string }>>(
    conn,
    `/api/v1/environments/${encodeURIComponent(conn.environmentApiKey)}/webhooks/`
  );
  const list = Array.isArray(existing) ? existing : existing.results || [];
  if (list.some((w) => w.url === webhookUrl)) {
    return { created: false, url: webhookUrl };
  }
  await flagsmithFetch(
    conn,
    `/api/v1/environments/${encodeURIComponent(conn.environmentApiKey)}/webhooks/`,
    {
      method: 'POST',
      body: JSON.stringify({
        url: webhookUrl,
        enabled: true,
        secret,
      }),
    }
  );
  return { created: true, url: webhookUrl };
}
