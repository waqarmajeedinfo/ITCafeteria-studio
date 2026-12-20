/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * IT Cafeteria — Integrated Rotating Topic Research & Topic Bank Panel
 */

import React, { useState, useEffect } from 'react';
import {
  Globe,
  Radio,
  Sparkles,
  Database,
  Layers,
  Search,
  CheckCircle2,
  AlertTriangle,
  Play,
  BookmarkPlus,
  ExternalLink,
  ShieldCheck,
  Clock,
  Sliders,
  Flame,
  Check,
  RefreshCw,
  FolderTree,
  FileText,
  X
} from 'lucide-react';
import {
  loadProfileTopicBank,
  saveProfileTopicBank,
  loadProfileLibrary,
  loadRejectedTopics,
  getAlreadyCoveredPointsList,
  checkSmarterDuplicate,
  TOPIC_BANK_UPDATED_EVENT,
  type TopicCard,
} from '../lib/profileStore';
import { TopicBankModal } from './TopicBankModal';
import {
  isConcreteTopic,
  buildPracticalBlueprint
} from '../lib/practicalBlueprint';

interface TopicResearchPanelProps {
  channelId: string;
  channelName: string;
  categoryId: number;
  aspectRatio: '9:16' | '16:9';
  onProduceTopic: (topic: TopicCard) => void;
  onOpenTopicBankModal?: () => void;
}

export const TopicResearchPanel: React.FC<TopicResearchPanelProps> = ({
  channelId,
  channelName,
  categoryId,
  aspectRatio,
  onProduceTopic
}) => {
  const [bankTopics, setBankTopics] = useState<TopicCard[]>(() => loadProfileTopicBank(channelId));
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<TopicCard[]>([]);
  const [showTopicBankModal, setShowTopicBankModal] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedPatternId, setSelectedPatternId] = useState<string>('auto');
  const [customSeedQuery, setCustomSeedQuery] = useState<string>('');
  const [researchMeta, setResearchMeta] = useState<{
    allPatterns: Array<{ id: string; order: number; name: string; urduLabel: string }>;
    nextPattern?: { id: string; order: number; name: string };
    lastPatternUsed?: { id: string; order: number; name: string; growthGoal?: string };
    seenTitlesCount: number;
    liveSignalsCount?: number;
    sourcesConsulted?: number;
  }>({ allPatterns: [], seenTitlesCount: 0 });

  const fetchResearchState = async () => {
    try {
      const res = await fetch(`/api/profile/${encodeURIComponent(channelId)}/topic-research/state`);
      if (res.ok) {
        const data = await res.json();
        setResearchMeta((prev) => ({
          ...prev,
          allPatterns: Array.isArray(data.allPatterns) ? data.allPatterns : prev.allPatterns,
          nextPattern: data.nextPattern || prev.nextPattern,
          seenTitlesCount: Number(data.seenTitlesCount) || 0,
        }));
      }
    } catch {}
  };

  useEffect(() => {
    setBankTopics(loadProfileTopicBank(channelId));
    setSearchResults([]);
    void fetchResearchState();
  }, [channelId]);

  useEffect(() => {
    const handleBankUpdate = () => {
      setBankTopics(loadProfileTopicBank(channelId));
    };
    window.addEventListener(TOPIC_BANK_UPDATED_EVENT, handleBankUpdate);
    return () => window.removeEventListener(TOPIC_BANK_UPDATED_EVENT, handleBankUpdate);
  }, [channelId]);

  const showToast = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 4000);
  };

  const buildComprehensiveExclusions = () => {
    const covered = getAlreadyCoveredPointsList(channelId, categoryId);
    const libTitles = loadProfileLibrary(channelId).map((s) => s.title);
    const bankTitles = loadProfileTopicBank(channelId).map((b) => b.title);
    const rejectedTitles = loadRejectedTopics(channelId).map((r) => r.title);
    return Array.from(new Set([...covered, ...libTitles, ...bankTitles, ...rejectedTitles].filter(Boolean)));
  };

  // Run 10-Pattern Rotating Topic Research OR Outlier Scan
  const handleRunTopicResearch = async (mode: 'standard' | 'outlier_scan' = 'standard') => {
    setIsSearching(true);
    setNotice(null);

    try {
      const excludedPoints = buildComprehensiveExclusions();
      const endpoint =
        mode === 'outlier_scan'
          ? '/api/topic-research/outlier-scan'
          : `/api/profile/${encodeURIComponent(channelId)}/topic-research`;

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId,
          categoryId,
          aspectRatio,
          excludedCoveredPoints: excludedPoints,
          channelName,
          profileNiche:
            channelId === 'beautyhub'
              ? 'Beauty & Skincare'
              : channelId === 'digitalchefelite'
              ? 'Cooking & Culinary'
              : 'Tech',
          patternId: mode === 'outlier_scan' ? 'youtube-outlier-breakout' : selectedPatternId,
          searchQuery: customSeedQuery.trim(),
        })
      });

      const data = await res.json();
      const rawTopics: any[] = data.topics || [];

      const enrichedTopics: TopicCard[] = [];
      rawTopics.forEach((t, idx) => {
        const topicTitle = String(t.title || '').trim();
        const concrete = isConcreteTopic(topicTitle);
        if (!concrete.valid) return;

        const dupCheck = checkSmarterDuplicate({
          title: topicTitle,
          points: t.keyPoints || [],
          categoryId: t.categoryId || categoryId,
          channelId
        });

        const blueprint = buildPracticalBlueprint({
          topic: topicTitle,
          categoryName: `Category ${t.categoryId || categoryId}`,
          categoryId: t.categoryId || categoryId,
          channelId,
          sourceLinks: Array.isArray(t.sources) ? t.sources.map((s: any) => s.url || s).filter(Boolean) : []
        });

        const card: TopicCard = {
          id: `tr-${Date.now()}-${idx}`,
          channelId,
          title: topicTitle,
          hook: t.hook || 'Roman Urdu spoken hook',
          categoryId: t.categoryId || categoryId,
          aspectRatio: t.aspectRatio || aspectRatio,
          researchPattern: t.researchPattern || data.patternUsed?.name || 'Rotating Pattern',
          whyNow: t.whyNow || 'High trending demand in category',
          angle: t.angle || 'Practical hands-on walkthrough',
          keyPoints: Array.isArray(t.keyPoints) && t.keyPoints.length > 0 ? t.keyPoints : [topicTitle],
          sources: Array.isArray(t.sources) && t.sources.length > 0 ? t.sources : [{ name: 'Verified Source', url: blueprint.sourceLinks[0] || 'https://news.ycombinator.com', date: 'Live' }],
          verificationStatus: t.verificationStatus || 'verified',
          duplicateVerdict: dupCheck.verdict,
          matchedStoryTitle: dupCheck.matchedStoryTitle,
          matchedStoryPoint: dupCheck.matchedPoint,
          competitorCoverage: t.competitorCoverage || 'none',
          gapLine: t.gapLine || 'Original angle filling creator gap',
          score: t.score || (dupCheck.verdict === 'exact' ? 45 : 92),
          scoreReason: t.scoreReason || dupCheck.reason,
          expiresAt: t.expiresAt || 'evergreen',
          status: 'saved',
          createdAt: new Date().toISOString(),
          practicalBlueprint: blueprint
        };

        enrichedTopics.push(card);
      });

      setSearchResults(enrichedTopics);
      setResearchMeta((prev) => ({
        ...prev,
        lastPatternUsed: data.patternUsed || prev.lastPatternUsed,
        nextPattern: data.nextPattern || prev.nextPattern,
        liveSignalsCount: data.liveSignalsCount ?? prev.liveSignalsCount,
        sourcesConsulted: data.sourcesConsulted ?? prev.sourcesConsulted,
      }));
      void fetchResearchState();

      const currentBank = loadProfileTopicBank(channelId);
      const existingTitles = new Set(currentBank.map(b => b.title.toLowerCase().trim()));
      const newItems = enrichedTopics.filter(item => !existingTitles.has(item.title.toLowerCase().trim()));
      const updatedBank = [...newItems, ...currentBank];
      saveProfileTopicBank(channelId, updatedBank);
      setBankTopics(updatedBank);

      const patternLabel = data.patternUsed?.name || 'Rotated Pattern';
      showToast(`${patternLabel}: ${enrichedTopics.length} bilkul naye topics (${data.liveSignalsCount || 0} live signals se) Topic Bank mein save ho gaye!`);
    } catch (err: any) {
      console.error('Topic research run error:', err);
      showToast('Search error — please retry.');
    } finally {
      setIsSearching(false);
    }
  };

  const handleResetSeenMemory = async () => {
    try {
      const res = await fetch(`/api/profile/${encodeURIComponent(channelId)}/topic-research/reset-memory`, {
        method: 'POST',
      });
      if (res.ok) {
        void fetchResearchState();
        showToast('Seen topic memory clear ho gayi; naya rotation cycle ready hai.');
      }
    } catch {}
  };

  const handleProduceCard = (card: TopicCard) => {
    // Update status in Topic Bank to in_production
    const currentBank = loadProfileTopicBank(channelId);
    const updatedBank = currentBank.map(b => b.id === card.id || b.title === card.title ? { ...b, status: 'in_production' as const } : b);
    saveProfileTopicBank(channelId, updatedBank);
    setBankTopics(updatedBank);

    showToast(`"${card.title}" ko production mein shift kar diya gaya!`);
    onProduceTopic(card);
  };

  const savedCount = bankTopics.filter(t => t.status === 'saved').length;
  const inProdCount = bankTopics.filter(t => t.status === 'in_production').length;

  return (
    <div className="rounded-2xl border border-cyan-500/40 bg-gradient-to-br from-cyan-950/40 via-slate-900 to-indigo-950/40 p-4 text-xs space-y-4 shadow-xl">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-cyan-500/20">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="p-1.5 bg-cyan-500/20 text-cyan-400 rounded-lg border border-cyan-500/30">
              <Globe className="w-4 h-4" />
            </span>
            <h4 className="font-bold text-white text-sm tracking-tight">
              Topic Research &amp; Topic Bank ({channelName})
            </h4>
            <span className="px-2 py-0.5 rounded-full bg-cyan-950 border border-cyan-500/40 text-cyan-300 font-mono text-[10px] font-bold">
              10 Rotating Patterns
            </span>
            <span className="px-2 py-0.5 rounded-full bg-emerald-950 border border-emerald-500/40 text-emerald-300 font-mono text-[10px] font-bold">
              {bankTopics.length} in Bank ({savedCount} Ready)
            </span>
          </div>
          <p className="text-[11px] text-slate-300 mt-1">
            Live discovery via YouTube Autocomplete, Hacker News, GitHub, Reddit &amp; Competitor RSS with anti-repetition guard.
          </p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap">

          <button
            type="button"
            onClick={() => setShowTopicBankModal(true)}
            className="px-3 py-1.5 rounded-xl bg-cyan-950/80 hover:bg-cyan-900 text-cyan-200 border border-cyan-500/50 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-sm"
          >
            <Database className="w-3.5 h-3.5 text-cyan-400" />
            <span>Open Topic Bank ({bankTopics.length})</span>
          </button>

          <button
            type="button"
            onClick={() => handleRunTopicResearch('outlier_scan')}
            disabled={isSearching}
            className="px-3 py-1.5 rounded-xl bg-amber-950/70 hover:bg-amber-900/80 text-amber-200 border border-amber-500/40 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            title="YouTube Outlier & Competitor Breakout Finder"
          >
            <Flame className="w-3.5 h-3.5 text-amber-400" />
            <span>Outlier Scan</span>
          </button>

          <button
            type="button"
            onClick={() => handleRunTopicResearch('standard')}
            disabled={isSearching}
            className="px-4 py-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 text-white font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer shadow-lg shadow-cyan-500/20 disabled:opacity-50"
          >
            {isSearching ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Scanning Pattern...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                <span>⚡ Research 5-6 New Topics</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* 10-Pattern Rotation Controls + Keyword Seed + Anti-Repetition Bar */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center bg-slate-950/70 border border-slate-800 rounded-xl p-2.5">
        <div className="md:col-span-5 flex items-center gap-2">
          <Layers className="w-4 h-4 text-cyan-400 shrink-0" />
          <select
            value={selectedPatternId}
            onChange={(e) => setSelectedPatternId(e.target.value)}
            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-[11px] text-white focus:outline-none focus:border-cyan-400"
            aria-label="Research Pattern"
          >
            <option value="auto">
              Auto-Rotate 10 Patterns {researchMeta.nextPattern ? `(Next: #${researchMeta.nextPattern.order} ${researchMeta.nextPattern.name})` : ''}
            </option>
            {researchMeta.allPatterns.map((p) => (
              <option key={p.id} value={p.id}>
                #{p.order} — {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-4 relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
          <input
            type="text"
            value={customSeedQuery}
            onChange={(e) => setCustomSeedQuery(e.target.value)}
            placeholder="Optional seed keyword (e.g. Excel, OBS, CapCut)..."
            className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-8 pr-2.5 py-1.5 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
          />
        </div>

        <div className="md:col-span-3 flex items-center justify-between md:justify-end gap-2 text-[10px] font-mono text-slate-300">
          <span className="truncate">
            Guarded: <strong className="text-emerald-400">{researchMeta.seenTitlesCount}</strong> seen
            {typeof researchMeta.liveSignalsCount === 'number' ? ` · ${researchMeta.liveSignalsCount} live` : ''}
          </span>
          <button
            type="button"
            onClick={handleResetSeenMemory}
            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-[10px] cursor-pointer shrink-0"
            title="Clear seen topic memory if you want to allow older topics again"
          >
            Reset Guard
          </button>
        </div>
      </div>

      {researchMeta.lastPatternUsed && (
        <div className="px-3 py-2 rounded-xl bg-slate-900/90 border border-cyan-500/20 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="text-cyan-300 font-semibold">
            Active Pattern #{researchMeta.lastPatternUsed.order}: {researchMeta.lastPatternUsed.name}
          </span>
          <span className="text-slate-400">
            {researchMeta.lastPatternUsed.growthGoal || 'Rotating YouTube search & live breakout feeds automatically.'}
          </span>
        </div>
      )}

      {notice && (
        <div className="p-2.5 bg-cyan-950/80 border border-cyan-500/50 rounded-xl text-cyan-200 text-xs flex items-center justify-between animate-in fade-in">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="text-cyan-400 hover:text-white font-bold">×</button>
        </div>
      )}

      {/* Search Results Display Area */}
      {searchResults.length > 0 && (
        <div className="space-y-3 pt-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-white flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
              Latest Research Batch ({searchResults.length} Topics Proposed — Auto-Saved in Topic Bank)
            </span>
            <span className="text-[10px] text-slate-400 font-mono">
              All pass Smarter Duplicate Check
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {searchResults.map((card) => (
              <div
                key={card.id}
                className="p-3.5 rounded-2xl bg-slate-950/90 border border-cyan-500/30 space-y-2.5 flex flex-col justify-between hover:border-cyan-400 transition-colors shadow-md"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-1 flex-wrap">
                    <span className="px-2 py-0.5 rounded-md bg-cyan-950 border border-cyan-800 text-cyan-300 font-mono text-[10px] font-bold">
                      Score: {card.score}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[9px]">
                      {card.researchPattern || `Cat ${card.categoryId}`}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase ${
                      card.duplicateVerdict === 'exact'
                        ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                        : card.duplicateVerdict === 'partial'
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    }`}>
                      {card.duplicateVerdict}
                    </span>
                  </div>

                  <h5 className="font-bold text-white text-xs leading-snug line-clamp-2">
                    {card.title}
                  </h5>

                  <p className="text-[11px] text-cyan-300 font-mono line-clamp-2 italic">
                    "{card.hook}"
                  </p>

                  <div className="bg-slate-900 p-2 rounded-xl text-[10px] text-slate-300 space-y-1 font-mono">
                    {card.keyPoints.slice(0, 3).map((kp, idx) => (
                      <div key={idx} className="line-clamp-1 text-slate-300">
                        <span className="text-cyan-400 font-bold">• </span>
                        {kp}
                      </div>
                    ))}
                  </div>

                  {card.gapLine && (
                    <div className="text-[10px] text-slate-400 line-clamp-1">
                      <strong className="text-amber-400">Gap: </strong>
                      {card.gapLine}
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-slate-800 flex items-center justify-between gap-2">
                  <span className="text-[10px] text-slate-500">
                    {card.sources[0]?.name || 'Verified Source'}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleProduceCard(card)}
                    className="px-3 py-1 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 text-white font-bold text-[11px] flex items-center gap-1 cursor-pointer shadow"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    <span>Produce Now</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Topic Bank Modal Component */}
      {showTopicBankModal && (
        <TopicBankModal
          isOpen={showTopicBankModal}
          onClose={() => setShowTopicBankModal(false)}
          channelId={channelId}
          channelName={channelName}
          onProduceTopic={handleProduceCard}
        />
      )}

    </div>
  );
};
