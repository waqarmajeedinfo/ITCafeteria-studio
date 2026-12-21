import React, { useCallback, useEffect, useState } from 'react';
import {
  Rocket,
  ShieldCheck,
  Image as ImageIcon,
  Code2,
  Copy,
  Check,
  XCircle,
  RefreshCw,
  Layers,
  ExternalLink,
  AlertCircle,
  CheckCircle2,
  Film,
  Sparkles,
  Lock,
} from 'lucide-react';
import { userAuthManager } from '../lib/userAuthStore';
import { loadAllChannels } from '../lib/channelStore';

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

interface StagedItem {
  id: string;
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
  authorizedAt?: string;
  authorizedBy?: string;
}

interface StagingReadiness {
  shotstackConfigured: boolean;
  creatomateConfigured: boolean;
  youtubeOAuthConfigured: boolean;
  hasOAuthCookie?: boolean;
}

interface StagingAreaDashboardProps {
  onNavigateTab?: (tab: string) => void;
}

export const StagingAreaDashboard: React.FC<StagingAreaDashboardProps> = ({ onNavigateTab }) => {
  const channelsMap = loadAllChannels();
  const channelList = Object.values(channelsMap);
  const [channelId, setChannelId] = useState<string>(channelList[0]?.id || 'itcafeteria');
  const activeChannel = channelsMap[channelId];

  const [items, setItems] = useState<StagedItem[]>([]);
  const [readiness, setReadiness] = useState<StagingReadiness>({
    shotstackConfigured: false,
    creatomateConfigured: false,
    youtubeOAuthConfigured: false,
    hasOAuthCookie: false,
  });
  const [activeLock, setActiveLock] = useState<{ sessionId: string; topic?: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [expandedJsonId, setExpandedJsonId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const authHeaders = useCallback((): Record<string, string> => {
    const token = userAuthManager.getToken();
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) {
      h['x-user-token'] = token;
      h['Authorization'] = `Bearer ${token}`;
    }
    return h;
  }, []);

  const loadStaging = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await fetch(`/api/pipeline/stage4-staging?channelId=${encodeURIComponent(channelId)}`, {
        headers: authHeaders(),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        setItems(Array.isArray(data.items) ? data.items : []);
        if (data.envReadiness) setReadiness(data.envReadiness);
        setActiveLock(data.activeGoLiveLock || null);
      } else {
        setNotice({ ok: false, text: data.error || 'Pre-flight auth required to view Staging Area.' });
      }
    } catch (e: any) {
      setNotice({ ok: false, text: e?.message || 'Failed to reach Staging Area API.' });
    } finally {
      setLoading(false);
    }
  }, [channelId, authHeaders]);

  useEffect(() => {
    void loadStaging();
  }, [loadStaging]);

  const copyText = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handlePublish = async (id: string) => {
    setBusyId(id);
    setNotice(null);
    try {
      const resp = await fetch(`/api/pipeline/stage4-staging/${encodeURIComponent(id)}/publish`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ channelId, confirmedByHuman: true }),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        setNotice({ ok: true, text: data.message || 'Authorized for YouTube Data API publish queue.' });
        await loadStaging();
      } else {
        setNotice({ ok: false, text: data.error || 'Publish authorization failed.' });
      }
    } catch (e: any) {
      setNotice({ ok: false, text: e?.message || 'Network error while publishing.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (id: string) => {
    setBusyId(id);
    setNotice(null);
    try {
      const resp = await fetch(`/api/pipeline/stage4-staging/${encodeURIComponent(id)}/reject`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ channelId }),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        setNotice({ ok: true, text: 'Staged asset rejected.' });
        await loadStaging();
      } else {
        setNotice({ ok: false, text: data.error || 'Reject failed.' });
      }
    } catch (e: any) {
      setNotice({ ok: false, text: e?.message || 'Network error.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleStockBatch = async () => {
    setBatchRunning(true);
    setNotice(null);
    try {
      const resp = await fetch('/api/pipeline/stock-batch', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ channelId, limit: 3, provider: 'shotstack' }),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        setNotice({
          ok: true,
          text: `Processed ${data.processedCount} backlog story/stories -> Shotstack JSON directives + v3.45 thumbnails -> Staging Area.`,
        });
        await loadStaging();
      } else {
        setNotice({ ok: false, text: data.error || 'Stock batch failed.' });
      }
    } catch (e: any) {
      setNotice({ ok: false, text: e?.message || 'Network error running stock batch.' });
    } finally {
      setBatchRunning(false);
    }
  };

  const pendingCount = items.filter((i) => i.status === 'staged_pending_human_auth').length;
  const authorizedCount = items.filter((i) => i.status === 'authorized_for_youtube_queue').length;
  const rejectedCount = items.filter((i) => i.status === 'rejected').length;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-slate-900/95 via-slate-900 to-emerald-950/60 border border-emerald-500/30 rounded-2xl p-6 shadow-xl">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap mb-2">
              <span className="px-3 py-1 bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 rounded-full text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Stage 4 — Dedicated Staging Area</span>
              </span>
              <span className="text-xs text-slate-400 flex items-center gap-1.5">
                <span>Channel:</span>
                {channelList.length > 1 ? (
                  <select
                    value={channelId}
                    onChange={(e) => setChannelId(e.target.value)}
                    className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-0.5 text-slate-200 font-semibold text-xs focus:outline-none focus:border-emerald-400"
                  >
                    {channelList.map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        {ch.name || ch.id}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-slate-200 font-semibold">{activeChannel?.name || channelId}</span>
                )}
                <span>• Zero Auto-Publish</span>
              </span>
              {activeLock && (
                <span className="px-2 py-0.5 bg-amber-500/15 text-amber-300 border border-amber-500/40 rounded-full text-[10px] font-semibold flex items-center gap-1">
                  <Lock className="w-3 h-3" /> Go Live Lock Active
                </span>
              )}
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight flex items-center gap-2.5">
              <Rocket className="w-6 h-6 text-emerald-400" />
              <span>Staging Area & YouTube Publish Hub</span>
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 mt-1 max-w-3xl leading-relaxed">
              Every asset dispatched via Publish flows here with Shotstack JSON directives and automatic v3.45 Thumbnail Packaging (9:16, 20% clean top/bottom margins, @WM25-1 lock). Click Publish once to authorize YouTube Data API upload.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('pending')}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5 text-cyan-400" />
                <span>Pending Queue</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleStockBatch}
              disabled={batchRunning}
              className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 shadow-lg shadow-indigo-900/40 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{batchRunning ? 'Processing...' : 'Stock Batch (3)'}</span>
            </button>
            <button
              type="button"
              onClick={() => void loadStaging()}
              disabled={loading}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Readiness & Stats Strip */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mt-5 pt-5 border-t border-slate-800/80">
          <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3">
            <div className="text-[11px] text-slate-400">Awaiting Auth</div>
            <div className="text-2xl font-bold text-amber-400">{pendingCount}</div>
          </div>
          <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3">
            <div className="text-[11px] text-slate-400">Authorized</div>
            <div className="text-2xl font-bold text-emerald-400">{authorizedCount}</div>
          </div>
          <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3">
            <div className="text-[11px] text-slate-400">Rejected</div>
            <div className="text-2xl font-bold text-slate-400">{rejectedCount}</div>
          </div>
          <div className={`bg-slate-950/70 border rounded-xl p-3 ${readiness.shotstackConfigured ? 'border-emerald-500/40' : 'border-amber-500/40'}`}>
            <div className="text-[11px] text-slate-400">Shotstack API</div>
            <div className={`text-xs font-bold mt-1.5 ${readiness.shotstackConfigured ? 'text-emerald-300' : 'text-amber-300'}`}>
              {readiness.shotstackConfigured ? 'Connected' : 'Needs SHOTSTACK_API_KEY'}
            </div>
          </div>
          <div className={`bg-slate-950/70 border rounded-xl p-3 ${readiness.youtubeOAuthConfigured && readiness.hasOAuthCookie ? 'border-emerald-500/40' : 'border-cyan-500/30'}`}>
            <div className="text-[11px] text-slate-400">YouTube OAuth</div>
            <div className={`text-xs font-bold mt-1.5 flex items-center gap-1 ${readiness.hasOAuthCookie ? 'text-emerald-300' : 'text-cyan-300'}`}>
              <span>{readiness.hasOAuthCookie ? 'Session Connected' : 'Connect Required'}</span>
              {!readiness.hasOAuthCookie && (
                <a
                  href="/youtube-publishing/connect"
                  className="underline text-cyan-400 hover:text-cyan-200 inline-flex items-center"
                  title="Connect YouTube OAuth session"
                >
                  <ExternalLink className="w-3 h-3 ml-0.5" />
                </a>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Inline Feedback Notice */}
      {notice && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs flex items-center gap-2 ${
            notice.ok
              ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-950/60 border-rose-500/40 text-rose-200'
          }`}
        >
          {notice.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Staged Items List */}
      {items.length === 0 ? (
        <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-10 text-center space-y-3">
          <Film className="w-10 h-10 text-slate-600 mx-auto" />
          <h3 className="text-base font-bold text-slate-200">Staging Area abhi khali hai</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Kisi bhi story par <span className="text-emerald-300 font-semibold">Publish</span> click karein (Stage 3 Shotstack dispatch trigger) ya upar <span className="text-indigo-300 font-semibold">Stock Batch (3)</span> chalayein.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {items.map((item) => {
            const thumb = item.thumbnail;
            const isExpanded = expandedJsonId === item.id;
            return (
              <div
                key={item.id}
                className="bg-slate-900/90 border border-slate-800 hover:border-slate-700 rounded-2xl p-5 shadow-lg space-y-4"
              >
                <div className="flex flex-col lg:flex-row gap-5">
                  {/* Left: v3.45 Vertical 9:16 Safe-Zone Thumbnail Spec Preview */}
                  {thumb && (
                    <div className="w-full sm:w-44 shrink-0 bg-slate-950 border border-cyan-500/30 rounded-xl overflow-hidden flex flex-col">
                      <div className="h-7 bg-slate-900/90 border-b border-dashed border-cyan-500/30 flex items-center justify-center text-[9px] font-semibold text-slate-400 tracking-wide">
                        20% TOP CLEAN
                      </div>
                      <div className="flex-1 p-2.5 flex flex-col justify-between bg-gradient-to-b from-slate-900 via-cyan-950/30 to-slate-900 min-h-[120px]">
                        <div className="flex items-center justify-between text-[9px]">
                          <span className="font-bold text-cyan-300">{thumb.specVersion} • {thumb.frameRatio}</span>
                          <span className="font-bold text-emerald-300">{thumb.characterTag}</span>
                        </div>
                        <div className="text-center my-1.5 space-y-1">
                          <div className="text-[11px] font-black text-white uppercase leading-tight">{thumb.line1}</div>
                          {thumb.line2 && (
                            <div className="text-[11px] font-black text-cyan-300 uppercase leading-tight">{thumb.line2}</div>
                          )}
                          <div className="inline-block px-2 py-0.5 bg-amber-400 text-slate-950 text-[9px] font-black rounded uppercase mt-1">
                            {thumb.subBanner}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyText(thumb.prompt, `thumb-${item.id}`)}
                          className="w-full py-1 rounded bg-slate-800 hover:bg-slate-700 text-[9px] text-cyan-200 font-semibold flex items-center justify-center gap-1 cursor-pointer"
                        >
                          {copiedKey === `thumb-${item.id}` ? <Check className="w-2.5 h-2.5 text-emerald-400" /> : <ImageIcon className="w-2.5 h-2.5" />}
                          <span>{copiedKey === `thumb-${item.id}` ? 'Prompt Copied' : 'Copy v3.45 Prompt'}</span>
                        </button>
                      </div>
                      <div className="h-7 bg-slate-900/90 border-t border-dashed border-cyan-500/30 flex items-center justify-center text-[9px] font-semibold text-slate-400 tracking-wide">
                        20% BOTTOM CLEAN
                      </div>
                    </div>
                  )}

                  {/* Right: Asset Metadata + Actions */}
                  <div className="flex-1 min-w-0 flex flex-col justify-between gap-3">
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <h3 className="text-base font-bold text-white leading-snug">{item.title}</h3>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              item.status === 'authorized_for_youtube_queue'
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                : item.status === 'rejected'
                                ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                                : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                            }`}
                          >
                            {item.status === 'authorized_for_youtube_queue'
                              ? 'Authorized'
                              : item.status === 'rejected'
                              ? 'Rejected'
                              : 'Pending Human Auth'}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-800 text-cyan-300 border border-slate-700">
                            {item.videoProvider.toUpperCase()} • {item.renderStatus === 'queued_external' ? `Job ${item.renderJobId || 'queued'}` : 'Directive Ready'}
                          </span>
                        </div>
                      </div>

                      <p className="text-xs text-slate-400 line-clamp-2">{item.description}</p>

                      <div className="flex items-center gap-3 text-[11px] text-slate-400 flex-wrap">
                        <span>Ratio: <strong className="text-slate-200">{item.aspectRatio}</strong></span>
                        {item.scenesCount && (
                          <span>Scenes: <strong className="text-slate-200">{item.scenesCount} x 10s</strong></span>
                        )}
                        {item.cadenceSpec && (
                          <span>Cadence: <strong className="text-slate-200">{item.cadenceSpec.avgWordsPerSec} w/s</strong></span>
                        )}
                        {item.tags?.length > 0 && (
                          <span className="truncate max-w-xs">Tags: <strong className="text-cyan-300">{item.tags.slice(0, 5).join(', ')}</strong></span>
                        )}
                      </div>
                    </div>

                    {/* Action Controls */}
                    <div className="flex items-center justify-between gap-2 flex-wrap pt-3 border-t border-slate-800/80">
                      <button
                        type="button"
                        onClick={() => setExpandedJsonId(isExpanded ? null : item.id)}
                        className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Code2 className="w-3.5 h-3.5" />
                        <span>{isExpanded ? 'Hide Shotstack JSON / cURL' : 'Shotstack JSON / cURL'}</span>
                      </button>

                      <div className="flex items-center gap-2 flex-wrap">
                        {item.status !== 'rejected' && (
                          <button
                            type="button"
                            onClick={() => void handleReject(item.id)}
                            disabled={busyId === item.id}
                            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-rose-950/70 text-rose-300 border border-rose-500/30 text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handlePublish(item.id)}
                          disabled={busyId === item.id || item.status === 'rejected'}
                          className="px-4 py-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-lg shadow-emerald-900/40 cursor-pointer disabled:opacity-50"
                        >
                          <Rocket className="w-3.5 h-3.5" />
                          <span>
                            {busyId === item.id
                              ? 'Authorizing...'
                              : item.status === 'authorized_for_youtube_queue'
                              ? 'Re-Dispatch Publish'
                              : 'Publish to YouTube'}
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Collapsible Shotstack JSON & Redacted cURL */}
                {isExpanded && (
                  <div className="space-y-2 pt-3 border-t border-slate-800">
                    {item.curlCommand && (
                      <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-1.5">
                        <div className="flex items-center justify-between text-[10px] font-bold text-slate-400 uppercase">
                          <span>Redacted cURL Dispatch Directive</span>
                          <button
                            type="button"
                            onClick={() => copyText(item.curlCommand || '', `curl-${item.id}`)}
                            className="text-cyan-400 hover:text-cyan-300 flex items-center gap-1 cursor-pointer"
                          >
                            {copiedKey === `curl-${item.id}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedKey === `curl-${item.id}` ? 'Copied' : 'Copy cURL'}</span>
                          </button>
                        </div>
                        <pre className="text-[10px] text-emerald-300 font-mono whitespace-pre-wrap break-all max-h-28 overflow-auto">
                          {item.curlCommand}
                        </pre>
                      </div>
                    )}
                    {item.shotstackPayload && (
                      <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-1.5">
                        <div className="flex items-center justify-between text-[10px] font-bold text-slate-400 uppercase">
                          <span>Shotstack JSON Render Payload</span>
                          <button
                            type="button"
                            onClick={() => copyText(JSON.stringify(item.shotstackPayload, null, 2), `json-${item.id}`)}
                            className="text-cyan-400 hover:text-cyan-300 flex items-center gap-1 cursor-pointer"
                          >
                            {copiedKey === `json-${item.id}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedKey === `json-${item.id}` ? 'Copied' : 'Copy JSON'}</span>
                          </button>
                        </div>
                        <pre className="text-[10px] text-cyan-200 font-mono whitespace-pre-wrap break-all max-h-48 overflow-auto">
                          {JSON.stringify(item.shotstackPayload, null, 2)}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
