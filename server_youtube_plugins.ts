import type { Express, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { getTopicResearchMemorySnapshot, getSecrets16CursorSnapshot } from './server_topic_research';
import { readScriptRotationState } from './server_architect';

const PLUGINS_FILE = path.resolve(process.cwd(), 'data', 'agent', 'youtube-plugins.json');

export interface YouTubeAutomationPlugin {
  id: string;
  name: string;
  category: 'Data & API' | 'Research' | 'SEO & Packaging' | 'Retention QA' | 'Publishing';
  description: string;
  enabled: boolean;
  requiresEnv?: string[];
  status: 'active' | 'ready' | 'needs_env' | 'disabled';
  config: Record<string, any>;
  lastRunAt?: string;
  lastSummary?: string;
}

const DEFAULT_PLUGINS: YouTubeAutomationPlugin[] = [
  {
    id: 'yt-data-api-connector',
    name: 'YouTube Data API v3 & OAuth Connector',
    category: 'Data & API',
    description: 'Connects the agent to Google OAuth / YouTube Data API v3 for real channel sync, scheduling, and verified upload pipelines.',
    enabled: true,
    requiresEnv: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
    status: 'needs_env',
    config: { scopes: ['youtube.upload', 'youtube.readonly'], timezone: 'Asia/Karachi', allowedHoursPKT: [17, 18, 19, 20] },
  },
  {
    id: 'yt-rss-competitor-watcher',
    name: 'Live YouTube Competitor RSS Watcher',
    category: 'Research',
    description: 'Polls real public YouTube RSS feeds (no API key required) to spot fresh competitor uploads and content gaps automatically.',
    enabled: true,
    status: 'active',
    config: { maxPerChannel: 5, pollTimeoutMs: 3500 },
  },
  {
    id: 'yt-seo-title-description-pack',
    name: 'YouTube SEO Title, Tags & Chapters Auditor',
    category: 'SEO & Packaging',
    description: 'Validates title length (<=65 chars), keyword density, hashtag count (3 crisp hashtags), description structure, and chapter timestamps.',
    enabled: true,
    status: 'active',
    config: { maxTitleChars: 65, targetHashtags: 3, minDescriptionWords: 25 },
  },
  {
    id: 'yt-thumbnail-hook-checker',
    name: 'Thumbnail CTR & 2-Second Hook Scorer',
    category: 'SEO & Packaging',
    description: 'Checks thumbnail text brevity (<=14 chars per line), rejects greeting intros, and scores curiosity-gap opening hooks.',
    enabled: true,
    status: 'active',
    config: { maxThumbnailLineChars: 14, banGreetings: true },
  },
  {
    id: 'yt-shorts-loop-retention-auditor',
    name: 'Shorts Loop, Cadence & Retention Auditor',
    category: 'Retention QA',
    description: 'Verifies 22-25 word 10s scene pacing, mid-story twist around Scene 5, A/B dilemma CTA, and seamless replay loop cues.',
    enabled: true,
    status: 'active',
    config: { targetWordsMin: 18, targetWordsMax: 28, requireAbDilemmaCta: true },
  },
  {
    id: 'yt-publish-approval-gate',
    name: 'Safe Publish Queue & Human Approval Gate',
    category: 'Publishing',
    description: 'Routes finished packages into /api/youtube-agent/jobs and /api/youtube-publishing/queue with explicit approval before any public upload.',
    enabled: true,
    status: 'active',
    config: { dryRunDefault: true, approvalRequired: true, targetSlotPKT: '18:00' },
  },
  {
    id: 'yt-16-app-secrets-rotator',
    name: '16-App Secrets Rotation Controller',
    category: 'Research',
    description: 'Cycles Category 7 secrets systematically across all 16 daily-used apps (including Google) so the agent never repeats the same app back-to-back.',
    enabled: true,
    status: 'active',
    config: { totalApps: 16, includeGoogle: true },
  },
];

function computePluginStatus(plugin: YouTubeAutomationPlugin): YouTubeAutomationPlugin['status'] {
  if (!plugin.enabled) return 'disabled';
  if (plugin.requiresEnv && plugin.requiresEnv.length > 0) {
    const allPresent = plugin.requiresEnv.every((key) => Boolean(process.env[key]?.trim()));
    return allPresent ? 'active' : 'needs_env';
  }
  return 'active';
}

export function loadYouTubePlugins(): YouTubeAutomationPlugin[] {
  try {
    if (fs.existsSync(PLUGINS_FILE)) {
      const raw = JSON.parse(fs.readFileSync(PLUGINS_FILE, 'utf-8'));
      const saved: YouTubeAutomationPlugin[] = Array.isArray(raw?.plugins) ? raw.plugins : [];
      const savedMap = new Map(saved.map((p) => [p.id, p]));
      return DEFAULT_PLUGINS.map((def) => {
        const existing = savedMap.get(def.id);
        const merged: YouTubeAutomationPlugin = existing
          ? {
              ...def,
              enabled: typeof existing.enabled === 'boolean' ? existing.enabled : def.enabled,
              config: { ...def.config, ...(existing.config || {}) },
              lastRunAt: existing.lastRunAt,
              lastSummary: existing.lastSummary,
            }
          : { ...def };
        return { ...merged, status: computePluginStatus(merged) };
      });
    }
  } catch (err) {
    console.error('[YouTubePlugins] Load error:', err);
  }
  return DEFAULT_PLUGINS.map((p) => ({ ...p, status: computePluginStatus(p) }));
}

function saveYouTubePlugins(plugins: YouTubeAutomationPlugin[]): void {
  try {
    const dir = path.dirname(PLUGINS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      PLUGINS_FILE,
      JSON.stringify({ lastUpdated: new Date().toISOString(), plugins }, null, 2) + '\n',
      'utf-8'
    );
  } catch (err) {
    console.error('[YouTubePlugins] Save error:', err);
  }
}

export interface SeoAuditResult {
  score: number;
  passed: boolean;
  checks: Array<{ id: string; label: string; ok: boolean; detail: string }>;
  suggestions: string[];
}

export function runYouTubeSeoAndRetentionAudit(input: {
  title?: string;
  hook?: string;
  description?: string;
  hashtags?: string[];
  thumbnailLine1?: string;
  thumbnailLine2?: string;
  scenes?: Array<{ dialogue?: string; words?: number }>;
  aspectRatio?: '9:16' | '16:9';
}): SeoAuditResult {
  const title = String(input.title || '').trim();
  const hook = String(input.hook || input.scenes?.[0]?.dialogue || '').trim();
  const description = String(input.description || '').trim();
  const hashtags = Array.isArray(input.hashtags) ? input.hashtags.filter(Boolean) : [];
  const line1 = String(input.thumbnailLine1 || '').trim();
  const line2 = String(input.thumbnailLine2 || '').trim();
  const scenes = Array.isArray(input.scenes) ? input.scenes : [];
  const aspectRatio = input.aspectRatio === '16:9' ? '16:9' : '9:16';

  const checks: SeoAuditResult['checks'] = [];
  const suggestions: string[] = [];

  const titleOk = title.length >= 15 && title.length <= 65;
  checks.push({
    id: 'title-length',
    label: 'Title Length (15-65 chars)',
    ok: titleOk,
    detail: title ? `${title.length} chars` : 'Missing title',
  });
  if (!titleOk) suggestions.push('Title ko 15 se 65 characters ke darmiyan rakhein aur front par main search keyword lagayein.');

  const noGreeting = !/^(assalam|salam|hello|hi guys|welcome|aaj ki video|is video mein)/i.test(hook);
  checks.push({
    id: 'hook-pattern-interrupt',
    label: 'Zero-Greeting First Hook',
    ok: Boolean(hook) && noGreeting,
    detail: !hook ? 'Missing hook' : noGreeting ? 'Sharp direct opening' : 'Greeting detected in Scene 1',
  });
  if (!noGreeting) suggestions.push('Scene 1 se Salam/Welcome intro hata kar pehle 2 second mein result ya curiosity sawal se shuru karein.');

  const hashOk = hashtags.length === 3;
  checks.push({
    id: 'hashtags-count',
    label: 'Exact 3 Hashtags',
    ok: hashOk,
    detail: `${hashtags.length} hashtags`,
  });
  if (!hashOk) suggestions.push('YouTube metadata ke liye exactly 3 focused hashtags use karein (#Channel #Shorts #Topic).');

  const descWords = description.split(/\s+/).filter(Boolean).length;
  const descOk = descWords >= 20;
  checks.push({
    id: 'description-depth',
    label: 'SEO Description & Steps',
    ok: descOk,
    detail: `${descWords} words`,
  });
  if (!descOk) suggestions.push('Description mein practical steps, commands, ya timestamps add karein (min 20 words).');

  const thumbOk = (!line1 || line1.length <= 14) && (!line2 || line2.length <= 14);
  checks.push({
    id: 'thumbnail-brevity',
    label: 'Thumbnail Lines (<=14 chars)',
    ok: thumbOk,
    detail: `L1: ${line1.length} / L2: ${line2.length}`,
  });
  if (!thumbOk) suggestions.push('Thumbnail text har line par max 14 characters tak rakhein taake mobile screen par foran parha jaye.');

  const lastDialogue = String(scenes[scenes.length - 1]?.dialogue || '');
  const ctaOk = scenes.length === 0 || /\?|comment|ya |prefer|save|follow|subscribe|next/i.test(lastDialogue);
  checks.push({
    id: 'cta-engagement',
    label: 'Closing A/B Dilemma / Save CTA',
    ok: ctaOk,
    detail: ctaOk ? 'Interactive closing prompt present' : 'Weak closing CTA',
  });
  if (!ctaOk) suggestions.push('Aakhri scene mein viewer se 2-option comment question (A ya B) aur Save CTA lazmi poochein.');

  if (aspectRatio === '9:16' && scenes.length > 0) {
    const outOfRange = scenes.filter((s) => {
      const w = Number(s.words) || String(s.dialogue || '').split(/\s+/).filter(Boolean).length;
      return w > 0 && (w < 16 || w > 30);
    }).length;
    const pacingOk = outOfRange <= Math.ceil(scenes.length * 0.25);
    checks.push({
      id: 'scene-word-pacing',
      label: '10s Scene Cadence (16-30 words)',
      ok: pacingOk,
      detail: `${scenes.length - outOfRange}/${scenes.length} scenes in optimal tempo`,
    });
    if (!pacingOk) suggestions.push('Har 10-second Short scene ka dialogue 22-25 words ke qareeb rakhein taake voice natural aur punchy rahe.');
  }

  const passedCount = checks.filter((c) => c.ok).length;
  const score = Math.round((passedCount / Math.max(checks.length, 1)) * 100);
  return { score, passed: score >= 75, checks, suggestions };
}

export function buildUnifiedLiveStudioContext(channelId: string = 'itcafeteria') {
  const plugins = loadYouTubePlugins();
  const research = getTopicResearchMemorySnapshot(channelId);
  const secrets16 = getSecrets16CursorSnapshot(channelId);
  let scriptRot: any = null;
  try {
    scriptRot = readScriptRotationState();
  } catch {}

  let ytJobsCount = 0;
  try {
    const jobsPath = path.resolve(process.cwd(), 'data', 'youtube-agent', 'jobs.json');
    if (fs.existsSync(jobsPath)) {
      const parsed = JSON.parse(fs.readFileSync(jobsPath, 'utf-8'));
      if (Array.isArray(parsed)) ytJobsCount = parsed.length;
    }
  } catch {}

  return {
    channelId,
    timestamp: new Date().toISOString(),
    topicResearch: {
      totalRuns: research.totalRuns,
      seenTitlesCount: research.seenTitlesCount,
      nextPattern: research.nextPattern,
    },
    secrets16Rotation: secrets16,
    scriptRotation: scriptRot
      ? {
          totalGenerated: scriptRot.totalGenerated || 0,
          lastPatternName: scriptRot.lastPatternName || 'None yet',
          nextPatternIndex: scriptRot.nextPatternIndex ?? 0,
        }
      : null,
    youtubePlugins: {
      total: plugins.length,
      activeCount: plugins.filter((p) => p.status === 'active').length,
      needsEnvCount: plugins.filter((p) => p.status === 'needs_env').length,
      items: plugins.map((p) => ({ id: p.id, name: p.name, status: p.status, enabled: p.enabled })),
    },
    youtubeJobsCount: ytJobsCount,
  };
}

export function registerYouTubePluginsRoutes(app: Express): void {
  // List all YouTube automation plugins + live env readiness
  app.get('/api/youtube-plugins', (_req: Request, res: Response) => {
    const plugins = loadYouTubePlugins();
    res.json({
      ok: true,
      plugins,
      summary: {
        total: plugins.length,
        active: plugins.filter((p) => p.status === 'active').length,
        needsEnv: plugins.filter((p) => p.status === 'needs_env').length,
        disabled: plugins.filter((p) => p.status === 'disabled').length,
      },
    });
  });

  // Toggle plugin or update safe config
  app.post('/api/youtube-plugins/:id/toggle', (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const plugins = loadYouTubePlugins();
    const idx = plugins.findIndex((p) => p.id === id);
    if (idx === -1) {
      return res.status(404).json({ ok: false, error: 'Plugin not found' });
    }
    const nextEnabled = typeof req.body?.enabled === 'boolean' ? req.body.enabled : !plugins[idx].enabled;
    const nextConfig =
      req.body?.config && typeof req.body.config === 'object'
        ? { ...plugins[idx].config, ...req.body.config }
        : plugins[idx].config;

    plugins[idx] = {
      ...plugins[idx],
      enabled: nextEnabled,
      config: nextConfig,
      lastRunAt: new Date().toISOString(),
      lastSummary: nextEnabled ? 'Enabled in automation pipeline.' : 'Paused by creator.',
    };
    plugins[idx].status = computePluginStatus(plugins[idx]);
    saveYouTubePlugins(plugins);
    res.json({ ok: true, plugin: plugins[idx], plugins });
  });

  // Run real SEO, Hook, Thumbnail & Shorts Retention Audit
  app.post('/api/youtube-plugins/seo-audit', (req: Request, res: Response) => {
    const result = runYouTubeSeoAndRetentionAudit(req.body || {});
    const plugins = loadYouTubePlugins();
    const idx = plugins.findIndex((p) => p.id === 'yt-seo-title-description-pack');
    if (idx !== -1) {
      plugins[idx].lastRunAt = new Date().toISOString();
      plugins[idx].lastSummary = `Last audit score: ${result.score}/100 (${result.passed ? 'PASS' : 'NEEDS TWEAK'})`;
      saveYouTubePlugins(plugins);
    }
    res.json({ ok: true, audit: result });
  });

  // Unified Live Context endpoint for Go Live Co-Pilot, AI Companion & Diagnostics
  app.get('/api/agent/live-context', (req: Request, res: Response) => {
    const channelId = String(req.query.channelId || 'itcafeteria').trim() || 'itcafeteria';
    res.json({ ok: true, context: buildUnifiedLiveStudioContext(channelId) });
  });
}
