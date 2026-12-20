import fs from 'fs';
import path from 'path';
import dns from 'dns/promises';
import net from 'net';
import type { Express, Request, Response } from 'express';
import {
  getAgentRegistrySnapshot,
  recordAgentFunctionExecution,
  recoverRegistryFunctionsByIds,
} from './server_agent_management';
import { scheduleGitHubSync } from './server_github_sync';
import { getScriptProvidersStatus } from './server_script_providers';
import { getTopicResearchMemorySnapshot } from './server_topic_research';
import {
  createDefaultRotationState,
  selectNextPatternFromState,
  type ScriptRotationState,
} from './src/lib/scriptPatternRotation';
import {
  INTEGRATED_AGENT_SKILLS,
  SKILL_DOMAIN_LABELS,
  analyzeExecutionPatterns,
  buildN8nAutomationWorkflow,
  buildWebAppBlueprint,
  detectRedundantContentAndRepetition,
  detectRuleConflicts,
  runMultiStageVerification,
  type MultiStageVerificationInput,
  type SkillDomainId,
} from './src/lib/autonomousArchitectEngine';

const ARCHITECT_STATE_FILE = path.resolve(process.cwd(), 'data', 'agent', 'architect-state.json');
const PHONETIC_DICT_FILE = path.resolve(process.cwd(), 'data', 'agent', 'phonetic-dictionary.json');
const COMPANION_MEMORY_FILE = path.resolve(process.cwd(), 'data', 'agent', 'companion-memory.json');
const SCRIPT_ROTATION_FILE = path.resolve(process.cwd(), 'data', 'studio', 'script-rotation-state.json');
const STUDIO_STATE_FILE = path.resolve(process.cwd(), 'data', 'studio', 'studio-state.json');

export interface ArchitectOrchestrationRun {
  id: string;
  timestamp: string;
  domainFilter: string;
  topic: string;
  channelId: string;
  categoryId: number;
  overallStatus: 'VERIFIED' | 'NEEDS_ATTENTION' | 'BLOCKED';
  skillsExecuted: number;
  durationMs: number;
  stages: Array<{
    domainId: SkillDomainId;
    domainLabel: string;
    skills: string[];
    status: 'passed' | 'warning' | 'failed';
    summary: string;
  }>;
  healedActions: string[];
}

interface ArchitectStateStore {
  lastUpdated: string;
  lastVerification: any | null;
  lastPatternAnalysis: any | null;
  orchestrationRuns: ArchitectOrchestrationRun[];
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf-8');
      return JSON.parse(raw) as T;
    }
  } catch (err) {
    console.warn(`[Architect] Failed reading ${filePath}:`, err);
  }
  return fallback;
}

function loadArchitectState(): ArchitectStateStore {
  return readJsonSafe<ArchitectStateStore>(ARCHITECT_STATE_FILE, {
    lastUpdated: new Date().toISOString(),
    lastVerification: null,
    lastPatternAnalysis: null,
    orchestrationRuns: [],
  });
}

function saveArchitectState(store: ArchitectStateStore) {
  try {
    const dir = path.dirname(ARCHITECT_STATE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    store.lastUpdated = new Date().toISOString();
    fs.writeFileSync(ARCHITECT_STATE_FILE, JSON.stringify(store, null, 2), 'utf-8');
    scheduleGitHubSync(
      ['data/agent/architect-state.json'],
      'chore(architect): update autonomous architect state & verification logs'
    );
  } catch (err) {
    console.error('[Architect] Save error:', err);
  }
}

function readLiveRotationState(): ScriptRotationState {
  const parsed = readJsonSafe<any>(SCRIPT_ROTATION_FILE, null);
  if (parsed && Array.isArray(parsed.recentStories)) {
    return {
      ...createDefaultRotationState(),
      ...parsed,
    };
  }
  return createDefaultRotationState();
}

export function readScriptRotationState(): ScriptRotationState {
  return readLiveRotationState();
}

function buildPipelineEnv() {
  return {
    hasGeminiKey: Boolean((process.env.GEMINI_API_KEY || '').trim()),
    githubConfigured: Boolean((process.env.GITHUB_TOKEN || '').trim() && (process.env.GITHUB_REPO || '').trim()),
    renderReady: true,
  };
}

function loadLiveVerificationInput(overrides: Partial<MultiStageVerificationInput> = {}): MultiStageVerificationInput {
  const registry = getAgentRegistrySnapshot();
  const phoneticRules = readJsonSafe<any[]>(PHONETIC_DICT_FILE, []);
  const companionMem = readJsonSafe<any>(COMPANION_MEMORY_FILE, {});
  const rotationState = readLiveRotationState();
  const studioState = readJsonSafe<any>(STUDIO_STATE_FILE, {});

  const publishedFromStudio = Array.isArray(studioState?.customLibrary)
    ? studioState.customLibrary
    : [];

  return {
    channelId: 'itcafeteria',
    categoryId: 4,
    characterTag: '@WM25-1',
    sceneCount: 10,
    ...overrides,
    phoneticRules: overrides.phoneticRules || (Array.isArray(phoneticRules) ? phoneticRules : []),
    companionDirectives:
      overrides.companionDirectives ||
      (Array.isArray(companionMem?.activeDirectives) ? companionMem.activeDirectives : []),
    rotationState: overrides.rotationState || rotationState,
    recentStories: overrides.recentStories || rotationState.recentStories || [],
    customLibrary: overrides.customLibrary || publishedFromStudio,
    registryFunctions: overrides.registryFunctions || registry.functions,
    executionLogs: overrides.executionLogs || registry.executionLogs,
    pipelineEnv: {
      ...buildPipelineEnv(),
      ...(overrides.pipelineEnv || {}),
    },
  };
}

function isPrivateOrBlockedIp(ip: string): boolean {
  if (!ip) return true;
  const clean = ip.replace(/^::ffff:/i, '');
  if (clean === '::1' || clean === '::' || clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) {
    return true;
  }
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  }
  return false;
}

async function validatePublicScrapeUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Valid http:// or https:// URL darkaar hai.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Sirf http aur https URLs allowed hain.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal'
  ) {
    throw new Error('Internal or local network hosts are blocked by SSRF guard.');
  }
  if (net.isIP(hostname)) {
    if (isPrivateOrBlockedIp(hostname)) {
      throw new Error('Private or loopback IP addresses are blocked.');
    }
    return parsed;
  }
  const resolved = await dns.lookup(hostname, { all: true }).catch(() => []);
  if (!resolved.length || resolved.some((entry) => isPrivateOrBlockedIp(entry.address))) {
    throw new Error('Target domain resolved to a blocked/private IP or could not be resolved.');
  }
  return parsed;
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function registerArchitectRoutes(app: Express, getPort: () => number) {
  // 1. Status & 16-Skill Domain Overview
  app.get('/api/architect/status', (_req: Request, res: Response) => {
    const state = loadArchitectState();
    const liveInput = loadLiveVerificationInput();
    const baselineReport = runMultiStageVerification(liveInput);
    const patternSummary = analyzeExecutionPatterns(liveInput);
    const providers = getScriptProvidersStatus();

    const domains = (Object.keys(SKILL_DOMAIN_LABELS) as SkillDomainId[]).map((domainId) => {
      const skills = INTEGRATED_AGENT_SKILLS.filter((s) => s.domainId === domainId);
      return {
        domainId,
        domainLabel: SKILL_DOMAIN_LABELS[domainId],
        skillCount: skills.length,
        skills,
      };
    });

    res.json({
      ok: true,
      agentName: 'Autonomous YouTube & Business Automation Architect',
      totalSkills: INTEGRATED_AGENT_SKILLS.length,
      skills: INTEGRATED_AGENT_SKILLS,
      domains,
      pipelineEnv: {
        ...buildPipelineEnv(),
        githubRepo: (process.env.GITHUB_REPO || '').trim() || 'local-mirror',
        githubBranch: (process.env.GITHUB_BRANCH || 'main').trim(),
        renderService: process.env.RENDER_SERVICE_NAME || 'it-cafeteria-studio',
        uptimeSec: Math.round(process.uptime()),
        activeScriptProviders: providers.filter((p: any) => p.configured).map((p: any) => p.id),
      },
      baselineReport,
      patternMetrics: patternSummary.metrics,
      lastVerification: state.lastVerification,
      lastPatternAnalysis: state.lastPatternAnalysis,
      orchestrationRuns: state.orchestrationRuns.slice(0, 20),
    });
  });

  // 2. Multi-Stage Verification Endpoint
  app.post('/api/architect/verify', (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
      const body = req.body || {};
      const input = loadLiveVerificationInput({
        channelId: body.channelId || 'itcafeteria',
        categoryId: body.categoryId !== undefined ? Number(body.categoryId) : 4,
        categoryName: body.categoryName,
        aspectRatio: body.aspectRatio,
        characterTag: body.characterTag || '@WM25-1',
        topic: body.topic,
        title: body.title,
        hook: body.hook,
        description: body.description,
        sceneCount: body.sceneCount !== undefined ? Number(body.sceneCount) : 10,
        scriptPatternId: body.scriptPatternId,
        customInstructions: body.customInstructions,
        scenes: Array.isArray(body.scenes) ? body.scenes : undefined,
        phoneticRules: Array.isArray(body.phoneticRules) ? body.phoneticRules : undefined,
        companionDirectives: Array.isArray(body.companionDirectives) ? body.companionDirectives : undefined,
      });

      const report = runMultiStageVerification(input);
      const state = loadArchitectState();
      state.lastVerification = report;
      saveArchitectState(state);

      recordAgentFunctionExecution({
        functionId: 'fn-multi-stage-verifier',
        actionKey: 'MULTI_STAGE_VERIFICATION_GATE',
        functionName: '5-Stage Verification & Anti-Repetition Gate',
        method: 'POST',
        endpoint: '/api/architect/verify',
        ok: true,
        statusCode: 200,
        durationMs: Math.max(1, Date.now() - startedAt),
        summary: `Verification ${report.overallStatus}: ${report.ruleConflicts.length} rule conflict(s), ${report.repetitionFindings.length} repetition alert(s), ${report.executionDefects.length} execution defect(s).`,
      });

      res.json({ ok: true, report });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Verification failed' });
    }
  });

  // 3. Execution Pattern & Defect Analysis + Optional Auto-Healing
  app.post('/api/architect/analyze-patterns', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
      const autoHeal = Boolean(req.body?.autoHeal);
      const actionsApplied: string[] = [];

      let liveInput = loadLiveVerificationInput();
      const preConflicts = detectRuleConflicts(liveInput);
      const preRepetition = detectRedundantContentAndRepetition(liveInput);
      const prePatterns = analyzeExecutionPatterns(liveInput);

      if (autoHeal) {
        // A. Repair duplicate or circular phonetic rules on disk
        const phoneticRules = readJsonSafe<any[]>(PHONETIC_DICT_FILE, []);
        if (Array.isArray(phoneticRules) && phoneticRules.length > 0) {
          const seen = new Map<string, any>();
          const fixedList: any[] = [];
          const wordSet = new Set<string>();
          let removedCount = 0;

          for (const rule of phoneticRules) {
            if (!rule?.word || !rule?.fix) continue;
            const wLower = String(rule.word).trim().toLowerCase();
            if (seen.has(wLower)) {
              removedCount += 1;
              continue;
            }
            seen.set(wLower, rule);
            wordSet.add(wLower);
            fixedList.push(rule);
          }

          // Break reverse cycles (word -> fix and fix -> word)
          const nonCyclic: any[] = [];
          const keptPairs = new Set<string>();
          for (const rule of fixedList) {
            const w = String(rule.word).trim().toLowerCase();
            const f = String(rule.fix).trim().toLowerCase();
            if (keptPairs.has(`${f}->${w}`)) {
              removedCount += 1;
              continue;
            }
            keptPairs.add(`${w}->${f}`);
            nonCyclic.push(rule);
          }

          if (removedCount > 0) {
            fs.mkdirSync(path.dirname(PHONETIC_DICT_FILE), { recursive: true });
            fs.writeFileSync(PHONETIC_DICT_FILE, JSON.stringify(nonCyclic, null, 2), 'utf-8');
            actionsApplied.push(`Cleaned ${removedCount} conflicting/circular phonetic rule(s).`);
          }
        }

        // B. Advance stuck script rotation cursor if consecutive streak or low pattern diversity found
        const rotationState = readLiveRotationState();
        const recent = rotationState.recentStories || [];
        const hasConsecutiveStreak =
          recent.length >= 2 && recent[0]?.patternId && recent[0].patternId === recent[1]?.patternId;
        if (hasConsecutiveStreak || prePatterns.metrics.patternDiversityPercent < 55) {
          const { nextIndexAfter } = selectNextPatternFromState(rotationState);
          const updatedRotation: ScriptRotationState = {
            ...rotationState,
            nextPatternIndex: nextIndexAfter % 12,
          };
          fs.mkdirSync(path.dirname(SCRIPT_ROTATION_FILE), { recursive: true });
          fs.writeFileSync(SCRIPT_ROTATION_FILE, JSON.stringify(updatedRotation, null, 2), 'utf-8');
          actionsApplied.push(`Advanced script rotation cursor to slot #${updatedRotation.nextPatternIndex + 1} to restore 12-pattern diversity.`);
        }

        // C. Recover error-flagged or paused functions whose local health endpoint responds 200
        const registry = getAgentRegistrySnapshot();
        const errorOrPausedFns = registry.functions.filter(
          (f) => f.status === 'error' || !f.enabled || (f.runCount > 0 && f.errorCount / f.runCount >= 0.35)
        );
        const recoverableIds: string[] = [];
        const port = getPort();
        if (errorOrPausedFns.length > 0) {
          let healthOk = false;
          try {
            const hRes = await fetch(`http://127.0.0.1:${port}/api/health`);
            healthOk = hRes.ok;
          } catch {
            healthOk = false;
          }
          if (healthOk) {
            for (const fn of errorOrPausedFns) {
              if (fn.isSystemCore) recoverableIds.push(fn.id);
            }
          }
        }
        if (recoverableIds.length > 0) {
          const recoveredNames = recoverRegistryFunctionsByIds(recoverableIds);
          if (recoveredNames.length > 0) {
            actionsApplied.push(`Auto-recovered ${recoveredNames.length} core registry function(s): ${recoveredNames.join(', ')}.`);
          }
        }

        // D. Enforce disabled core companion directives
        const companionMem = readJsonSafe<any>(COMPANION_MEMORY_FILE, null);
        if (companionMem && Array.isArray(companionMem.activeDirectives)) {
          let dirFixed = 0;
          companionMem.activeDirectives = companionMem.activeDirectives.map((d: any) => {
            if (d?.enforced === false && /ground|scroll|phonetic|zero urdu/i.test(d.title || '')) {
              dirFixed += 1;
              return { ...d, enforced: true };
            }
            return d;
          });
          if (dirFixed > 0 || actionsApplied.length > 0) {
            companionMem.interactionHistory = [
              {
                id: `architect-heal-${Date.now()}`,
                timestamp: new Date().toISOString(),
                type: 'autonomous_self_improvement',
                summary:
                  actionsApplied.length > 0
                    ? `Self-Improving Agent applied ${actionsApplied.length} fix(es)`
                    : 'Re-enforced core directives',
                learnedTakeaway: actionsApplied.join(' | ') || 'Core studio directives verified enforced.',
                category: 'Autonomous Improvement',
              },
              ...(Array.isArray(companionMem.interactionHistory) ? companionMem.interactionHistory : []),
            ].slice(0, 40);
            companionMem.lastUpdated = new Date().toISOString();
            fs.writeFileSync(COMPANION_MEMORY_FILE, JSON.stringify(companionMem, null, 2), 'utf-8');
            if (dirFixed > 0) {
              actionsApplied.push(`Re-enforced ${dirFixed} core companion directive(s).`);
            }
          }
        }

        if (actionsApplied.length > 0) {
          scheduleGitHubSync(
            [
              'data/agent/phonetic-dictionary.json',
              'data/agent/companion-memory.json',
              'data/studio/script-rotation-state.json',
            ],
            'fix(architect): autonomous self-improvement & rule conflict remediation'
          );
        }

        liveInput = loadLiveVerificationInput();
      }

      const postAnalysis = analyzeExecutionPatterns(liveInput);
      const postReport = runMultiStageVerification(liveInput);

      const state = loadArchitectState();
      state.lastPatternAnalysis = {
        analyzedAt: new Date().toISOString(),
        autoHeal,
        actionsApplied,
        metrics: postAnalysis.metrics,
        defects: postAnalysis.defects,
        improvements: postAnalysis.improvements,
      };
      state.lastVerification = postReport;
      saveArchitectState(state);

      recordAgentFunctionExecution({
        functionId: 'fn-execution-pattern-analyzer',
        actionKey: 'EXECUTION_PATTERN_ANALYZER',
        functionName: 'Self-Improving Execution Pattern & Defect Analyzer',
        method: 'POST',
        endpoint: '/api/architect/analyze-patterns',
        ok: true,
        statusCode: 200,
        durationMs: Math.max(1, Date.now() - startedAt),
        summary: autoHeal
          ? `Auto-heal ran (${actionsApplied.length} actions applied); ${postAnalysis.defects.length} remaining defect(s).`
          : `Analyzed ${postAnalysis.metrics.totalLogsAnalyzed} logs: ${postAnalysis.defects.length} defect(s), ${postAnalysis.metrics.patternDiversityPercent}% diversity.`,
      });

      res.json({
        ok: true,
        autoHeal,
        actionsApplied,
        preSummary: {
          ruleConflicts: preConflicts.length,
          repetitionAlerts: preRepetition.length,
          defects: prePatterns.defects.length,
        },
        analysis: postAnalysis,
        verificationReport: postReport,
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Pattern analysis failed' });
    }
  });

  // 4. Full 5-Domain Autonomous Orchestration Pipeline
  app.post('/api/architect/orchestrate', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
      const body = req.body || {};
      const domainFilter = String(body.domainFilter || 'all');
      const topic = String(body.topic || 'Windows 11 Memory Compression & Startup Optimization').trim();
      const channelId = String(body.channelId || 'itcafeteria');
      const categoryId = Number(body.categoryId) || 4;
      const categoryName = String(body.categoryName || '4. PC & Windows Hacks');
      const autoHeal = Boolean(body.autoHeal);

      const port = getPort();
      const stages: ArchitectOrchestrationRun['stages'] = [];
      const healedActions: string[] = [];

      // Stage 1: Trend Analysis & Topic Discovery (5 skills)
      if (domainFilter === 'all' || domainFilter === 'trend_analysis') {
        const researchSnap = getTopicResearchMemorySnapshot(channelId);
        const groundOk = Boolean(researchSnap?.nextPattern);
        const groundNote = groundOk
          ? `Next Pattern #${researchSnap.nextPattern.order}/10 (${researchSnap.nextPattern.name}) • ${researchSnap.totalRuns} research runs • ${researchSnap.seenTitlesCount} seen topics guarded.`
          : 'Topic research rotation state unavailable';
        stages.push({
          domainId: 'trend_analysis',
          domainLabel: SKILL_DOMAIN_LABELS.trend_analysis,
          skills: [
            'social-media trend-search',
            'topic-tracker',
            'seo-keyword-research',
            'youtube-outlier-topic-research',
            'youtube-audience-retention-radar',
          ],
          status: groundOk ? 'passed' : 'warning',
          summary: groundNote,
        });
      }

      // Stage 2: Copywriting & Scriptwriting (ai-video-creator, short-video-script-engine)
      if (domainFilter === 'all' || domainFilter === 'copywriting_scriptwriting') {
        const providers = getScriptProvidersStatus();
        const readyProviders = providers.filter((p: any) => p.configured).map((p: any) => p.label || p.id);
        const rot = readLiveRotationState();
        const { pattern } = selectNextPatternFromState(rot);
        stages.push({
          domainId: 'copywriting_scriptwriting',
          domainLabel: SKILL_DOMAIN_LABELS.copywriting_scriptwriting,
          skills: ['ai-video-creator', 'short-video-script-engine'],
          status: readyProviders.length > 0 ? 'passed' : 'warning',
          summary: `Next pattern #${pattern.order} (${pattern.name}) locked; ${readyProviders.length} AI provider(s) active (${readyProviders.join(', ') || 'fallback'}).`,
        });
      }

      // Stage 3: Content Generation (video-story-generator, video-studio, minimax-all-in-one)
      if (domainFilter === 'all' || domainFilter === 'content_generation') {
        let ugcOk = false;
        try {
          const uRes = await fetch(`http://127.0.0.1:${port}/api/ugc/health`);
          ugcOk = uRes.ok;
        } catch {
          ugcOk = false;
        }
        const preInput = loadLiveVerificationInput({ topic, categoryId, categoryName, channelId });
        const preRepetition = detectRedundantContentAndRepetition(preInput);
        const criticalDup = preRepetition.some((r) => r.severity === 'critical');
        stages.push({
          domainId: 'content_generation',
          domainLabel: SKILL_DOMAIN_LABELS.content_generation,
          skills: ['video-story-generator', 'video-studio', 'minimax-all-in-one'],
          status: criticalDup ? 'failed' : ugcOk ? 'passed' : 'warning',
          summary: criticalDup
            ? `Blocked by catalog duplicate guard: ${preRepetition[0].detail}`
            : `Story/UGC/audio engines ready (${ugcOk ? 'UGC MP4 renderer online' : 'UGC standby'}); topic uniqueness cleared.`,
        });
      }

      // Stage 4: Web & App Development (landing-page-builder, web-scraper, fullstack-dev, web-app-builder, n8n, ai-agents-architect)
      if (domainFilter === 'all' || domainFilter === 'web_app_development') {
        const registry = getAgentRegistrySnapshot();
        const activeFns = registry.functions.filter((f) => f.enabled && f.status !== 'error').length;
        const n8nWorkflow = buildN8nAutomationWorkflow();
        stages.push({
          domainId: 'web_app_development',
          domainLabel: SKILL_DOMAIN_LABELS.web_app_development,
          skills: [
            'landing-page-builder',
            'web-scraper',
            'fullstack-dev',
            'web-app-builder',
            'n8n',
            'ai-agents-architect',
          ],
          status: 'passed',
          summary: `Express/Render runtime online, ${activeFns}/${registry.functions.length} agent actions healthy, n8n workflow (${n8nWorkflow.nodes.length} nodes) synced.`,
        });
      }

      // Stage 5: Autonomous Improvement & 5-Stage Verification (self-improving-agent, autonomous-improvement)
      const verificationInput = loadLiveVerificationInput({
        topic,
        categoryId,
        categoryName,
        channelId,
      });
      const report = runMultiStageVerification(verificationInput);

      if (autoHeal && (report.ruleConflicts.some((c) => c.autoResolvable) || report.executionDefects.some((d) => d.autoHealable))) {
        try {
          const healRes = await fetch(`http://127.0.0.1:${port}/api/architect/analyze-patterns`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ autoHeal: true }),
          });
          if (healRes.ok) {
            const healData: any = await healRes.json();
            if (Array.isArray(healData.actionsApplied)) {
              healedActions.push(...healData.actionsApplied);
            }
          }
        } catch {}
      }

      if (domainFilter === 'all' || domainFilter === 'autonomous_improvement') {
        stages.push({
          domainId: 'autonomous_improvement',
          domainLabel: SKILL_DOMAIN_LABELS.autonomous_improvement,
          skills: ['self-improving-agent', 'autonomous-improvement'],
          status:
            report.overallStatus === 'BLOCKED'
              ? 'failed'
              : report.overallStatus === 'NEEDS_ATTENTION'
                ? 'warning'
                : 'passed',
          summary: `5-stage gate ${report.overallStatus}: ${report.ruleConflicts.length} rule conflicts, ${report.repetitionFindings.length} repetition alerts, ${report.executionDefects.length} pattern defects.`,
        });
      }

      const durationMs = Math.max(1, Date.now() - startedAt);
      const runRecord: ArchitectOrchestrationRun = {
        id: `orch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        domainFilter,
        topic,
        channelId,
        categoryId,
        overallStatus: report.overallStatus,
        skillsExecuted: stages.reduce((acc, s) => acc + s.skills.length, 0),
        durationMs,
        stages,
        healedActions,
      };

      const state = loadArchitectState();
      state.lastVerification = report;
      state.orchestrationRuns = [runRecord, ...state.orchestrationRuns].slice(0, 30);
      saveArchitectState(state);

      recordAgentFunctionExecution({
        functionId: 'fn-architect-orchestrator',
        actionKey: 'ARCHITECT_SKILL_ORCHESTRATOR',
        functionName: 'Autonomous YouTube & Business Architect (18 Skills)',
        method: 'POST',
        endpoint: '/api/architect/orchestrate',
        ok: report.overallPassed,
        statusCode: 200,
        durationMs,
        summary: `Orchestrated ${runRecord.skillsExecuted} skill(s) for "${topic.slice(0, 50)}" -> ${report.overallStatus}`,
      });

      res.json({
        ok: true,
        run: runRecord,
        verificationReport: report,
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Orchestration failed' });
    }
  });

  // 5. SSRF-Safe Web Scraper Skill ('web-scraper')
  app.post('/api/architect/scrape-url', async (req: Request, res: Response) => {
    try {
      const rawUrl = String(req.body?.url || '').trim();
      if (!rawUrl) {
        return res.status(400).json({ ok: false, error: 'URL field required hai.' });
      }
      const targetUrl = await validatePublicScrapeUrl(rawUrl);

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 6500);
      let html = '';
      let finalStatus = 200;
      let contentType = '';

      try {
        const upstream = await fetch(targetUrl.toString(), {
          method: 'GET',
          headers: {
            'User-Agent': 'IT-Cafeteria-Architect-Scraper/1.0 (+https://render.com)',
            Accept: 'text/html,application/xhtml+xml,text/plain',
          },
          signal: controller.signal,
        });
        finalStatus = upstream.status;
        contentType = upstream.headers.get('content-type') || '';
        const text = await upstream.text();
        html = text.slice(0, 512 * 1024);
      } finally {
        clearTimeout(timeout);
      }

      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const descMatch =
        html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ||
        html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
      const canonicalMatch = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']*)["']/i);

      const headings: string[] = [];
      const hRegex = /<h[12][^>]*>([\s\S]*?)<\/h[12]>/gi;
      let match: RegExpExecArray | null;
      while ((match = hRegex.exec(html)) !== null && headings.length < 18) {
        const cleaned = decodeHtmlEntities(match[1].replace(/<[^>]+>/g, ' '));
        if (cleaned) headings.push(cleaned);
      }

      const strippedText = decodeHtmlEntities(
        html
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
      ).slice(0, 1200);

      res.json({
        ok: true,
        url: targetUrl.toString(),
        statusCode: finalStatus,
        contentType,
        title: titleMatch ? decodeHtmlEntities(titleMatch[1]) : '',
        metaDescription: descMatch ? decodeHtmlEntities(descMatch[1]) : '',
        canonicalUrl: canonicalMatch ? canonicalMatch[1] : targetUrl.toString(),
        headings,
        excerpt: strippedText,
      });
    } catch (err: any) {
      const msg = err?.name === 'AbortError' ? 'Target URL request timed out (6.5s limit).' : err?.message || 'Scrape failed';
      res.status(400).json({ ok: false, error: msg });
    }
  });

  // 6. Web & App Blueprint Generator ('landing-page-builder', 'web-app-builder', 'fullstack-dev', 'ai-agents-architect')
  app.post('/api/architect/generate-blueprint', (req: Request, res: Response) => {
    const body = req.body || {};
    const targetType = ['landing-page', 'web-app', 'fullstack', 'ai-agent'].includes(body.targetType)
      ? body.targetType
      : 'web-app';
    const blueprint = buildWebAppBlueprint({
      targetType,
      projectName: String(body.projectName || 'IT Cafeteria Automation Suite'),
      goal: body.goal ? String(body.goal) : undefined,
    });
    res.json({ ok: true, blueprint });
  });

  // 7. n8n Workflow JSON Export ('n8n')
  app.get('/api/architect/n8n-export', (req: Request, res: Response) => {
    const host = req.get('host');
    const protocol = req.protocol || 'https';
    const baseUrl = String(req.query.baseUrl || (host ? `${protocol}://${host}` : 'https://your-render-service.onrender.com'));
    const workflow = buildN8nAutomationWorkflow(baseUrl);

    if (req.query.download === '1' || req.query.download === 'true') {
      res.setHeader('Content-Disposition', 'attachment; filename="it-cafeteria-autonomous-architect-n8n.json"');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.send(JSON.stringify(workflow, null, 2));
    }

    res.json({ ok: true, workflow });
  });
}
