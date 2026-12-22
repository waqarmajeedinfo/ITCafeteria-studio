import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldCheck,
  RefreshCw,
  Copy,
  Check,
  Cpu,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Sparkles,
  Trash2,
  Clock,
  MessageSquareText,
  Sliders,
  Zap,
} from 'lucide-react';

type AdminOverrideDecision = 'PENDING_ADMIN_REVIEW' | 'APPROVED' | 'REJECTED';

interface SubAgentKpiEntry {
  id: string;
  name: string;
  category: string;
  runCount: number;
  successCount: number;
  errorCount: number;
  utilityPrecision: number;
  status: 'HEALTHY' | 'TUNING_APPLIED' | 'DEGRADED';
  lastResult: string;
  injectedPromptOverride: string | null;
  lastTunedAt: string | null;
}

interface IntegrationBlueprint {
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

interface JarvisPaajiConfig {
  autoBroadcastEnabled: boolean;
  strictLicenseGateEnabled: boolean;
  autoSelfHealEnabled: boolean;
  githubPollingEnabled: boolean;
  pollingIntervalMinutes: number;
  kpiThresholdPercent: number;
  utilityThresholdPercent: number;
}

interface JarvisPaajiSnapshot {
  schemaVersion: string;
  config?: JarvisPaajiConfig;
  auditCycleNumber: number;
  lastAuditAt: string | null;
  nextBroadcastPktLabel: string;
  pollingIntervalMinutes: number;
  systemHealth: {
    rssMb: number;
    heapUsedMb: number;
    heapTotalMb: number;
    overwritePolicy: string;
    subAgentBuffersFlushed: string[];
    lastFlushedAt: string;
    uiFreezeRisk: 'LOW' | 'ELEVATED';
  };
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
  whatsappBroadcast: {
    status: string;
    scheduledForPkt: string;
    boundNumberMasked?: string | null;
    numberBound?: boolean;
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

export const JarvisPaajiPanel: React.FC = () => {
  const [snapshot, setSnapshot] = useState<JarvisPaajiSnapshot | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [copiedWa, setCopiedWa] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [intervalInput, setIntervalInput] = useState(18);
  const [kpiInput, setKpiInput] = useState(80);
  const [utilityInput, setUtilityInput] = useState(70);
  const [whatsappInput, setWhatsappInput] = useState('');

  const syncInputsFromSnapshot = (snap: JarvisPaajiSnapshot) => {
    setIntervalInput(snap.config?.pollingIntervalMinutes ?? snap.pollingIntervalMinutes ?? 18);
    setKpiInput(snap.config?.kpiThresholdPercent ?? snap.kpiLedger?.thresholdPercent ?? 80);
    setUtilityInput(snap.config?.utilityThresholdPercent ?? 70);
  };

  const loadState = useCallback(async () => {
    try {
      const resp = await fetch('/api/jarvis-paaji/state');
      const data = await resp.json();
      if (resp.ok && data.ok && data.snapshot) {
        setSnapshot(data.snapshot);
        syncInputsFromSnapshot(data.snapshot);
      }
    } catch (e: any) {
      setNotice({ ok: false, text: e?.message || 'JARVIS PAAJI state load nahi ho saka.' });
    }
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const runAction = async (
    actionKey: string,
    url: string,
    body?: Record<string, unknown>,
    successMsg?: string
  ) => {
    setBusyAction(actionKey);
    setNotice(null);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : '{}',
      });
      const data = await resp.json();
      if (resp.ok && data.ok && data.snapshot) {
        setSnapshot(data.snapshot);
        syncInputsFromSnapshot(data.snapshot);
        setNotice({ ok: true, text: successMsg || 'JARVIS PAAJI action complete.' });
      } else {
        setNotice({ ok: false, text: data.error || 'Action fail ho gayi.' });
      }
    } catch (e: any) {
      setNotice({ ok: false, text: e?.message || 'Network error.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveConfig = async (patch: Record<string, unknown>, successMsg: string) => {
    await runAction('config', '/api/jarvis-paaji/config', patch, successMsg);
  };

  const handleBindWhatsApp = async () => {
    const trimmed = whatsappInput.trim();
    if (!trimmed) {
      setNotice({ ok: false, text: 'Enter WhatsApp number in E.164 format (e.g. +923001234567).' });
      return;
    }
    setBusyAction('wa-bind');
    setNotice(null);
    try {
      const resp = await fetch('/api/jarvis-paaji/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ whatsappNumber: trimmed }),
      });
      const data = await resp.json();
      if (resp.ok && data.ok && data.snapshot) {
        setSnapshot(data.snapshot);
        syncInputsFromSnapshot(data.snapshot);
        setWhatsappInput('');
        setNotice({
          ok: true,
          text: `WhatsApp binding saved (${data.snapshot.whatsappBroadcast?.boundNumberMasked || 'Bound'}).`,
        });
      } else {
        setNotice({ ok: false, text: data.error || 'WhatsApp number validation failed.' });
      }
    } catch (e: any) {
      setNotice({ ok: false, text: e?.message || 'Network error.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyWhatsApp = () => {
    const text = snapshot?.whatsappBroadcast?.messageText;
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedWa(true);
    setTimeout(() => setCopiedWa(false), 1800);
  };

  const handleOverride = (repo: string, decision: AdminOverrideDecision) => {
    void runAction(
      `override-${repo}`,
      '/api/jarvis-paaji/admin-override',
      { repo, decision, note: `Reviewed by Admin (Jaani) via JARVIS PAAJI panel` },
      `Admin override locked for ${repo}: ${decision}.`
    );
  };

  if (!snapshot) {
    return (
      <div className="p-6 text-center text-slate-400 text-xs bg-slate-950 border border-slate-800 rounded-xl">
        JARVIS PAAJI Meta-Supervisor state load ho raha hai...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Meta-Supervisor Command Header */}
      <div className="bg-gradient-to-r from-cyan-950/60 via-slate-950 to-emerald-950/50 border border-cyan-500/40 rounded-xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <span className="px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 text-[10px] font-bold uppercase tracking-wider">
                JARVIS PAAJI • Audit #{snapshot.auditCycleNumber}
              </span>
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold uppercase">
                Overwrite-Only Memory
              </span>
            </div>
            <h4 className="text-sm font-extrabold text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-cyan-400" />
              Go-Live Meta-Supervisor &amp; Governance Engine
            </h4>
            <p className="text-[11px] text-slate-300 mt-0.5">
              Strict MIT/Apache-2.0 gatekeeper, &lt;80% KPI auto-tuning, dynamic self-healing aur 06:00 AM PKT WhatsApp briefing.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void runAction(
                  'audit',
                  '/api/jarvis-paaji/audit',
                  { refreshGitHub: true },
                  'Full GitHub + KPI Governance Audit aur memory overwrite complete.'
                )
              }
              className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'audit' ? 'animate-spin' : ''}`} />
              Run Full Audit
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void runAction(
                  'heal',
                  '/api/jarvis-paaji/self-heal',
                  { intervalMinutes: intervalInput },
                  'Self-healing prompt tuning & polling optimization apply ho gayi.'
                )
              }
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5" />
              Self-Heal &amp; Tune
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void runAction(
                  'flush',
                  '/api/jarvis-paaji/flush-memory',
                  {},
                  'Directive 4: JARVIS PAAJI aur GitHub Monitor buffers overwrite flush complete.'
                )
              }
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-950/60 text-slate-200 hover:text-rose-200 border border-slate-700 text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Flush RAM Slot
            </button>
          </div>
        </div>

        {/* Live Telemetry Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
          <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-2.5">
            <div className="text-slate-400 flex items-center gap-1 text-[10px]">
              <Cpu className="w-3 h-3 text-cyan-400" />
              Heap / RSS
            </div>
            <div className="font-bold text-white mt-0.5 font-mono">
              {snapshot.systemHealth.heapUsedMb}MB / {snapshot.systemHealth.rssMb}MB
            </div>
          </div>
          <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-2.5">
            <div className="text-slate-400 text-[10px]">Avg Sub-Agent KPI</div>
            <div
              className={`font-bold mt-0.5 font-mono ${
                snapshot.kpiLedger.averagePrecision >= 80 ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {snapshot.kpiLedger.averagePrecision}% ({snapshot.kpiLedger.belowThresholdCount} below 80%)
            </div>
          </div>
          <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-2.5">
            <div className="text-slate-400 text-[10px]">License Gatekeeper</div>
            <div className="font-bold text-white mt-0.5">
              {snapshot.intelligenceDigest.clearedModules.length} cleared •{' '}
              <span className="text-rose-300">
                {snapshot.intelligenceDigest.rejectedLicenseModules.length} blocked
              </span>
            </div>
          </div>
          <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-2.5">
            <div className="text-slate-400 flex items-center gap-1 text-[10px]">
              <Clock className="w-3 h-3 text-amber-400" />
              Next 06:00 PKT
            </div>
            <div className="font-bold text-cyan-300 mt-0.5 truncate">
              {snapshot.nextBroadcastPktLabel.replace(' 06:00 AM PKT', '')} • 06:00
            </div>
          </div>
        </div>

        {/* Embedded Mid-Stream Config Toggles, Thresholds & WhatsApp Binding */}
        <div className="pt-3 border-t border-slate-800/80 space-y-3 text-[11px]">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            {[
              {
                key: 'autoBroadcastEnabled',
                label: '06:00 PKT Brief',
                enabled: snapshot.config?.autoBroadcastEnabled ?? true,
              },
              {
                key: 'strictLicenseGateEnabled',
                label: 'MIT/Apache Gate',
                enabled: snapshot.config?.strictLicenseGateEnabled ?? true,
              },
              {
                key: 'autoSelfHealEnabled',
                label: 'Auto Self-Heal',
                enabled: snapshot.config?.autoSelfHealEnabled ?? true,
              },
              {
                key: 'githubPollingEnabled',
                label: 'GitHub Polling',
                enabled: snapshot.config?.githubPollingEnabled ?? true,
              },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  void handleSaveConfig(
                    { [item.key]: !item.enabled },
                    `${item.label} ${!item.enabled ? 'ENABLED' : 'PAUSED'}.`
                  )
                }
                className={`px-2.5 py-2 rounded-lg border text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                  item.enabled
                    ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                    : 'bg-slate-900 border-slate-700 text-slate-400'
                }`}
              >
                <span className="font-semibold truncate">{item.label}</span>
                <span className="text-[10px] font-mono font-bold uppercase shrink-0">
                  {item.enabled ? 'ON' : 'OFF'}
                </span>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-slate-950/70 border border-slate-800 rounded-lg p-2.5">
            <label className="space-y-1">
              <div className="flex justify-between text-[10px] text-slate-300">
                <span>GitHub Cadence</span>
                <span className="font-mono font-bold text-cyan-300">{intervalInput} min</span>
              </div>
              <input
                type="range"
                min={15}
                max={20}
                value={intervalInput}
                onChange={(e) => setIntervalInput(Number(e.target.value))}
                className="w-full accent-cyan-400"
              />
            </label>
            <label className="space-y-1">
              <div className="flex justify-between text-[10px] text-slate-300">
                <span>KPI Tune Threshold</span>
                <span className="font-mono font-bold text-amber-300">{kpiInput}%</span>
              </div>
              <input
                type="range"
                min={50}
                max={95}
                value={kpiInput}
                onChange={(e) => setKpiInput(Number(e.target.value))}
                className="w-full accent-amber-400"
              />
            </label>
            <label className="space-y-1">
              <div className="flex justify-between text-[10px] text-slate-300">
                <span>Utility Gate</span>
                <span className="font-mono font-bold text-emerald-300">{utilityInput}%</span>
              </div>
              <input
                type="range"
                min={50}
                max={95}
                value={utilityInput}
                onChange={(e) => setUtilityInput(Number(e.target.value))}
                className="w-full accent-emerald-400"
              />
            </label>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="flex items-center gap-2 flex-1">
              <Sliders className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <input
                type="tel"
                value={whatsappInput}
                onChange={(e) => setWhatsappInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void handleBindWhatsApp()}
                placeholder={
                  snapshot.whatsappBroadcast?.numberBound
                    ? `Bound: ${snapshot.whatsappBroadcast.boundNumberMasked} (enter new to update)`
                    : 'Bind WhatsApp E.164 (e.g. +923001234567)'
                }
                className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-400"
              />
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleBindWhatsApp()}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold cursor-pointer shrink-0"
              >
                Bind
              </button>
              {snapshot.whatsappBroadcast?.numberBound && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void handleSaveConfig({ whatsappNumber: '' }, 'WhatsApp binding cleared.')
                  }
                  className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-950/60 text-slate-300 hover:text-rose-200 border border-slate-700 text-[10px] font-semibold cursor-pointer shrink-0"
                >
                  Clear
                </button>
              )}
            </div>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void handleSaveConfig(
                  {
                    pollingIntervalMinutes: intervalInput,
                    kpiThresholdPercent: kpiInput,
                    utilityThresholdPercent: utilityInput,
                  },
                  `Thresholds saved (${intervalInput}m • KPI ${kpiInput}% • Utility ${utilityInput}%).`
                )
              }
              className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-[10px] font-bold cursor-pointer shrink-0"
            >
              Apply Thresholds
            </button>
          </div>
        </div>
      </div>

      {notice && (
        <div
          className={`px-3 py-2 rounded-lg border text-[11px] flex items-center gap-2 ${
            notice.ok
              ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-950/60 border-rose-500/40 text-rose-200'
          }`}
        >
          {notice.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Directive 1: WhatsApp 06:00 AM PKT Briefing */}
      <div className="bg-slate-950 border border-emerald-500/35 rounded-xl p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <MessageSquareText className="w-4 h-4 text-emerald-400" />
            <span className="font-bold text-white text-xs">
              Daily Go-Live WhatsApp Briefing (06:00 AM PKT Protocol)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void runAction(
                  'wa',
                  '/api/jarvis-paaji/whatsapp-brief',
                  {},
                  'Fresh WhatsApp Status briefing queued.'
                )
              }
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-semibold cursor-pointer"
            >
              Regenerate
            </button>
            <button
              type="button"
              onClick={handleCopyWhatsApp}
              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer"
            >
              {copiedWa ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {copiedWa ? 'Copied' : 'Copy for WhatsApp'}
            </button>
          </div>
        </div>
        <pre className="bg-slate-900/90 border border-slate-800 rounded-lg p-3 text-[11px] text-emerald-100 font-mono whitespace-pre-wrap break-words leading-relaxed">
          {snapshot.whatsappBroadcast.messageText}
        </pre>
      </div>

      {/* Directive 2: Integration Gatekeeper & Human Override */}
      <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-bold text-white text-xs flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-400" />
            Strict License Gatekeeper &amp; Admin Override (&gt;70% Utility)
          </span>
          <span className="text-[10px] font-mono text-slate-400">MIT / Apache-2.0 ONLY</span>
        </div>
        {snapshot.integrationBlueprints.length === 0 ? (
          <div className="text-[11px] text-slate-400">
            Abhi koi module &gt;70% utility threshold par queued nahi hai.
          </div>
        ) : (
          <div className="space-y-2">
            {snapshot.integrationBlueprints.map((bp) => (
              <div
                key={bp.repo}
                className={`p-3 rounded-lg border space-y-2 ${
                  bp.licenseCleared
                    ? 'bg-emerald-950/25 border-emerald-500/40'
                    : 'bg-rose-950/25 border-rose-500/40'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-white text-xs">{bp.repo}</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-cyan-300">
                        {bp.utilityScore}% Utility
                      </span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded uppercase ${
                          bp.licenseCleared
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-rose-500/20 text-rose-300'
                        }`}
                      >
                        {bp.licenseCleared ? `CLEARED: ${bp.license}` : `REJECTED: ${bp.license || 'UNSPECIFIED'}`}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-400 mt-0.5">{bp.targetStage}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[10px] font-mono text-slate-300 mr-1">{bp.adminDecision}</span>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleOverride(bp.repo, 'APPROVED')}
                      className="px-2 py-1 rounded bg-emerald-600/80 hover:bg-emerald-500 text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleOverride(bp.repo, 'REJECTED')}
                      className="px-2 py-1 rounded bg-rose-600/80 hover:bg-rose-500 text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <XCircle className="w-3 h-3" />
                      Reject
                    </button>
                  </div>
                </div>
                <ul className="text-[10px] text-slate-300 space-y-0.5 pl-4 list-disc">
                  {bp.migrationRoadmap.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Directive 3: Sub-Agent KPI & Tuning Ledger */}
      <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-bold text-white text-xs">
            Sub-Agent KPI &amp; Self-Healing Ledger (Threshold: {snapshot.kpiLedger.thresholdPercent}%)
          </span>
          <span className="text-[10px] text-slate-400">
            {snapshot.kpiLedger.agents.length} governed agents
          </span>
        </div>
        <div className="space-y-1.5">
          {snapshot.kpiLedger.agents.map((ag) => (
            <div
              key={ag.id}
              className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800 space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[11px] font-semibold text-slate-100">{ag.name}</span>
                  <span className="text-[10px] text-slate-500 ml-2">{ag.category}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`text-[10px] font-mono font-bold ${
                      ag.utilityPrecision >= 80 ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                  >
                    {ag.utilityPrecision}%
                  </span>
                  <span
                    className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase ${
                      ag.status === 'HEALTHY'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {ag.status.replace('_', ' ')}
                  </span>
                </div>
              </div>
              {ag.injectedPromptOverride && (
                <div className="text-[10px] text-amber-200/90 bg-amber-950/30 border border-amber-500/30 rounded px-2 py-1">
                  {ag.injectedPromptOverride}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
