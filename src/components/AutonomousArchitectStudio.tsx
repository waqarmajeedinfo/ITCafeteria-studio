import React, { useEffect, useState, useCallback } from 'react';
import {
  Workflow,
  ShieldCheck,
  Activity,
  Globe,
  Play,
  RefreshCw,
  Download,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Wrench,
  Code2,
  Terminal,
  Sparkles,
  ExternalLink,
  Plug,
  Layers,
} from 'lucide-react';
import { YouTubePluginsPanel } from './YouTubePluginsPanel';
import { MasterArchitectureHub } from './MasterArchitectureHub';
import { GitHubSupervisorPanel } from './GitHubSupervisorPanel';
import {
  INTEGRATED_AGENT_SKILLS,
  SKILL_DOMAIN_LABELS,
  type IntegratedSkillSpec,
  type MultiStageVerificationReport,
  type SkillDomainId,
  type ExecutionDefect,
} from '../lib/autonomousArchitectEngine';

interface AutonomousArchitectStudioProps {
  onNavigateTab?: (tab: string) => void;
}

type StudioSubTab = 'skills' | 'master_pipeline' | 'github_supervisor' | 'youtube_plugins' | 'verification' | 'patterns' | 'builder_n8n';

interface OrchestrationRunSummary {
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

interface ArchitectStatusResponse {
  ok: boolean;
  agentName: string;
  totalSkills: number;
  skills: IntegratedSkillSpec[];
  pipelineEnv: {
    hasGeminiKey: boolean;
    githubConfigured: boolean;
    renderReady: boolean;
    githubRepo: string;
    githubBranch: string;
    renderService: string;
    uptimeSec: number;
    activeScriptProviders: string[];
  };
  baselineReport: MultiStageVerificationReport;
  patternMetrics: {
    totalLogsAnalyzed: number;
    errorRatePercent: number;
    avgLatencyMs: number;
    patternDiversityPercent: number;
    disabledCoreCount: number;
  };
  lastVerification: MultiStageVerificationReport | null;
  orchestrationRuns: OrchestrationRunSummary[];
}

interface SkillProbeState {
  loading: boolean;
  status?: 'ok' | 'error';
  message?: string;
  durationMs?: number;
}

export const AutonomousArchitectStudio: React.FC<AutonomousArchitectStudioProps> = ({
  onNavigateTab,
}) => {
  const [subTab, setSubTab] = useState<StudioSubTab>('skills');
  const [statusData, setStatusData] = useState<ArchitectStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState<boolean>(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  // Domain filter & Orchestration state
  const [domainFilter, setDomainFilter] = useState<SkillDomainId | 'all'>('all');
  const [orchestrateTopic, setOrchestrateTopic] = useState<string>(
    'Windows 11 Memory Compression & Startup Optimization'
  );
  const [isOrchestrating, setIsOrchestrating] = useState<boolean>(false);
  const [latestRun, setLatestRun] = useState<OrchestrationRunSummary | null>(null);
  const [skillProbes, setSkillProbes] = useState<Record<string, SkillProbeState>>({});

  // Verification tab state
  const [verifyChannelId, setVerifyChannelId] = useState<string>('itcafeteria');
  const [verifyCategoryId, setVerifyCategoryId] = useState<number>(4);
  const [verifyAspectRatio, setVerifyAspectRatio] = useState<'9:16' | '16:9'>('9:16');
  const [verifyTag, setVerifyTag] = useState<string>('@WM25-1');
  const [verifyTopic, setVerifyTopic] = useState<string>(
    'Windows 11 Task Manager Startup Impact Secrets'
  );
  const [verifySceneCount, setVerifySceneCount] = useState<number>(10);
  const [verifyInstructions, setVerifyInstructions] = useState<string>('');
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [verificationReport, setVerificationReport] =
    useState<MultiStageVerificationReport | null>(null);

  // Pattern analysis & self-improvement state
  const [isAnalyzingPatterns, setIsAnalyzingPatterns] = useState<boolean>(false);
  const [patternResult, setPatternResult] = useState<{
    actionsApplied: string[];
    analysis: {
      defects: ExecutionDefect[];
      metrics: ArchitectStatusResponse['patternMetrics'];
      improvements: string[];
    };
  } | null>(null);

  // Web Scraper, Blueprint & n8n state
  const [scrapeUrl, setScrapeUrl] = useState<string>('https://nodejs.org/en');
  const [isScraping, setIsScraping] = useState<boolean>(false);
  const [scrapeResult, setScrapeResult] = useState<any>(null);
  const [scrapeError, setScrapeError] = useState<string | null>(null);

  const [blueprintType, setBlueprintType] = useState<
    'landing-page' | 'web-app' | 'fullstack' | 'ai-agent'
  >('web-app');
  const [blueprintName, setBlueprintName] = useState<string>('IT Cafeteria Automation Suite');
  const [blueprintGoal, setBlueprintGoal] = useState<string>(
    'Automate trend discovery, script verification, and multi-channel video publishing.'
  );
  const [isBuildingBlueprint, setIsBuildingBlueprint] = useState<boolean>(false);
  const [blueprintResult, setBlueprintResult] = useState<any>(null);
  const [n8nWorkflow, setN8nWorkflow] = useState<any>(null);

  const fetchStatus = useCallback(async () => {
    setLoadingStatus(true);
    setStatusError(null);
    try {
      const res = await fetch('/api/architect/status');
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to load Autonomous Architect status');
      }
      setStatusData(data);
      if (data.baselineReport && !verificationReport) {
        setVerificationReport(data.lastVerification || data.baselineReport);
      }
      if (Array.isArray(data.orchestrationRuns) && data.orchestrationRuns.length > 0 && !latestRun) {
        setLatestRun(data.orchestrationRuns[0]);
      }
    } catch (err: any) {
      setStatusError(err?.message || 'Status fetch failed');
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  useEffect(() => {
    if (subTab === 'builder_n8n' && !n8nWorkflow) {
      fetch('/api/architect/n8n-export')
        .then((r) => r.json())
        .then((d) => {
          if (d?.workflow) setN8nWorkflow(d.workflow);
        })
        .catch(() => {});
    }
  }, [subTab, n8nWorkflow]);

  const handleRunOrchestration = async (autoHeal: boolean) => {
    setIsOrchestrating(true);
    setStatusError(null);
    try {
      const res = await fetch('/api/architect/orchestrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          domainFilter,
          topic: orchestrateTopic.trim() || 'Windows 11 Memory Compression & Startup Optimization',
          channelId: verifyChannelId,
          categoryId: verifyCategoryId,
          autoHeal,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Orchestration run failed');
      }
      setLatestRun(data.run);
      if (data.verificationReport) {
        setVerificationReport(data.verificationReport);
      }
      await fetchStatus();
    } catch (err: any) {
      setStatusError(err?.message || 'Orchestration error');
    } finally {
      setIsOrchestrating(false);
    }
  };

  const handleProbeSkill = async (skill: IntegratedSkillSpec) => {
    setSkillProbes((prev) => ({
      ...prev,
      [skill.id]: { loading: true },
    }));
    const started = Date.now();
    try {
      let endpoint = skill.endpoint;
      let method: 'GET' | 'POST' = skill.method;
      let payload = skill.defaultPayload || {};

      // Use non-destructive dry probe for full story generation from skill card
      if (endpoint === '/api/ai/generate-story') {
        endpoint = '/api/architect/verify';
        method = 'POST';
        payload = {
          topic: orchestrateTopic,
          categoryId: verifyCategoryId,
          channelId: verifyChannelId,
          characterTag: verifyTag,
        };
      } else if (endpoint === '/api/architect/scrape-url') {
        payload = { url: scrapeUrl };
      }

      const res = await fetch(endpoint, {
        method,
        headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
        body: method === 'POST' ? JSON.stringify(payload) : undefined,
      });
      const durationMs = Math.max(1, Date.now() - started);
      const text = await res.text();
      let summary = `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(text);
        if (parsed.error) summary = parsed.error;
        else if (parsed.report?.overallStatus) summary = `Verified (${parsed.report.overallStatus})`;
        else if (parsed.ok) summary = 'Operational (HTTP 200)';
      } catch {}

      setSkillProbes((prev) => ({
        ...prev,
        [skill.id]: {
          loading: false,
          status: res.ok ? 'ok' : 'error',
          message: summary,
          durationMs,
        },
      }));
    } catch (err: any) {
      setSkillProbes((prev) => ({
        ...prev,
        [skill.id]: {
          loading: false,
          status: 'error',
          message: err?.message || 'Probe failed',
          durationMs: Math.max(1, Date.now() - started),
        },
      }));
    }
  };

  const handleRunVerification = async () => {
    setIsVerifying(true);
    setStatusError(null);
    try {
      const res = await fetch('/api/architect/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId: verifyChannelId,
          categoryId: verifyCategoryId,
          aspectRatio: verifyAspectRatio,
          characterTag: verifyTag,
          topic: verifyTopic,
          title: verifyTopic,
          sceneCount: verifySceneCount,
          customInstructions: verifyInstructions,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Verification failed');
      }
      setVerificationReport(data.report);
      await fetchStatus();
    } catch (err: any) {
      setStatusError(err?.message || 'Verification failed');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleAnalyzePatterns = async (autoHeal: boolean) => {
    setIsAnalyzingPatterns(true);
    setStatusError(null);
    try {
      const res = await fetch('/api/architect/analyze-patterns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoHeal }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Pattern analysis failed');
      }
      setPatternResult({
        actionsApplied: data.actionsApplied || [],
        analysis: data.analysis,
      });
      if (data.verificationReport) {
        setVerificationReport(data.verificationReport);
      }
      await fetchStatus();
    } catch (err: any) {
      setStatusError(err?.message || 'Pattern analysis error');
    } finally {
      setIsAnalyzingPatterns(false);
    }
  };

  const handleScrapeUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsScraping(true);
    setScrapeError(null);
    try {
      const res = await fetch('/api/architect/scrape-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: scrapeUrl }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Scrape failed');
      }
      setScrapeResult(data);
    } catch (err: any) {
      setScrapeError(err?.message || 'Scrape failed');
    } finally {
      setIsScraping(false);
    }
  };

  const handleGenerateBlueprint = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsBuildingBlueprint(true);
    try {
      const res = await fetch('/api/architect/generate-blueprint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetType: blueprintType,
          projectName: blueprintName,
          goal: blueprintGoal,
        }),
      });
      const data = await res.json();
      if (data?.blueprint) {
        setBlueprintResult(data.blueprint);
      }
    } finally {
      setIsBuildingBlueprint(false);
    }
  };

  const allSkills = statusData?.skills || INTEGRATED_AGENT_SKILLS;
  const visibleSkills =
    domainFilter === 'all'
      ? allSkills
      : allSkills.filter((s) => s.domainId === domainFilter);

  const metrics = patternResult?.analysis?.metrics || statusData?.patternMetrics;
  const activeReport = verificationReport || statusData?.baselineReport;

  return (
    <div className="space-y-6 text-slate-100">
      {/* Header & Pipeline Telemetry Bar */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <Workflow className="w-5 h-5 text-cyan-400 shrink-0" />
              <h2 className="text-lg font-bold text-white tracking-tight">
                Autonomous YouTube &amp; Business Architect
              </h2>
            </div>
            <p className="text-xs text-slate-400">
              {allSkills.length} skills across 5 domains ·{' '}
              <span className="font-mono text-slate-300">
                GitHub: {statusData?.pipelineEnv.githubConfigured ? statusData.pipelineEnv.githubRepo : 'Local Mirror'}
              </span>{' '}
              ·{' '}
              <span className="font-mono text-slate-300">
                Render: {statusData?.pipelineEnv.renderReady ? 'Online' : 'Checking'}
              </span>{' '}
              ·{' '}
              <span className="font-mono text-slate-300 tabular-nums">
                Providers: {statusData?.pipelineEnv.activeScriptProviders?.length ?? 0} active
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleRunOrchestration(false)}
              disabled={isOrchestrating}
              className="px-3.5 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              {isOrchestrating ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>{isOrchestrating ? 'Running Pipeline...' : 'Run Full Orchestration'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('verification');
                handleRunVerification();
              }}
              disabled={isVerifying}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>Run 5-Stage Verification</span>
            </button>

            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('autopilot')}
                className="px-3 py-2 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                <span>Autopilot</span>
              </button>
            )}
          </div>
        </div>

        {/* KPI Strip (Single surface, tabular-nums, unboxed metadata) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-800">
          <div className="bg-slate-950/70 border border-slate-800 rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] text-slate-400">Integrated Skills</div>
            <div className="text-base font-bold text-white font-mono tabular-nums mt-0.5">
              {allSkills.length} / 5 Domains
            </div>
          </div>
          <div className="bg-slate-950/70 border border-slate-800 rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] text-slate-400">Verification Gate</div>
            <div
              className={`text-base font-bold font-mono tabular-nums mt-0.5 ${
                activeReport?.overallStatus === 'BLOCKED'
                  ? 'text-rose-400'
                  : activeReport?.overallStatus === 'NEEDS_ATTENTION'
                    ? 'text-amber-400'
                    : 'text-emerald-400'
              }`}
            >
              {loadingStatus ? 'Checking...' : activeReport?.overallStatus || 'VERIFIED'}
            </div>
          </div>
          <div className="bg-slate-950/70 border border-slate-800 rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] text-slate-400">Pattern Diversity</div>
            <div className="text-base font-bold text-cyan-300 font-mono tabular-nums mt-0.5">
              {metrics ? `${metrics.patternDiversityPercent}%` : '100%'}
            </div>
          </div>
          <div className="bg-slate-950/70 border border-slate-800 rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] text-slate-400">Execution Error Rate</div>
            <div className="text-base font-bold text-slate-200 font-mono tabular-nums mt-0.5">
              {metrics ? `${metrics.errorRatePercent}% (${metrics.totalLogsAnalyzed} logs)` : '0%'}
            </div>
          </div>
        </div>

        {/* Sub-Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800">
          {(
            [
              { id: 'skills', label: '16 Integrated Skills', icon: <Sparkles className="w-3.5 h-3.5" /> },
              { id: 'master_pipeline', label: '4-Stage Pipeline & Self-Heal', icon: <Layers className="w-3.5 h-3.5" /> },
              { id: 'github_supervisor', label: 'GitHub Supervisor Agent', icon: <Globe className="w-3.5 h-3.5" /> },
              { id: 'youtube_plugins', label: 'YouTube Plugins & Live Hub', icon: <Plug className="w-3.5 h-3.5" /> },
              { id: 'verification', label: 'Multi-Stage Verification', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
              { id: 'patterns', label: 'Execution Patterns & Auto-Improve', icon: <Activity className="w-3.5 h-3.5" /> },
              { id: 'builder_n8n', label: 'Web Scraper, Blueprints & n8n', icon: <Code2 className="w-3.5 h-3.5" /> },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                subTab === tab.id
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                  : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-white'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>
      </div>

      {statusError && (
        <div className="bg-rose-950/50 border border-rose-500/50 rounded-xl px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span>{statusError}</span>
          <button
            type="button"
            onClick={() => setStatusError(null)}
            className="text-rose-300 hover:text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 1: 16 Integrated Skills & 5-Domain Orchestration */}
      {subTab === 'skills' && (
        <div className="space-y-5">
          {/* Orchestration Target Bar */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex-1 min-w-0">
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                Orchestration Topic Seed
              </label>
              <input
                type="text"
                value={orchestrateTopic}
                onChange={(e) => setOrchestrateTopic(e.target.value)}
                placeholder="Enter target video or automation topic..."
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0 md:self-end">
              <button
                type="button"
                onClick={() => handleRunOrchestration(true)}
                disabled={isOrchestrating}
                className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>Orchestrate + Auto-Improve</span>
              </button>
            </div>
          </div>

          {/* Domain Filter Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setDomainFilter('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                domainFilter === 'all'
                  ? 'bg-slate-100 text-slate-950'
                  : 'bg-slate-900 text-slate-300 border border-slate-800 hover:border-slate-700'
              }`}
            >
              All 5 Domains ({allSkills.length})
            </button>
            {(Object.keys(SKILL_DOMAIN_LABELS) as SkillDomainId[]).map((domId) => {
              const count = allSkills.filter((s) => s.domainId === domId).length;
              return (
                <button
                  key={domId}
                  type="button"
                  onClick={() => setDomainFilter(domId)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    domainFilter === domId
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                      : 'bg-slate-900 text-slate-300 border border-slate-800 hover:border-slate-700'
                  }`}
                >
                  {SKILL_DOMAIN_LABELS[domId]} ({count})
                </button>
              );
            })}
          </div>

          {/* Latest Orchestration Stage Trace */}
          {latestRun && (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-800">
                <div className="text-xs font-semibold text-white">
                  Latest Pipeline Trace · <span className="font-mono text-cyan-300">{latestRun.topic}</span>
                </div>
                <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                  Status: {latestRun.overallStatus} · {latestRun.skillsExecuted} skills · {latestRun.durationMs}ms
                </div>
              </div>
              <div className="divide-y divide-slate-800/80">
                {latestRun.stages.map((st) => (
                  <div key={st.domainId} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-semibold text-slate-200 flex items-center gap-2">
                        {st.status === 'passed' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        ) : st.status === 'warning' ? (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                        )}
                        <span>{st.domainLabel}</span>
                      </div>
                      <p className="text-slate-400 text-[11px]">{st.summary}</p>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 shrink-0">
                      {st.skills.join(' · ')}
                    </div>
                  </div>
                ))}
              </div>
              {latestRun.healedActions.length > 0 && (
                <div className="pt-2 border-t border-slate-800 text-[11px] text-emerald-300 font-mono">
                  Auto-Improved: {latestRun.healedActions.join(' | ')}
                </div>
              )}
            </div>
          )}

          {/* Skills Table */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Skill &amp; Domain</th>
                    <th className="py-2.5 px-4 font-semibold">Pipeline Responsibility &amp; Guardrail</th>
                    <th className="py-2.5 px-4 font-semibold">Endpoint</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Probe</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {visibleSkills.map((skill) => {
                    const probe = skillProbes[skill.id];
                    return (
                      <tr key={skill.id} className="hover:bg-slate-950/50 transition-colors">
                        <td className="py-3 px-4 align-top">
                          <div className="font-mono font-bold text-white">{skill.name}</div>
                          <div className="text-[11px] text-cyan-400 mt-0.5">{skill.domainLabel}</div>
                        </td>
                        <td className="py-3 px-4 align-top space-y-1">
                          <div className="text-slate-200">{skill.role}</div>
                          <div className="text-[11px] text-slate-400">
                            Check: {skill.verificationCheck}
                          </div>
                          {probe?.message && (
                            <div
                              className={`text-[11px] font-mono tabular-nums ${
                                probe.status === 'ok' ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {probe.message} ({probe.durationMs}ms)
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top font-mono text-[11px] text-slate-300 whitespace-nowrap">
                          {skill.method} {skill.endpoint}
                        </td>
                        <td className="py-3 px-4 align-top text-right">
                          <button
                            type="button"
                            onClick={() => handleProbeSkill(skill)}
                            disabled={probe?.loading}
                            className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            {probe?.loading ? 'Probing...' : 'Test Skill'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Multi-Stage Verification */}
      {subTab === 'verification' && (
        <div className="space-y-5">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-white">
                  5-Stage Conflict, Repetition &amp; Blueprint Verifier
                </h3>
                <p className="text-xs text-slate-400">
                  Checks rule collisions, catalog duplicates, recent hook overlap, blueprint validity, and Render/GitHub parity.
                </p>
              </div>
              <button
                type="button"
                onClick={handleRunVerification}
                disabled={isVerifying}
                className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isVerifying ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )}
                <span>{isVerifying ? 'Verifying...' : 'Verify Candidate'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Channel</label>
                <select
                  value={verifyChannelId}
                  onChange={(e) => setVerifyChannelId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-white"
                >
                  <option value="itcafeteria">IT Cafeteria</option>
                  <option value="beautyhub">Beauty Hub</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Category ID</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={verifyCategoryId}
                  onChange={(e) => setVerifyCategoryId(Number(e.target.value) || 1)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-white font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Aspect Ratio</label>
                <select
                  value={verifyAspectRatio}
                  onChange={(e) => setVerifyAspectRatio(e.target.value as '9:16' | '16:9')}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-white"
                >
                  <option value="9:16">9:16 Vertical Shorts</option>
                  <option value="16:9">16:9 Widescreen</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Character Tag &amp; Scenes</label>
                <div className="flex gap-2">
                  <select
                    value={verifyTag}
                    onChange={(e) => setVerifyTag(e.target.value)}
                    className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2 py-2 text-white font-mono"
                  >
                    <option value="@WM25-1">@WM25-1</option>
                    <option value="@WM25-2">@WM25-2</option>
                    <option value="@WM25-3">@WM25-3</option>
                    <option value="@WM25-4">@WM25-4</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={40}
                    value={verifySceneCount}
                    onChange={(e) => setVerifySceneCount(Number(e.target.value) || 10)}
                    className="w-16 bg-slate-950 border border-slate-700 rounded-lg px-2 py-2 text-white font-mono tabular-nums"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Candidate Topic / Title</label>
                <input
                  type="text"
                  value={verifyTopic}
                  onChange={(e) => setVerifyTopic(e.target.value)}
                  placeholder="Enter concrete video topic..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Custom Instructions (Rule Audit)</label>
                <input
                  type="text"
                  value={verifyInstructions}
                  onChange={(e) => setVerifyInstructions(e.target.value)}
                  placeholder="Optional custom directives to test for rule conflicts..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
                />
              </div>
            </div>
          </div>

          {activeReport && (
            <div className="space-y-4">
              {/* 5 Stage Results */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 divide-y divide-slate-800">
                {activeReport.stages.map((stage) => (
                  <div key={stage.stageNumber} className="py-3 first:pt-0 last:pb-0 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 font-bold text-white">
                        {stage.status === 'passed' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        ) : stage.status === 'warning' ? (
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                        ) : (
                          <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                        )}
                        <span className="font-mono tabular-nums">Stage {stage.stageNumber}:</span>
                        <span>{stage.stageName}</span>
                      </div>
                      <span
                        className={`font-mono text-[11px] uppercase ${
                          stage.status === 'passed'
                            ? 'text-emerald-400'
                            : stage.status === 'warning'
                              ? 'text-amber-400'
                              : 'text-rose-400'
                        }`}
                      >
                        {stage.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-300 pl-6">{stage.summary}</p>
                    {stage.details.length > 0 && (
                      <ul className="pl-6 space-y-0.5 text-[11px] text-slate-400 font-mono">
                        {stage.details.map((d, i) => (
                          <li key={i}>· {d}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>

              {/* Rule Conflicts & Repetition Findings */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-2.5">
                  <h4 className="text-xs font-bold text-white">
                    Rule Conflicts ({activeReport.ruleConflicts.length})
                  </h4>
                  {activeReport.ruleConflicts.length === 0 ? (
                    <p className="text-xs text-slate-400">No conflicting rules detected.</p>
                  ) : (
                    <div className="space-y-2">
                      {activeReport.ruleConflicts.map((c) => (
                        <div key={c.id} className="bg-slate-950 border border-slate-800 rounded-lg p-3 text-xs space-y-1">
                          <div className="flex items-center justify-between gap-2 font-mono">
                            <span className={c.severity === 'critical' ? 'text-rose-400 font-bold' : 'text-amber-400 font-bold'}>
                              {c.code}
                            </span>
                            <span className="text-[11px] text-slate-500">{c.severity}</span>
                          </div>
                          <p className="text-slate-200">{c.description}</p>
                          <p className="text-[11px] text-cyan-300">Resolution: {c.resolution}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-2.5">
                  <h4 className="text-xs font-bold text-white">
                    Redundancy &amp; Story Repetition ({activeReport.repetitionFindings.length})
                  </h4>
                  {activeReport.repetitionFindings.length === 0 ? (
                    <p className="text-xs text-slate-400">
                      Topic, opening hook, and script rotation are unique.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {activeReport.repetitionFindings.map((r) => (
                        <div key={r.id} className="bg-slate-950 border border-slate-800 rounded-lg p-3 text-xs space-y-1">
                          <div className="flex items-center justify-between gap-2 font-mono">
                            <span className={r.severity === 'critical' ? 'text-rose-400 font-bold' : 'text-amber-400 font-bold'}>
                              {r.code}
                            </span>
                            <span className="text-[11px] text-slate-400 tabular-nums">
                              {Math.round(r.similarityScore * 100)}% match
                            </span>
                          </div>
                          <p className="text-slate-200">{r.detail}</p>
                          <p className="text-[11px] text-cyan-300">Fix: {r.remediation}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Execution Patterns & Self-Improvement */}
      {subTab === 'patterns' && (
        <div className="space-y-5">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-white">
                Execution Pattern Analysis &amp; Defect Remediation
              </h3>
              <p className="text-xs text-slate-400">
                Audits agent execution logs, latency spikes, script pattern rotation drift, and phonetic rules.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleAnalyzePatterns(false)}
                disabled={isAnalyzingPatterns}
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Activity className="w-3.5 h-3.5 text-cyan-400" />
                <span>{isAnalyzingPatterns ? 'Analyzing...' : 'Scan Execution Logs'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleAnalyzePatterns(true)}
                disabled={isAnalyzingPatterns}
                className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>Auto-Improve &amp; Fix Rules</span>
              </button>
            </div>
          </div>

          {patternResult && patternResult.actionsApplied.length > 0 && (
            <div className="bg-emerald-950/40 border border-emerald-500/40 rounded-xl p-4 space-y-1 text-xs">
              <div className="font-bold text-emerald-300">Auto-Improvement Actions Applied</div>
              <ul className="space-y-0.5 text-emerald-200 font-mono text-[11px]">
                {patternResult.actionsApplied.map((act, i) => (
                  <li key={i}>· {act}</li>
                ))}
              </ul>
            </div>
          )}

          {metrics && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5">
                <div className="text-[11px] text-slate-400">Logs Analyzed</div>
                <div className="text-base font-bold text-white font-mono tabular-nums mt-0.5">
                  {metrics.totalLogsAnalyzed}
                </div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5">
                <div className="text-[11px] text-slate-400">Error Rate</div>
                <div className="text-base font-bold text-white font-mono tabular-nums mt-0.5">
                  {metrics.errorRatePercent}%
                </div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5">
                <div className="text-[11px] text-slate-400">Avg Latency</div>
                <div className="text-base font-bold text-white font-mono tabular-nums mt-0.5">
                  {metrics.avgLatencyMs}ms
                </div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5">
                <div className="text-[11px] text-slate-400">Pattern Diversity</div>
                <div className="text-base font-bold text-cyan-300 font-mono tabular-nums mt-0.5">
                  {metrics.patternDiversityPercent}%
                </div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5">
                <div className="text-[11px] text-slate-400">Paused Functions</div>
                <div className="text-base font-bold text-white font-mono tabular-nums mt-0.5">
                  {metrics.disabledCoreCount}
                </div>
              </div>
            </div>
          )}

          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
            <h4 className="text-xs font-bold text-white">
              Detected Execution Defects ({(patternResult?.analysis.defects || activeReport?.executionDefects || []).length})
            </h4>
            {(patternResult?.analysis.defects || activeReport?.executionDefects || []).length === 0 ? (
              <p className="text-xs text-slate-400">
                No defect clusters, endpoint error spikes, or repetition drift detected.
              </p>
            ) : (
              <div className="space-y-2">
                {(patternResult?.analysis.defects || activeReport?.executionDefects || []).map((def) => (
                  <div key={def.id} className="bg-slate-950 border border-slate-800 rounded-lg p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2 font-mono">
                      <span className={def.severity === 'critical' ? 'text-rose-400 font-bold' : 'text-amber-400 font-bold'}>
                        {def.code}
                      </span>
                      <span className="text-slate-400">{def.metricObserved}</span>
                    </div>
                    <p className="text-slate-200">{def.detail}</p>
                    <p className="text-[11px] text-cyan-300">
                      Remediation ({def.sourceSkill}): {def.remediation}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: Web Scraper, App Blueprints & n8n Export */}
      {subTab === 'builder_n8n' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Web Scraper ('web-scraper') */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-bold text-white">Web Scraper Skill (SSRF-Protected)</h3>
            </div>
            <form onSubmit={handleScrapeUrl} className="flex gap-2">
              <input
                type="url"
                required
                value={scrapeUrl}
                onChange={(e) => setScrapeUrl(e.target.value)}
                placeholder="https://..."
                className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
              />
              <button
                type="submit"
                disabled={isScraping}
                className="px-3.5 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                {isScraping ? 'Fetching...' : 'Scrape URL'}
              </button>
            </form>
            {scrapeError && <div className="text-xs text-rose-400">{scrapeError}</div>}
            {scrapeResult && (
              <div className="bg-slate-950 border border-slate-800 rounded-lg p-3 space-y-2 text-xs">
                <div className="font-bold text-white">{scrapeResult.title || '(No title)'}</div>
                {scrapeResult.metaDescription && (
                  <p className="text-slate-400 text-[11px]">{scrapeResult.metaDescription}</p>
                )}
                {Array.isArray(scrapeResult.headings) && scrapeResult.headings.length > 0 && (
                  <div className="text-[11px] text-cyan-300 font-mono">
                    Headings: {scrapeResult.headings.slice(0, 6).join(' · ')}
                  </div>
                )}
                <p className="text-[11px] text-slate-300 line-clamp-4">{scrapeResult.excerpt}</p>
              </div>
            )}
          </div>

          {/* Web / Landing Page / AI Agent Blueprint Builder */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-bold text-white">
                Web App, Landing Page &amp; Agent Blueprint Builder
              </h3>
            </div>
            <form onSubmit={handleGenerateBlueprint} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  value={blueprintType}
                  onChange={(e) => setBlueprintType(e.target.value as any)}
                  className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-white"
                >
                  <option value="landing-page">landing-page-builder</option>
                  <option value="web-app">web-app-builder</option>
                  <option value="fullstack">fullstack-dev</option>
                  <option value="ai-agent">ai-agents-architect</option>
                </select>
                <input
                  type="text"
                  value={blueprintName}
                  onChange={(e) => setBlueprintName(e.target.value)}
                  placeholder="Project Name"
                  className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
                />
              </div>
              <input
                type="text"
                value={blueprintGoal}
                onChange={(e) => setBlueprintGoal(e.target.value)}
                placeholder="Architecture goal..."
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
              />
              <button
                type="submit"
                disabled={isBuildingBlueprint}
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isBuildingBlueprint ? 'Generating...' : 'Generate Architecture Blueprint'}
              </button>
            </form>
            {blueprintResult && (
              <pre className="bg-slate-950 border border-slate-800 rounded-lg p-3 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-60 overflow-y-auto">
                {JSON.stringify(blueprintResult, null, 2)}
              </pre>
            )}
          </div>

          {/* n8n Export ('n8n') */}
          <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white">n8n Autonomous Pipeline Workflow</h3>
                <p className="text-xs text-slate-400">
                  Connects Trend Keywords, 5-Stage Verification Gate, Video Story Generator, and Self-Improvement Audit.
                </p>
              </div>
              <a
                href="/api/architect/n8n-export?download=1"
                download="it-cafeteria-autonomous-architect-n8n.json"
                className="px-3.5 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export n8n JSON</span>
              </a>
            </div>
            {n8nWorkflow && (
              <pre className="bg-slate-950 border border-slate-800 rounded-lg p-3 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-64 overflow-y-auto">
                {JSON.stringify(n8nWorkflow, null, 2)}
              </pre>
            )}
          </div>
        </div>
      )}

      {subTab === 'master_pipeline' && <MasterArchitectureHub />}
      {subTab === 'github_supervisor' && <GitHubSupervisorPanel />}
      {subTab === 'youtube_plugins' && <YouTubePluginsPanel />}
    </div>
  );
};

export default AutonomousArchitectStudio;
