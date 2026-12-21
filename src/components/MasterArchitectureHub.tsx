import React, { useState, useEffect, useCallback } from 'react';
import {
  Shield,
  Lock,
  Unlock,
  Layers,
  Film,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Send,
  XCircle,
  Activity,
  Sparkles,
  KeyRound,
} from 'lucide-react';
import { userAuthManager } from '../lib/userAuthStore';

interface PreFlightInfo {
  tenantId: string;
  channelId: string;
  user: { id: string; username: string; role: string };
  envReadiness: {
    creatomateConfigured: boolean;
    shotstackConfigured: boolean;
    youtubeOAuthConfigured: boolean;
    geminiConfigured: boolean;
  };
}

interface StagedItem {
  id: string;
  title: string;
  aspectRatio: '9:16' | '16:9';
  videoProvider: string;
  renderStatus: string;
  status: 'staged_pending_human_auth' | 'authorized_for_youtube_queue' | 'rejected';
  ownerUsername: string;
  createdAt: string;
  authorizedBy?: string;
}

interface AuditMemory {
  totalAudits: number;
  totalFailures: number;
  successfulPatterns: Array<{ key: string; stage: string; channelId: string; summary: string; count: number }>;
  failurePatterns: Array<{ errorCode: string; rootCause: string; remediationScript: string; count: number }>;
  recentLogs: Array<{
    id: string;
    timestamp: string;
    stage: string;
    ok: boolean;
    summary: string;
    errorCode?: string;
    remediationScript?: string;
  }>;
}

function authHeaders(): HeadersInit {
  const token = userAuthManager.getToken();
  return {
    'Content-Type': 'application/json',
    ...(token ? { 'x-user-token': token, Authorization: `Bearer ${token}` } : {}),
  };
}

export const MasterArchitectureHub: React.FC = () => {
  const [channelId, setChannelId] = useState('itcafeteria');
  const [categoryId, setCategoryId] = useState(4);
  const [topic, setTopic] = useState('Windows 11 PowerToys Text Extractor OCR Shortcut');
  const [videoProvider, setVideoProvider] = useState<'creatomate' | 'shotstack'>('shotstack');
  const [batchResult, setBatchResult] = useState<any>(null);

  const [preflight, setPreflight] = useState<PreFlightInfo | null>(null);
  const [preflightError, setPreflightError] = useState<string | null>(null);

  const [stage1Result, setStage1Result] = useState<any>(null);
  const [stage2Result, setStage2Result] = useState<any>(null);
  const [stage3Result, setStage3Result] = useState<any>(null);
  const [stagedItems, setStagedItems] = useState<StagedItem[]>([]);

  const [lockState, setLockState] = useState<any>(null);
  const [auditMemory, setAuditMemory] = useState<AuditMemory | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{ ok: boolean; text: string } | null>(null);

  const refreshMeta = useCallback(async () => {
    try {
      const [pfRes, lkRes, audRes] = await Promise.all([
        fetch(`/api/pipeline/preflight?channelId=${encodeURIComponent(channelId)}`, { headers: authHeaders() }),
        fetch(`/api/golive/lock/status?channelId=${encodeURIComponent(channelId)}`, { headers: authHeaders() }),
        fetch('/api/self-healing/audit-summary'),
      ]);

      const pfJson = await pfRes.json();
      if (pfRes.ok && pfJson.ok) {
        setPreflight(pfJson.preflight);
        setPreflightError(null);
      } else {
        setPreflight(null);
        setPreflightError(pfJson.error || 'Login required for tenant-locked pipeline actions.');
      }

      const lkJson = await lkRes.json();
      if (lkRes.ok && lkJson.ok) setLockState(lkJson);

      const audJson = await audRes.json();
      if (audRes.ok && audJson.ok) setAuditMemory(audJson.memory);

      if (pfRes.ok) {
        const stgRes = await fetch(`/api/pipeline/stage4-staging?channelId=${encodeURIComponent(channelId)}`, {
          headers: authHeaders(),
        });
        const stgJson = await stgRes.json();
        if (stgRes.ok && stgJson.ok) setStagedItems(stgJson.items || []);
      }
    } catch (err: any) {
      setPreflightError(err?.message || 'Status fetch error');
    }
  }, [channelId]);

  useEffect(() => {
    void refreshMeta();
  }, [refreshMeta]);

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setStatusBanner(null);
    try {
      await fn();
      await refreshMeta();
    } catch (err: any) {
      setStatusBanner({ ok: false, text: err?.message || 'Action failed' });
    } finally {
      setBusy(null);
    }
  };

  const handleStage1 = () =>
    runAction('s1', async () => {
      const res = await fetch('/api/pipeline/stage1-research', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ channelId, categoryId, niche: channelId === 'beautyhub' ? 'Beauty' : 'Tech', channelName: channelId }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Stage 1 blocked');
      setStage1Result(json.cache);
      setStatusBanner({ ok: true, text: `Stage 1 complete: cached ${json.cache.topics.length} isolated topics.` });
    });

  const handleStage2 = () =>
    runAction('s2', async () => {
      const res = await fetch('/api/pipeline/stage2-script', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ channelId, categoryId, topic, sceneCount: 6 }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Stage 2 blocked');
      setStage2Result(json.directives);
      setStatusBanner({ ok: true, text: `Stage 2 complete: ${json.directives.scenes.length} category-rule directives ready (no raw video).` });
    });

  const handleStage3 = () =>
    runAction('s3', async () => {
      const res = await fetch('/api/pipeline/stage3-video', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          channelId,
          provider: videoProvider,
          title: stage2Result?.title || topic,
          aspectRatio: stage2Result?.aspectRatio || (categoryId === 9 ? '16:9' : '9:16'),
          scenes: stage2Result?.scenes || [],
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Stage 3 blocked');
      setStage3Result(json.assembly);
      setStatusBanner({
        ok: true,
        text: `Stage 3 ready (${json.assembly.provider}): ${json.assembly.renderStatus}.`,
      });
    });

  const handleStage4Enqueue = () =>
    runAction('s4q', async () => {
      const res = await fetch('/api/pipeline/stage4-staging', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          channelId,
          title: stage3Result?.title || stage2Result?.title || topic,
          aspectRatio: stage3Result?.aspectRatio || (categoryId === 9 ? '16:9' : '9:16'),
          videoProvider,
          renderStatus: stage3Result?.renderStatus || 'directive_ready_needs_api_key',
          renderJobId: stage3Result?.renderJobId,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Stage 4 enqueue failed');
      setStatusBanner({ ok: true, text: 'Staged in human approval queue (auto-publish disabled).' });
    });

  const handleAuthorize = (id: string) =>
    runAction(`auth-${id}`, async () => {
      const res = await fetch(`/api/pipeline/stage4-staging/${encodeURIComponent(id)}/authorize`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ channelId, confirmedByHuman: true }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Authorization failed');
      setStatusBanner({ ok: true, text: json.message });
    });

  const handleReject = (id: string) =>
    runAction(`rej-${id}`, async () => {
      const res = await fetch(`/api/pipeline/stage4-staging/${encodeURIComponent(id)}/reject`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ channelId }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Reject failed');
      setStatusBanner({ ok: true, text: 'Staged item rejected.' });
    });

  const handlePublish = (id: string) =>
    runAction(`pub-${id}`, async () => {
      const res = await fetch(`/api/pipeline/stage4-staging/${encodeURIComponent(id)}/publish`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ channelId, confirmedByHuman: true }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Publish failed');
      setStatusBanner({ ok: true, text: json.message });
    });

  const handleStockBatch = () =>
    runAction('stock-batch', async () => {
      const res = await fetch('/api/pipeline/stock-batch', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ channelId, categoryId, provider: videoProvider, limit: 3 }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Stock batch processing failed');
      setBatchResult(json);
      setStatusBanner({
        ok: true,
        text: `Stock batch processed ${json.processedCount} backlog story/stories -> ${videoProvider.toUpperCase()} -> Stage 4 Staging Area.`,
      });
    });

  const handleLockAcquire = () =>
    runAction('lock-acq', async () => {
      const res = await fetch('/api/golive/lock/acquire', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ channelId, topic }),
      });
      const json = await res.json();
      if (res.status === 409) {
        setStatusBanner({ ok: false, text: `Duplicate trigger suppressed (#${json.lock?.suppressedTriggers}): ${json.error}` });
        return;
      }
      if (!res.ok || !json.ok) throw new Error(json.error || 'Lock acquire failed');
      setStatusBanner({ ok: true, text: `Exclusive Go Live lock acquired (${json.lock.sessionId}).` });
    });

  const handleLockRelease = () =>
    runAction('lock-rel', async () => {
      const res = await fetch('/api/golive/lock/release', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ channelId }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Release failed');
      setStatusBanner({ ok: true, text: json.released ? 'Exclusive lock released.' : 'No active lock to release.' });
    });

  const handleSelfHealScan = () =>
    runAction('heal', async () => {
      const res = await fetch('/api/self-healing/diagnose-and-heal', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ channelId }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Audit scan failed');
      setStatusBanner({ ok: true, text: (json.healedActions || []).join(' • ') });
    });

  return (
    <div className="space-y-5">
      {/* 1. Multi-Tenant Auth Lock & Pre-Flight */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-bold text-white">1. Multi-Tenant Auth Lock &amp; Channel Isolation</h3>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={channelId}
              onChange={(e) => setChannelId(e.target.value)}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
            >
              <option value="itcafeteria">itcafeteria</option>
              <option value="beautyhub">beautyhub</option>
            </select>
            <button
              type="button"
              onClick={() => void refreshMeta()}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Verify</span>
            </button>
          </div>
        </div>

        {preflight ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div className="bg-slate-950 border border-emerald-800/50 rounded-lg p-2.5">
              <p className="text-[10px] text-slate-400">Authenticated Tenant</p>
              <p className="font-semibold text-emerald-300 truncate">{preflight.user.username} ({preflight.user.role})</p>
            </div>
            <div className="bg-slate-950 border border-slate-800 rounded-lg p-2.5">
              <p className="text-[10px] text-slate-400">YouTube OAuth Env</p>
              <p className={`font-semibold ${preflight.envReadiness.youtubeOAuthConfigured ? 'text-emerald-300' : 'text-amber-300'}`}>
                {preflight.envReadiness.youtubeOAuthConfigured ? 'CONFIGURED' : 'MISSING'}
              </p>
            </div>
            <div className="bg-slate-950 border border-slate-800 rounded-lg p-2.5">
              <p className="text-[10px] text-slate-400">Creatomate / Shotstack</p>
              <p className="font-semibold text-cyan-300">
                {preflight.envReadiness.creatomateConfigured || preflight.envReadiness.shotstackConfigured ? 'READY' : 'DIRECTIVE ONLY'}
              </p>
            </div>
            <div className="bg-slate-950 border border-slate-800 rounded-lg p-2.5">
              <p className="text-[10px] text-slate-400">Gemini API</p>
              <p className={`font-semibold ${preflight.envReadiness.geminiConfigured ? 'text-emerald-300' : 'text-rose-300'}`}>
                {preflight.envReadiness.geminiConfigured ? 'ACTIVE' : 'MISSING'}
              </p>
            </div>
          </div>
        ) : (
          <div className="bg-amber-950/40 border border-amber-800/60 rounded-lg px-3 py-2 text-xs text-amber-200 flex items-center gap-2">
            <KeyRound className="w-4 h-4 shrink-0" />
            <span>{preflightError || 'Pre-flight lock awaiting valid user login token.'}</span>
          </div>
        )}
      </div>

      {statusBanner && (
        <div
          className={`rounded-lg px-3.5 py-2.5 text-xs border flex items-center gap-2 ${
            statusBanner.ok
              ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
              : 'bg-rose-950/40 border-rose-700/60 text-rose-200'
          }`}
        >
          {statusBanner.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{statusBanner.text}</span>
        </div>
      )}

      {/* 2. Strictly Separated 4-Stage Pipeline */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-bold text-white">2. 4-Stage Automated Content Pipeline</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(Number(e.target.value))}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-white"
            >
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((id) => (
                <option key={id} value={id}>Cat {id}{id === 9 ? ' (16:9)' : ''}</option>
              ))}
            </select>
            <select
              value={videoProvider}
              onChange={(e) => setVideoProvider(e.target.value as 'creatomate' | 'shotstack')}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-white"
            >
              <option value="creatomate">Creatomate</option>
              <option value="shotstack">Shotstack</option>
            </select>
          </div>
        </div>

        <input
          type="text"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="Concrete video topic for Stage 2 directives..."
          className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
        />

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleStage1()}
            className="bg-slate-950 hover:bg-slate-800 border border-slate-700 rounded-xl p-3 text-left space-y-1 cursor-pointer disabled:opacity-50"
          >
            <p className="text-cyan-300 font-bold">Stage 1: Research</p>
            <p className="text-[11px] text-slate-400">Localized tenant/channel cache</p>
            {stage1Result && <p className="text-[10px] text-emerald-300">✓ {stage1Result.topics.length} cached</p>}
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleStage2()}
            className="bg-slate-950 hover:bg-slate-800 border border-slate-700 rounded-xl p-3 text-left space-y-1 cursor-pointer disabled:opacity-50"
          >
            <p className="text-indigo-300 font-bold">Stage 2: Scripting</p>
            <p className="text-[11px] text-slate-400">Category-rule LLM directives only</p>
            {stage2Result && <p className="text-[10px] text-emerald-300">✓ {stage2Result.scenes.length} scenes ({stage2Result.aspectRatio})</p>}
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleStage3()}
            className="bg-slate-950 hover:bg-slate-800 border border-slate-700 rounded-xl p-3 text-left space-y-1 cursor-pointer disabled:opacity-50"
          >
            <p className="text-amber-300 font-bold flex items-center gap-1"><Film className="w-3.5 h-3.5" />Stage 3: Video API</p>
            <p className="text-[11px] text-slate-400">{videoProvider} JSON assembly</p>
            {stage3Result && <p className="text-[10px] text-emerald-300">✓ {stage3Result.renderStatus}</p>}
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleStage4Enqueue()}
            className="bg-slate-950 hover:bg-slate-800 border border-cyan-700/70 rounded-xl p-3 text-left space-y-1 cursor-pointer disabled:opacity-50"
          >
            <p className="text-emerald-300 font-bold flex items-center gap-1"><Send className="w-3.5 h-3.5" />Stage 4: Stage It</p>
            <p className="text-[11px] text-slate-400">Human approval queue only</p>
            <p className="text-[10px] text-slate-300">{stagedItems.length} item(s) staged</p>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-950 border border-slate-800 rounded-lg p-3 text-xs">
          <div>
            <p className="font-semibold text-white">Stock Processing (Backlog Queue → {videoProvider.toUpperCase()} → Staging)</p>
            <p className="text-[10px] text-slate-400">Batch converts stored backlog stories into 10s scene directives + v3.45 Thumbnail specs.</p>
          </div>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleStockBatch()}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-[11px] cursor-pointer disabled:opacity-50"
          >
            Process 3 Backlog Stories
          </button>
        </div>

        {batchResult?.processed?.length > 0 && (
          <div className="bg-slate-950 border border-indigo-800/60 rounded-lg p-3 text-[11px] space-y-1">
            <p className="text-indigo-300 font-semibold">Latest Stock Batch ({batchResult.processedCount} processed)</p>
            {batchResult.processed.map((p: any) => (
              <p key={p.id} className="text-slate-300 truncate">
                • {p.title} — {p.scenesCount} scenes • {p.renderStatus} • Thumb: {p.headline} ({p.thumbnailTag})
              </p>
            ))}
          </div>
        )}

        {stage2Result?.thumbnail && (
          <div className="bg-slate-950 border border-amber-800/50 rounded-lg p-3 text-xs space-y-1">
            <p className="text-amber-300 font-semibold">
              Auto Thumbnail Agent {stage2Result.thumbnail.specVersion} ({stage2Result.thumbnail.frameRatio} • {stage2Result.thumbnail.characterTag})
            </p>
            <p className="text-[11px] text-slate-300">
              Headline: <strong>{stage2Result.thumbnail.line1}</strong> / <strong className="text-cyan-300">{stage2Result.thumbnail.line2}</strong> • Sub-Banner: <span className="bg-amber-400 text-slate-950 px-1.5 py-0.5 rounded font-bold text-[10px]">{stage2Result.thumbnail.subBanner}</span>
            </p>
            <p className="text-[10px] text-slate-400">
              Margins: Top {stage2Result.thumbnail.safeMargins.top} clean • Bottom {stage2Result.thumbnail.safeMargins.bottom} clean • Safe Area {stage2Result.thumbnail.safeMargins.middleSafeArea}
            </p>
          </div>
        )}

        {/* Stage 4 Staging Area Table */}
        <div className="space-y-2">
          <p className="text-[11px] font-semibold text-slate-300">Stage 4 Staging Area (Single-Click Human Authorization Required — Zero Auto-Publish)</p>
          {stagedItems.length === 0 ? (
            <p className="text-[11px] text-slate-500 bg-slate-950 border border-slate-800 rounded-lg px-3 py-2">
              No staged items yet for {channelId}. Click Stage 4 above to queue a package for manual authorization.
            </p>
          ) : (
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {stagedItems.map((item) => (
                <div key={item.id} className="bg-slate-950 border border-slate-800 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-white truncate">{item.title}</p>
                    <p className="text-[10px] text-slate-400">
                      {item.aspectRatio} • {item.videoProvider} • {item.status}
                    </p>
                  </div>
                  {item.status === 'staged_pending_human_auth' && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handlePublish(item.id)}
                        className="px-2.5 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Send className="w-3 h-3" />
                        <span>Publish</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAuthorize(item.id)}
                        className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Authorize</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleReject(item.id)}
                        className="px-2.5 py-1 rounded bg-rose-900/70 hover:bg-rose-800 text-rose-100 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <XCircle className="w-3 h-3" />
                        <span>Reject</span>
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 3. Go Live Exclusive Lock + 4. Self-Healing Audit */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3 text-xs">
          <div className="flex items-center gap-2">
            {lockState?.activeLock ? <Lock className="w-4 h-4 text-amber-400" /> : <Unlock className="w-4 h-4 text-emerald-400" />}
            <h3 className="text-sm font-bold text-white">3. Go Live Exclusive Lock Protocol</h3>
          </div>
          <p className="text-[11px] text-slate-400">
            Blocks secondary Go Live triggers with HTTP 409 Conflict when an active session lock is held, preventing looping crashes.
          </p>
          <div className="bg-slate-950 border border-slate-800 rounded-lg p-3">
            {lockState?.activeLock ? (
              <div className="space-y-1">
                <p className="text-amber-300 font-semibold">LOCKED • Session {lockState.activeLock.sessionId}</p>
                <p className="text-[10px] text-slate-400">
                  Owner: {lockState.activeLock.ownerUsername} • Suppressed Duplicates: {lockState.activeLock.suppressedTriggers}
                </p>
              </div>
            ) : (
              <p className="text-emerald-300 font-semibold">UNLOCKED — Ready for single exclusive session</p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleLockAcquire()}
              className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              Acquire / Test Duplicate
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleLockRelease()}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold cursor-pointer disabled:opacity-50"
            >
              Release Lock
            </button>
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-bold text-white">4. Self-Healing Audit &amp; Pattern Memory</h3>
            </div>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleSelfHealScan()}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Sparkles className="w-3 h-3" />
              <span>Run Audit</span>
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="bg-slate-950 border border-slate-800 rounded-lg p-2">
              <p className="text-[10px] text-slate-400">Audits</p>
              <p className="font-mono font-bold text-white">{auditMemory?.totalAudits || 0}</p>
            </div>
            <div className="bg-slate-950 border border-slate-800 rounded-lg p-2">
              <p className="text-[10px] text-slate-400">Success Patterns</p>
              <p className="font-mono font-bold text-emerald-300">{auditMemory?.successfulPatterns?.length || 0}</p>
            </div>
            <div className="bg-slate-950 border border-slate-800 rounded-lg p-2">
              <p className="text-[10px] text-slate-400">Failure Signatures</p>
              <p className="font-mono font-bold text-amber-300">{auditMemory?.failurePatterns?.length || 0}</p>
            </div>
          </div>
          <div className="space-y-1.5 max-h-36 overflow-y-auto">
            {(auditMemory?.recentLogs || []).slice(0, 5).map((log) => (
              <div key={log.id} className="bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5">
                <p className={`text-[11px] font-semibold ${log.ok ? 'text-emerald-300' : 'text-amber-300'}`}>
                  [{log.stage}] {log.summary}
                </p>
                {log.remediationScript && (
                  <p className="text-[10px] text-slate-400 mt-0.5">Fix: {log.remediationScript}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
