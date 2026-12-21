import type { Express, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { resolveActiveUserFromToken, type UserAccount } from './server_multiuser';
import { pickNextResearchBatch } from './server_topic_research';
import { resolveEffectiveCategory, getBeatsForCategory } from './src/lib/categoryStoryModules';
import { buildMasterThumbnailPrompt, splitHeadline, getThumbnailIdentity } from './src/lib/thumbnailMaster';

const STUDIO_STATE_FILE = path.join(path.resolve(process.cwd(), 'data'), 'studio', 'studio-state.json');

interface AutoThumbnailSpec {
  specVersion: 'v3.45';
  frameRatio: '9:16';
  safeMargins: { top: '20%'; bottom: '20%'; middleSafeArea: '60%' };
  characterTag: string;
  line1: string;
  line2: string;
  subBanner: string;
  prompt: string;
}

function generateAutoThumbnailV345(params: {
  channelId: string;
  title: string;
  categoryName?: string;
  characterTag?: string;
}): AutoThumbnailSpec {
  const isIT = params.channelId.toLowerCase().includes('itcafeteria');
  const channelName = isIT ? 'IT Cafeteria' : 'Beauty Hub';
  const presenter = isIT ? 'Waqar Majeed' : 'Mehr Zadi';
  const characterTag = params.characterTag || (isIT ? '@WM25-1' : '@MZ22-1');
  const identity = getThumbnailIdentity(channelName, presenter);
  const [line1, line2] = splitHeadline(params.title);
  const subBanner = isIT ? 'MUST TRY' : 'PRO TIP';
  const hologram = `3D floating holographic interface showcasing "${params.title.slice(0, 60)}" inside the centered 60% safe area with crisp neon-cyan edges`;
  const prompt = buildMasterThumbnailPrompt({
    channelName: identity.channelName,
    presenter: identity.presenter,
    tagline: identity.tagline,
    deskProps: identity.deskProps,
    line1,
    line2,
    subBanner,
    hologram,
    characterTag,
    hasReferenceImage: true,
  });
  return {
    specVersion: 'v3.45',
    frameRatio: '9:16',
    safeMargins: { top: '20%', bottom: '20%', middleSafeArea: '60%' },
    characterTag,
    line1,
    line2,
    subBanner,
    prompt,
  };
}

const DATA_ROOT = path.resolve(process.cwd(), 'data');
const TENANTS_DIR = path.join(DATA_ROOT, 'tenants');
const OWNERSHIP_FILE = path.join(TENANTS_DIR, '_channel-ownership.json');
const HEALING_MEMORY_FILE = path.join(DATA_ROOT, 'agent', 'self-healing-memory.json');
const LOCKS_FILE = path.join(DATA_ROOT, 'agent', 'exclusive-locks.json');

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function readJson<T>(filePath: string, fallback: T): T {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
    }
  } catch {}
  return fallback;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

function sanitizeId(raw: string, fallback: string): string {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

// ============================================================================
// 1. MULTI-TENANT ISOLATION & MANDATORY PRE-FLIGHT AUTH LOCK
// ============================================================================

interface ChannelOwnershipMap {
  [channelId: string]: {
    ownerUserId: string;
    ownerUsername: string;
    claimedAt: string;
  };
}

export interface PreFlightResult {
  ok: boolean;
  statusCode: number;
  error?: string;
  tenantId: string;
  channelId: string;
  user: {
    id: string;
    username: string;
    role: string;
    authSource: 'session_token' | 'missing';
  };
  envReadiness: {
    creatomateConfigured: boolean;
    shotstackConfigured: boolean;
    youtubeOAuthConfigured: boolean;
    geminiConfigured: boolean;
  };
}

function extractToken(req: Request): string {
  const xToken = String(req.headers['x-user-token'] || '').trim();
  if (xToken) return xToken;
  const auth = String(req.headers['authorization'] || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return '';
}

function getEnvReadiness() {
  return {
    creatomateConfigured: Boolean((process.env.CREATOMATE_API_KEY || '').trim()),
    shotstackConfigured: Boolean((process.env.SHOTSTACK_API_KEY || '').trim()),
    youtubeOAuthConfigured: Boolean(
      (process.env.GOOGLE_CLIENT_ID || '').trim() && (process.env.GOOGLE_CLIENT_SECRET || '').trim()
    ),
    geminiConfigured: Boolean((process.env.GEMINI_API_KEY || '').trim()),
  };
}

function tenantDir(tenantId: string, channelId?: string): string {
  const safeTenant = sanitizeId(tenantId, 'unknown');
  if (!channelId) return path.join(TENANTS_DIR, safeTenant);
  return path.join(TENANTS_DIR, safeTenant, 'channels', sanitizeId(channelId, 'default'));
}

export function verifyTenantPreFlight(
  req: Request,
  rawChannelId: string,
  action: string,
  options: { requireStrictAuth?: boolean } = {}
): PreFlightResult {
  const channelId = sanitizeId(rawChannelId || 'itcafeteria', 'itcafeteria');
  const token = extractToken(req);
  const sessionUser: UserAccount | null = resolveActiveUserFromToken(token);
  const envReadiness = getEnvReadiness();

  if (!sessionUser) {
    if (options.requireStrictAuth !== false) {
      recordSelfHealingAudit({
        tenantId: 'unauthenticated',
        channelId,
        stage: action,
        ok: false,
        summary: `Pre-flight auth lock blocked "${action}" on channel "${channelId}" — missing or expired user token.`,
        errorMessage: 'AUTH_TOKEN_MISSING',
      });
      return {
        ok: false,
        statusCode: 401,
        error: 'Pre-flight Auth Lock: Valid user session token required (x-user-token or Bearer token). Cross-account actions blocked.',
        tenantId: 'unauthenticated',
        channelId,
        user: { id: '', username: '', role: '', authSource: 'missing' },
        envReadiness,
      };
    }
  }

  const user = sessionUser!;
  const tenantId = sanitizeId(user.id, 'user');
  const ownership = readJson<ChannelOwnershipMap>(OWNERSHIP_FILE, {});
  const existing = ownership[channelId];

  if (existing && existing.ownerUserId !== tenantId && user.role !== 'admin') {
    recordSelfHealingAudit({
      tenantId,
      channelId,
      stage: action,
      ok: false,
      summary: `CROSS-TENANT VIOLATION BLOCKED: user "${user.username}" attempted "${action}" on channel "${channelId}" owned by "${existing.ownerUsername}".`,
      errorMessage: 'CROSS_TENANT_BLOCKED',
    });
    return {
      ok: false,
      statusCode: 403,
      error: `Cross-tenant isolation lock: Channel "${channelId}" belongs to another account. Credentials and data are strictly isolated.`,
      tenantId,
      channelId,
      user: { id: user.id, username: user.username, role: user.role, authSource: 'session_token' },
      envReadiness,
    };
  }

  if (!existing) {
    ownership[channelId] = {
      ownerUserId: tenantId,
      ownerUsername: user.username,
      claimedAt: new Date().toISOString(),
    };
    writeJsonAtomic(OWNERSHIP_FILE, ownership);
  }

  return {
    ok: true,
    statusCode: 200,
    tenantId,
    channelId,
    user: { id: user.id, username: user.username, role: user.role, authSource: 'session_token' },
    envReadiness,
  };
}

// ============================================================================
// 2. GO LIVE EXCLUSIVE LOCK & DUPLICATE TASK TERMINATOR
// ============================================================================

export interface ExclusiveLock {
  key: string;
  kind: 'golive' | 'pipeline_stage';
  tenantId: string;
  channelId: string;
  ownerUsername: string;
  topic?: string;
  sessionId: string;
  acquiredAt: string;
  expiresAt: string;
  heartbeatAt: string;
  suppressedTriggers: number;
}

type LockMap = Record<string, ExclusiveLock>;

function loadLocks(): LockMap {
  const raw = readJson<LockMap>(LOCKS_FILE, {});
  const now = Date.now();
  const pruned: LockMap = {};
  for (const [k, lock] of Object.entries(raw)) {
    if (lock && Date.parse(lock.expiresAt) > now) {
      pruned[k] = lock;
    }
  }
  return pruned;
}

function saveLocks(locks: LockMap): void {
  writeJsonAtomic(LOCKS_FILE, locks);
}

export function acquireExclusiveLock(params: {
  kind: 'golive' | 'pipeline_stage';
  scope?: string;
  tenantId: string;
  channelId: string;
  ownerUsername: string;
  topic?: string;
  ttlMs?: number;
}): { acquired: boolean; lock: ExclusiveLock; suppressed: boolean } {
  const scope = params.scope ? `:${sanitizeId(params.scope, 'run')}` : '';
  const key = `${params.kind}:${sanitizeId(params.tenantId, 'global')}:${sanitizeId(params.channelId, 'itcafeteria')}${scope}`;
  const locks = loadLocks();
  const existing = locks[key];

  if (existing) {
    existing.suppressedTriggers = (existing.suppressedTriggers || 0) + 1;
    locks[key] = existing;
    saveLocks(locks);
    return { acquired: false, lock: existing, suppressed: true };
  }

  const now = Date.now();
  const ttl = params.ttlMs ?? (params.kind === 'golive' ? 30 * 60 * 1000 : 5 * 60 * 1000);
  const lock: ExclusiveLock = {
    key,
    kind: params.kind,
    tenantId: sanitizeId(params.tenantId, 'global'),
    channelId: sanitizeId(params.channelId, 'itcafeteria'),
    ownerUsername: params.ownerUsername,
    topic: params.topic,
    sessionId: crypto.randomBytes(8).toString('hex'),
    acquiredAt: new Date(now).toISOString(),
    heartbeatAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttl).toISOString(),
    suppressedTriggers: 0,
  };
  locks[key] = lock;
  saveLocks(locks);
  return { acquired: true, lock, suppressed: false };
}

export function releaseExclusiveLock(params: {
  kind: 'golive' | 'pipeline_stage';
  scope?: string;
  tenantId: string;
  channelId: string;
}): boolean {
  const scope = params.scope ? `:${sanitizeId(params.scope, 'run')}` : '';
  const key = `${params.kind}:${sanitizeId(params.tenantId, 'global')}:${sanitizeId(params.channelId, 'itcafeteria')}${scope}`;
  const locks = loadLocks();
  if (!locks[key]) return false;
  delete locks[key];
  saveLocks(locks);
  return true;
}

export function getActiveGoLiveLock(tenantId: string, channelId: string): ExclusiveLock | null {
  const key = `golive:${sanitizeId(tenantId, 'global')}:${sanitizeId(channelId, 'itcafeteria')}`;
  const locks = loadLocks();
  return locks[key] || null;
}

// ============================================================================
// 3. SELF-HEALING CONTINUOUS AUDIT LOOP & PERSISTENT PATTERN MEMORY
// ============================================================================

export interface AuditRecord {
  id: string;
  timestamp: string;
  tenantId: string;
  channelId: string;
  stage: string;
  ok: boolean;
  summary: string;
  errorCode?: string;
  rootCause?: string;
  remediationScript?: string;
}

interface SelfHealingMemoryStore {
  lastUpdated: string;
  totalAudits: number;
  totalFailures: number;
  successfulPatterns: Array<{
    key: string;
    stage: string;
    channelId: string;
    summary: string;
    count: number;
    lastSeenAt: string;
  }>;
  failurePatterns: Array<{
    errorCode: string;
    rootCause: string;
    remediationScript: string;
    count: number;
    lastSeenAt: string;
  }>;
  recentLogs: AuditRecord[];
}

export function diagnoseExecutionFailure(errorMessage: string): {
  errorCode: string;
  rootCause: string;
  remediationScript: string;
} {
  const msg = String(errorMessage || '');
  if (/AUTH_TOKEN_MISSING|token|401|expired/i.test(msg)) {
    return {
      errorCode: 'AUTH_TOKEN_MISSING',
      rootCause: 'Request executed without a valid active user session token.',
      remediationScript: 'POST /api/auth/login to obtain fresh x-user-token; verify AuthGate attaches Authorization: Bearer <token>.',
    };
  }
  if (/CROSS_TENANT_BLOCKED|ownership|403/i.test(msg)) {
    return {
      errorCode: 'CROSS_TENANT_BLOCKED',
      rootCause: 'Attempted cross-account access to credentials, cache, or queue owned by another user.',
      remediationScript: 'Switch active user profile to the channel owner or select a channel owned by the current authenticated tenant.',
    };
  }
  if (/LOCK_CONFLICT|golive.*active|duplicate trigger|409/i.test(msg)) {
    return {
      errorCode: 'LOCK_CONFLICT',
      rootCause: 'Secondary Go Live or duplicate pipeline stage trigger collided with an active exclusive lock.',
      remediationScript: 'Suppress secondary trigger. Wait for active lock completion or call POST /api/golive/lock/release only if host confirmed stop.',
    };
  }
  if (/timeout|503|high demand|overloaded/i.test(msg)) {
    return {
      errorCode: 'GEMINI_TIMEOUT_OR_503',
      rootCause: 'Upstream AI model experienced latency spike or 503 high demand.',
      remediationScript: 'Cooldown failing model for 3m in server_script_providers.ts and route directly to gemini-3.5-flash-lite / gemini-3.1-flash-lite.',
    };
  }
  if (/CREATOMATE|SHOTSTACK|MISSING_RENDER_API_KEY/i.test(msg)) {
    return {
      errorCode: 'MISSING_RENDER_API_KEY',
      rootCause: 'External programmatic video assembly key is not set in server environment variables.',
      remediationScript: 'Set CREATOMATE_API_KEY or SHOTSTACK_API_KEY in server env secrets; dispatch stored Stage 3 JSON directives once configured.',
    };
  }
  if (/STAGING_UNAPPROVED|confirm/i.test(msg)) {
    return {
      errorCode: 'STAGING_UNAPPROVED',
      rootCause: 'Blocked publish attempt without explicit single-click human authorization.',
      remediationScript: 'Review staged metadata in Stage 4 Staging Area and submit POST /api/pipeline/stage4-staging/:id/authorize with confirmedByHuman: true.',
    };
  }
  return {
    errorCode: 'RUNTIME_ANOMALY',
    rootCause: `Unhandled execution fault: ${msg.slice(0, 140) || 'Unknown'}`,
    remediationScript: 'Inspect data/agent/self-healing-memory.json recentLogs, validate request payload schema, and retry idempotent stage.',
  };
}

function loadHealingMemory(): SelfHealingMemoryStore {
  return readJson<SelfHealingMemoryStore>(HEALING_MEMORY_FILE, {
    lastUpdated: new Date().toISOString(),
    totalAudits: 0,
    totalFailures: 0,
    successfulPatterns: [],
    failurePatterns: [],
    recentLogs: [],
  });
}

export function recordSelfHealingAudit(params: {
  tenantId: string;
  channelId: string;
  stage: string;
  ok: boolean;
  summary: string;
  errorMessage?: string;
}): AuditRecord {
  const mem = loadHealingMemory();
  const diag = params.ok ? null : diagnoseExecutionFailure(params.errorMessage || params.summary);
  const entry: AuditRecord = {
    id: `aud-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    timestamp: new Date().toISOString(),
    tenantId: sanitizeId(params.tenantId, 'system'),
    channelId: sanitizeId(params.channelId, 'itcafeteria'),
    stage: params.stage,
    ok: params.ok,
    summary: params.summary,
    ...(diag ? { errorCode: diag.errorCode, rootCause: diag.rootCause, remediationScript: diag.remediationScript } : {}),
  };

  mem.totalAudits += 1;
  mem.lastUpdated = entry.timestamp;
  mem.recentLogs = [entry, ...mem.recentLogs].slice(0, 80);

  if (params.ok) {
    const key = `${entry.stage}:${entry.channelId}`;
    const existing = mem.successfulPatterns.find((p) => p.key === key);
    if (existing) {
      existing.count += 1;
      existing.summary = params.summary;
      existing.lastSeenAt = entry.timestamp;
    } else {
      mem.successfulPatterns.unshift({
        key,
        stage: entry.stage,
        channelId: entry.channelId,
        summary: params.summary,
        count: 1,
        lastSeenAt: entry.timestamp,
      });
      mem.successfulPatterns = mem.successfulPatterns.slice(0, 40);
    }
  } else if (diag) {
    mem.totalFailures += 1;
    const existing = mem.failurePatterns.find((p) => p.errorCode === diag.errorCode);
    if (existing) {
      existing.count += 1;
      existing.lastSeenAt = entry.timestamp;
    } else {
      mem.failurePatterns.unshift({
        errorCode: diag.errorCode,
        rootCause: diag.rootCause,
        remediationScript: diag.remediationScript,
        count: 1,
        lastSeenAt: entry.timestamp,
      });
      mem.failurePatterns = mem.failurePatterns.slice(0, 30);
    }
  }

  writeJsonAtomic(HEALING_MEMORY_FILE, mem);

  if (params.tenantId && params.tenantId !== 'unauthenticated' && params.tenantId !== 'system') {
    const tenantAuditFile = path.join(tenantDir(params.tenantId), 'audit-log.json');
    const tenantLogs = readJson<AuditRecord[]>(tenantAuditFile, []);
    writeJsonAtomic(tenantAuditFile, [entry, ...tenantLogs].slice(0, 60));
  }

  return entry;
}

// ============================================================================
// 4. STRICTLY SEPARATED 4-STAGE PIPELINE
// ============================================================================

export interface StagedPublishItem {
  id: string;
  tenantId: string;
  channelId: string;
  ownerUsername: string;
  title: string;
  description: string;
  tags: string[];
  aspectRatio: '9:16' | '16:9';
  videoProvider: 'creatomate' | 'shotstack' | 'directive_only';
  renderStatus: 'queued_external' | 'directive_ready_needs_api_key';
  renderJobId?: string;
  status: 'staged_pending_human_auth' | 'authorized_for_youtube_queue' | 'rejected';
  source?: 'stage3_publish' | 'stock_batch' | 'manual_stage';
  scenesCount?: number;
  cadenceSpec?: { targetWordsPerSec: number; avgWordsPerSec: number; exactSceneDurationSec: number };
  thumbnail?: AutoThumbnailSpec;
  shotstackPayload?: Record<string, unknown>;
  curlCommand?: string;
  createdAt: string;
  updatedAt: string;
  authorizedAt?: string;
  authorizedBy?: string;
}

function buildRedactedShotstackCurl(payload: Record<string, unknown>): string {
  const escaped = JSON.stringify(payload).replace(/'/g, "'\\''");
  return `curl -X POST https://api.shotstack.io/stage/render -H "Content-Type: application/json" -H "x-api-key: $SHOTSTACK_API_KEY" -d '${escaped}'`;
}

function buildCreatomateDirective(params: {
  title: string;
  aspectRatio: '9:16' | '16:9';
  scenes: Array<{ num: number; durationSec: number; dialogue: string; visual: string }>;
}) {
  const width = params.aspectRatio === '16:9' ? 1920 : 1080;
  const height = params.aspectRatio === '16:9' ? 1080 : 1920;
  return {
    provider: 'creatomate',
    output_format: 'mp4',
    width,
    height,
    frame_rate: 30,
    elements: params.scenes.map((scene, idx) => ({
      type: 'composition',
      track: 1,
      time: idx * scene.durationSec,
      duration: scene.durationSec,
      elements: [
        {
          type: 'text',
          text: scene.dialogue.slice(0, 140),
          y: params.aspectRatio === '16:9' ? '82%' : '76%',
          width: '88%',
          font_family: 'Inter',
          fill_color: '#FFFFFF',
          background_color: 'rgba(2,6,23,0.72)',
        },
        {
          type: 'text',
          text: `SCENE ${scene.num}: ${scene.visual.slice(0, 70)}`,
          y: '14%',
          width: '88%',
          font_family: 'Inter',
          fill_color: '#38BDF8',
        },
      ],
    })),
    metadata: { title: params.title, generatedBy: 'IT Cafeteria 4-Stage Pipeline (Directives Only)' },
  };
}

function buildShotstackDirective(params: {
  title: string;
  aspectRatio: '9:16' | '16:9';
  scenes: Array<{ num: number; durationSec: number; dialogue: string; visual: string }>;
}) {
  return {
    provider: 'shotstack',
    timeline: {
      background: '#020617',
      tracks: [
        {
          clips: params.scenes.map((scene, idx) => ({
            asset: {
              type: 'title',
              text: scene.dialogue.slice(0, 120),
              style: 'minimal',
              size: 'small',
            },
            start: idx * scene.durationSec,
            length: scene.durationSec,
            effect: 'fadeInFadeOut',
          })),
        },
      ],
    },
    output: {
      format: 'mp4',
      resolution: 'hd',
      aspectRatio: params.aspectRatio,
    },
    metadata: { title: params.title, generatedBy: 'IT Cafeteria 4-Stage Pipeline (Directives Only)' },
  };
}

export function registerMasterPipelineRoutes(app: Express): void {
  // Pillar 1: Pre-Flight Auth Lock & Tenant Status Check
  app.get('/api/pipeline/preflight', (req: Request, res: Response) => {
    const channelId = String(req.query.channelId || 'itcafeteria');
    const check = verifyTenantPreFlight(req, channelId, 'preflight_check');
    if (!check.ok) {
      return res.status(check.statusCode).json({ ok: false, error: check.error, envReadiness: check.envReadiness });
    }
    res.json({ ok: true, preflight: check });
  });

  // STAGE 1: Localized Research & Caching (Strict tenant + channel isolation)
  app.post('/api/pipeline/stage1-research', async (req: Request, res: Response) => {
    const channelId = String(req.body?.channelId || 'itcafeteria');
    const check = verifyTenantPreFlight(req, channelId, 'stage1_research');
    if (!check.ok) return res.status(check.statusCode).json({ ok: false, error: check.error });

    const lockRes = acquireExclusiveLock({
      kind: 'pipeline_stage',
      scope: 'stage1',
      tenantId: check.tenantId,
      channelId: check.channelId,
      ownerUsername: check.user.username,
    });
    if (!lockRes.acquired) {
      recordSelfHealingAudit({
        tenantId: check.tenantId,
        channelId: check.channelId,
        stage: 'stage1_research',
        ok: false,
        summary: `Duplicate Stage 1 trigger suppressed for ${check.channelId}.`,
        errorMessage: 'LOCK_CONFLICT',
      });
      return res.status(409).json({ ok: false, error: 'Stage 1 already running for this channel.', suppressed: true, lock: lockRes.lock });
    }

    try {
      const categoryId = Number(req.body?.categoryId) || 7;
      const niche = String(req.body?.niche || 'Tech');
      const channelName = String(req.body?.channelName || check.channelId);
      const searchQuery = String(req.body?.searchQuery || '');

      const batch = await pickNextResearchBatch({
        channelId: `${check.tenantId}__${check.channelId}`,
        categoryId,
        aspectRatio: categoryId === 9 ? '16:9' : '9:16',
        profileNiche: niche,
        channelName,
        searchQuery,
      });

      const cacheFile = path.join(tenantDir(check.tenantId, check.channelId), 'stage1-research-cache.json');
      const cachePayload = {
        tenantId: check.tenantId,
        channelId: check.channelId,
        categoryId,
        cachedAt: new Date().toISOString(),
        patternUsed: batch.patternUsed,
        topics: batch.topics,
      };
      writeJsonAtomic(cacheFile, cachePayload);

      recordSelfHealingAudit({
        tenantId: check.tenantId,
        channelId: check.channelId,
        stage: 'stage1_research',
        ok: true,
        summary: `Cached ${batch.topics.length} isolated research topics for Cat ${categoryId} (${batch.patternUsed.name}).`,
      });

      res.json({ ok: true, stage: 1, isolationScope: `${check.tenantId}/${check.channelId}`, cache: cachePayload });
    } catch (err: any) {
      recordSelfHealingAudit({
        tenantId: check.tenantId,
        channelId: check.channelId,
        stage: 'stage1_research',
        ok: false,
        summary: `Stage 1 failed: ${err?.message || 'Unknown error'}`,
        errorMessage: err?.message,
      });
      res.status(500).json({ ok: false, error: err?.message || 'Stage 1 research failed' });
    } finally {
      releaseExclusiveLock({ kind: 'pipeline_stage', scope: 'stage1', tenantId: check.tenantId, channelId: check.channelId });
    }
  });

  // STAGE 2: Scripting Directives (Category-rule formatted, ZERO raw video output)
  app.post('/api/pipeline/stage2-script', (req: Request, res: Response) => {
    const channelId = String(req.body?.channelId || 'itcafeteria');
    const check = verifyTenantPreFlight(req, channelId, 'stage2_script');
    if (!check.ok) return res.status(check.statusCode).json({ ok: false, error: check.error });

    const categoryId = Number(req.body?.categoryId) || 1;
    const topic = String(req.body?.topic || '').trim();
    if (!topic) {
      return res.status(400).json({ ok: false, error: 'Topic required hai for Stage 2 scripting directives.' });
    }

    const totalScenes = Math.min(Math.max(Number(req.body?.sceneCount) || 10, 4), 20);
    const mod = resolveEffectiveCategory(categoryId, topic);
    const beats = getBeatsForCategory(categoryId, totalScenes, topic);
    const aspectRatio: '9:16' | '16:9' = mod.aspect_ratio === '16:9' || categoryId === 9 ? '16:9' : '9:16';

    const scenes = beats.map((beat, idx) => {
      const dialogue =
        idx === 0
          ? `${topic} ka woh hidden tareeqa jo aksar log miss kar dete hain — pehle live result screen par dekhein aur end tak dekhein.`
          : idx === beats.length - 1
          ? `Aap ${topic} mein simple step-by-step trick ya advanced pro workflow prefer karte hain? Comment mein batayein, save karein aur agle episode ke liye subscribe karein!`
          : `Step ${idx}: ${beat} — "${topic}" ke exact menu option aur verified setting ko step-by-step follow karein aur live output foran apni screen par check karein.`;
      const words = dialogue.split(/\s+/).filter(Boolean).length;
      return {
        num: idx + 1,
        durationSec: 10,
        words,
        wordsPerSec: Number((words / 10).toFixed(2)),
        purpose: beat,
        dialogue,
        visual: `${mod.visual_mode} — ${beat} focused screen/camera beat for ${topic}`,
      };
    });

    const thumbnail = generateAutoThumbnailV345({
      channelId: check.channelId,
      title: topic,
      categoryName: mod.name,
      characterTag: req.body?.characterTag ? String(req.body.characterTag) : undefined,
    });

    const avgWps = Number(
      (scenes.reduce((sum, s) => sum + s.wordsPerSec, 0) / Math.max(scenes.length, 1)).toFixed(2)
    );

    const directivePackage = {
      tenantId: check.tenantId,
      channelId: check.channelId,
      categoryId,
      categoryName: mod.name,
      aspectRatio,
      title: topic.slice(0, 65),
      outputMode: 'LLM_DIRECTIVES_ONLY',
      dialogueTone: mod.dialogue_tone,
      cadenceSpec: { targetWordsPerSec: 2.7, avgWordsPerSec: avgWps, exactSceneDurationSec: 10 },
      thumbnail,
      scenes,
      createdAt: new Date().toISOString(),
    };

    const stage2File = path.join(tenantDir(check.tenantId, check.channelId), 'stage2-script-directives.json');
    writeJsonAtomic(stage2File, directivePackage);

    recordSelfHealingAudit({
      tenantId: check.tenantId,
      channelId: check.channelId,
      stage: 'stage2_script',
      ok: true,
      summary: `Generated ${scenes.length} Cat-${categoryId} directives (10s each, ${avgWps} w/s) + v3.45 thumbnail (${thumbnail.characterTag}).`,
    });

    res.json({ ok: true, stage: 2, directives: directivePackage });
  });

  // STAGE 3: Programmatic Video Assembly (Creatomate / Shotstack adapter — directives only)
  app.post('/api/pipeline/stage3-video', async (req: Request, res: Response) => {
    const channelId = String(req.body?.channelId || 'itcafeteria');
    const check = verifyTenantPreFlight(req, channelId, 'stage3_video');
    if (!check.ok) return res.status(check.statusCode).json({ ok: false, error: check.error });

    const provider: 'creatomate' | 'shotstack' =
      req.body?.provider === 'creatomate' ? 'creatomate' : 'shotstack';

    const stage2File = path.join(tenantDir(check.tenantId, check.channelId), 'stage2-script-directives.json');
    const savedDirectives = readJson<any>(stage2File, null);
    const title = String(req.body?.title || savedDirectives?.title || '').trim();
    const scenes = Array.isArray(req.body?.scenes) && req.body.scenes.length > 0
      ? req.body.scenes
      : Array.isArray(savedDirectives?.scenes)
      ? savedDirectives.scenes
      : [];
    const aspectRatio: '9:16' | '16:9' =
      req.body?.aspectRatio === '16:9' || savedDirectives?.aspectRatio === '16:9' ? '16:9' : '9:16';

    if (!title || scenes.length === 0) {
      return res.status(400).json({ ok: false, error: 'Stage 2 script directives required before Stage 3 video assembly.' });
    }

    const normalizedScenes = scenes.map((s: any, i: number) => ({
      num: Number(s.num) || i + 1,
      durationSec: Math.max(3, Math.min(20, Number(s.durationSec) || 10)),
      dialogue: String(s.dialogue || '').trim(),
      visual: String(s.visual || '').trim(),
    }));

    const payload =
      provider === 'shotstack'
        ? buildShotstackDirective({ title, aspectRatio, scenes: normalizedScenes })
        : buildCreatomateDirective({ title, aspectRatio, scenes: normalizedScenes });

    const apiKey =
      provider === 'shotstack'
        ? (process.env.SHOTSTACK_API_KEY || '').trim()
        : (process.env.CREATOMATE_API_KEY || '').trim();

    let renderStatus: 'queued_external' | 'directive_ready_needs_api_key' = 'directive_ready_needs_api_key';
    let renderJobId: string | undefined;

    if (apiKey) {
      try {
        const endpoint =
          provider === 'shotstack'
            ? 'https://api.shotstack.io/stage/render'
            : 'https://api.creatomate.com/v1/renders';
        const headers: Record<string, string> =
          provider === 'shotstack'
            ? { 'Content-Type': 'application/json', 'x-api-key': apiKey }
            : { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` };
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(10000),
        });
        if (resp.ok) {
          const json: any = await resp.json().catch(() => ({}));
          renderJobId = String(json?.id || json?.response?.id || json?.[0]?.id || 'submitted');
          renderStatus = 'queued_external';
        }
      } catch (err: any) {
        recordSelfHealingAudit({
          tenantId: check.tenantId,
          channelId: check.channelId,
          stage: 'stage3_video',
          ok: false,
          summary: `${provider} API dispatch failed: ${err?.message || 'Network error'}`,
          errorMessage: err?.message,
        });
      }
    } else {
      recordSelfHealingAudit({
        tenantId: check.tenantId,
        channelId: check.channelId,
        stage: 'stage3_video',
        ok: true,
        summary: `Prepared ${provider} JSON render directive (${normalizedScenes.length} scenes, ${aspectRatio}). Add ${provider.toUpperCase()}_API_KEY to dispatch live.`,
      });
    }

    const stage3File = path.join(tenantDir(check.tenantId, check.channelId), 'stage3-render-directive.json');
    const result = {
      tenantId: check.tenantId,
      channelId: check.channelId,
      provider,
      renderStatus,
      renderJobId,
      aspectRatio,
      title,
      payload,
      createdAt: new Date().toISOString(),
    };
    writeJsonAtomic(stage3File, result);

    res.json({ ok: true, stage: 3, assembly: result });
  });

  // v6.0: Sole Stage 3 Trigger for "Publish" Action (Script -> Shotstack JSON -> cURL/HTTPS Dispatch -> v3.45 Thumbnail -> Staging Area)
  app.post('/api/pipeline/publish-to-staging', async (req: Request, res: Response) => {
    const channelId = String(req.body?.channelId || 'itcafeteria');
    const check = verifyTenantPreFlight(req, channelId, 'publish_to_staging');
    if (!check.ok) return res.status(check.statusCode).json({ ok: false, error: check.error });

    const lockRes = acquireExclusiveLock({
      kind: 'pipeline_stage',
      scope: 'stage3_publish',
      tenantId: check.tenantId,
      channelId: check.channelId,
      ownerUsername: check.user.username,
      ttlMs: 30_000,
    });
    if (!lockRes.acquired) {
      recordSelfHealingAudit({
        tenantId: check.tenantId,
        channelId: check.channelId,
        stage: 'publish_to_staging',
        ok: false,
        summary: `Suppressed duplicate Stage 3 Publish trigger on "${check.channelId}".`,
        errorMessage: 'LOCK_CONFLICT',
      });
      return res.status(409).json({
        ok: false,
        suppressed: true,
        error: 'Stage 3 Publish already dispatching for this channel. Duplicate trigger suppressed.',
        lock: lockRes.lock,
      });
    }

    try {
      const title = String(req.body?.title || '').trim();
      const rawScenes: any[] = Array.isArray(req.body?.scenes) ? req.body.scenes : [];
      if (!title) {
        return res.status(400).json({ ok: false, error: 'Story title required before Stage 3 Shotstack dispatch.' });
      }

      const aspectRatio: '9:16' | '16:9' = req.body?.aspectRatio === '16:9' ? '16:9' : '9:16';
      const normalizedScenes = (rawScenes.length > 0
        ? rawScenes
        : [{ num: 1, durationSec: 10, dialogue: title, visual: `Focused 10s visual for ${title}` }]
      ).map((s: any, idx: number) => {
        const dialogue = String(s.dialogue || s.script || title).trim();
        const words = dialogue.split(/\s+/).filter(Boolean).length;
        return {
          num: Number(s.num) || idx + 1,
          durationSec: 10,
          words,
          wordsPerSec: Number((words / 10).toFixed(2)),
          dialogue,
          visual: String(s.visual || `Scene ${idx + 1} visual beat for ${title}`).trim(),
        };
      });

      const avgWps = Number(
        (normalizedScenes.reduce((sum, s) => sum + s.wordsPerSec, 0) / Math.max(normalizedScenes.length, 1)).toFixed(2)
      );

      const shotstackPayload = buildShotstackDirective({
        title,
        aspectRatio,
        scenes: normalizedScenes,
      });
      const curlCommand = buildRedactedShotstackCurl(shotstackPayload);
      const apiKey = (process.env.SHOTSTACK_API_KEY || '').trim();

      let renderStatus: 'queued_external' | 'directive_ready_needs_api_key' = 'directive_ready_needs_api_key';
      let renderJobId: string | undefined;
      let dispatchNote = 'SHOTSTACK_API_KEY not configured in server secrets; JSON directive & redacted cURL payload prepared for dispatch.';

      if (apiKey) {
        try {
          const resp = await fetch('https://api.shotstack.io/stage/render', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-key': apiKey,
            },
            body: JSON.stringify(shotstackPayload),
            signal: AbortSignal.timeout(10000),
          });
          if (resp.ok) {
            const j: any = await resp.json().catch(() => ({}));
            renderJobId = String(j?.id || j?.response?.id || 'submitted');
            renderStatus = 'queued_external';
            dispatchNote = `Dispatched to Shotstack API (render job ${renderJobId}).`;
          } else {
            dispatchNote = `Shotstack API returned HTTP ${resp.status}; directive retained safely in Staging Area.`;
          }
        } catch (err: any) {
          dispatchNote = `Shotstack dispatch network warning: ${err?.message || 'Timeout'}; directive retained safely in Staging Area.`;
          recordSelfHealingAudit({
            tenantId: check.tenantId,
            channelId: check.channelId,
            stage: 'publish_to_staging',
            ok: false,
            summary: dispatchNote,
            errorMessage: err?.message,
          });
        }
      }

      const thumbnail = generateAutoThumbnailV345({
        channelId: check.channelId,
        title,
        characterTag: req.body?.characterTag ? String(req.body.characterTag) : undefined,
      });

      const now = new Date().toISOString();
      const stagedItem: StagedPublishItem = {
        id: `stg-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        tenantId: check.tenantId,
        channelId: check.channelId,
        ownerUsername: check.user.username,
        title: title.slice(0, 100),
        description: String(
          req.body?.description ||
            `${title}\n\nStaged via Publish -> Shotstack Stage 3 Pipeline with v3.45 Thumbnail (${thumbnail.characterTag}).`
        ).slice(0, 4000),
        tags: Array.isArray(req.body?.tags) && req.body.tags.length > 0
          ? req.body.tags.slice(0, 15).map((t: any) => String(t))
          : ['ITCafeteria', 'Shorts'],
        aspectRatio,
        videoProvider: 'shotstack',
        renderStatus,
        renderJobId,
        status: 'staged_pending_human_auth',
        source: 'stage3_publish',
        scenesCount: normalizedScenes.length,
        cadenceSpec: { targetWordsPerSec: 2.7, avgWordsPerSec: avgWps, exactSceneDurationSec: 10 },
        thumbnail,
        shotstackPayload,
        curlCommand,
        createdAt: now,
        updatedAt: now,
      };

      const stage3File = path.join(tenantDir(check.tenantId, check.channelId), 'stage3-render-directive.json');
      writeJsonAtomic(stage3File, {
        tenantId: check.tenantId,
        channelId: check.channelId,
        provider: 'shotstack',
        renderStatus,
        renderJobId,
        title,
        aspectRatio,
        payload: shotstackPayload,
        curlCommand,
        thumbnail,
        createdAt: now,
      });

      const stagingFile = path.join(tenantDir(check.tenantId, check.channelId), 'stage4-staging.json');
      const existingItems = readJson<StagedPublishItem[]>(stagingFile, []);
      writeJsonAtomic(stagingFile, [stagedItem, ...existingItems].slice(0, 100));

      recordSelfHealingAudit({
        tenantId: check.tenantId,
        channelId: check.channelId,
        stage: 'publish_to_staging',
        ok: true,
        summary: `Publish intercepted "${stagedItem.title}" (${normalizedScenes.length}x10s, ${avgWps} w/s) -> Shotstack (${renderStatus}) + v3.45 Thumbnail (${thumbnail.characterTag}) -> Staging Area.`,
      });

      res.status(201).json({
        ok: true,
        stage: 4,
        item: stagedItem,
        shotstackConfigured: Boolean(apiKey),
        youtubeOAuthConfigured: check.envReadiness.youtubeOAuthConfigured,
        dispatchNote,
      });
    } finally {
      releaseExclusiveLock({
        kind: 'pipeline_stage',
        scope: 'stage3_publish',
        tenantId: check.tenantId,
        channelId: check.channelId,
      });
    }
  });

  // STAGE 4: Staging Area Dashboard (ZERO auto-publish — single-click human auth required)
  app.get('/api/pipeline/stage4-staging', (req: Request, res: Response) => {
    const channelId = String(req.query.channelId || 'itcafeteria');
    const check = verifyTenantPreFlight(req, channelId, 'stage4_list');
    if (!check.ok) return res.status(check.statusCode).json({ ok: false, error: check.error });

    const stagingFile = path.join(tenantDir(check.tenantId, check.channelId), 'stage4-staging.json');
    const items = readJson<StagedPublishItem[]>(stagingFile, []);
    const hasOAuthCookie = String(req.headers.cookie || '').includes('itc_live_yt=');
    res.json({
      ok: true,
      stage: 4,
      items,
      envReadiness: {
        ...check.envReadiness,
        hasOAuthCookie,
      },
      activeGoLiveLock: getActiveGoLiveLock(check.tenantId, check.channelId),
    });
  });

  app.post('/api/pipeline/stage4-staging', (req: Request, res: Response) => {
    const channelId = String(req.body?.channelId || 'itcafeteria');
    const check = verifyTenantPreFlight(req, channelId, 'stage4_enqueue');
    if (!check.ok) return res.status(check.statusCode).json({ ok: false, error: check.error });

    const title = String(req.body?.title || '').trim();
    if (!title) return res.status(400).json({ ok: false, error: 'Title required to stage item.' });

    const now = new Date().toISOString();
    const item: StagedPublishItem = {
      id: `stg-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      tenantId: check.tenantId,
      channelId: check.channelId,
      ownerUsername: check.user.username,
      title: title.slice(0, 100),
      description: String(req.body?.description || `${title}\n\nStaged for human verification before YouTube push.`).slice(0, 4000),
      tags: Array.isArray(req.body?.tags) ? req.body.tags.slice(0, 15).map((t: any) => String(t)) : ['ITCafeteria', 'Shorts'],
      aspectRatio: req.body?.aspectRatio === '16:9' ? '16:9' : '9:16',
      videoProvider:
        req.body?.videoProvider === 'creatomate' || req.body?.videoProvider === 'shotstack'
          ? req.body.videoProvider
          : 'directive_only',
      renderStatus:
        req.body?.renderStatus === 'queued_external' ? 'queued_external' : 'directive_ready_needs_api_key',
      renderJobId: req.body?.renderJobId ? String(req.body.renderJobId) : undefined,
      status: 'staged_pending_human_auth',
      createdAt: now,
      updatedAt: now,
    };

    const stagingFile = path.join(tenantDir(check.tenantId, check.channelId), 'stage4-staging.json');
    const items = readJson<StagedPublishItem[]>(stagingFile, []);
    writeJsonAtomic(stagingFile, [item, ...items].slice(0, 100));

    recordSelfHealingAudit({
      tenantId: check.tenantId,
      channelId: check.channelId,
      stage: 'stage4_enqueue',
      ok: true,
      summary: `Staged "${item.title}" awaiting single-click human authorization (auto-publish blocked).`,
    });

    res.status(201).json({ ok: true, item });
  });

  app.post('/api/pipeline/stage4-staging/:id/authorize', (req: Request, res: Response) => {
    const channelId = String(req.body?.channelId || 'itcafeteria');
    const check = verifyTenantPreFlight(req, channelId, 'stage4_authorize');
    if (!check.ok) return res.status(check.statusCode).json({ ok: false, error: check.error });

    if (req.body?.confirmedByHuman !== true) {
      recordSelfHealingAudit({
        tenantId: check.tenantId,
        channelId: check.channelId,
        stage: 'stage4_authorize',
        ok: false,
        summary: 'Blocked Stage 4 authorization missing explicit confirmedByHuman flag.',
        errorMessage: 'STAGING_UNAPPROVED',
      });
      return res.status(400).json({ ok: false, error: 'Single-click human confirmation (confirmedByHuman: true) required before publishing queue push.' });
    }

    const stagingFile = path.join(tenantDir(check.tenantId, check.channelId), 'stage4-staging.json');
    const items = readJson<StagedPublishItem[]>(stagingFile, []);
    const item = items.find((i) => i.id === req.params.id);
    if (!item) return res.status(404).json({ ok: false, error: 'Staged item not found in this tenant/channel scope.' });

    item.status = 'authorized_for_youtube_queue';
    item.authorizedAt = new Date().toISOString();
    item.authorizedBy = check.user.username;
    item.updatedAt = item.authorizedAt;
    writeJsonAtomic(stagingFile, items);

    recordSelfHealingAudit({
      tenantId: check.tenantId,
      channelId: check.channelId,
      stage: 'stage4_authorize',
      ok: true,
      summary: `Human (${check.user.username}) authorized "${item.title}" for YouTube Data API queue.`,
    });

    res.json({
      ok: true,
      item,
      youtubeOAuthConfigured: check.envReadiness.youtubeOAuthConfigured,
      message: 'Authorized by human. Ready for YouTube Data API push (no silent auto-upload).',
    });
  });

  app.post('/api/pipeline/stage4-staging/:id/reject', (req: Request, res: Response) => {
    const channelId = String(req.body?.channelId || 'itcafeteria');
    const check = verifyTenantPreFlight(req, channelId, 'stage4_reject');
    if (!check.ok) return res.status(check.statusCode).json({ ok: false, error: check.error });

    const stagingFile = path.join(tenantDir(check.tenantId, check.channelId), 'stage4-staging.json');
    const items = readJson<StagedPublishItem[]>(stagingFile, []);
    const item = items.find((i) => i.id === req.params.id);
    if (!item) return res.status(404).json({ ok: false, error: 'Staged item not found.' });

    item.status = 'rejected';
    item.updatedAt = new Date().toISOString();
    writeJsonAtomic(stagingFile, items);

    res.json({ ok: true, item });
  });

  // v5.0: One-Click "Publish" Mechanism (Human-Authorized YouTube Data API Push)
  app.post('/api/pipeline/stage4-staging/:id/publish', (req: Request, res: Response) => {
    const channelId = String(req.body?.channelId || 'itcafeteria');
    const check = verifyTenantPreFlight(req, channelId, 'stage4_publish');
    if (!check.ok) return res.status(check.statusCode).json({ ok: false, error: check.error });

    if (req.body?.confirmedByHuman !== true) {
      recordSelfHealingAudit({
        tenantId: check.tenantId,
        channelId: check.channelId,
        stage: 'stage4_publish',
        ok: false,
        summary: 'Blocked one-click Publish without explicit human confirmation.',
        errorMessage: 'STAGING_UNAPPROVED',
      });
      return res.status(400).json({ ok: false, error: 'Explicit human click (confirmedByHuman: true) required to publish.' });
    }

    const stagingFile = path.join(tenantDir(check.tenantId, check.channelId), 'stage4-staging.json');
    const items = readJson<StagedPublishItem[]>(stagingFile, []);
    const item = items.find((i) => i.id === req.params.id);
    if (!item) return res.status(404).json({ ok: false, error: 'Staged item not found in this tenant/channel scope.' });

    const autoThumb = item.thumbnail || generateAutoThumbnailV345({ channelId: check.channelId, title: item.title });
    const hasOAuthCookie = String(req.headers.cookie || '').includes('itc_live_yt=');
    const hasRenderedMp4 = item.renderStatus === 'queued_external' && Boolean(item.renderJobId);

    item.status = 'authorized_for_youtube_queue';
    item.authorizedAt = new Date().toISOString();
    item.authorizedBy = check.user.username;
    item.updatedAt = item.authorizedAt;
    writeJsonAtomic(stagingFile, items);

    const readyForDirectUpload = check.envReadiness.youtubeOAuthConfigured && hasOAuthCookie && hasRenderedMp4;
    recordSelfHealingAudit({
      tenantId: check.tenantId,
      channelId: check.channelId,
      stage: 'stage4_publish',
      ok: true,
      summary: readyForDirectUpload
        ? `Human (${check.user.username}) triggered YouTube Data API publish package for "${item.title}".`
        : `Human (${check.user.username}) authorized "${item.title}" for publish; awaiting ${!hasOAuthCookie ? 'YouTube OAuth session' : 'rendered MP4 asset'}.`,
    });

    res.json({
      ok: true,
      readyForDirectUpload,
      item,
      metadataPackage: {
        title: item.title,
        description: item.description,
        tags: item.tags,
        thumbnail: {
          specVersion: autoThumb.specVersion,
          frameRatio: autoThumb.frameRatio,
          characterTag: autoThumb.characterTag,
          line1: autoThumb.line1,
          line2: autoThumb.line2,
          subBanner: autoThumb.subBanner,
        },
      },
      message: readyForDirectUpload
        ? 'Publish package dispatched to YouTube Data API upload queue.'
        : !hasOAuthCookie
        ? 'Authorized! Connect YouTube OAuth session (/youtube-publishing/connect) to complete live MP4 upload.'
        : 'Authorized! Waiting for Shotstack MP4 render completion before final YouTube upload.',
    });
  });

  // v5.0: Stock Processing (Batch backlog stories -> Scene JSON directives -> Shotstack -> Staging Area)
  app.post('/api/pipeline/stock-batch', async (req: Request, res: Response) => {
    const channelId = String(req.body?.channelId || 'itcafeteria');
    const check = verifyTenantPreFlight(req, channelId, 'stock_batch_processing');
    if (!check.ok) return res.status(check.statusCode).json({ ok: false, error: check.error });

    const limit = Math.min(Math.max(Number(req.body?.limit) || 3, 1), 10);
    const categoryId = Number(req.body?.categoryId) || 4;
    const provider: 'shotstack' | 'creatomate' =
      req.body?.provider === 'creatomate' ? 'creatomate' : 'shotstack';

    const studioState = readJson<any>(STUDIO_STATE_FILE, {});
    const library: any[] = Array.isArray(studioState?.profileLibraries?.[channelId])
      ? studioState.profileLibraries[channelId]
      : [];

    const backlogPool = Array.isArray(req.body?.topics) && req.body.topics.length > 0
      ? req.body.topics.map((t: any) => String(t || '').trim()).filter(Boolean)
      : library
          .filter((item) => item && item.title && !item.published)
          .slice(0, limit)
          .map((item) => String(item.title).trim());

    const effectiveTopics = (backlogPool.length > 0
      ? backlogPool
      : library.slice(0, limit).map((item) => String(item?.title || '').trim()).filter(Boolean)
    ).slice(0, limit);

    if (effectiveTopics.length === 0) {
      return res.status(400).json({ ok: false, error: 'No backlog stories found in queue for this channel.' });
    }

    const stagingFile = path.join(tenantDir(check.tenantId, check.channelId), 'stage4-staging.json');
    const existingStaged = readJson<StagedPublishItem[]>(stagingFile, []);
    const processed: Array<{
      id: string;
      title: string;
      scenesCount: number;
      provider: string;
      renderStatus: string;
      thumbnailTag: string;
      headline: string;
    }> = [];

    const apiKey =
      provider === 'shotstack'
        ? (process.env.SHOTSTACK_API_KEY || '').trim()
        : (process.env.CREATOMATE_API_KEY || '').trim();

    for (const rawTitle of effectiveTopics) {
      const title = rawTitle.slice(0, 100);
      const beats = getBeatsForCategory(categoryId, 6, title);
      const aspectRatio: '9:16' | '16:9' = categoryId === 9 ? '16:9' : '9:16';
      const scenes = beats.map((beat, idx) => ({
        num: idx + 1,
        durationSec: 10,
        dialogue: `${beat}: ${title} — exact verified steps follow karein.`,
        visual: `Focused 10s visual for ${title} (${beat})`,
      }));
      const shotstackPayload =
        provider === 'shotstack'
          ? buildShotstackDirective({ title, aspectRatio, scenes })
          : buildCreatomateDirective({ title, aspectRatio, scenes });
      const thumb = generateAutoThumbnailV345({ channelId: check.channelId, title });

      let renderStatus: 'queued_external' | 'directive_ready_needs_api_key' = 'directive_ready_needs_api_key';
      let renderJobId: string | undefined;
      if (apiKey) {
        try {
          const endpoint =
            provider === 'shotstack'
              ? 'https://api.shotstack.io/stage/render'
              : 'https://api.creatomate.com/v1/renders';
          const headers: Record<string, string> =
            provider === 'shotstack'
              ? { 'Content-Type': 'application/json', 'x-api-key': apiKey }
              : { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` };
          const resp = await fetch(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify(shotstackPayload),
            signal: AbortSignal.timeout(8000),
          });
          if (resp.ok) {
            const j: any = await resp.json().catch(() => ({}));
            renderJobId = String(j?.id || j?.response?.id || 'submitted');
            renderStatus = 'queued_external';
          }
        } catch {}
      }

      const now = new Date().toISOString();
      const curlCommand = provider === 'shotstack' ? buildRedactedShotstackCurl(shotstackPayload) : undefined;
      const stagedItem: StagedPublishItem = {
        id: `stk-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        tenantId: check.tenantId,
        channelId: check.channelId,
        ownerUsername: check.user.username,
        title,
        description: `${title}\n\nProcessed via Stock Batch Pipeline (${provider.toUpperCase()} directives + v3.45 Thumbnail ${thumb.characterTag}).`,
        tags: ['ITCafeteria', 'Shorts', `Cat${categoryId}`],
        aspectRatio,
        videoProvider: provider,
        renderStatus,
        renderJobId,
        status: 'staged_pending_human_auth',
        source: 'stock_batch',
        scenesCount: scenes.length,
        cadenceSpec: { targetWordsPerSec: 2.7, avgWordsPerSec: 1.5, exactSceneDurationSec: 10 },
        thumbnail: thumb,
        shotstackPayload,
        curlCommand,
        createdAt: now,
        updatedAt: now,
      };
      existingStaged.unshift(stagedItem);
      processed.push({
        id: stagedItem.id,
        title: stagedItem.title,
        scenesCount: scenes.length,
        provider,
        renderStatus,
        thumbnailTag: thumb.characterTag,
        headline: `${thumb.line1} ${thumb.line2}`.trim(),
      });
    }

    writeJsonAtomic(stagingFile, existingStaged.slice(0, 100));
    recordSelfHealingAudit({
      tenantId: check.tenantId,
      channelId: check.channelId,
      stage: 'stock_batch_processing',
      ok: true,
      summary: `Batch processed ${processed.length} backlog story/stories -> ${provider.toUpperCase()} directives + v3.45 thumbnails -> Stage 4 Staging Area.`,
    });

    res.json({
      ok: true,
      processedCount: processed.length,
      processed,
      shotstackConfigured: Boolean((process.env.SHOTSTACK_API_KEY || '').trim()),
    });
  });

  // Pillar 3: Go Live Exclusive Lock Management
  app.get('/api/golive/lock/status', (req: Request, res: Response) => {
    const channelId = String(req.query.channelId || 'itcafeteria');
    const token = extractToken(req);
    const user = resolveActiveUserFromToken(token);
    const tenantId = user ? sanitizeId(user.id, 'user') : 'global';
    const active = getActiveGoLiveLock(tenantId, channelId);
    const allLocks = Object.values(loadLocks());
    res.json({ ok: true, activeLock: active, allActiveLocksCount: allLocks.length });
  });

  app.post('/api/golive/lock/acquire', (req: Request, res: Response) => {
    const channelId = String(req.body?.channelId || 'itcafeteria');
    const check = verifyTenantPreFlight(req, channelId, 'golive_lock_acquire');
    if (!check.ok) return res.status(check.statusCode).json({ ok: false, error: check.error });

    const result = acquireExclusiveLock({
      kind: 'golive',
      tenantId: check.tenantId,
      channelId: check.channelId,
      ownerUsername: check.user.username,
      topic: String(req.body?.topic || 'Live Broadcast'),
    });

    if (!result.acquired) {
      recordSelfHealingAudit({
        tenantId: check.tenantId,
        channelId: check.channelId,
        stage: 'golive_lock',
        ok: false,
        summary: `Suppressed duplicate Go Live trigger (#${result.lock.suppressedTriggers}) on "${check.channelId}" — session ${result.lock.sessionId} is active.`,
        errorMessage: 'LOCK_CONFLICT',
      });
      return res.status(409).json({
        ok: false,
        locked: true,
        suppressed: true,
        error: 'Exclusive Go Live lock active — secondary trigger suppressed to prevent looping crash.',
        lock: result.lock,
      });
    }

    recordSelfHealingAudit({
      tenantId: check.tenantId,
      channelId: check.channelId,
      stage: 'golive_lock',
      ok: true,
      summary: `Acquired exclusive Go Live lock (${result.lock.sessionId}) for ${check.channelId}.`,
    });

    res.json({ ok: true, acquired: true, lock: result.lock });
  });

  app.post('/api/golive/lock/release', (req: Request, res: Response) => {
    const channelId = String(req.body?.channelId || 'itcafeteria');
    const check = verifyTenantPreFlight(req, channelId, 'golive_lock_release');
    if (!check.ok) return res.status(check.statusCode).json({ ok: false, error: check.error });

    const released = releaseExclusiveLock({
      kind: 'golive',
      tenantId: check.tenantId,
      channelId: check.channelId,
    });
    res.json({ ok: true, released });
  });

  // Pillar 4: Self-Healing Audit & Pattern Memory
  app.get('/api/self-healing/audit-summary', (_req: Request, res: Response) => {
    const mem = loadHealingMemory();
    res.json({
      ok: true,
      memory: mem,
      activeLocks: Object.values(loadLocks()),
      envReadiness: getEnvReadiness(),
    });
  });

  app.post('/api/self-healing/diagnose-and-heal', (req: Request, res: Response) => {
    const mem = loadHealingMemory();
    const sampleError = String(req.body?.errorMessage || '').trim();
    if (sampleError) {
      const entry = recordSelfHealingAudit({
        tenantId: 'system',
        channelId: String(req.body?.channelId || 'itcafeteria'),
        stage: 'manual_audit_probe',
        ok: false,
        summary: `Diagnosed probe: ${sampleError.slice(0, 120)}`,
        errorMessage: sampleError,
      });
      return res.json({ ok: true, diagnosed: entry, memory: loadHealingMemory() });
    }
    const stalePruned = loadLocks();
    saveLocks(stalePruned);
    res.json({
      ok: true,
      healedActions: [
        'Pruned expired exclusive Go Live & pipeline stage locks',
        `Verified ${mem.failurePatterns.length} stored failure signature(s) and ${mem.successfulPatterns.length} successful pattern(s)`,
      ],
      memory: mem,
      activeLocks: Object.values(stalePruned),
    });
  });
}
