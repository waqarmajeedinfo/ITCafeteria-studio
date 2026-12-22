import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Code2,
  Copy,
  Check,
  ExternalLink,
  GitBranch,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  AlertCircle,
  Sparkles,
  Clock,
} from 'lucide-react';

interface RepoReport {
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
    sampleSpanHours?: number | null;
    commitsPerDaySample?: number | null;
    isSampleSaturated?: boolean;
    latestCommitSha: string | null;
    latestCommitTimestamp: string | null;
    oldestCommitTimestamp?: string | null;
  };
  changeSummary: {
    latestReleaseTag: string | null;
    latestReleaseName: string | null;
    latestReleasePublishedAt: string | null;
    latestReleaseNotesExcerpt?: string | null;
    commitTypeCounts?: {
      feat: number;
      fix: number;
      refactorOrPerf: number;
      other: number;
    };
    recentCommitHighlights: string[];
    architecturalAdditions?: string[];
    detectedManifests?: string[];
  };
  techStack: {
    primaryLanguage: string | null;
    languages: Record<string, number>;
    typescriptCompatible: boolean;
    nodeCompatible: boolean;
    dockerCompatible: boolean;
  };
  utilityScore: number;
  utilityBreakdown: {
    automationEfficiencyGain: number;
    noCodeAudienceFit: number;
    maintenanceOverheadScore: number;
  };
  moduleBreakdown: string[];
  integrationRecommendation: {
    recommended: boolean;
    eligibility?: 'ELIGIBLE' | 'REJECTED_LICENSE' | 'CONDITIONAL' | 'HOLD';
    licenseCompliant?: boolean;
    priority: 'HIGH' | 'MEDIUM' | 'SKIP';
    targetStage: string;
    romanUrduContentAngle?: string;
    headline: string;
    steps: string[];
  };
}

interface SupervisorSnapshot {
  schemaVersion: string;
  subAgentRole?: string;
  supervisorTarget?: string;
  memoryPolicy: 'OVERWRITE_REPLACE_ONLY';
  cycleNumber: number;
  lastCycleAt: string | null;
  nextCycleAt: string | null;
  lastDurationMs: number;
  config: {
    enabled: boolean;
    intervalMinutes: number;
    repos: string[];
  };
  githubTokenConfigured: boolean;
  reports: RepoReport[];
  topRecommendation: {
    repo: string;
    utilityScore: number;
    eligibility?: 'ELIGIBLE' | 'REJECTED_LICENSE' | 'CONDITIONAL' | 'HOLD';
    targetStage: string;
    headline: string;
  } | null;
  supervisorReport?: {
    generatedAt: string | null;
    eligibilityThreshold: number;
    eligibleCount: number;
    conditionalCount: number;
    holdCount: number;
    summary: string;
  };
}

export const GitHubSupervisorPanel: React.FC = () => {
  const [snapshot, setSnapshot] = useState<SupervisorSnapshot | null>(null);
  const [running, setRunning] = useState(false);
  const [repoInput, setRepoInput] = useState('');
  const [intervalInput, setIntervalInput] = useState(18);
  const [showJson, setShowJson] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const loadState = useCallback(async () => {
    try {
      const resp = await fetch('/api/github-supervisor/state');
      const data = await resp.json();
      if (resp.ok && data.ok) {
        setSnapshot(data.snapshot);
        setRunning(Boolean(data.running));
        if (data.snapshot?.config?.intervalMinutes) {
          setIntervalInput(data.snapshot.config.intervalMinutes);
        }
      }
    } catch (e: any) {
      setNotice({ ok: false, text: e?.message || 'Could not reach GitHub Supervisor API.' });
    }
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const handleRunCycle = async () => {
    setRunning(true);
    setNotice(null);
    try {
      const resp = await fetch('/api/github-supervisor/run', { method: 'POST' });
      const data = await resp.json();
      if (data.snapshot) setSnapshot(data.snapshot);
      if (resp.ok && data.ok) {
        setNotice({
          ok: true,
          text: `Cycle #${data.snapshot.cycleNumber} complete in ${data.snapshot.lastDurationMs}ms — previous workflow memory overwritten cleanly.`,
        });
      } else {
        setNotice({ ok: false, text: data.error || 'Cycle skipped or already running.' });
      }
    } catch (e: any) {
      setNotice({ ok: false, text: e?.message || 'Network error during supervisor cycle.' });
    } finally {
      setRunning(false);
    }
  };

  const updateConfig = async (patch: { enabled?: boolean; intervalMinutes?: number; repos?: string[] }) => {
    setNotice(null);
    try {
      const resp = await fetch('/api/github-supervisor/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        setSnapshot(data.snapshot);
        setIntervalInput(data.snapshot.config.intervalMinutes);
        setNotice({ ok: true, text: 'Supervisor schedule & watchlist updated.' });
      }
    } catch (e: any) {
      setNotice({ ok: false, text: e?.message || 'Config update failed.' });
    }
  };

  const handleAddRepo = async () => {
    const clean = repoInput
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/\/+$/, '');
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(clean)) {
      setNotice({ ok: false, text: 'Use valid owner/repo format (e.g., n8n-io/n8n).' });
      return;
    }
    const existing = snapshot?.config.repos || [];
    if (existing.includes(clean)) {
      setRepoInput('');
      return;
    }
    await updateConfig({ repos: [...existing, clean] });
    setRepoInput('');
  };

  const handleRemoveRepo = async (slug: string) => {
    const next = (snapshot?.config.repos || []).filter((r) => r !== slug);
    if (next.length === 0) {
      setNotice({ ok: false, text: 'Keep at least 1 repository monitored.' });
      return;
    }
    await updateConfig({ repos: next });
  };

  const handleResetMemory = async () => {
    const resp = await fetch('/api/github-supervisor/reset-memory', { method: 'POST' });
    const data = await resp.json();
    if (resp.ok && data.ok) {
      setSnapshot(data.snapshot);
      setNotice({ ok: true, text: 'Workflow memory overwritten with a clean empty slot.' });
    }
  };

  const copyJson = () => {
    if (!snapshot) return;
    navigator.clipboard.writeText(JSON.stringify(snapshot, null, 2));
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 1800);
  };

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-900 to-cyan-950/50 border border-cyan-500/30 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap mb-1.5">
              <span className="px-2.5 py-0.5 bg-cyan-500/15 text-cyan-300 border border-cyan-500/40 rounded-full text-[10px] font-bold uppercase tracking-wider flex items-center gap-1">
                <ShieldCheck className="w-3 h-3" />
                Overwrite-Only Memory
              </span>
              <span className="text-[11px] text-slate-400">
                Cycle #{snapshot?.cycleNumber ?? 0} • Interval: {snapshot?.config.intervalMinutes ?? 18} min (15–20m)
              </span>
            </div>
            <h3 className="text-xl font-extrabold text-white flex items-center gap-2">
              <GitBranch className="w-5 h-5 text-cyan-400" />
              <span>Go-Live Supervisor & GitHub Intelligence Agent</span>
            </h3>
            <p className="text-xs text-slate-300 mt-1 max-w-3xl">
              Monitors designated open-source repos every 15–20 minutes, compares tech stacks against our TypeScript/Docker & Roman Urdu pipeline, outputs strict JSON utility scores (0–100%), and flags auto-integration above 70%.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => void handleRunCycle()}
              disabled={running}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-600 to-emerald-600 hover:from-cyan-500 hover:to-emerald-500 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-lg shadow-cyan-950/50"
            >
              {running ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              <span>{running ? 'Running Cycle...' : 'Run Cycle Now'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowJson((v) => !v)}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>{showJson ? 'Hide JSON' : 'Strict JSON'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleResetMemory()}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-rose-950/60 text-slate-300 hover:text-rose-300 border border-slate-700 text-xs font-semibold cursor-pointer"
              title="Overwrite memory slot cleanly"
            >
              Reset Memory
            </button>
          </div>
        </div>

        {/* Scheduler + Watchlist Controls */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-3 border-t border-slate-800">
          <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-cyan-400" />
                Auto-Check Schedule (15–20 min)
              </span>
              <button
                type="button"
                onClick={() => void updateConfig({ enabled: !snapshot?.config.enabled })}
                className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase cursor-pointer border ${
                  snapshot?.config.enabled
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : 'bg-slate-800 text-slate-400 border-slate-700'
                }`}
              >
                {snapshot?.config.enabled ? 'Active' : 'Paused'}
              </button>
            </div>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={15}
                max={20}
                value={intervalInput}
                onChange={(e) => setIntervalInput(Number(e.target.value))}
                className="flex-1 accent-cyan-400"
              />
              <span className="text-xs font-bold text-cyan-300 w-14 text-right">{intervalInput} min</span>
              <button
                type="button"
                onClick={() => void updateConfig({ intervalMinutes: intervalInput })}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-white cursor-pointer"
              >
                Apply
              </button>
            </div>
            <div className="flex items-center justify-between text-[10px] text-slate-400">
              <span>Last cycle: {snapshot?.lastCycleAt ? new Date(snapshot.lastCycleAt).toLocaleTimeString() : 'Not run yet'}</span>
              <span>Next: {snapshot?.nextCycleAt ? new Date(snapshot.nextCycleAt).toLocaleTimeString() : 'Paused'}</span>
            </div>
          </div>

          <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-2">
            <div className="text-xs font-semibold text-slate-200">Monitored Repositories (max 8)</div>
            <div className="flex gap-2">
              <input
                value={repoInput}
                onChange={(e) => setRepoInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void handleAddRepo()}
                placeholder="owner/repo (e.g. n8n-io/n8n)"
                className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-400"
              />
              <button
                type="button"
                onClick={() => void handleAddRepo()}
                className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(snapshot?.config.repos || []).map((slug) => (
                <span
                  key={slug}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-900 border border-slate-700 text-[10px] text-slate-200"
                >
                  <span>{slug}</span>
                  <button
                    type="button"
                    onClick={() => void handleRemoveRepo(slug)}
                    className="text-slate-500 hover:text-rose-400 cursor-pointer"
                    title={`Remove ${slug}`}
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {notice && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs flex items-center gap-2 ${
            notice.ok
              ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-950/60 border-rose-500/40 text-rose-200'
          }`}
        >
          {notice.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Top Auto-Integration Banner (> 70%) */}
      {snapshot?.topRecommendation && (
        <div className="bg-gradient-to-r from-emerald-950/80 to-cyan-950/60 border border-emerald-500/50 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Sparkles className="w-5 h-5 text-emerald-300 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-bold uppercase text-emerald-300">
                {snapshot.topRecommendation.eligibility || 'RECOMMENDED'} — {snapshot.topRecommendation.utilityScore}% Utility
              </div>
              <div className="text-sm font-bold text-white mt-0.5">
                {snapshot.topRecommendation.repo} → {snapshot.topRecommendation.targetStage}
              </div>
              <p className="text-[11px] text-slate-300 mt-0.5">{snapshot.topRecommendation.headline}</p>
              {snapshot.supervisorReport?.summary && (
                <p className="text-[10px] text-cyan-200/80 mt-1">{snapshot.supervisorReport.summary}</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Strict JSON Output Drawer */}
      {showJson && snapshot && (
        <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-cyan-300">Strict JSON Intelligence Payload (Overwritten Each Cycle)</span>
            <button
              type="button"
              onClick={copyJson}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1 cursor-pointer"
            >
              {copiedJson ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              <span>{copiedJson ? 'Copied' : 'Copy JSON'}</span>
            </button>
          </div>
          <pre className="text-[10px] text-emerald-200 font-mono whitespace-pre-wrap break-all max-h-72 overflow-auto">
            {JSON.stringify(snapshot, null, 2)}
          </pre>
        </div>
      )}

      {/* Repo Intelligence Cards */}
      {!snapshot || snapshot.reports.length === 0 ? (
        <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-8 text-center space-y-2">
          <Activity className="w-8 h-8 text-slate-600 mx-auto" />
          <div className="text-sm font-bold text-slate-200">No GitHub cycle executed yet</div>
          <p className="text-xs text-slate-400">
            Click <strong className="text-cyan-300">Run Cycle Now</strong> to fetch live commit velocity, stack compatibility, and utility scores (0–100%).
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {snapshot.reports.map((r) => {
            const isHigh = r.utilityScore > 70;
            return (
              <div
                key={r.repo}
                className={`bg-slate-900/90 border rounded-2xl p-4 space-y-3 ${
                  isHigh ? 'border-emerald-500/40' : 'border-slate-800'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <a
                      href={r.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm font-bold text-white hover:text-cyan-300 inline-flex items-center gap-1"
                    >
                      <span>{r.repo}</span>
                      <ExternalLink className="w-3 h-3 opacity-70" />
                    </a>
                    <p className="text-[11px] text-slate-400 line-clamp-2 mt-0.5">
                      {r.error || r.description || 'No description'}
                    </p>
                  </div>
                  <div
                    className={`px-3 py-1.5 rounded-xl text-center shrink-0 border ${
                      isHigh
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'bg-slate-950 border-slate-700 text-slate-300'
                    }`}
                  >
                    <div className="text-lg font-black leading-none">{r.utilityScore}%</div>
                    <div className="text-[9px] uppercase font-bold mt-0.5">Utility</div>
                  </div>
                </div>

                {/* Breakdown Bars */}
                <div className="grid grid-cols-3 gap-2 text-[10px]">
                  <div className="bg-slate-950 border border-slate-800 rounded-lg p-2">
                    <div className="text-slate-400">Automation</div>
                    <div className="font-bold text-cyan-300">{r.utilityBreakdown.automationEfficiencyGain}/40</div>
                  </div>
                  <div className="bg-slate-950 border border-slate-800 rounded-lg p-2">
                    <div className="text-slate-400">No-Code Fit</div>
                    <div className="font-bold text-amber-300">{r.utilityBreakdown.noCodeAudienceFit}/35</div>
                  </div>
                  <div className="bg-slate-950 border border-slate-800 rounded-lg p-2">
                    <div className="text-slate-400">Maintenance</div>
                    <div className="font-bold text-emerald-300">{r.utilityBreakdown.maintenanceOverheadScore}/25</div>
                  </div>
                </div>

                {/* Velocity & Stack Compatibility */}
                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200 font-semibold">
                    {r.commitFrequency.commitsLast7Days}{r.commitFrequency.isSampleSaturated ? '+' : ''} commits (7d) • {r.commitFrequency.commitsLast30Days}{r.commitFrequency.isSampleSaturated ? '+' : ''} (30d)
                    {r.commitFrequency.commitsPerDaySample != null ? ` • ~${r.commitFrequency.commitsPerDaySample}/day` : ''}
                  </span>
                  {r.commitFrequency.latestCommitTimestamp && (
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-400">
                      Latest: {new Date(r.commitFrequency.latestCommitTimestamp).toLocaleDateString()}
                    </span>
                  )}
                  <span className={`px-2 py-0.5 rounded font-semibold ${r.techStack.typescriptCompatible ? 'bg-cyan-500/20 text-cyan-300' : 'bg-slate-800 text-slate-500'}`}>
                    TS {r.techStack.typescriptCompatible ? '✓' : '—'}
                  </span>
                  <span className={`px-2 py-0.5 rounded font-semibold ${r.techStack.dockerCompatible ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-500'}`}>
                    Docker {r.techStack.dockerCompatible ? '✓' : '—'}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-semibold">
                    License: {r.license || 'Unspecified'}
                  </span>
                  {r.changeSummary.latestReleaseTag && (
                    <span className="px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-semibold">
                      {r.changeSummary.latestReleaseTag}
                    </span>
                  )}
                </div>

                {/* Module Breakdown */}
                <ul className="space-y-1 text-[11px] text-slate-300 list-disc pl-4">
                  {r.moduleBreakdown.map((line, idx) => (
                    <li key={idx}>{line}</li>
                  ))}
                </ul>

                {r.changeSummary.architecturalAdditions && r.changeSummary.architecturalAdditions.length > 0 && (
                  <div className="bg-slate-950/70 border border-cyan-500/20 rounded-lg p-2.5 space-y-1">
                    <div className="text-[10px] font-bold uppercase text-cyan-300">Architectural Additions</div>
                    {r.changeSummary.architecturalAdditions.slice(0, 3).map((msg, i) => (
                      <div key={i} className="text-[10px] text-slate-200 truncate">• {msg}</div>
                    ))}
                  </div>
                )}

                {r.changeSummary.recentCommitHighlights.length > 0 && (
                  <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-2.5 space-y-1">
                    <div className="text-[10px] font-bold uppercase text-slate-400">Recent Changes</div>
                    {r.changeSummary.recentCommitHighlights.slice(0, 3).map((msg, i) => (
                      <div key={i} className="text-[10px] text-slate-300 truncate">• {msg}</div>
                    ))}
                  </div>
                )}

                {/* Integration Recommendation (> 70%) */}
                <div
                  className={`rounded-xl p-3 border text-[11px] space-y-1 ${
                    r.integrationRecommendation.eligibility === 'ELIGIBLE'
                      ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                      : r.integrationRecommendation.eligibility === 'REJECTED_LICENSE'
                      ? 'bg-rose-950/35 border-rose-500/40 text-rose-200'
                      : r.integrationRecommendation.recommended
                      ? 'bg-amber-950/30 border-amber-500/40 text-amber-200'
                      : 'bg-slate-950 border-slate-800 text-slate-400'
                  }`}
                >
                  <div className="font-bold flex items-center justify-between">
                    <span>
                      {r.integrationRecommendation.eligibility === 'ELIGIBLE'
                        ? 'Eligible (MIT / Apache-2.0 Cleared)'
                        : r.integrationRecommendation.eligibility === 'REJECTED_LICENSE'
                        ? 'Blocked — Strict License Gatekeeper'
                        : r.integrationRecommendation.eligibility === 'CONDITIONAL'
                        ? 'Conditional (License Review)'
                        : r.integrationRecommendation.recommended
                        ? 'Integration Recommended'
                        : 'Hold — Passive Watchlist'}
                    </span>
                    <span className="text-[10px] uppercase">
                      {r.integrationRecommendation.eligibility || r.integrationRecommendation.priority}
                    </span>
                  </div>
                  <p>{r.integrationRecommendation.headline}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
