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

export type IntegrationEligibility = 'ELIGIBLE' | 'REJECTED_LICENSE' | 'CONDITIONAL' | 'HOLD';

export interface IntegrationRecommendation {
  recommended: boolean;
  eligibility: IntegrationEligibility;
  licenseCompliant: boolean;
  priority: 'HIGH' | 'MEDIUM' | 'SKIP';
  targetStage: string;
  romanUrduContentAngle: string;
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
    sampleSpanHours: number | null;
    commitsPerDaySample: number | null;
    isSampleSaturated: boolean;
    latestCommitSha: string | null;
    latestCommitTimestamp: string | null;
    oldestCommitTimestamp: string | null;
  };
  changeSummary: {
    latestReleaseTag: string | null;
    latestReleaseName: string | null;
    latestReleasePublishedAt: string | null;
    latestReleaseNotesExcerpt: string | null;
    commitTypeCounts: {
      feat: number;
      fix: number;
      refactorOrPerf: number;
      other: number;
    };
    recentCommitHighlights: string[];
    architecturalAdditions: string[];
    detectedManifests: string[];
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

export interface SupervisorHandoffSummary {
  generatedAt: string | null;
  eligibilityThreshold: number;
  eligibleCount: number;
  conditionalCount: number;
  holdCount: number;
  summary: string;
}

export interface SupervisorSnapshot {
  schemaVersion: '1.1';
  subAgentRole: 'GitHub Intelligence & Monitor Sub-Agent';
  supervisorTarget: 'Go-Live Supervisor Agent';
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
    eligibility: IntegrationEligibility;
    targetStage: string;
    headline: string;
  } | null;
  supervisorReport: SupervisorHandoffSummary;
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

function buildSupervisorHandoff(reports: RepoIntelligenceReport[], generatedAt: string | null): SupervisorHandoffSummary {
  const okReports = reports.filter((r) => r.status === 'ok');
  const eligibleCount = okReports.filter((r) => r.integrationRecommendation?.eligibility === 'ELIGIBLE').length;
  const conditionalCount = okReports.filter(
    (r) => r.integrationRecommendation?.eligibility === 'REJECTED_LICENSE' || r.integrationRecommendation?.eligibility === 'CONDITIONAL'
  ).length;
  const holdCount = reports.length - eligibleCount - conditionalCount;
  const summary =
    reports.length === 0
      ? 'Awaiting initial polling cycle.'
      : `${eligibleCount} MIT/Apache-2.0 eligible, ${conditionalCount} rejected (license gatekeeper), ${holdCount} hold/skip out of ${reports.length} monitored repositories (threshold: >70%).`;
  return {
    generatedAt,
    eligibilityThreshold: 70,
    eligibleCount,
    conditionalCount,
    holdCount,
    summary,
  };
}

function buildEmptySnapshot(config?: Partial<SupervisorConfig>): SupervisorSnapshot {
  const intervalMinutes = clampInterval(config?.intervalMinutes ?? 18);
  return {
    schemaVersion: '1.1',
    subAgentRole: 'GitHub Intelligence & Monitor Sub-Agent',
    supervisorTarget: 'Go-Live Supervisor Agent',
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
    supervisorReport: buildSupervisorHandoff([], null),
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
        parsed.subAgentRole = 'GitHub Intelligence & Monitor Sub-Agent';
        parsed.supervisorTarget = 'Go-Live Supervisor Agent';
        parsed.supervisorReport = parsed.supervisorReport || buildSupervisorHandoff(parsed.reports || [], parsed.lastCycleAt || null);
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
    schemaVersion: '1.1',
    subAgentRole: 'GitHub Intelligence & Monitor Sub-Agent',
    supervisorTarget: 'Go-Live Supervisor Agent',
    memoryPolicy: 'OVERWRITE_REPLACE_ONLY',
    githubTokenConfigured: Boolean((process.env.GITHUB_TOKEN || '').trim()),
    supervisorReport: buildSupervisorHandoff(next.reports, next.lastCycleAt),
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
  commitsPerDaySample: number | null;
  isSampleSaturated: boolean;
  openIssues: number;
  stars: number;
  license: string | null;
  architecturalAdditions: string[];
}): {
  utilityScore: number;
  breakdown: UtilityBreakdown;
  moduleBreakdown: string[];
  recommendation: IntegrationRecommendation;
} {
  const haystack = `${params.repo} ${params.description} ${params.topics.join(' ')}`.toLowerCase();
  // Strict Directive 2: Only explicitly permissive MIT or Apache-2.0 licenses are cleared
  const isPermissiveLicense = Boolean(params.license && /^(MIT|Apache-2\.0)$/i.test(params.license.trim()));
  const isCustomOrUnasserted = !isPermissiveLicense;

  // 1. Automation Efficiency Gain (0-40)
  let automation = 12;
  if (params.typescriptCompatible) automation += 10;
  if (params.nodeCompatible) automation += 5;
  if (/workflow|automation|pipeline|render|video|shotstack|remotion|queue|scheduler|webhook|agent|mcp/.test(haystack)) {
    automation += 9;
  }
  if (params.commitsLast30Days >= 10) automation += 4;
  else if (params.commitsLast30Days >= 3) automation += 2;
  automation = Math.min(40, automation);

  // 2. Fit for "Power Automate" / "No-Code" Audience Demand (0-35)
  let audience = 10;
  if (/no-code|nocode|low-code|lowcode|workflow|power automate|zapier|make|n8n|automation|connector|webhook|trigger|mcp/.test(haystack)) {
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
  if (isPermissiveLicense) maintenance += 2;
  if (params.commitsLast30Days > 0) maintenance += 2;
  if (params.openIssues > 2500) maintenance -= 3;
  if (params.commitsLast30Days === 0) maintenance -= 2;
  maintenance = Math.max(0, Math.min(25, maintenance));

  const utilityScore = Math.max(0, Math.min(100, automation + audience + maintenance));

  const targetStage = /n8n|activepieces|workflow|automation|webhook|mcp/.test(haystack)
    ? 'Stage 1/4 — Workflow & Webhook Orchestration'
    : /video|remotion|shotstack|render/.test(haystack)
    ? 'Stage 3 — Programmatic Video Rendering'
    : 'Stage 2 — Roman Urdu Scripting & Templates';

  const romanUrduContentAngle = /n8n|activepieces|workflow|automation|mcp/.test(haystack)
    ? 'High fit: "Power Automate vs Open-Source AI Workflows" aur No-Code automation Roman Urdu Shorts/tutorials.'
    : /remotion|shotstack|video|render/.test(haystack)
    ? 'Medium-High fit: Code/No-Code hybrid "Auto-generated YouTube Shorts" demos in Roman Urdu.'
    : 'Targeted fit: Backend automation & developer tooling breakdowns in Roman Urdu.';

  const licenseNote = isPermissiveLicense
    ? `CLEARED permissive (${params.license})`
    : `REJECTED (${params.license || 'UNSPECIFIED'}) — only MIT or Apache-2.0 cleared by JARVIS PAAJI Gatekeeper`;

  const velocityLabel = params.isSampleSaturated
    ? `${params.commitsLast30Days}+ commits (30d; ~${params.commitsPerDaySample ?? '—'}/day in latest sample)`
    : `${params.commitsLast30Days} commits (30d sample)`;

  const moduleBreakdown: string[] = [
    `Pipeline Fit: ${params.typescriptCompatible ? 'TypeScript-native' : params.primaryLanguage || 'Polyglot'} • ${params.nodeCompatible ? 'Node.js-compatible' : 'Non-Node runtime'} • ${params.dockerCompatible ? 'Docker-ready' : 'Needs Dockerfile'}`,
    `Velocity: ${velocityLabel} • ${params.stars.toLocaleString()} stars • ${params.openIssues.toLocaleString()} open issues`,
    `Audience Angle (Roman Urdu / No-Code): ${romanUrduContentAngle}`,
    `Maintenance & License: ${maintenance >= 18 ? 'Low technical overhead' : 'Moderate upkeep — isolate behind API adapter'} • License: ${licenseNote}`,
  ];
  if (params.architecturalAdditions.length > 0) {
    moduleBreakdown.push(`Recent Architecture: ${params.architecturalAdditions.slice(0, 2).join(' | ')}`);
  }

  const eligibility: IntegrationEligibility =
    utilityScore > 70 && isPermissiveLicense
      ? 'ELIGIBLE'
      : utilityScore > 70
      ? 'REJECTED_LICENSE'
      : 'HOLD';

  const recommendation: IntegrationRecommendation =
    eligibility === 'ELIGIBLE'
      ? {
          recommended: true,
          eligibility: 'ELIGIBLE',
          licenseCompliant: true,
          priority: utilityScore >= 82 ? 'HIGH' : 'MEDIUM',
          targetStage,
          romanUrduContentAngle,
          headline: `Utility ${utilityScore}% (>70%) & strict ${params.license} license cleared — awaiting Admin review for ${targetStage}.`,
          steps: [
            `Wrap ${params.repo} behind a server-side adapter keeping API keys strictly in process.env.`,
            `Map outputs to IT Cafeteria's 4-stage pipeline contract (10s Roman Urdu scenes / JSON directives).`,
            `Pin release version and run container health checks in CI/Docker build.`,
          ],
        }
      : eligibility === 'REJECTED_LICENSE'
      ? {
          recommended: false,
          eligibility: 'REJECTED_LICENSE',
          licenseCompliant: false,
          priority: 'HIGH',
          targetStage,
          romanUrduContentAngle,
          headline: `BLOCKED by License Gatekeeper: Utility ${utilityScore}% (>70%) but license "${params.license || 'UNSPECIFIED'}" fails strict MIT/Apache-2.0 rule.`,
          steps: [
            `Automated escalation BLOCKED — do not bundle ${params.repo} code into production pipeline.`,
            `Use insights strictly for Roman Urdu educational/tutorial content or require explicit legal/Admin override.`,
          ],
        }
      : {
          recommended: false,
          eligibility: 'HOLD',
          licenseCompliant: isPermissiveLicense,
          priority: 'SKIP',
          targetStage,
          romanUrduContentAngle,
          headline: `Utility ${utilityScore}% (<=70%) — hold on passive 15–20 min watchlist; no integration recommended yet.`,
          steps: [
            'Keep in passive 15–20 min watchlist and re-evaluate on next major release or activity spike.',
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

export async function analyzeRepository(slug: string): Promise<RepoIntelligenceReport> {
  const fetchedAt = new Date().toISOString();
  const [owner, repoName] = slug.split('/');
  const safeSlug = `${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`;
  const baseUrl = `https://api.github.com/repos/${safeSlug}`;
  const repoUrl = `https://github.com/${safeSlug}`;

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
        sampleSpanHours: null,
        commitsPerDaySample: null,
        isSampleSaturated: false,
        latestCommitSha: null,
        latestCommitTimestamp: null,
        oldestCommitTimestamp: null,
      },
      changeSummary: {
        latestReleaseTag: null,
        latestReleaseName: null,
        latestReleasePublishedAt: null,
        latestReleaseNotesExcerpt: null,
        commitTypeCounts: { feat: 0, fix: 0, refactorOrPerf: 0, other: 0 },
        recentCommitHighlights: [],
        architecturalAdditions: [],
        detectedManifests: [],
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
        eligibility: 'HOLD',
        licenseCompliant: false,
        priority: 'SKIP',
        targetStage: 'N/A',
        romanUrduContentAngle: 'Unavailable due to fetch error.',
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

  const manifestCandidates = [
    'package.json',
    'tsconfig.json',
    'dockerfile',
    'docker-compose.yml',
    'docker-compose.yaml',
    'pnpm-workspace.yaml',
    'turbo.json',
    'nx.json',
    'packages',
    'apps',
    'docker',
    '.github',
  ];
  const detectedManifests = rootEntries
    .map((e: any) => String(e?.name || ''))
    .filter((name: string) => manifestCandidates.includes(name.toLowerCase()))
    .slice(0, 10);

  const now = Date.now();
  const day7 = 7 * 24 * 60 * 60 * 1000;
  const day30 = 30 * 24 * 60 * 60 * 1000;

  let commitsLast7Days = 0;
  let commitsLast30Days = 0;
  const commitTimestamps: number[] = [];
  const commitTypeCounts = { feat: 0, fix: 0, refactorOrPerf: 0, other: 0 };
  const architecturalAdditions: string[] = [];

  for (const c of commits) {
    const rawTs = c?.commit?.author?.date || c?.commit?.committer?.date || '';
    const ts = Date.parse(rawTs);
    if (!Number.isNaN(ts)) {
      commitTimestamps.push(ts);
      const age = now - ts;
      if (age <= day7) commitsLast7Days += 1;
      if (age <= day30) commitsLast30Days += 1;
    }
    const headline = String(c?.commit?.message || '').split('\n')[0].trim();
    if (/^feat(\([^)]+\))?:/i.test(headline)) {
      commitTypeCounts.feat += 1;
      if (architecturalAdditions.length < 4) architecturalAdditions.push(headline.slice(0, 130));
    } else if (/^fix(\([^)]+\))?:/i.test(headline)) {
      commitTypeCounts.fix += 1;
    } else if (/^(refactor|perf|chore\(arch\)|build)(\([^)]+\))?:/i.test(headline)) {
      commitTypeCounts.refactorOrPerf += 1;
      if (architecturalAdditions.length < 4) architecturalAdditions.push(headline.slice(0, 130));
    } else {
      commitTypeCounts.other += 1;
      if (/(add |module|workflow|sdk|docker|mcp|agent|node|render|pipeline|schema|api)/i.test(headline) && architecturalAdditions.length < 4) {
        architecturalAdditions.push(headline.slice(0, 130));
      }
    }
  }

  const latestCommit = commits[0];
  const oldestCommit = commits.length > 0 ? commits[commits.length - 1] : null;
  const latestCommitSha = latestCommit?.sha ? String(latestCommit.sha).slice(0, 7) : null;
  const latestCommitTimestamp =
    latestCommit?.commit?.author?.date || latestCommit?.commit?.committer?.date || null;
  const oldestCommitTimestamp =
    oldestCommit?.commit?.author?.date || oldestCommit?.commit?.committer?.date || null;

  let sampleSpanHours: number | null = null;
  let commitsPerDaySample: number | null = null;
  if (commitTimestamps.length >= 2) {
    const newestMs = Math.max(...commitTimestamps);
    const oldestMs = Math.min(...commitTimestamps);
    const spanHours = Math.max(0.1, (newestMs - oldestMs) / (60 * 60 * 1000));
    sampleSpanHours = Number(spanHours.toFixed(1));
    const spanDays = Math.max(spanHours / 24, 1 / 24);
    commitsPerDaySample = Number((commitTimestamps.length / spanDays).toFixed(1));
  }
  const isSampleSaturated = commits.length >= 30 && commitsLast30Days >= 30;

  const recentCommitHighlights = commits
    .slice(0, 6)
    .map((c: any) => String(c?.commit?.message || '').split('\n')[0].trim().slice(0, 130))
    .filter(Boolean);

  const latestRelease = releases[0];
  const rawReleaseBody = String(latestRelease?.body || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((line: string) => line.trim())
    .filter((line: string) => line && !line.startsWith('<!--') && !line.startsWith('**Full Changelog'))
    .slice(0, 3)
    .join(' ')
    .slice(0, 220);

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
    commitsPerDaySample,
    isSampleSaturated,
    openIssues,
    stars,
    license,
    architecturalAdditions,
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
      sampleSpanHours,
      commitsPerDaySample,
      isSampleSaturated,
      latestCommitSha,
      latestCommitTimestamp,
      oldestCommitTimestamp,
    },
    changeSummary: {
      latestReleaseTag: latestRelease?.tag_name ? String(latestRelease.tag_name) : null,
      latestReleaseName: latestRelease?.name ? String(latestRelease.name).slice(0, 100) : null,
      latestReleasePublishedAt: latestRelease?.published_at ? String(latestRelease.published_at) : null,
      latestReleaseNotesExcerpt: rawReleaseBody || null,
      commitTypeCounts,
      recentCommitHighlights,
      architecturalAdditions,
      detectedManifests,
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
    const cycleIso = new Date(now).toISOString();
    const nextSnapshot = overwriteSnapshotAtomic({
      schemaVersion: '1.1',
      subAgentRole: 'GitHub Intelligence & Monitor Sub-Agent',
      supervisorTarget: 'Go-Live Supervisor Agent',
      memoryPolicy: 'OVERWRITE_REPLACE_ONLY',
      cycleNumber: current.cycleNumber + 1,
      lastCycleAt: cycleIso,
      nextCycleAt: current.config.enabled ? new Date(now + nextIntervalMs).toISOString() : null,
      lastDurationMs: now - startedAt,
      config: current.config,
      githubTokenConfigured: Boolean((process.env.GITHUB_TOKEN || '').trim()),
      reports,
      topRecommendation: top
        ? {
            repo: top.repo,
            utilityScore: top.utilityScore,
            eligibility: top.integrationRecommendation.eligibility,
            targetStage: top.integrationRecommendation.targetStage,
            headline: top.integrationRecommendation.headline,
          }
        : null,
      supervisorReport: buildSupervisorHandoff(reports, cycleIso),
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

export function getSupervisorSnapshotReadOnly(): SupervisorSnapshot {
  return loadSnapshot();
}

export function tuneSupervisorPolling(intervalMinutes: number, enabled = true): SupervisorSnapshot {
  const current = loadSnapshot();
  const clamped = clampInterval(intervalMinutes);
  const updated = overwriteSnapshotAtomic({
    ...current,
    config: { ...current.config, enabled, intervalMinutes: clamped },
    nextCycleAt: enabled ? new Date(Date.now() + clamped * 60_000).toISOString() : null,
  });
  restartScheduler();
  return updated;
}

export function addRepositoryToWatchlist(slug: string): SupervisorSnapshot {
  const current = loadSnapshot();
  const clean = sanitizeRepos([slug, ...current.config.repos]);
  const updated = overwriteSnapshotAtomic({
    ...current,
    config: { ...current.config, repos: clean },
  });
  return updated;
}

export interface DiscoveredRepoCandidate {
  repo: string;
  url: string;
  description: string;
  stars: number;
  forks: number;
  language: string | null;
  license: string | null;
  updatedAt: string | null;
  archived: boolean;
}

export async function searchGitHubRepositories(
  rawQuery: string,
  preferPermissiveLicense: boolean,
  limit = 6
): Promise<{ ok: boolean; items: DiscoveredRepoCandidate[]; usedLicenseFilter: boolean; error?: string }> {
  const cleanQuery = String(rawQuery || '')
    .replace(/[\r\n\t\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  if (cleanQuery.length < 2) {
    return { ok: false, items: [], usedLicenseFilter: false, error: 'Search keyword must be at least 2 characters.' };
  }

  const perPage = Math.max(1, Math.min(10, Math.round(limit)));
  const mapItems = (rawItems: any[]): DiscoveredRepoCandidate[] =>
    rawItems
      .filter((it) => it && typeof it.full_name === 'string' && REPO_SLUG_REGEX.test(it.full_name))
      .map((it) => ({
        repo: String(it.full_name),
        url: `https://github.com/${it.full_name.split('/').map(encodeURIComponent).join('/')}`,
        description: String(it.description || '').slice(0, 200),
        stars: Number(it.stargazers_count) || 0,
        forks: Number(it.forks_count) || 0,
        language: it.language ? String(it.language) : null,
        license: it.license?.spdx_id ? String(it.license.spdx_id) : null,
        updatedAt: it.pushed_at ? String(it.pushed_at) : null,
        archived: Boolean(it.archived),
      }))
      .filter((it) => !it.archived);

  const searchOnce = async (q: string) => {
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${perPage}`;
    return fetchGitHubJson<{ items?: any[] }>(url);
  };

  const first = await searchOnce(cleanQuery);
  if (!first.ok) {
    return { ok: false, items: [], usedLicenseFilter: false, error: first.error || 'GitHub search failed.' };
  }

  let items = mapItems(Array.isArray(first.data?.items) ? first.data!.items : []);
  const hasPermissive = items.some((it) => Boolean(it.license && /^(MIT|Apache-2\.0)$/i.test(it.license)));
  let usedLicenseFilter = false;

  if (preferPermissiveLicense && !hasPermissive) {
    const filtered = await searchOnce(`${cleanQuery} (license:mit OR license:apache-2.0)`);
    if (filtered.ok) {
      const filteredItems = mapItems(Array.isArray(filtered.data?.items) ? filtered.data!.items : []);
      if (filteredItems.length > 0) {
        items = filteredItems;
        usedLicenseFilter = true;
      }
    }
  }

  return { ok: true, items: items.slice(0, perPage), usedLicenseFilter };
}

export function resetSupervisorMemorySlot(): SupervisorSnapshot {
  const current = loadSnapshot();
  const fresh = overwriteSnapshotAtomic(buildEmptySnapshot(current.config));
  restartScheduler();
  return fresh;
}

export function registerGitHubSupervisorRoutes(app: Express): void {
  loadSnapshot();
  restartScheduler();

  app.get('/api/github-supervisor/state', (_req: Request, res: Response) => {
    const snapshot = loadSnapshot();
    res.json({ ok: true, running: cycleRunning, snapshot });
  });

  app.get('/api/github-supervisor/report', (_req: Request, res: Response) => {
    const snapshot = loadSnapshot();
    res.json({
      ok: true,
      fromSubAgent: snapshot.subAgentRole,
      toSupervisor: snapshot.supervisorTarget,
      cycleNumber: snapshot.cycleNumber,
      pollingIntervalMinutes: snapshot.config.intervalMinutes,
      lastCycleAt: snapshot.lastCycleAt,
      nextCycleAt: snapshot.nextCycleAt,
      supervisorReport: snapshot.supervisorReport,
      modules: snapshot.reports.map((r) => ({
        repo: r.repo,
        status: r.status,
        utilityScore: r.utilityScore,
        eligibility: r.integrationRecommendation?.eligibility ?? 'HOLD',
        priority: r.integrationRecommendation?.priority ?? 'SKIP',
        targetStage: r.integrationRecommendation?.targetStage ?? 'N/A',
        commitFrequency: r.commitFrequency,
        techStack: {
          primaryLanguage: r.techStack.primaryLanguage,
          typescriptCompatible: r.techStack.typescriptCompatible,
          nodeCompatible: r.techStack.nodeCompatible,
          dockerCompatible: r.techStack.dockerCompatible,
        },
        license: r.license,
        architecturalAdditions: r.changeSummary?.architecturalAdditions ?? [],
        detectedManifests: r.changeSummary?.detectedManifests ?? [],
        latestRelease: r.changeSummary?.latestReleaseTag ?? null,
        commitTypeCounts: r.changeSummary?.commitTypeCounts ?? null,
        assessment: {
          automationEfficiencyGain: r.utilityBreakdown.automationEfficiencyGain,
          noCodeAudienceFit: r.utilityBreakdown.noCodeAudienceFit,
          maintenanceOverheadScore: r.utilityBreakdown.maintenanceOverheadScore,
          romanUrduContentAngle: r.integrationRecommendation?.romanUrduContentAngle ?? '',
        },
        moduleBreakdown: r.moduleBreakdown,
        integrationSteps: r.integrationRecommendation?.steps ?? [],
      })),
    });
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
