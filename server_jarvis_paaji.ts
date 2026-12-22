import type { Express, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  getSupervisorSnapshotReadOnly,
  runSupervisorCycle,
  tuneSupervisorPolling,
  resetSupervisorMemorySlot,
  type RepoIntelligenceReport,
} from './server_github_supervisor';

const DATA_DIR = path.resolve(process.cwd(), 'data', 'agent');
const STATE_FILE = path.resolve(DATA_DIR, 'jarvis-paaji-state.json');
const AGENT_REGISTRY_FILE = path.resolve(DATA_DIR, 'agent-registry.json');
const SELF_HEALING_FILE = path.resolve(DATA_DIR, 'self-healing-memory.json');
const REPO_SLUG_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const WHATSAPP_E164_REGEX = /^\+[1-9]\d{7,14}$/;
const DEFAULT_KPI_THRESHOLD = 80;
const DEFAULT_UTILITY_THRESHOLD = 70;

export interface JarvisPaajiConfig {
  autoBroadcastEnabled: boolean;
  strictLicenseGateEnabled: boolean;
  autoSelfHealEnabled: boolean;
  githubPollingEnabled: boolean;
  pollingIntervalMinutes: number; // strictly clamped 15..20
  kpiThresholdPercent: number;    // strictly clamped 50..95
  utilityThresholdPercent: number;// strictly clamped 50..95
  whatsappNumber: string;         // empty or E.164 (+923001234567)
}

function buildDefaultConfig(): JarvisPaajiConfig {
  return {
    autoBroadcastEnabled: true,
    strictLicenseGateEnabled: true,
    autoSelfHealEnabled: true,
    githubPollingEnabled: true,
    pollingIntervalMinutes: 18,
    kpiThresholdPercent: DEFAULT_KPI_THRESHOLD,
    utilityThresholdPercent: DEFAULT_UTILITY_THRESHOLD,
    whatsappNumber: '',
  };
}

function clampRange(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizeWhatsAppNumber(raw: unknown): { ok: boolean; value: string; error?: string } {
  const cleaned = String(raw ?? '').trim().replace(/[\s\-().]/g, '');
  if (!cleaned) return { ok: true, value: '' };
  const withPlus = cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
  if (!WHATSAPP_E164_REGEX.test(withPlus)) {
    return { ok: false, value: '', error: 'Valid E.164 WhatsApp number required (e.g. +923001234567).' };
  }
  return { ok: true, value: withPlus };
}

export type AdminOverrideDecision = 'PENDING_ADMIN_REVIEW' | 'APPROVED' | 'REJECTED';

export interface SubAgentKpiEntry {
  id: string;
  name: string;
  category: string;
  runCount: number;
  successCount: number;
  errorCount: number;
  utilityPrecision: number; // 0-100
  status: 'HEALTHY' | 'TUNING_APPLIED' | 'DEGRADED';
  lastResult: string;
  injectedPromptOverride: string | null;
  lastTunedAt: string | null;
}

export interface IntegrationBlueprint {
  repo: string;
  utilityScore: number;
  license: string | null;
  licenseCleared: boolean;
  gatekeeperStatus: 'ELIGIBLE_AWAITING_ADMIN' | 'REJECTED_LICENSE';
  targetStage: string;
  adminDecision: AdminOverrideDecision;
  adminNote: string;
  decidedAt: string | null;
  migrationRoadmap: string[];
}

export interface MemoryHealthSnapshot {
  rssMb: number;
  heapUsedMb: number;
  heapTotalMb: number;
  overwritePolicy: 'ABSOLUTE_OVERWRITE_NO_APPEND';
  subAgentBuffersFlushed: string[];
  lastFlushedAt: string;
  uiFreezeRisk: 'LOW' | 'ELEVATED';
}

export interface JarvisPaajiSnapshot {
  schemaVersion: '1.1';
  identity: {
    name: 'JARVIS PAAJI';
    role: 'Go-Live Meta-Supervisor — Autonomous Governance, Human Communication & WhatsApp Broadcast Engine';
    owner: 'Waqar Majeed (Jaani)';
    framework: 'Roman Urdu Power Automate / No-Code Content Engine';
  };
  config: JarvisPaajiConfig;
  memoryPolicy: 'ABSOLUTE_OVERWRITE_NO_APPEND';
  auditCycleNumber: number;
  lastAuditAt: string | null;
  nextBroadcastPktIso: string;
  nextBroadcastPktLabel: string;
  pollingIntervalMinutes: number;
  systemHealth: MemoryHealthSnapshot;
  intelligenceDigest: {
    totalMonitored: number;
    githubCycleNumber: number;
    githubTokenConfigured: boolean;
    clearedModules: string[];
    rejectedLicenseModules: Array<{ repo: string; license: string; utilityScore: number }>;
    watchlistHoldModules: string[];
  };
  kpiLedger: {
    thresholdPercent: number;
    averagePrecision: number;
    belowThresholdCount: number;
    agents: SubAgentKpiEntry[];
  };
  integrationBlueprints: IntegrationBlueprint[];
  adminDecisions: Record<string, { decision: AdminOverrideDecision; note: string; decidedAt: string }>;
  promptOverrides: Record<string, { injectedPrompt: string; reason: string; tunedAt: string }>;
  whatsappBroadcast: {
    status: 'QUEUED_FOR_0600_PKT' | 'PAUSED' | 'READY';
    scheduledForPkt: string;
    boundNumberMasked: string | null;
    numberBound: boolean;
    generatedAt: string;
    characterCount: number;
    messageText: string;
  };
  selfHealingSummary: {
    totalFailureEvents: number;
    activeFailureCodes: string[];
    lastAutoHealAt: string | null;
    actionsTaken: string[];
  };
}

// Directive 4: Single fixed-size in-memory state slot (always overwritten, never appended)
let latestMetaSnapshot: JarvisPaajiSnapshot | null = null;
let broadcastTimer: ReturnType<typeof setInterval> | null = null;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function isStrictPermissiveLicense(license: string | null | undefined): boolean {
  return Boolean(license && /^(MIT|Apache-2\.0)$/i.test(String(license).trim()));
}

function computeNext0600Pkt(): { iso: string; label: string } {
  const nowMs = Date.now();
  const pktOffsetMs = 5 * 60 * 60 * 1000; // UTC+5 (PKT)
  const pktNow = new Date(nowMs + pktOffsetMs);
  const nextPkt = new Date(
    Date.UTC(pktNow.getUTCFullYear(), pktNow.getUTCMonth(), pktNow.getUTCDate(), 6, 0, 0, 0)
  );
  if (nextPkt.getTime() <= pktNow.getTime()) {
    nextPkt.setUTCDate(nextPkt.getUTCDate() + 1);
  }
  const targetUtc = new Date(nextPkt.getTime() - pktOffsetMs);
  const yyyy = nextPkt.getUTCFullYear();
  const mm = String(nextPkt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(nextPkt.getUTCDate()).padStart(2, '0');
  return {
    iso: targetUtc.toISOString(),
    label: `${yyyy}-${mm}-${dd} 06:00 AM PKT`,
  };
}

function readMemoryHealth(flushedBuffers: string[]): MemoryHealthSnapshot {
  const mem = process.memoryUsage();
  const rssMb = Number((mem.rss / (1024 * 1024)).toFixed(1));
  const heapUsedMb = Number((mem.heapUsed / (1024 * 1024)).toFixed(1));
  const heapTotalMb = Number((mem.heapTotal / (1024 * 1024)).toFixed(1));
  return {
    rssMb,
    heapUsedMb,
    heapTotalMb,
    overwritePolicy: 'ABSOLUTE_OVERWRITE_NO_APPEND',
    subAgentBuffersFlushed: flushedBuffers,
    lastFlushedAt: new Date().toISOString(),
    uiFreezeRisk: heapUsedMb > 512 ? 'ELEVATED' : 'LOW',
  };
}

function readSelfHealingInsights(): { totalFailureEvents: number; activeFailureCodes: string[] } {
  try {
    if (!fs.existsSync(SELF_HEALING_FILE)) {
      return { totalFailureEvents: 0, activeFailureCodes: [] };
    }
    const parsed = JSON.parse(fs.readFileSync(SELF_HEALING_FILE, 'utf-8')) as any;
    const codes = Array.isArray(parsed?.failurePatterns)
      ? parsed.failurePatterns.slice(0, 6).map((p: any) => String(p?.errorCode || 'UNKNOWN'))
      : [];
    return {
      totalFailureEvents: Number(parsed?.totalFailures) || 0,
      activeFailureCodes: codes,
    };
  } catch {
    return { totalFailureEvents: 0, activeFailureCodes: [] };
  }
}

function buildOptimizedPromptOverride(
  fnName: string,
  precision: number,
  kpiThreshold: number,
  lastResult: string
): string {
  const snippet = String(lastResult || 'recent anomaly').slice(0, 120);
  return [
    `[JARVIS PAAJI AUTO-TUNING OVERRIDE | KPI ${precision}% < ${kpiThreshold}%]`,
    `Sub-Agent: ${fnName}`,
    `Root Signal: "${snippet}"`,
    `Directives: (1) Flush prior working memory before executing next cycle. (2) Enforce strict JSON schema & zero duplicate triggers. (3) Retry once with exponential backoff on transient failures, then escalate cleanly to Go-Live Meta-Supervisor. (4) Keep all copy aligned with Roman Urdu Power Automate / No-Code standards.`,
  ].join(' ');
}

function maskWhatsApp(num: string): string | null {
  if (!num) return null;
  if (num.length <= 6) return '***';
  return `${num.slice(0, 4)}••••${num.slice(-4)}`;
}

function evaluateSubAgents(
  existingOverrides: Record<string, { injectedPrompt: string; reason: string; tunedAt: string }>,
  autoTune: boolean,
  kpiThreshold: number
): {
  agents: SubAgentKpiEntry[];
  nextOverrides: Record<string, { injectedPrompt: string; reason: string; tunedAt: string }>;
  tuningActions: string[];
} {
  const nextOverrides: Record<string, { injectedPrompt: string; reason: string; tunedAt: string }> = {};
  const tuningActions: string[] = [];
  const agents: SubAgentKpiEntry[] = [];
  const nowIso = new Date().toISOString();

  // Include live GitHub Intelligence & Monitor Sub-Agent KPI
  const gh = getSupervisorSnapshotReadOnly();
  const ghOkCount = gh.reports.filter((r) => r.status === 'ok').length;
  const ghTotal = gh.reports.length;
  const ghPrecision = ghTotal > 0 ? Math.round((ghOkCount / ghTotal) * 100) : 100;
  let ghOverride: string | null = existingOverrides['subagent-github-monitor']?.injectedPrompt ?? null;
  let ghTunedAt: string | null = existingOverrides['subagent-github-monitor']?.tunedAt ?? null;
  if (ghPrecision < kpiThreshold && autoTune) {
    ghOverride = buildOptimizedPromptOverride(
      'GitHub Intelligence & Monitor Sub-Agent',
      ghPrecision,
      kpiThreshold,
      `${ghTotal - ghOkCount} repository fetch error(s) or rate limit`
    );
    ghTunedAt = nowIso;
    tuningActions.push(`Auto-tuned GitHub Monitor prompt (KPI ${ghPrecision}% < ${kpiThreshold}%).`);
  }
  if (ghOverride && ghTunedAt) {
    nextOverrides['subagent-github-monitor'] = {
      injectedPrompt: ghOverride,
      reason: `GitHub Monitor KPI ${ghPrecision}%`,
      tunedAt: ghTunedAt,
    };
  }
  agents.push({
    id: 'subagent-github-monitor',
    name: 'GitHub Intelligence & Monitor Sub-Agent',
    category: 'External Intelligence',
    runCount: gh.cycleNumber,
    successCount: ghOkCount,
    errorCount: Math.max(0, ghTotal - ghOkCount),
    utilityPrecision: ghPrecision,
    status: ghPrecision >= kpiThreshold ? 'HEALTHY' : ghOverride ? 'TUNING_APPLIED' : 'DEGRADED',
    lastResult: gh.supervisorReport?.summary || 'Waiting for initial cycle',
    injectedPromptOverride: ghOverride,
    lastTunedAt: ghTunedAt,
  });

  // Load studio registry functions
  try {
    if (fs.existsSync(AGENT_REGISTRY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AGENT_REGISTRY_FILE, 'utf-8')) as any;
      const fns = Array.isArray(parsed?.functions) ? parsed.functions : [];
      for (const fn of fns) {
        const id = String(fn?.id || '').trim();
        if (!id) continue;
        const name = String(fn?.name || id);
        const category = String(fn?.category || 'Core');
        const runCount = Math.max(0, Number(fn?.runCount) || 0);
        const successCount = Math.max(0, Number(fn?.successCount) || 0);
        const errorCount = Math.max(0, Number(fn?.errorCount) || 0);
        const lastResult = String(fn?.lastResult || 'OK');
        const rawPrecision = runCount > 0 ? Math.round((successCount / runCount) * 100) : 100;
        const isErrorState = String(fn?.status || '').toLowerCase() === 'error';
        const precision = isErrorState ? Math.min(rawPrecision, 75) : rawPrecision;

        let overridePrompt: string | null = existingOverrides[id]?.injectedPrompt ?? null;
        let tunedAt: string | null = existingOverrides[id]?.tunedAt ?? null;

        if (precision < kpiThreshold && autoTune) {
          overridePrompt = buildOptimizedPromptOverride(name, precision, kpiThreshold, lastResult);
          tunedAt = nowIso;
          tuningActions.push(`Injected tuned System Prompt for "${name}" (KPI ${precision}% < ${kpiThreshold}%).`);
        }

        if (overridePrompt && tunedAt) {
          nextOverrides[id] = {
            injectedPrompt: overridePrompt,
            reason: `KPI ${precision}% (${successCount}/${runCount} runs)`,
            tunedAt,
          };
        }

        agents.push({
          id,
          name,
          category,
          runCount,
          successCount,
          errorCount,
          utilityPrecision: precision,
          status: precision >= kpiThreshold ? 'HEALTHY' : overridePrompt ? 'TUNING_APPLIED' : 'DEGRADED',
          lastResult: lastResult.slice(0, 140),
          injectedPromptOverride: overridePrompt,
          lastTunedAt: tunedAt,
        });
      }
    }
  } catch {
    // Gracefully skip unreadable registry
  }

  return { agents, nextOverrides, tuningActions };
}

function buildBlueprints(
  reports: RepoIntelligenceReport[],
  adminDecisions: Record<string, { decision: AdminOverrideDecision; note: string; decidedAt: string }>,
  utilityThreshold: number,
  strictLicenseGate: boolean
): IntegrationBlueprint[] {
  const blueprints: IntegrationBlueprint[] = [];
  for (const r of reports) {
    if (r.status !== 'ok' || r.utilityScore <= utilityThreshold) continue;
    const isPermissive = isStrictPermissiveLicense(r.license);
    const licenseCleared = strictLicenseGate ? isPermissive : true;
    const saved = adminDecisions[r.repo];
    blueprints.push({
      repo: r.repo,
      utilityScore: r.utilityScore,
      license: r.license,
      licenseCleared,
      gatekeeperStatus: licenseCleared ? 'ELIGIBLE_AWAITING_ADMIN' : 'REJECTED_LICENSE',
      targetStage: r.integrationRecommendation?.targetStage || 'Stage 1 — Workflow Orchestration',
      adminDecision: saved?.decision ?? 'PENDING_ADMIN_REVIEW',
      adminNote: saved?.note ?? '',
      decidedAt: saved?.decidedAt ?? null,
      migrationRoadmap: licenseCleared
        ? [
            `1. Adapter isolate karein: server-side wrapper banayein, API keys sirf process.env mein.`,
            `2. Pipeline contract map karein: 10s Roman Urdu scenes / JSON directives.`,
            `3. Admin override approval ke baad Docker CI health-check run karein.`,
          ]
        : [
            `1. BLOCKED: License "${r.license || 'UNSPECIFIED'}" MIT/Apache-2.0 rule pass nahi karta.`,
            `2. Code bundle na karein — sirf Roman Urdu No-Code/Power Automate tutorial ideas ke liye use karein.`,
            `3. Agar commercial/self-host review complete ho to hi Admin override toggle karein.`,
          ],
    });
  }
  return blueprints;
}

function composeWhatsAppBriefing(params: {
  nextLabel: string;
  kpiThreshold: number;
  utilityThreshold: number;
  systemHealth: MemoryHealthSnapshot;
  ghCycle: number;
  reports: RepoIntelligenceReport[];
  clearedModules: string[];
  rejectedLicenseModules: Array<{ repo: string; license: string; utilityScore: number }>;
  agents: SubAgentKpiEntry[];
  tuningActions: string[];
  blueprints: IntegrationBlueprint[];
}): string {
  const belowThreshold = params.agents.filter((a) => a.utilityPrecision < params.kpiThreshold);
  const avgKpi =
    params.agents.length > 0
      ? Math.round(params.agents.reduce((acc, a) => acc + a.utilityPrecision, 0) / params.agents.length)
      : 100;

  const lines: string[] = [];
  lines.push(`*JARVIS PAAJI — Daily Go-Live Briefing*`);
  lines.push(`Schedule: ${params.nextLabel} | IT Cafeteria Studio`);
  lines.push(``);
  lines.push(`*1) System Health & RAM Integrity*`);
  lines.push(
    `RAM: ${params.systemHealth.heapUsedMb}MB / ${params.systemHealth.heapTotalMb}MB (RSS ${params.systemHealth.rssMb}MB) | Risk: ${params.systemHealth.uiFreezeRisk}`
  );
  lines.push(`Memory Buffers: OVERWRITE complete (${params.systemHealth.subAgentBuffersFlushed.join(', ')}). Zero append / zero freeze.`);
  lines.push(``);
  lines.push(`*2) GitHub Intel & License Gatekeeper (Cycle #${params.ghCycle})*`);
  if (params.reports.length === 0) {
    lines.push(`Koi GitHub cycle abhi nahi chala — "Run Cycle" trigger karein.`);
  } else {
    for (const r of params.reports.slice(0, 4)) {
      const rate = r.commitFrequency.commitsPerDaySample != null ? `~${r.commitFrequency.commitsPerDaySample}/day` : `${r.commitFrequency.commitsLast30Days} (30d)`;
      const arch = r.changeSummary?.architecturalAdditions?.[0]
        ? ` | New: ${r.changeSummary.architecturalAdditions[0].slice(0, 48)}`
        : '';
      lines.push(`• ${r.repo}: ${r.utilityScore}% | ${rate} | Lic: ${r.license || 'NONE'}${arch}`);
    }
  }
  lines.push(
    params.rejectedLicenseModules.length > 0
      ? `BLOCKED (Strict MIT/Apache-2.0): ${params.rejectedLicenseModules.map((m) => `${m.repo} (${m.license})`).join(', ')}`
      : `Cleared: ${params.clearedModules.length > 0 ? params.clearedModules.join(', ') : 'None yet'}`
  );
  lines.push(``);
  lines.push(`*3) Sub-Agent KPI & Self-Healing Ledger*`);
  lines.push(`Avg Precision: ${avgKpi}% | Below ${params.kpiThreshold}%: ${belowThreshold.length}/${params.agents.length}`);
  if (params.tuningActions.length > 0) {
    for (const act of params.tuningActions.slice(0, 3)) {
      lines.push(`• ${act}`);
    }
  } else if (belowThreshold.length > 0) {
    lines.push(`• Flagged: ${belowThreshold.map((a) => `${a.name} (${a.utilityPrecision}%)`).slice(0, 3).join(', ')}`);
  } else {
    lines.push(`• Tamam sub-agents >= ${params.kpiThreshold}% KPI par healthy hain.`);
  }
  lines.push(``);
  lines.push(`*4) Actionable Blueprints (>${params.utilityThreshold}% Utility)*`);
  if (params.blueprints.length === 0) {
    lines.push(`Koi naya module pending nahi.`);
  } else {
    for (const bp of params.blueprints.slice(0, 3)) {
      lines.push(
        `• ${bp.repo} (${bp.utilityScore}%) → ${bp.gatekeeperStatus === 'ELIGIBLE_AWAITING_ADMIN' ? 'Awaiting Admin Approve' : 'License Blocked — Tutorial Angle Only'} [${bp.adminDecision}]`
      );
    }
  }
  lines.push(``);
  lines.push(`_Jaani, Admin override ready hai. Zero filler — direct action._`);
  return lines.join('\n');
}

function overwriteStateAtomic(snapshot: JarvisPaajiSnapshot): JarvisPaajiSnapshot {
  ensureDataDir();
  const tmp = `${STATE_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, STATE_FILE);
  latestMetaSnapshot = snapshot; // Replace previous in-memory slot completely
  return snapshot;
}

function runGovernanceAudit(options?: {
  autoTune?: boolean;
  configOverride?: JarvisPaajiConfig;
  tuningActionsExtra?: string[];
  adminDecisionsOverride?: Record<string, { decision: AdminOverrideDecision; note: string; decidedAt: string }>;
  existingOverrides?: Record<string, { injectedPrompt: string; reason: string; tunedAt: string }>;
  cycleIncrement?: number;
  lastAutoHealAt?: string | null;
}): JarvisPaajiSnapshot {
  const prev = latestMetaSnapshot;
  const gh = getSupervisorSnapshotReadOnly();
  const baseConfig: JarvisPaajiConfig = options?.configOverride ?? prev?.config ?? {
    ...buildDefaultConfig(),
    pollingIntervalMinutes: gh.config.intervalMinutes,
    githubPollingEnabled: gh.config.enabled,
  };
  const effectiveConfig: JarvisPaajiConfig = {
    ...baseConfig,
    pollingIntervalMinutes: gh.config.intervalMinutes,
    githubPollingEnabled: gh.config.enabled,
  };
  const adminDecisions = options?.adminDecisionsOverride ?? prev?.adminDecisions ?? {};
  const priorOverrides = options?.existingOverrides ?? prev?.promptOverrides ?? {};
  const autoTune = (options?.autoTune ?? true) && effectiveConfig.autoSelfHealEnabled;

  const { agents, nextOverrides, tuningActions } = evaluateSubAgents(
    priorOverrides,
    autoTune,
    effectiveConfig.kpiThresholdPercent
  );
  const allActions = [...(options?.tuningActionsExtra ?? []), ...tuningActions];

  const clearedModules = gh.reports
    .filter(
      (r) =>
        r.status === 'ok' &&
        r.utilityScore > effectiveConfig.utilityThresholdPercent &&
        (!effectiveConfig.strictLicenseGateEnabled || isStrictPermissiveLicense(r.license))
    )
    .map((r) => r.repo);
  const rejectedLicenseModules = gh.reports
    .filter(
      (r) =>
        r.status === 'ok' &&
        r.utilityScore > effectiveConfig.utilityThresholdPercent &&
        effectiveConfig.strictLicenseGateEnabled &&
        !isStrictPermissiveLicense(r.license)
    )
    .map((r) => ({ repo: r.repo, license: r.license || 'UNSPECIFIED', utilityScore: r.utilityScore }));
  const watchlistHoldModules = gh.reports
    .filter((r) => r.status !== 'ok' || r.utilityScore <= effectiveConfig.utilityThresholdPercent)
    .map((r) => r.repo);

  const blueprints = buildBlueprints(
    gh.reports,
    adminDecisions,
    effectiveConfig.utilityThresholdPercent,
    effectiveConfig.strictLicenseGateEnabled
  );
  const systemHealth = readMemoryHealth(['jarvis-paaji-meta', 'github-monitor', 'kpi-ledger']);
  const nextBroadcast = computeNext0600Pkt();
  const selfHealInsights = readSelfHealingInsights();

  const messageText = composeWhatsAppBriefing({
    nextLabel: nextBroadcast.label,
    kpiThreshold: effectiveConfig.kpiThresholdPercent,
    utilityThreshold: effectiveConfig.utilityThresholdPercent,
    systemHealth,
    ghCycle: gh.cycleNumber,
    reports: gh.reports,
    clearedModules,
    rejectedLicenseModules,
    agents,
    tuningActions: allActions,
    blueprints,
  });

  const avgPrecision =
    agents.length > 0 ? Math.round(agents.reduce((s, a) => s + a.utilityPrecision, 0) / agents.length) : 100;
  const belowThresholdCount = agents.filter((a) => a.utilityPrecision < effectiveConfig.kpiThresholdPercent).length;
  const nowIso = new Date().toISOString();

  const snapshot: JarvisPaajiSnapshot = {
    schemaVersion: '1.1',
    identity: {
      name: 'JARVIS PAAJI',
      role: 'Go-Live Meta-Supervisor — Autonomous Governance, Human Communication & WhatsApp Broadcast Engine',
      owner: 'Waqar Majeed (Jaani)',
      framework: 'Roman Urdu Power Automate / No-Code Content Engine',
    },
    config: effectiveConfig,
    memoryPolicy: 'ABSOLUTE_OVERWRITE_NO_APPEND',
    auditCycleNumber: (prev?.auditCycleNumber ?? 0) + (options?.cycleIncrement ?? 1),
    lastAuditAt: nowIso,
    nextBroadcastPktIso: nextBroadcast.iso,
    nextBroadcastPktLabel: nextBroadcast.label,
    pollingIntervalMinutes: gh.config.intervalMinutes,
    systemHealth,
    intelligenceDigest: {
      totalMonitored: gh.reports.length,
      githubCycleNumber: gh.cycleNumber,
      githubTokenConfigured: gh.githubTokenConfigured,
      clearedModules,
      rejectedLicenseModules,
      watchlistHoldModules,
    },
    kpiLedger: {
      thresholdPercent: effectiveConfig.kpiThresholdPercent,
      averagePrecision: avgPrecision,
      belowThresholdCount,
      agents,
    },
    integrationBlueprints: blueprints,
    adminDecisions,
    promptOverrides: nextOverrides,
    whatsappBroadcast: {
      status: effectiveConfig.autoBroadcastEnabled ? 'QUEUED_FOR_0600_PKT' : 'PAUSED',
      scheduledForPkt: nextBroadcast.label,
      boundNumberMasked: maskWhatsApp(effectiveConfig.whatsappNumber),
      numberBound: Boolean(effectiveConfig.whatsappNumber),
      generatedAt: nowIso,
      characterCount: messageText.length,
      messageText,
    },
    selfHealingSummary: {
      totalFailureEvents: selfHealInsights.totalFailureEvents,
      activeFailureCodes: selfHealInsights.activeFailureCodes,
      lastAutoHealAt: options?.lastAutoHealAt ?? prev?.selfHealingSummary.lastAutoHealAt ?? (allActions.length > 0 ? nowIso : null),
      actionsTaken: allActions.slice(0, 6),
    },
  };

  return overwriteStateAtomic(snapshot);
}

function loadMetaSnapshot(): JarvisPaajiSnapshot {
  if (latestMetaSnapshot) return latestMetaSnapshot;
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8')) as JarvisPaajiSnapshot;
      if (parsed && parsed.identity?.name === 'JARVIS PAAJI') {
        parsed.config = { ...buildDefaultConfig(), ...(parsed.config || {}) };
        latestMetaSnapshot = parsed;
        return latestMetaSnapshot;
      }
    }
  } catch {
    // Re-initialize cleanly on corrupt JSON
  }
  return runGovernanceAudit({ autoTune: true, cycleIncrement: 1 });
}

function startDaily0600PktScheduler(): void {
  if (broadcastTimer) clearInterval(broadcastTimer);
  // Check every 15 minutes whether it is time to refresh the pre-06:00 AM PKT briefing
  broadcastTimer = setInterval(() => {
    const snap = loadMetaSnapshot();
    if (!snap.config.autoBroadcastEnabled) return;
    const pktNow = new Date(Date.now() + 5 * 60 * 60 * 1000);
    const pktHour = pktNow.getUTCHours();
    if (pktHour === 5) {
      runGovernanceAudit({ autoTune: snap.config.autoSelfHealEnabled, cycleIncrement: 1 });
    } else if (snap.lastAuditAt && Date.now() - Date.parse(snap.lastAuditAt) > 20 * 60_000) {
      runGovernanceAudit({ autoTune: false, cycleIncrement: 0 });
    }
  }, 15 * 60_000);
  if (typeof broadcastTimer.unref === 'function') {
    broadcastTimer.unref();
  }
}

function serializeSnapshot(snapshot: JarvisPaajiSnapshot) {
  return {
    ...snapshot,
    config: {
      ...snapshot.config,
      whatsappNumber: '',
    },
  };
}

export function registerJarvisPaajiRoutes(app: Express): void {
  loadMetaSnapshot();
  startDaily0600PktScheduler();

  app.get('/api/jarvis-paaji/state', (_req: Request, res: Response) => {
    const snapshot = loadMetaSnapshot();
    res.json({ ok: true, snapshot: serializeSnapshot(snapshot) });
  });

  app.post('/api/jarvis-paaji/config', (req: Request, res: Response) => {
    const current = loadMetaSnapshot();
    const body = req.body || {};
    const actionsExtra: string[] = [];

    let whatsappNumber = current.config.whatsappNumber;
    if (body.whatsappNumber !== undefined) {
      const normalized = normalizeWhatsAppNumber(body.whatsappNumber);
      if (!normalized.ok) {
        return res.status(400).json({ ok: false, error: normalized.error });
      }
      whatsappNumber = normalized.value;
      actionsExtra.push(
        whatsappNumber
          ? `WhatsApp binding updated (${maskWhatsApp(whatsappNumber)}).`
          : 'WhatsApp number binding cleared.'
      );
    }

    const nextInterval =
      body.pollingIntervalMinutes !== undefined
        ? clampRange(body.pollingIntervalMinutes, 15, 20, current.config.pollingIntervalMinutes)
        : current.config.pollingIntervalMinutes;
    const nextPollingEnabled =
      typeof body.githubPollingEnabled === 'boolean'
        ? body.githubPollingEnabled
        : current.config.githubPollingEnabled;

    if (
      body.pollingIntervalMinutes !== undefined ||
      typeof body.githubPollingEnabled === 'boolean'
    ) {
      tuneSupervisorPolling(nextInterval, nextPollingEnabled);
      actionsExtra.push(
        `GitHub Monitor cadence set to ${nextInterval} min (${nextPollingEnabled ? 'ACTIVE' : 'PAUSED'}).`
      );
    }

    const nextConfig: JarvisPaajiConfig = {
      autoBroadcastEnabled:
        typeof body.autoBroadcastEnabled === 'boolean'
          ? body.autoBroadcastEnabled
          : current.config.autoBroadcastEnabled,
      strictLicenseGateEnabled:
        typeof body.strictLicenseGateEnabled === 'boolean'
          ? body.strictLicenseGateEnabled
          : current.config.strictLicenseGateEnabled,
      autoSelfHealEnabled:
        typeof body.autoSelfHealEnabled === 'boolean'
          ? body.autoSelfHealEnabled
          : current.config.autoSelfHealEnabled,
      githubPollingEnabled: nextPollingEnabled,
      pollingIntervalMinutes: nextInterval,
      kpiThresholdPercent:
        body.kpiThresholdPercent !== undefined
          ? clampRange(body.kpiThresholdPercent, 50, 95, current.config.kpiThresholdPercent)
          : current.config.kpiThresholdPercent,
      utilityThresholdPercent:
        body.utilityThresholdPercent !== undefined
          ? clampRange(body.utilityThresholdPercent, 50, 95, current.config.utilityThresholdPercent)
          : current.config.utilityThresholdPercent,
      whatsappNumber,
    };

    const snapshot = runGovernanceAudit({
      autoTune: nextConfig.autoSelfHealEnabled,
      configOverride: nextConfig,
      tuningActionsExtra: actionsExtra,
      cycleIncrement: 0,
    });
    res.json({ ok: true, snapshot: serializeSnapshot(snapshot) });
  });

  app.post('/api/jarvis-paaji/audit', async (req: Request, res: Response) => {
    try {
      const refreshGitHub = Boolean(req.body?.refreshGitHub);
      const actionsExtra: string[] = [];
      if (refreshGitHub) {
        const ghRun = await runSupervisorCycle();
        if (ghRun.ok) {
          actionsExtra.push(`Executed fresh GitHub Intelligence Cycle #${ghRun.snapshot.cycleNumber}.`);
        }
      }
      const snapshot = runGovernanceAudit({
        autoTune: true,
        tuningActionsExtra: actionsExtra,
        cycleIncrement: 1,
      });
      res.json({ ok: true, snapshot: serializeSnapshot(snapshot) });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Meta-supervisor audit failed' });
    }
  });

  app.post('/api/jarvis-paaji/self-heal', (req: Request, res: Response) => {
    const rawInterval = req.body?.intervalMinutes;
    const actionsExtra: string[] = [];
    if (rawInterval !== undefined) {
      const num = Math.round(Number(rawInterval));
      if (Number.isFinite(num)) {
        const tuned = tuneSupervisorPolling(num, true);
        actionsExtra.push(`Dynamic polling schedule adjusted to ${tuned.config.intervalMinutes} min (15–20m safe band).`);
      }
    } else {
      // Adaptive tuning: tighten to 15m if below-threshold agents exist, else 18m steady cadence
      const current = loadMetaSnapshot();
      const target = current.kpiLedger.belowThresholdCount > 0 ? 15 : 18;
      const tuned = tuneSupervisorPolling(target, true);
      actionsExtra.push(`Adaptive load-aware polling set to ${tuned.config.intervalMinutes} min.`);
    }

    const nowIso = new Date().toISOString();
    const snapshot = runGovernanceAudit({
      autoTune: true,
      tuningActionsExtra: actionsExtra,
      cycleIncrement: 1,
      lastAutoHealAt: nowIso,
    });
    res.json({ ok: true, snapshot: serializeSnapshot(snapshot) });
  });

  app.post('/api/jarvis-paaji/admin-override', (req: Request, res: Response) => {
    const repo = String(req.body?.repo || '').trim();
    const decision = String(req.body?.decision || '').trim() as AdminOverrideDecision;
    const note = String(req.body?.note || '').trim().slice(0, 240);

    if (!REPO_SLUG_REGEX.test(repo)) {
      return res.status(400).json({ ok: false, error: 'Valid owner/repo slug required.' });
    }
    if (decision !== 'APPROVED' && decision !== 'REJECTED' && decision !== 'PENDING_ADMIN_REVIEW') {
      return res.status(400).json({ ok: false, error: 'Decision must be APPROVED, REJECTED, or PENDING_ADMIN_REVIEW.' });
    }

    const current = loadMetaSnapshot();
    const nextDecisions = {
      ...current.adminDecisions,
      [repo]: {
        decision,
        note,
        decidedAt: new Date().toISOString(),
      },
    };
    const snapshot = runGovernanceAudit({
      autoTune: false,
      adminDecisionsOverride: nextDecisions,
      tuningActionsExtra: [`Admin override recorded for ${repo}: ${decision}.`],
      cycleIncrement: 0,
    });
    res.json({ ok: true, snapshot: serializeSnapshot(snapshot) });
  });

  app.post('/api/jarvis-paaji/flush-memory', (_req: Request, res: Response) => {
    const current = loadMetaSnapshot();
    resetSupervisorMemorySlot();
    const snapshot = runGovernanceAudit({
      autoTune: false,
      adminDecisionsOverride: current.adminDecisions,
      existingOverrides: {},
      tuningActionsExtra: ['Directive 4 executed: flushed & overwrote JARVIS PAAJI and GitHub Monitor buffers cleanly.'],
      cycleIncrement: 1,
    });
    res.json({ ok: true, snapshot: serializeSnapshot(snapshot) });
  });

  app.post('/api/jarvis-paaji/whatsapp-brief', (_req: Request, res: Response) => {
    const snapshot = runGovernanceAudit({
      autoTune: false,
      cycleIncrement: 0,
    });
    res.json({ ok: true, whatsappBroadcast: snapshot.whatsappBroadcast, snapshot: serializeSnapshot(snapshot) });
  });
}
