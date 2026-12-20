import React, { useEffect, useState, useCallback } from 'react';
import {
  Plug,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Activity,
  ToggleLeft,
  ToggleRight,
  Radio,
} from 'lucide-react';

interface YouTubePlugin {
  id: string;
  name: string;
  category: string;
  description: string;
  enabled: boolean;
  requiresEnv?: string[];
  status: 'active' | 'ready' | 'needs_env' | 'disabled';
  lastRunAt?: string;
  lastSummary?: string;
}

interface LiveContextData {
  channelId: string;
  topicResearch: {
    totalRuns: number;
    seenTitlesCount: number;
    nextPattern?: { order: number; name: string } | null;
  };
  secrets16Rotation: {
    cursor: number;
    totalApps: number;
    nextApp: string;
  };
  scriptRotation: {
    totalGenerated: number;
    lastPatternName: string;
  } | null;
  youtubePlugins: {
    total: number;
    activeCount: number;
    needsEnvCount: number;
  };
  youtubeJobsCount: number;
}

interface SeoAuditResult {
  score: number;
  passed: boolean;
  checks: Array<{ id: string; label: string; ok: boolean; detail: string }>;
  suggestions: string[];
}

export const YouTubePluginsPanel: React.FC = () => {
  const [plugins, setPlugins] = useState<YouTubePlugin[]>([]);
  const [liveCtx, setLiveCtx] = useState<LiveContextData | null>(null);
  const [loading, setLoading] = useState(true);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // SEO & Retention Audit quick tester
  const [auditTitle, setAuditTitle] = useState('Windows 11 Memory Compression Secret Trick That Speeds Up PC');
  const [auditHook, setAuditHook] = useState('Aapke PC ki RAM bina naya laptop liye free karne ka hidden Windows command dekhein.');
  const [auditDescription, setAuditDescription] = useState(
    'Step 1: PowerShell ko Admin mein kholein. Step 2: Get-MMAgent command run karein. Step 3: MemoryCompression enable check karein. Aap kaunsa Windows tweak use karte hain?'
  );
  const [auditThumb1, setAuditThumb1] = useState('RAM FREE TRICK');
  const [auditThumb2, setAuditThumb2] = useState('WIN 11 SECRET');
  const [auditHashtags, setAuditHashtags] = useState('#ITCafeteria, #Shorts, #Windows11');
  const [auditResult, setAuditResult] = useState<SeoAuditResult | null>(null);
  const [auditing, setAuditing] = useState(false);

  const loadHub = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [plugRes, ctxRes] = await Promise.all([
        fetch('/api/youtube-plugins'),
        fetch('/api/agent/live-context?channelId=itcafeteria'),
      ]);
      const plugJson = await plugRes.json();
      const ctxJson = await ctxRes.json();
      if (!plugRes.ok || !plugJson.ok) throw new Error(plugJson.error || 'Plugins load failed');
      setPlugins(plugJson.plugins || []);
      if (ctxRes.ok && ctxJson.ok) setLiveCtx(ctxJson.context);
    } catch (err: any) {
      setError(err?.message || 'Failed to load YouTube Automation Hub');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHub();
  }, [loadHub]);

  const handleToggle = async (plugin: YouTubePlugin) => {
    setTogglingId(plugin.id);
    setError(null);
    try {
      const res = await fetch(`/api/youtube-plugins/${encodeURIComponent(plugin.id)}/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !plugin.enabled }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Toggle failed');
      setPlugins(json.plugins || []);
      const ctxRes = await fetch('/api/agent/live-context?channelId=itcafeteria');
      const ctxJson = await ctxRes.json();
      if (ctxRes.ok && ctxJson.ok) setLiveCtx(ctxJson.context);
    } catch (err: any) {
      setError(err?.message || 'Plugin toggle failed');
    } finally {
      setTogglingId(null);
    }
  };

  const handleRunAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuditing(true);
    setError(null);
    try {
      const res = await fetch('/api/youtube-plugins/seo-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: auditTitle,
          hook: auditHook,
          description: auditDescription,
          thumbnailLine1: auditThumb1,
          thumbnailLine2: auditThumb2,
          hashtags: auditHashtags.split(',').map((s) => s.trim()).filter(Boolean),
          aspectRatio: '9:16',
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'SEO audit failed');
      setAuditResult(json.audit);
      void loadHub();
    } catch (err: any) {
      setError(err?.message || 'SEO audit error');
    } finally {
      setAuditing(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Live Connected Studio Context Strip */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Radio className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-bold text-white">Live Connected Agent Context (Go Live &amp; Companion Sync)</h3>
          </div>
          <button
            type="button"
            onClick={() => void loadHub()}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {liveCtx ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="bg-slate-950 border border-slate-800 rounded-lg p-3">
              <p className="text-slate-400 text-[11px]">Next Research Pattern</p>
              <p className="text-cyan-300 font-semibold mt-0.5 truncate">
                {liveCtx.topicResearch.nextPattern
                  ? `#${liveCtx.topicResearch.nextPattern.order} ${liveCtx.topicResearch.nextPattern.name}`
                  : 'Auto Rotation'}
              </p>
              <p className="text-[10px] text-slate-500 mt-1">
                {liveCtx.topicResearch.totalRuns} runs • {liveCtx.topicResearch.seenTitlesCount} seen blocked
              </p>
            </div>
            <div className="bg-slate-950 border border-slate-800 rounded-lg p-3">
              <p className="text-slate-400 text-[11px]">Cat 7 Next Secret App (16)</p>
              <p className="text-amber-300 font-semibold mt-0.5">
                {liveCtx.secrets16Rotation.nextApp}
              </p>
              <p className="text-[10px] text-slate-500 mt-1">
                Slot #{liveCtx.secrets16Rotation.cursor + 1} / {liveCtx.secrets16Rotation.totalApps}
              </p>
            </div>
            <div className="bg-slate-950 border border-slate-800 rounded-lg p-3">
              <p className="text-slate-400 text-[11px]">YouTube Plugins Active</p>
              <p className="text-emerald-300 font-semibold mt-0.5">
                {liveCtx.youtubePlugins.activeCount} / {liveCtx.youtubePlugins.total} Active
              </p>
              <p className="text-[10px] text-slate-500 mt-1">
                {liveCtx.youtubePlugins.needsEnvCount} awaiting OAuth env
              </p>
            </div>
            <div className="bg-slate-950 border border-slate-800 rounded-lg p-3">
              <p className="text-slate-400 text-[11px]">YouTube Agent Queue</p>
              <p className="text-indigo-300 font-semibold mt-0.5">
                {liveCtx.youtubeJobsCount} Jobs
              </p>
              <p className="text-[10px] text-slate-500 mt-1">
                Last Script: {liveCtx.scriptRotation?.lastPatternName || 'None yet'}
              </p>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-400">Loading live studio context...</p>
        )}
      </div>

      {error && (
        <div className="bg-rose-950/50 border border-rose-800/70 rounded-lg px-3.5 py-2.5 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Plugins Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {plugins.map((plugin) => {
          const isActive = plugin.status === 'active';
          const needsEnv = plugin.status === 'needs_env';
          return (
            <div
              key={plugin.id}
              className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Plug className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      <h4 className="text-xs font-bold text-white">{plugin.name}</h4>
                    </div>
                    <p className="text-[10px] text-slate-400 mt-0.5">{plugin.category}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleToggle(plugin)}
                    disabled={togglingId === plugin.id}
                    className="shrink-0 cursor-pointer disabled:opacity-50"
                    title={plugin.enabled ? 'Disable plugin' : 'Enable plugin'}
                  >
                    {plugin.enabled ? (
                      <ToggleRight className="w-7 h-7 text-emerald-400" />
                    ) : (
                      <ToggleLeft className="w-7 h-7 text-slate-500" />
                    )}
                  </button>
                </div>

                <p className="text-[11px] text-slate-300 leading-relaxed">{plugin.description}</p>
              </div>

              <div className="pt-2.5 border-t border-slate-800 flex items-center justify-between gap-2 text-[10px]">
                <span
                  className={`font-semibold px-2 py-0.5 rounded border ${
                    isActive
                      ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-300'
                      : needsEnv
                      ? 'bg-amber-950/60 border-amber-700/60 text-amber-300'
                      : 'bg-slate-800 border-slate-700 text-slate-400'
                  }`}
                >
                  {isActive ? 'ACTIVE' : needsEnv ? 'NEEDS OAUTH ENV' : 'DISABLED'}
                </span>
                <span className="text-slate-500 truncate">
                  {plugin.lastSummary || (needsEnv ? `Requires: ${plugin.requiresEnv?.join(', ')}` : 'Ready')}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Built-in SEO, Hook & Retention Auditor Tester */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-bold text-white">YouTube SEO, Hook &amp; Retention Auditor</h3>
        </div>

        <form onSubmit={handleRunAudit} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Video Title (max 65 chars)</label>
              <input
                type="text"
                value={auditTitle}
                onChange={(e) => setAuditTitle(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Exact 3 Hashtags (comma-separated)</label>
              <input
                type="text"
                value={auditHashtags}
                onChange={(e) => setAuditHashtags(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Scene 1 Opening Hook (Zero Greetings)</label>
            <input
              type="text"
              value={auditHook}
              onChange={(e) => setAuditHook(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Thumbnail Line 1 (&lt;=14 chars)</label>
              <input
                type="text"
                value={auditThumb1}
                onChange={(e) => setAuditThumb1(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Thumbnail Line 2 (&lt;=14 chars)</label>
              <input
                type="text"
                value={auditThumb2}
                onChange={(e) => setAuditThumb2(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Description Draft</label>
            <textarea
              rows={2}
              value={auditDescription}
              onChange={(e) => setAuditDescription(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white resize-none"
            />
          </div>

          <button
            type="submit"
            disabled={auditing}
            className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Activity className="w-3.5 h-3.5" />
            <span>{auditing ? 'Auditing...' : 'Run SEO & Retention Audit'}</span>
          </button>
        </form>

        {auditResult && (
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-white flex items-center gap-2">
                {auditResult.passed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-400" />
                )}
                Audit Score: {auditResult.score}/100 ({auditResult.passed ? 'PASS' : 'NEEDS TWEAK'})
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {auditResult.checks.map((check) => (
                <div
                  key={check.id}
                  className={`rounded-lg px-3 py-2 border ${
                    check.ok
                      ? 'bg-emerald-950/30 border-emerald-800/60 text-emerald-200'
                      : 'bg-amber-950/30 border-amber-800/60 text-amber-200'
                  }`}
                >
                  <p className="font-semibold text-[11px]">{check.label}</p>
                  <p className="text-[10px] opacity-80">{check.detail}</p>
                </div>
              ))}
            </div>
            {auditResult.suggestions.length > 0 && (
              <ul className="list-disc pl-4 space-y-1 text-[11px] text-amber-200">
                {auditResult.suggestions.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
