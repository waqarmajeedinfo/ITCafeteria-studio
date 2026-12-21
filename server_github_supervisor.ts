import type { Express, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const STATE_FILE = path.resolve(process.cwd(), 'data', 'agent', 'github-supervisor-state.json');
const REPO_SLUG_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const DEFAULT_REPOS = [
  'n8n-io/n8n',
  'activepieces/activepieces',
  'remotion-dev/remotion',
  'shotstack/shotstack-sdk-typescript',
];

export interface UtilityBreakdown {
  automationEfficiencyGain: number; // 0-40
  noCodeAudienceFit: number;        // 0-35
  maintenanceOverheadScore: number; // 0-25 (higher = lower maintenance overhead)
}

export interface IntegrationRecommendation {
  recommended: boolean;
  priority: 'HIGH' | 'MEDIUM' | 'SKIP';
  targetStage: string;
  headline: string;
  steps: string[];
}

export interface RepoIntelligenceReport {
  repo: string;
  url: string;
  fetchedAt: string;
  status: 'ok' | 'rate_limited' | 'error';
  error?: string;
  stars: number;
  forks: number;
  openIssues: number;
  defaultBranch: string;
  description: string;
  topics: string[];
  license: string | null;
  commitFrequency: {
    sampleCount: number;
    commitsLast7Days: number;
    commitsLast30Days: number;
    avgCommitsPerDay30d: number;
    latestCommitSha: string | null;
    latestCommitTimestamp: string | null;
  };
  changeSummary: {
    latestReleaseTag: string | null;
    latestReleaseName: string | null;
    latestReleasePublishedAt: string | null;
    recentCommitHighlights: string[];
  };
  techStack: {
    primaryLanguage: string | null;
    languages: Record<string, number>;
    typescriptCompatible: boolean;
    nodeCompatible: boolean;
    dockerCompatible: boolean;
  };
  utilityScore: number; // strict 0-100 integer
  utilityBreakdown: UtilityBreakdown;
  moduleBreakdown: string[];
  integrationRecommendation: IntegrationRecommendation;
}

export interface SupervisorConfig {
  enabled: boolean;
  intervalMinutes: number; // strictly clamped 15..20
  repos: string[];         // max 8 repos
}

export interface SupervisorSnapshot {
  schemaVersion: '1.0';
  memoryPolicy: 'OVERWRITE_REPLACE_ONLY';
  cycleNumber: number;
  lastCycleAt: string | null;
  nextCycleAt: string | null;
  lastDurationMs: number;
  config: SupervisorConfig;
  githubTokenConfigured: boolean;
  reports: RepoIntelligenceReport[];
  topRecommendation: {
    repo: string;
    utilityScore: number;
    targetStage: string;
    headline: string;
  } | null;
}

// Single fixed-size in-memory state slot — every cycle OVERWRITES this reference (zero RAM growth)
let latestSnapshot: SupervisorSnapshot | null = null;
let cycleRunning = false;
let schedulerTimer: ReturnType<typeof setInterval> | null = null;

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function clampInterval(raw: unknown): number {
  const n = Math.round(Number(raw) || 18);
  return Math.max(15, Math.min(20, n));
}

function sanitizeRepos(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_REPOS];
  const unique = new Set<string>();
  for (const item of raw) {
    const slug = String(item || '')
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/\/+$/, '');
    if (REPO_SLUG_REGEX.test(slug)) {
      unique.add(slug);
    }
    if (unique.size >= 8) break;
  }
  return unique.size > 0 ? Array.from(unique) : [...DEFAULT_REPOS];
}

function buildEmptySnapshot(config?: Partial<SupervisorConfig>): SupervisorSnapshot {
  const intervalMinutes = clampInterval(config?.intervalMinutes ?? 18);
  return {
    schemaVersion: '1.0',
    memoryPolicy: 'OVERWRITE_REPLACE_ONLY',
    cycleNumber: 0,
    lastCycleAt: null,
    nextCycleAt: new Date(Date.now() + intervalMinutes * 60_000).toISOString(),
    lastDurationMs: 0,
    config: {
      enabled: config?.enabled ?? true,
      intervalMinutes,
      repos: sanitizeRepos(config?.repos ?? DEFAULT_REPOS),
    },
    githubTokenConfigured: Boolean((process.env.GITHUB_TOKEN || '').trim()),
    reports: [],
    topRecommendation: null,
  };
}

function loadSnapshot(): SupervisorSnapshot {
  if (latestSnapshot) return latestSnapshot;
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8')) as SupervisorSnapshot;
      if (parsed && parsed.config) {
        parsed.config.intervalMinutes = clampInterval(parsed.config.intervalMinutes);
        parsed.config.repos = sanitizeRepos(parsed.config.repos);
        parsed.githubTokenConfigured = Boolean((process.env.GITHUB_TOKEN || '').trim());
        parsed.memoryPolicy = 'OVERWRITE_REPLACE_ONLY';
        latestSnapshot = parsed;
        return latestSnapshot;
      }
    }
  } catch {
    // Corrupted snapshot -> overwrite cleanly with empty state
  }
  latestSnapshot = buildEmptySnapshot();
  return latestSnapshot;
}

function overwriteSnapshotAtomic(next: SupervisorSnapshot): SupervisorSnapshot {
  ensureDir(path.dirname(STATE_FILE));
  const cleaned: SupervisorSnapshot = {
    ...next,
    memoryPolicy: 'OVERWRITE_REPLACE_ONLY',
    githubTokenConfigured: Boolean((process.env.GITHUB_TOKEN || '').trim()),
  };
  const tmp = `${STATE_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cleaned, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, STATE_FILE);
  latestSnapshot = cleaned; // Replace previous in-memory state reference completely
  return cleaned;
}

function githubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'IT-Cafeteria-Studio-GoLive-Supervisor/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const token = (process.env.GITHUB_TOKEN || '').trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function fetchGitHubJson<T>(url: string): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
  try {
    const resp = await fetch(url, {
      headers: githubHeaders(),
      signal: AbortSignal.timeout(10_000),
    });
    if (resp.status === 403 || resp.status === 429) {
      return { ok: false, status: resp.status, error: 'GitHub API rate limit reached (set GITHUB_TOKEN in server env for higher quota).' };
    }
    if (!resp.ok) {
      return { ok: false, status: resp.status, error: `GitHub API HTTP ${resp.status}` };
    }
    const data = (await resp.json()) as T;
    return { ok: true, status: resp.status, data };
  } catch (err: any) {
    return { ok: false, status: 0, error: err?.message || 'GitHub network timeout' };
  }
}

function scoreRepository(params: {
  repo: string;
  description: string;
  topics: string[];
  primaryLanguage: string | null;
  languages: Record<string, number>;
  typescriptCompatible: boolean;
  nodeCompatible: boolean;
  dockerCompatible: boolean;
  commitsLast30Days: number;
  openIssues: number;
  stars: number;
  license: string | null;
}): {
  utilityScore: number;
  breakdown: UtilityBreakdown;
  moduleBreakdown: string[];
  recommendation: IntegrationRecommendation;
} {
  const haystack = `${params.repo} ${params.description} ${params.topics.join(' ')}`.toLowerCase();

  // 1. Automation Efficiency Gain (0-40)
  let automation = 12;
  if (params.typescriptCompatible) automation += 10;
  if (params.nodeCompatible) automation += 5;
  if (/workflow|automation|pipeline|render|video|shotstack|remotion|queue|scheduler|webhook|agent/.test(haystack)) {
    automation += 9;
  }
  if (params.commitsLast30Days >= 10) automation += 4;
  else if (params.commitsLast30Days >= 3) automation += 2;
  automation = Math.min(40, automation);

  // 2. Fit for "Power Automate" / "No-Code" Audience Demand (0-35)
  let audience = 10;
  if (/no-code|nocode|low-code|lowcode|workflow|power automate|zapier|make|n8n|automation|connector|webhook|trigger/.test(haystack)) {
    audience += 15;
  }
  if (/video|shorts|template|studio|media|render|ai|content|youtube|creator/.test(haystack)) {
    audience += 7;
  }
  if (params.stars >= 5000) audience += 3;
  else if (params.stars >= 500) audience += 2;
  audience = Math.min(35, audience);

  // 3. Maintenance Overhead Score (0-25, higher = lower overhead / easier Docker/TS maintenance)
  let maintenance = 10;
  if (params.dockerCompatible) maintenance += 6;
  if (params.typescriptCompatible) maintenance += 5;
  if (params.license && /MIT|Apache|BSD|ISC/i.test(params.license)) maintenance += 2;
  if (params.commitsLast30Days > 0) maintenance += 2;
  if (params.openIssues > 2500) maintenance -= 3;
  maintenance = Math.max(0, Math.min(25, maintenance));

  const utilityScore = Math.max(0, Math.min(100, automation + audience + maintenance));

  const targetStage = /n8n|activepieces|workflow|automation|webhook/.test(haystack)
    ? 'Stage 1/4 — Workflow & Webhook Orchestration'
    : /video|remotion|shotstack|render/.test(haystack)
    ? 'Stage 3 — Programmatic Video Rendering'
    : 'Stage 2 — Roman Urdu Scripting & Templates';

  const moduleBreakdown: string[] = [
    `Pipeline Fit: ${params.typescriptCompatible ? 'TypeScript-native' : params.primaryLanguage || 'Polyglot'} • ${params.dockerCompatible ? 'Docker-ready' : 'Check Dockerfile'}`,
    `Velocity: ${params.commitsLast30Days} commits (30d sample) • ${params.stars.toLocaleString()} stars`,
    `Audience Angle: ${audience >= 24 ? 'High demand for Power Automate / No-Code Roman Urdu tutorials' : 'Targeted technical / backend automation audience'}`,
    `Maintenance: ${maintenance >= 18 ? 'Low overhead with permissive license & active updates' : 'Moderate upkeep — isolate behind API adapter'}`,
  ];

  const recommendation: IntegrationRecommendation =
    utilityScore > 70
      ? {
          recommended: true,
          priority: utilityScore >= 82 ? 'HIGH' : 'MEDIUM',
          targetStage,
          headline: `Utility ${utilityScore}% > 70% threshold — recommend automated integration into ${targetStage}.`,
          steps: [
            `Wrap ${params.repo} behind a server-side adapter keeping API keys in process.env only.`,
            `Map outputs to IT Cafeteria's 4-stage pipeline contract (10s Roman Urdu scenes / JSON directives).`,
            `Create a Cat 7/8 Roman Urdu No-Code tutorial topic in Stage 1 research cache for audience testing.`,
          ],
        }
      : {
          recommended: false,
          priority: 'SKIP',
          targetStage,
          headline: `Utility ${utilityScore}% (<= 70%) — monitor passively; no integration recommended yet.`,
          steps: [
            'Keep in passive 15–20 min watchlist and re-evaluate on next major release.',
          ],
        };

  return {
    utilityScore,
    breakdown: {
      automationEfficiencyGain: automation,
      noCodeAudienceFit: audience,
      maintenanceOverheadScore: maintenance,
    },
    moduleBreakdown,
    recommendation,
  };
}

async function analyzeRepository(slug: string): Promise<RepoIntelligenceReport> {
  const fetchedAt = new Date().toISOString();
  const baseUrl = `https://api.github.com/repos/${slug}`;
  const repoUrl = `https://github.com/${slug}`;

  const [metaRes, commitsRes, releasesRes, langsRes, rootRes] = await Promise.all([
    fetchGitHubJson<any>(baseUrl),
    fetchGitHubJson<any[]>(`${baseUrl}/commits?per_page=30`),
    fetchGitHubJson<any[]>(`${baseUrl}/releases?per_page=2`),
    fetchGitHubJson<Record<string, number>>(`${baseUrl}/languages`),
    fetchGitHubJson<any[]>(`${baseUrl}/contents`),
  ]);

  if (!metaRes.ok || !metaRes.data) {
    const isRate = metaRes.status === 403 || metaRes.status === 429;
    return {
      repo: slug,
      url: repoUrl,
      fetchedAt,
      status: isRate ? 'rate_limited' : 'error',
      error: metaRes.error || 'Failed to read repository metadata',
      stars: 0,
      forks: 0,
      openIssues: 0,
      defaultBranch: 'main',
      description: '',
      topics: [],
      license: null,
      commitFrequency: {
        sampleCount: 0,
        commitsLast7Days: 0,
        commitsLast30Days: 0,
        avgCommitsPerDay30d: 0,
        latestCommitSha: null,
        latestCommitTimestamp: null,
      },
      changeSummary: {
        latestReleaseTag: null,
        latestReleaseName: null,
        latestReleasePublishedAt: null,
        recentCommitHighlights: [],
      },
      techStack: {
        primaryLanguage: null,
        languages: {},
        typescriptCompatible: false,
        nodeCompatible: false,
        dockerCompatible: false,
      },
      utilityScore: 0,
      utilityBreakdown: {
        automationEfficiencyGain: 0,
        noCodeAudienceFit: 0,
        maintenanceOverheadScore: 0,
      },
      moduleBreakdown: [`Fetch status: ${metaRes.error || 'Unavailable'}`],
      integrationRecommendation: {
        recommended: false,
        priority: 'SKIP',
        targetStage: 'N/A',
        headline: 'Skipped scoring due to GitHub API error or rate limit.',
        steps: ['Retry next 15–20 min cycle or configure GITHUB_TOKEN in server environment secrets.'],
      },
    };
  }

  const meta = metaRes.data;
  const commits = Array.isArray(commitsRes.data) ? commitsRes.data : [];
  const releases = Array.isArray(releasesRes.data) ? releasesRes.data : [];
  const languages = langsRes.data && typeof langsRes.data === 'object' ? langsRes.data : {};
  const rootEntries = Array.isArray(rootRes.data) ? rootRes.data : [];
  const rootNames = new Set(rootEntries.map((e: any) => String(e?.name || '').toLowerCase()));

  const now = Date.now();
  const day7 = 7 * 24 * 60 * 60 * 1000;
  const day30 = 30 * 24 * 60 * 60 * 1000;

  let commitsLast7Days = 0;
  let commitsLast30Days = 0;
  for (const c of commits) {
    const ts = Date.parse(c?.commit?.author?.date || c?.commit?.committer?.date || '');
    if (!Number.isNaN(ts)) {
      const age = now - ts;
      if (age <= day7) commitsLast7Days += 1;
      if (age <= day30) commitsLast30Days += 1;
    }
  }

  const latestCommit = commits[0];
  const latestCommitSha = latestCommit?.sha ? String(latestCommit.sha).slice(0, 7) : null;
  const latestCommitTimestamp =
    latestCommit?.commit?.author?.date || latestCommit?.commit?.committer?.date || null;

  const recentCommitHighlights = commits
    .slice(0, 4)
    .map((c: any) => String(c?.commit?.message || '').split('\n')[0].trim().slice(0, 120))
    .filter(Boolean);

  const latestRelease = releases[0];
  const primaryLanguage = meta.language ? String(meta.language) : null;
  const langKeys = Object.keys(languages).map((k) => k.toLowerCase());

  const typescriptCompatible =
    primaryLanguage?.toLowerCase() === 'typescript' ||
    langKeys.includes('typescript') ||
    rootNames.has('tsconfig.json');
  const nodeCompatible =
    typescriptCompatible ||
    primaryLanguage?.toLowerCase() === 'javascript' ||
    langKeys.includes('javascript') ||
    rootNames.has('package.json');
  const dockerCompatible =
    langKeys.includes('dockerfile') ||
    rootNames.has('dockerfile') ||
    rootNames.has('docker-compose.yml') ||
    rootNames.has('docker-compose.yaml') ||
    rootNames.has('docker');

  const description = String(meta.description || '');
  const topics = Array.isArray(meta.topics) ? meta.topics.map((t: any) => String(t)) : [];
  const license = meta.license?.spdx_id ? String(meta.license.spdx_id) : null;
  const stars = Number(meta.stargazers_count) || 0;
  const forks = Number(meta.forks_count) || 0;
  const openIssues = Number(meta.open_issues_count) || 0;

  const scored = scoreRepository({
    repo: slug,
    description,
    topics,
    primaryLanguage,
    languages,
    typescriptCompatible,
    nodeCompatible,
    dockerCompatible,
    commitsLast30Days,
    openIssues,
    stars,
    license,
  });

  return {
    repo: slug,
    url: repoUrl,
    fetchedAt,
    status: 'ok',
    stars,
    forks,
    openIssues,
    defaultBranch: String(meta.default_branch || 'main'),
    description,
    topics: topics.slice(0, 8),
    license,
    commitFrequency: {
      sampleCount: commits.length,
      commitsLast7Days,
      commitsLast30Days,
      avgCommitsPerDay30d: Number((commitsLast30Days / 30).toFixed(2)),
      latestCommitSha,
      latestCommitTimestamp,
    },
    changeSummary: {
      latestReleaseTag: latestRelease?.tag_name ? String(latestRelease.tag_name) : null,
      latestReleaseName: latestRelease?.name ? String(latestRelease.name).slice(0, 100) : null,
      latestReleasePublishedAt: latestRelease?.published_at ? String(latestRelease.published_at) : null,
      recentCommitHighlights,
    },
    techStack: {
      primaryLanguage,
      languages,
      typescriptCompatible,
      nodeCompatible,
      dockerCompatible,
    },
    utilityScore: scored.utilityScore,
    utilityBreakdown: scored.breakdown,
    moduleBreakdown: scored.moduleBreakdown,
    integrationRecommendation: scored.recommendation,
  };
}

export async function runSupervisorCycle(): Promise<{ ok: boolean; busy?: boolean; snapshot: SupervisorSnapshot }> {
  const current = loadSnapshot();
  if (cycleRunning) {
    return { ok: false, busy: true, snapshot: current };
  }

  cycleRunning = true;
  const startedAt = Date.now();
  try {
    const reports: RepoIntelligenceReport[] = [];
    for (const slug of current.config.repos) {
      reports.push(await analyzeRepository(slug));
    }

    // Sort highest utility first
    reports.sort((a, b) => b.utilityScore - a.utilityScore);
    const top = reports.find((r) => r.status === 'ok' && r.utilityScore > 70) || null;
    const now = Date.now();
    const nextIntervalMs = clampInterval(current.config.intervalMinutes) * 60_000;

    // OVERWRITE & REPLACE previous workflow memory completely (anti-RAM-clog)
    const nextSnapshot = overwriteSnapshotAtomic({
      schemaVersion: '1.0',
      memoryPolicy: 'OVERWRITE_REPLACE_ONLY',
      cycleNumber: current.cycleNumber + 1,
      lastCycleAt: new Date(now).toISOString(),
      nextCycleAt: current.config.enabled ? new Date(now + nextIntervalMs).toISOString() : null,
      lastDurationMs: now - startedAt,
      config: current.config,
      githubTokenConfigured: Boolean((process.env.GITHUB_TOKEN || '').trim()),
      reports,
      topRecommendation: top
        ? {
            repo: top.repo,
            utilityScore: top.utilityScore,
            targetStage: top.integrationRecommendation.targetStage,
            headline: top.integrationRecommendation.headline,
          }
        : null,
    });

    return { ok: true, snapshot: nextSnapshot };
  } finally {
    cycleRunning = false;
  }
}

function restartScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
  const snap = loadSnapshot();
  if (!snap.config.enabled) return;

  const intervalMs = clampInterval(snap.config.intervalMinutes) * 60_000;
  schedulerTimer = setInterval(() => {
    void runSupervisorCycle();
  }, intervalMs);
  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }
}

export function registerGitHubSupervisorRoutes(app: Express): void {
  loadSnapshot();
  restartScheduler();

  app.get('/api/github-supervisor/state', (_req: Request, res: Response) => {
    const snapshot = loadSnapshot();
    res.json({ ok: true, running: cycleRunning, snapshot });
  });

  app.post('/api/github-supervisor/run', async (_req: Request, res: Response) => {
    const result = await runSupervisorCycle();
    if (result.busy) {
      return res.status(409).json({
        ok: false,
        busy: true,
        error: 'Supervisor cycle already running. Duplicate trigger suppressed.',
        snapshot: result.snapshot,
      });
    }
    res.json({ ok: true, running: false, snapshot: result.snapshot });
  });

  app.post('/api/github-supervisor/config', (req: Request, res: Response) => {
    const current = loadSnapshot();
    const enabled =
      typeof req.body?.enabled === 'boolean' ? req.body.enabled : current.config.enabled;
    const intervalMinutes =
      req.body?.intervalMinutes !== undefined
        ? clampInterval(req.body.intervalMinutes)
        : current.config.intervalMinutes;
    const repos =
      req.body?.repos !== undefined ? sanitizeRepos(req.body.repos) : current.config.repos;

    const updated = overwriteSnapshotAtomic({
      ...current,
      config: { enabled, intervalMinutes, repos },
      nextCycleAt: enabled ? new Date(Date.now() + intervalMinutes * 60_000).toISOString() : null,
    });
    restartScheduler();
    res.json({ ok: true, running: cycleRunning, snapshot: updated });
  });

  app.post('/api/github-supervisor/reset-memory', (_req: Request, res: Response) => {
    const current = loadSnapshot();
    const fresh = overwriteSnapshotAtomic(buildEmptySnapshot(current.config));
    restartScheduler();
    res.json({ ok: true, running: cycleRunning, snapshot: fresh });
  });
}
