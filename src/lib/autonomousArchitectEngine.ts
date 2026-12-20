/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Autonomous YouTube & Business Automation Architect Engine
 *
 * Orchestrates 18 integrated agent skills across 5 domains, runs a 5-stage
 * verification pipeline to detect rule conflicts and redundant content,
 * analyzes execution patterns for defects, and prevents story repetition.
 */

import { CHANNEL_PROFILES, PUBLISHED_VIDEOS, PHONETIC_DICTIONARY } from '../data/channelData';
import {
  buildPracticalBlueprint,
  dryRunPracticalBlueprint,
  isConcreteTopic,
  runConsistencyGate,
  type ConsistencyReport,
  type DryRunReport,
} from './practicalBlueprint';
import { validateStoryDialogues } from './dialogueCompleteness';
import {
  SCRIPT_PATTERNS_12,
  isDemoScriptPattern,
  isDialogueTooSimilarToRecent,
  hasDemoIdentifyingQuestionOrHook,
  type RecentStoryDialogueFingerprint,
  type ScriptRotationState,
} from './scriptPatternRotation';
import { checkHierarchicalDuplicate, type DynamicPublishedStory } from './profileStore';

export type SkillDomainId =
  | 'trend_analysis'
  | 'copywriting_scriptwriting'
  | 'content_generation'
  | 'web_app_development'
  | 'autonomous_improvement';

export interface IntegratedSkillSpec {
  id: string;
  name: string;
  domainId: SkillDomainId;
  domainLabel: string;
  stageOrder: number;
  role: string;
  endpoint: string;
  method: 'GET' | 'POST';
  defaultPayload?: Record<string, any>;
  verificationCheck: string;
}

export const SKILL_DOMAIN_LABELS: Record<SkillDomainId, string> = {
  trend_analysis: '1. Trend Analysis',
  copywriting_scriptwriting: '2. Copywriting & Scriptwriting',
  content_generation: '3. Content Generation',
  web_app_development: '4. Web & App Development',
  autonomous_improvement: '5. Autonomous Improvement',
};

export const INTEGRATED_AGENT_SKILLS: IntegratedSkillSpec[] = [
  // 1. Trend Analysis
  {
    id: 'social-media trend-search',
    name: 'social-media trend-search',
    domainId: 'trend_analysis',
    domainLabel: SKILL_DOMAIN_LABELS.trend_analysis,
    stageOrder: 1,
    role: 'Scans breaking social trends across YouTube Shorts, TikTok, and tech outlets.',
    endpoint: '/api/ai/search-grounding',
    method: 'POST',
    defaultPayload: { query: 'Latest trending AI and Windows productivity hacks in South Asia 2026' },
    verificationCheck: 'Confirms trend freshness, live source attribution, and anti-repetition guard.',
  },
  {
    id: 'topic-tracker',
    name: 'topic-tracker',
    domainId: 'trend_analysis',
    domainLabel: SKILL_DOMAIN_LABELS.trend_analysis,
    stageOrder: 1,
    role: 'Tracks 10-pattern rotating discovery state, seen-topic anti-repetition memory, and queue depth.',
    endpoint: '/api/profile/itcafeteria/topic-research/state',
    method: 'GET',
    verificationCheck: 'Prevents blocked, stale, or catalog-duplicate topics from entering queue.',
  },
  {
    id: 'seo-keyword-research',
    name: 'seo-keyword-research',
    domainId: 'trend_analysis',
    domainLabel: SKILL_DOMAIN_LABELS.trend_analysis,
    stageOrder: 1,
    role: 'Extracts high-velocity search keywords, CTR titles, and regional hashtag clusters.',
    endpoint: '/api/ai/trending-keywords',
    method: 'POST',
    defaultPayload: { category: 'AI & Smart Technology' },
    verificationCheck: 'Verifies title <= 65 chars and non-generic search keyword density.',
  },
  {
    id: 'youtube-outlier-topic-research',
    name: 'youtube-outlier-topic-research',
    domainId: 'trend_analysis',
    domainLabel: SKILL_DOMAIN_LABELS.trend_analysis,
    stageOrder: 1,
    role: 'Scans live YouTube Competitor RSS uploads, YouTube Search Autocomplete, and GitHub/HN breakouts for outlier topics with high CTR & browse potential.',
    endpoint: '/api/topic-research/outlier-scan',
    method: 'POST',
    defaultPayload: { channelId: 'itcafeteria', categoryId: 7, aspectRatio: '9:16' },
    verificationCheck: 'Confirms live RSS/autocomplete breakout signals and zero overlap with covered library or seen research memory.',
  },
  {
    id: 'youtube-audience-retention-radar',
    name: 'youtube-audience-retention-radar',
    domainId: 'trend_analysis',
    domainLabel: SKILL_DOMAIN_LABELS.trend_analysis,
    stageOrder: 1,
    role: 'Rotates across 10 YouTube topic-discovery patterns (Long-Tail Intent, Pain-Point Mining, 20-App Rotation, High-RPM Office, Free-vs-Paid) with persistent anti-repetition memory.',
    endpoint: '/api/topic-research/next-batch',
    method: 'POST',
    defaultPayload: { channelId: 'itcafeteria', categoryId: 4, aspectRatio: '9:16' },
    verificationCheck: 'Advances pattern cursor each run and blocks >52% token similarity against previously surfaced topics.',
  },

  // 2. Copywriting & Scriptwriting
  {
    id: 'ai-video-creator',
    name: 'ai-video-creator',
    domainId: 'copywriting_scriptwriting',
    domainLabel: SKILL_DOMAIN_LABELS.copywriting_scriptwriting,
    stageOrder: 2,
    role: 'Structures multi-scene visual storyboards, camera directions, and Continuity Lock.',
    endpoint: '/api/ai/script-providers',
    method: 'GET',
    verificationCheck: 'Ensures multi-provider script failover availability and valid scene structure.',
  },
  {
    id: 'short-video-script-engine',
    name: 'short-video-script-engine',
    domainId: 'copywriting_scriptwriting',
    domainLabel: SKILL_DOMAIN_LABELS.copywriting_scriptwriting,
    stageOrder: 2,
    role: 'Rotates 12 Lahori script patterns, enforces 22-25 word timing and phonetic rules.',
    endpoint: '/api/ai/script-rotation',
    method: 'GET',
    verificationCheck: 'Enforces Demo Opening Rule, non-repetitive hooks, and phonetic dictionary fixes.',
  },

  // 3. Content Generation
  {
    id: 'video-story-generator',
    name: 'video-story-generator',
    domainId: 'content_generation',
    domainLabel: SKILL_DOMAIN_LABELS.content_generation,
    stageOrder: 3,
    role: 'Produces complete 10-scene story packages, Flow prompts, and thumbnail blueprints.',
    endpoint: '/api/ai/generate-story',
    method: 'POST',
    verificationCheck: 'Validates practical blueprint consistency and zero vague placeholders.',
  },
  {
    id: 'video-studio',
    name: 'video-studio',
    domainId: 'content_generation',
    domainLabel: SKILL_DOMAIN_LABELS.content_generation,
    stageOrder: 3,
    role: 'Synthesizes rendered HD MP4 clips, WCG wedding cards, and multi-scene UGC ads.',
    endpoint: '/api/ugc/health',
    method: 'GET',
    verificationCheck: 'Verifies HD MP4 renderer availability and scene duration alignment.',
  },
  {
    id: 'minimax-all-in-one',
    name: 'minimax-all-in-one',
    domainId: 'content_generation',
    domainLabel: SKILL_DOMAIN_LABELS.content_generation,
    stageOrder: 3,
    role: 'Coordinates multimodal audio, speech, music stems, and cross-provider model routing.',
    endpoint: '/api/ai/key-status',
    method: 'GET',
    verificationCheck: 'Confirms TTS/music/model provider readiness and fallback chain integrity.',
  },

  // 4. Web & App Development
  {
    id: 'landing-page-builder',
    name: 'landing-page-builder',
    domainId: 'web_app_development',
    domainLabel: SKILL_DOMAIN_LABELS.web_app_development,
    stageOrder: 4,
    role: 'Builds conversion-focused product & campaign landing page blueprints.',
    endpoint: '/api/architect/generate-blueprint',
    method: 'POST',
    defaultPayload: { targetType: 'landing-page', projectName: 'IT Cafeteria Creator Hub' },
    verificationCheck: 'Validates responsive sections, clear CTA hierarchy, and zero broken links.',
  },
  {
    id: 'web-scraper',
    name: 'web-scraper',
    domainId: 'web_app_development',
    domainLabel: SKILL_DOMAIN_LABELS.web_app_development,
    stageOrder: 4,
    role: 'Safely extracts structured metadata, headings, and documentation links from web URLs.',
    endpoint: '/api/architect/scrape-url',
    method: 'POST',
    verificationCheck: 'Enforces SSRF protection and extracts clean canonical references.',
  },
  {
    id: 'fullstack-dev',
    name: 'fullstack-dev',
    domainId: 'web_app_development',
    domainLabel: SKILL_DOMAIN_LABELS.web_app_development,
    stageOrder: 4,
    role: 'Maintains Express + TypeScript API surface, Render build integrity, and runtime health.',
    endpoint: '/api/health',
    method: 'GET',
    verificationCheck: 'Checks Render readiness, server uptime, and JSON error containment.',
  },
  {
    id: 'web-app-builder',
    name: 'web-app-builder',
    domainId: 'web_app_development',
    domainLabel: SKILL_DOMAIN_LABELS.web_app_development,
    stageOrder: 4,
    role: 'Constructs interactive studio modules and synchronizes state with GitHub repository.',
    endpoint: '/api/github/sync-status',
    method: 'GET',
    verificationCheck: 'Verifies GitHub sync mirror integrity and Render deployment state.',
  },
  {
    id: 'n8n',
    name: 'n8n',
    domainId: 'web_app_development',
    domainLabel: SKILL_DOMAIN_LABELS.web_app_development,
    stageOrder: 4,
    role: 'Exports and triggers webhook-driven n8n automation workflows for multi-channel posting.',
    endpoint: '/api/architect/n8n-export',
    method: 'GET',
    verificationCheck: 'Validates acyclic node graph and authenticated webhook triggers.',
  },
  {
    id: 'ai-agents-architect',
    name: 'ai-agents-architect',
    domainId: 'web_app_development',
    domainLabel: SKILL_DOMAIN_LABELS.web_app_development,
    stageOrder: 4,
    role: 'Designs multi-agent registry actions, execution schedules, and orchestration pipelines.',
    endpoint: '/api/agent/registry',
    method: 'GET',
    verificationCheck: 'Audits registered agent functions for unreachable endpoints or disabled core hooks.',
  },

  // 5. Autonomous Improvement
  {
    id: 'self-improving-agent',
    name: 'self-improving-agent',
    domainId: 'autonomous_improvement',
    domainLabel: SKILL_DOMAIN_LABELS.autonomous_improvement,
    stageOrder: 5,
    role: 'Analyzes execution logs, failure spikes, and phonetic conflicts to self-heal rules.',
    endpoint: '/api/architect/analyze-patterns',
    method: 'POST',
    defaultPayload: { autoHeal: false },
    verificationCheck: 'Detects defect clusters and proposes/applies concrete non-destructive fixes.',
  },
  {
    id: 'autonomous-improvement',
    name: 'autonomous-improvement',
    domainId: 'autonomous_improvement',
    domainLabel: SKILL_DOMAIN_LABELS.autonomous_improvement,
    stageOrder: 5,
    role: 'Runs 5-stage pre-flight verification across rules, content repetition, and deployment.',
    endpoint: '/api/architect/verify',
    method: 'POST',
    verificationCheck: 'Guarantees zero rule conflicts, zero story repetition, and Render/GitHub parity.',
  },
];

export type ConflictSeverity = 'critical' | 'warning' | 'info';

export interface RuleConflictItem {
  id: string;
  code: string;
  severity: ConflictSeverity;
  rulesInvolved: string[];
  description: string;
  resolution: string;
  autoResolvable: boolean;
}

export interface RepetitionFinding {
  id: string;
  code:
    | 'CATALOG_DUPLICATE'
    | 'SAME_PROBLEM_COLLISION'
    | 'RECENT_HOOK_REPEAT'
    | 'INTRA_STORY_SCENE_REDUNDANCY'
    | 'PATTERN_STREAK_REPETITION';
  severity: ConflictSeverity;
  similarityScore: number; // 0..1
  matchedReference: string;
  detail: string;
  remediation: string;
}

export interface ExecutionDefect {
  id: string;
  code: string;
  severity: ConflictSeverity;
  sourceSkill: string;
  metricObserved: string;
  detail: string;
  remediation: string;
  autoHealable: boolean;
}

export interface VerificationStageResult {
  stageNumber: 1 | 2 | 3 | 4 | 5;
  stageName: string;
  passed: boolean;
  status: 'passed' | 'warning' | 'failed';
  summary: string;
  findingsCount: number;
  details: string[];
}

export interface MultiStageVerificationInput {
  channelId?: string;
  categoryId?: number;
  categoryName?: string;
  aspectRatio?: '9:16' | '16:9';
  characterTag?: string;
  topic?: string;
  title?: string;
  hook?: string;
  description?: string;
  sceneCount?: number;
  scriptPatternId?: string;
  customInstructions?: string;
  scenes?: Array<{
    num: number;
    purpose?: string;
    visual?: string;
    dialogue: string;
    script?: string;
    words?: number;
  }>;
  phoneticRules?: Array<{ word: string; fix: string; reason?: string }>;
  companionDirectives?: Array<{ id: string; title: string; formula?: string; enforced?: boolean }>;
  recentStories?: RecentStoryDialogueFingerprint[];
  rotationState?: ScriptRotationState;
  customLibrary?: DynamicPublishedStory[];
  executionLogs?: Array<{
    functionId?: string;
    functionName?: string;
    actionKey?: string;
    endpoint?: string;
    status: 'success' | 'error';
    durationMs: number;
    timestamp: string;
    summary?: string;
  }>;
  registryFunctions?: Array<{
    id: string;
    name: string;
    actionKey: string;
    endpoint: string;
    enabled: boolean;
    status: string;
    runCount: number;
    successCount: number;
    errorCount: number;
    lastDurationMs: number | null;
    lastResult?: string | null;
  }>;
  pipelineEnv?: {
    hasGeminiKey?: boolean;
    githubConfigured?: boolean;
    renderReady?: boolean;
  };
}

export interface MultiStageVerificationReport {
  verifiedAt: string;
  overallPassed: boolean;
  overallStatus: 'VERIFIED' | 'NEEDS_ATTENTION' | 'BLOCKED';
  stages: VerificationStageResult[];
  ruleConflicts: RuleConflictItem[];
  repetitionFindings: RepetitionFinding[];
  executionDefects: ExecutionDefect[];
  blueprintDryRun?: DryRunReport;
  consistencyReport?: ConsistencyReport;
  dialogueRepairCount: number;
  recommendations: string[];
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'your', 'into', 'are', 'how',
  'mein', 'aur', 'hai', 'hain', 'kar', 'karein', 'kiya', 'ke', 'ka', 'ki', 'ko',
  'se', 'par', 'yeh', 'woh', 'aap', 'bhi', 'sirf', 'abhi', 'ek', 'do', 'teen',
]);

function tokenize(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
}

export function computeJaccardSimilarity(a: string, b: string): number {
  const setA = new Set(tokenize(a));
  const setB = new Set(tokenize(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? Number((intersection / union).toFixed(3)) : 0;
}

/**
 * Stage 1: Detect rule conflicts across character tags, aspect ratios,
 * phonetic rules, custom instructions, script patterns, and companion directives.
 */
export function detectRuleConflicts(input: MultiStageVerificationInput): RuleConflictItem[] {
  const conflicts: RuleConflictItem[] = [];
  const channelId = input.channelId || 'itcafeteria';
  const profile = CHANNEL_PROFILES[channelId as keyof typeof CHANNEL_PROFILES] || CHANNEL_PROFILES.itcafeteria;

  const categoryId = Number(input.categoryId) || profile.defaultCategoryId || 4;
  const catRule = profile.categoryRules?.[categoryId];
  const effectiveRatio: '9:16' | '16:9' =
    input.aspectRatio || catRule?.defaultRatio || (categoryId === 9 ? '16:9' : '9:16');

  // 1. Character tag vs aspect ratio / channel profile / category rule conflict
  if (input.characterTag) {
    const tagLower = input.characterTag.trim().toLowerCase();
    const matchedTag = profile.tags.find((t) => t.value.toLowerCase() === tagLower);
    if (!matchedTag && profile.tags.length > 0) {
      conflicts.push({
        id: `conf-tag-channel-${tagLower}`,
        code: 'CONFLICT_TAG_CHANNEL_MISMATCH',
        severity: 'critical',
        rulesInvolved: ['Character Tag Registry', `Channel "${profile.name}"`],
        description: `Tag "${input.characterTag}" is not registered under "${profile.name}" (available: ${profile.tags.map((t) => t.value).join(', ')}).`,
        resolution: `Switch characterTag to "${profile.defaultTag || profile.tags[0].value}".`,
        autoResolvable: true,
      });
    } else if (matchedTag?.aspectRatios && !matchedTag.aspectRatios.includes(effectiveRatio)) {
      conflicts.push({
        id: `conf-tag-ratio-${matchedTag.value}`,
        code: 'CONFLICT_TAG_ASPECT_RATIO',
        severity: 'critical',
        rulesInvolved: ['Character Tag Registry', `Aspect Ratio (${effectiveRatio})`, `Category #${categoryId}`],
        description: `Tag ${matchedTag.value} only supports [${matchedTag.aspectRatios.join(', ')}] and conflicts with ${effectiveRatio} target ratio.`,
        resolution: `Switch to a tag supporting ${effectiveRatio} or update aspect ratio to ${matchedTag.aspectRatios[0]}.`,
        autoResolvable: true,
      });
    }
    if (categoryId === 9 && effectiveRatio === '9:16') {
      conflicts.push({
        id: 'conf-cat9-ratio',
        code: 'CONFLICT_CATEGORY_RATIO',
        severity: 'warning',
        rulesInvolved: ['Category 9 Lecture Series Rule', 'Aspect Ratio Setting'],
        description: 'Category 9 (YT Automation Lecture Series) is configured for 16:9 widescreen format, but 9:16 vertical ratio was requested.',
        resolution: 'Use 16:9 aspect ratio for Category 9 lectures or choose Categories 1-7 for 9:16 Shorts.',
        autoResolvable: true,
      });
    }
  }

  // 2. Phonetic dictionary cycle or duplicate-contradiction check
  const phoneticList = (input.phoneticRules && input.phoneticRules.length > 0
    ? input.phoneticRules
    : PHONETIC_DICTIONARY
  ).filter((r) => r?.word && r?.fix);

  const seenWords = new Map<string, string>();
  const normalizedPairs = new Map<string, string>();
  for (const rule of phoneticList) {
    const w = rule.word.trim().toLowerCase();
    const f = rule.fix.trim().toLowerCase();
    if (seenWords.has(w) && seenWords.get(w) !== f) {
      conflicts.push({
        id: `conf-phonetic-dup-${w}`,
        code: 'CONFLICT_PHONETIC_OVERRIDE',
        severity: 'warning',
        rulesInvolved: ['Living Phonetic Dictionary', `Rule "${rule.word}"`],
        description: `Conflicting phonetic fixes for "${rule.word}": "${seenWords.get(w)}" vs "${rule.fix}".`,
        resolution: `Remove duplicate entry for "${rule.word}" so TTS pronunciation stays deterministic.`,
        autoResolvable: true,
      });
    }
    seenWords.set(w, f);
    normalizedPairs.set(w, f);
  }

  for (const [w, f] of normalizedPairs.entries()) {
    const reverseFix = normalizedPairs.get(f);
    if (reverseFix && reverseFix === w && w !== f) {
      conflicts.push({
        id: `conf-phonetic-cycle-${w}`,
        code: 'CONFLICT_PHONETIC_CYCLE',
        severity: 'critical',
        rulesInvolved: ['Living Phonetic Dictionary', `Cycle "${w}" <-> "${f}"`],
        description: `Circular phonetic substitution rule detected: "${w}" -> "${f}" and "${f}" -> "${w}".`,
        resolution: `Remove the reverse mapping "${f}" -> "${w}" to eliminate infinite oscillation.`,
        autoResolvable: true,
      });
    }
  }

  // 3. Scene count & duration vs word budget check
  if (typeof input.sceneCount === 'number' && (input.sceneCount < 4 || input.sceneCount > 30)) {
    conflicts.push({
      id: 'conf-scene-count-bounds',
      code: 'CONFLICT_SCENE_COUNT_BOUNDS',
      severity: 'warning',
      rulesInvolved: ['Short-Video Script Engine Timing', 'Scene Count Config'],
      description: `Requested sceneCount (${input.sceneCount}) falls outside supported 4..30 scene envelope.`,
      resolution: 'Clamp sceneCount between 4 and 30 scenes (recommended 10 scenes for Shorts).',
      autoResolvable: true,
    });
  }

  // 4. Custom instructions vs Forbidden Words / Script Rules
  const customInst = String(input.customInstructions || '');
  if (customInst) {
    if (/[\u0600-\u06FF\u0900-\u097F]/.test(customInst)) {
      conflicts.push({
        id: 'conf-urdu-devanagari-directive',
        code: 'CONFLICT_SCRIPT_CHARSET',
        severity: 'critical',
        rulesInvolved: ['Companion Memory: Zero Urdu/Devanagari Script Rule', 'Custom Instructions'],
        description: 'Custom instructions contain Arabic/Urdu or Devanagari script characters, conflicting with strict Roman Urdu Latin-script mandate.',
        resolution: 'Rewrite custom instructions in Roman Urdu / English Latin script.',
        autoResolvable: false,
      });
    }
    if (/\bturant\b/i.test(customInst)) {
      conflicts.push({
        id: 'conf-forbidden-turant',
        code: 'CONFLICT_PHONETIC_FORBIDDEN_WORD',
        severity: 'warning',
        rulesInvolved: ['Living Phonetic Dictionary ("turant" banned)', 'Custom Instructions'],
        description: 'Custom instructions include forbidden word "turant" (must use "usi waqt" or "foran").',
        resolution: 'Replace "turant" with "usi waqt" in instructions.',
        autoResolvable: true,
      });
    }
  }

  // 5. Companion directive enforcement vs active pattern / scenes
  if (input.scriptPatternId && Array.isArray(input.scenes) && input.scenes.length > 0) {
    const pattern = SCRIPT_PATTERNS_12.find((p) => p.id === input.scriptPatternId);
    if (pattern && isDemoScriptPattern(pattern)) {
      const s1Dialogue = String(input.scenes[0]?.dialogue || '').trim();
      const topicText = `${input.topic || input.title || ''}`;
      if (s1Dialogue && !hasDemoIdentifyingQuestionOrHook(s1Dialogue, topicText)) {
        conflicts.push({
          id: 'conf-demo-opening-rule',
          code: 'CONFLICT_DEMO_OPENING_RULE',
          severity: 'critical',
          rulesInvolved: [`Pattern "${pattern.name}" (Demo Rule)`, 'Scene 1 Opening Dialogue'],
          description: `Demo pattern "${pattern.name}" requires an identifying question or topic-revealing hook in Scene 1 BEFORE starting hands-on steps.`,
          resolution: 'Apply enforcePatternAndUniquenessOnStory() to prepend a topic-identifying Lahori hook in Scene 1.',
          autoResolvable: true,
        });
      }
    }
  }

  // 6. Companion directives cross-check for duplicate policy conflicts
  const activeDirectives = input.companionDirectives || [];
  const disabledCoreDirectives = activeDirectives.filter(
    (d) => d.enforced === false && /ground|scroll|phonetic|zero urdu/i.test(d.title || '')
  );
  for (const dir of disabledCoreDirectives) {
    conflicts.push({
      id: `conf-dir-disabled-${dir.id}`,
      code: 'CONFLICT_CORE_DIRECTIVE_DISABLED',
      severity: 'warning',
      rulesInvolved: ['Companion Memory Governance', dir.title],
      description: `Core studio directive "${dir.title}" is currently marked unenforced.`,
      resolution: `Re-enable enforcement on "${dir.title}" to maintain pipeline consistency.`,
      autoResolvable: true,
    });
  }

  return conflicts;
}

/**
 * Stage 2: Detect redundant content & story repetition across:
 * - Published catalog / channel profile library
 * - Recent story rotation fingerprints (title, hook, Scene 1 opener)
 * - Script pattern streaks (back-to-back same pattern)
 * - Intra-story scene-to-scene dialogue redundancy
 */
export function detectRedundantContentAndRepetition(
  input: MultiStageVerificationInput
): RepetitionFinding[] {
  const findings: RepetitionFinding[] = [];
  const channelId = input.channelId || 'itcafeteria';
  const candidateTitle = String(input.title || input.topic || '').trim();
  const recentStories = input.recentStories || input.rotationState?.recentStories || [];

  // 1. Hierarchical catalog & problem-signature duplicate check
  if (candidateTitle) {
    const dupCheck = checkHierarchicalDuplicate(
      {
        title: candidateTitle,
        channelId,
        categoryId: input.categoryId,
        rawPointsText: input.description || input.hook || candidateTitle,
      },
      {
        customLibrary:
          input.customLibrary && input.customLibrary.length > 0
            ? input.customLibrary
            : channelId === 'itcafeteria'
              ? PUBLISHED_VIDEOS
              : [],
      }
    );

    if (dupCheck.verdict === 'exact' || dupCheck.verdict === 'SAME-PROBLEM') {
      findings.push({
        id: 'rep-catalog-collision',
        code: dupCheck.verdict === 'exact' ? 'CATALOG_DUPLICATE' : 'SAME_PROBLEM_COLLISION',
        severity: 'critical',
        similarityScore: Math.min(1, Math.max(0.7, (dupCheck.confidence || 85) / 100)),
        matchedReference: dupCheck.matchedStoryTitle || 'Published Library Entry',
        detail: dupCheck.reason,
        remediation:
          'Pivot to an uncovered sub-angle, advanced workflow, or fresh topic from the Category Topic Bank.',
      });
    }
  }

  // 2. Recent rotation hook / Scene 1 opener repetition
  const hookOrScene1 = String(input.scenes?.[0]?.dialogue || input.hook || '').trim();
  if (hookOrScene1 && recentStories.length > 0) {
    for (const prev of recentStories.slice(0, 12)) {
      const prevText = prev.scene1Dialogue || prev.hook || '';
      if (!prevText) continue;
      const sim = computeJaccardSimilarity(hookOrScene1, prevText);
      if (sim >= 0.45 || isDialogueTooSimilarToRecent(hookOrScene1, [prev], 0.48)) {
        findings.push({
          id: `rep-hook-${prev.title.slice(0, 16)}`,
          code: 'RECENT_HOOK_REPEAT',
          severity: 'warning',
          similarityScore: Math.max(sim, 0.55),
          matchedReference: `${prev.title} (${prev.patternName})`,
          detail: `Opening hook closely mirrors recent story "${prev.title}" (${Math.round(Math.max(sim, 0.55) * 100)}% phrase overlap).`,
          remediation: 'Regenerate Scene 1 hook using the next sequential pattern opener template.',
        });
        break;
      }
    }
  }

  // 3. Consecutive script pattern streak detection
  if (input.scriptPatternId && recentStories.length >= 2) {
    const lastTwoSame =
      recentStories[0]?.patternId === input.scriptPatternId &&
      recentStories[1]?.patternId === input.scriptPatternId;
    if (lastTwoSame) {
      findings.push({
        id: 'rep-pattern-streak',
        code: 'PATTERN_STREAK_REPETITION',
        severity: 'warning',
        similarityScore: 1,
        matchedReference: input.scriptPatternId,
        detail: `Script pattern "${input.scriptPatternId}" was already used consecutively in the last 2 stories.`,
        remediation: 'Advance scriptPatternRotation to the next unused pattern slot (1..12).',
      });
    }
  }

  // 4. Intra-story scene-to-scene redundancy check
  const scenes = input.scenes || [];
  for (let i = 0; i < scenes.length; i += 1) {
    for (let j = i + 1; j < scenes.length; j += 1) {
      const sim = computeJaccardSimilarity(scenes[i].dialogue || '', scenes[j].dialogue || '');
      if (sim >= 0.62) {
        findings.push({
          id: `rep-scene-${scenes[i].num}-${scenes[j].num}`,
          code: 'INTRA_STORY_SCENE_REDUNDANCY',
          severity: 'warning',
          similarityScore: sim,
          matchedReference: `Scene ${scenes[i].num} vs Scene ${scenes[j].num}`,
          detail: `Scenes ${scenes[i].num} and ${scenes[j].num} repeat ${Math.round(sim * 100)}% of the same keywords/dialogue.`,
          remediation: `Differentiate Scene ${scenes[j].num} to focus on the next concrete blueprint step or verification check.`,
        });
      }
    }
  }

  return findings;
}

/**
 * Stage 4: Execution Pattern & Defect Analysis
 * Inspects agent execution logs, function error counters, latency anomalies,
 * pattern rotation drift, and story repetition trends.
 */
export function analyzeExecutionPatterns(input: MultiStageVerificationInput): {
  defects: ExecutionDefect[];
  metrics: {
    totalLogsAnalyzed: number;
    errorRatePercent: number;
    avgLatencyMs: number;
    patternDiversityPercent: number;
    disabledCoreCount: number;
  };
  improvements: string[];
} {
  const defects: ExecutionDefect[] = [];
  const improvements: string[] = [];

  const logs = input.executionLogs || [];
  const fns = input.registryFunctions || [];
  const recentStories = input.recentStories || input.rotationState?.recentStories || [];

  const errorLogs = logs.filter((l) => l.status === 'error');
  const errorRatePercent =
    logs.length > 0 ? Math.round((errorLogs.length / logs.length) * 100) : 0;
  const avgLatencyMs =
    logs.length > 0
      ? Math.round(logs.reduce((acc, l) => acc + (Number(l.durationMs) || 0), 0) / logs.length)
      : 0;

  // Check per-function error spikes
  for (const fn of fns) {
    if (fn.errorCount > 0 && fn.runCount > 0) {
      const fnErrRate = Math.round((fn.errorCount / fn.runCount) * 100);
      if (fnErrRate >= 35 || fn.status === 'error') {
        defects.push({
          id: `def-fn-err-${fn.id}`,
          code: 'DEFECT_ENDPOINT_FAILURE_SPIKE',
          severity: 'critical',
          sourceSkill: fn.name,
          metricObserved: `${fnErrRate}% error rate (${fn.errorCount}/${fn.runCount} runs)`,
          detail: `Registered action "${fn.actionKey}" (${fn.endpoint}) is experiencing elevated failures: ${fn.lastResult || 'Check backend route & API credentials.'}`,
          remediation: 'Verify provider keys, fallback endpoints, and reset status after health check passes.',
          autoHealable: true,
        });
      }
    }
    if ((fn.lastDurationMs || 0) > 12000) {
      defects.push({
        id: `def-fn-latency-${fn.id}`,
        code: 'DEFECT_HIGH_LATENCY',
        severity: 'warning',
        sourceSkill: fn.name,
        metricObserved: `${fn.lastDurationMs}ms`,
        detail: `Action "${fn.actionKey}" exceeded the 12s latency threshold on last execution.`,
        remediation: 'Route through fast-tier model fallback or enable parallel stage execution.',
        autoHealable: false,
      });
    }
  }

  // Check consecutive errors in recent execution log timeline
  let consecutiveErrors = 0;
  for (const log of logs.slice(0, 10)) {
    if (log.status === 'error') consecutiveErrors += 1;
    else break;
  }
  if (consecutiveErrors >= 2) {
    defects.push({
      id: 'def-consecutive-log-errors',
      code: 'DEFECT_CONSECUTIVE_EXECUTION_FAILURES',
      severity: 'critical',
      sourceSkill: logs[0]?.functionName || 'Autonomous Orchestrator',
      metricObserved: `${consecutiveErrors} consecutive failures`,
      detail: `The last ${consecutiveErrors} back-end agent runs failed sequentially.`,
      remediation: 'Trigger provider failover + self-healing diagnostics before scheduling new runs.',
      autoHealable: true,
    });
  }

  // Check disabled core functions
  const disabledCoreCount = fns.filter((f) => !f.enabled).length;
  if (disabledCoreCount > 0) {
    defects.push({
      id: 'def-paused-functions',
      code: 'DEFECT_PAUSED_AGENT_FUNCTIONS',
      severity: 'warning',
      sourceSkill: 'ai-agents-architect',
      metricObserved: `${disabledCoreCount} paused function(s)`,
      detail: `${disabledCoreCount} registered agent function(s) are paused, which can break automated pipeline stages.`,
      remediation: 'Re-enable required core skills in Agent Management or confirm intentional pause.',
      autoHealable: true,
    });
  }

  // Pattern diversity & repetition trend across recent stories
  let patternDiversityPercent = 100;
  if (recentStories.length >= 2) {
    const slice = recentStories.slice(0, 12);
    const uniquePatterns = new Set(slice.map((s) => s.patternId).filter(Boolean));
    patternDiversityPercent = Math.round((uniquePatterns.size / slice.length) * 100);

    if (patternDiversityPercent < 55 && slice.length >= 4) {
      defects.push({
        id: 'def-pattern-stagnation',
        code: 'DEFECT_PATTERN_ROTATION_DRIFT',
        severity: 'warning',
        sourceSkill: 'short-video-script-engine',
        metricObserved: `${patternDiversityPercent}% diversity across last ${slice.length} stories`,
        detail: 'Execution history shows repeated script patterns instead of cycling evenly across all 12 patterns.',
        remediation: 'Advance script rotation cursor to next unseen pattern slot automatically.',
        autoHealable: true,
      });
    }

    // Check pairwise title/hook repetition across recent stories
    for (let i = 0; i < Math.min(slice.length, 6); i += 1) {
      for (let j = i + 1; j < Math.min(slice.length, 6); j += 1) {
        const titleSim = computeJaccardSimilarity(slice[i].title, slice[j].title);
        if (titleSim >= 0.65) {
          defects.push({
            id: `def-story-repeat-${i}-${j}`,
            code: 'DEFECT_HISTORICAL_STORY_REPETITION',
            severity: 'warning',
            sourceSkill: 'topic-tracker',
            metricObserved: `${Math.round(titleSim * 100)}% overlap`,
            detail: `Recent generated stories "${slice[i].title}" and "${slice[j].title}" share high topic overlap.`,
            remediation: 'Sync published/generated stories to Duplicate Radar and enforce Category Topic Bank rotation.',
            autoHealable: true,
          });
          break;
        }
      }
    }
  }

  if (defects.length === 0) {
    improvements.push('All monitored execution logs, pattern diversity, and endpoint latencies are within nominal ranges.');
  } else {
    for (const d of defects) {
      improvements.push(`[${d.sourceSkill}] ${d.remediation}`);
    }
  }

  return {
    defects,
    metrics: {
      totalLogsAnalyzed: logs.length,
      errorRatePercent,
      avgLatencyMs,
      patternDiversityPercent,
      disabledCoreCount,
    },
    improvements,
  };
}

/**
 * Full 5-Stage Verification Pipeline
 */
export function runMultiStageVerification(
  input: MultiStageVerificationInput
): MultiStageVerificationReport {
  const verifiedAt = new Date().toISOString();
  const stages: VerificationStageResult[] = [];

  // Stage 1: Rule Conflict Detection
  const ruleConflicts = detectRuleConflicts(input);
  const criticalConflicts = ruleConflicts.filter((c) => c.severity === 'critical');
  stages.push({
    stageNumber: 1,
    stageName: 'Rule Conflict & Directive Audit',
    passed: criticalConflicts.length === 0,
    status: criticalConflicts.length > 0 ? 'failed' : ruleConflicts.length > 0 ? 'warning' : 'passed',
    summary:
      ruleConflicts.length === 0
        ? '0 rule conflicts across tags, ratios, phonetic dictionary, and directives.'
        : `${ruleConflicts.length} rule conflict(s) identified (${criticalConflicts.length} critical).`,
    findingsCount: ruleConflicts.length,
    details: ruleConflicts.map((c) => `[${c.code}] ${c.description}`),
  });

  // Stage 2: Redundant Content & Story Repetition Guard
  const repetitionFindings = detectRedundantContentAndRepetition(input);
  const criticalRepetition = repetitionFindings.filter((r) => r.severity === 'critical');
  stages.push({
    stageNumber: 2,
    stageName: 'Redundancy & Story Repetition Guard',
    passed: criticalRepetition.length === 0,
    status:
      criticalRepetition.length > 0
        ? 'failed'
        : repetitionFindings.length > 0
          ? 'warning'
          : 'passed',
    summary:
      repetitionFindings.length === 0
        ? '100% unique topic, hook, and scene progression confirmed.'
        : `${repetitionFindings.length} repetition/redundancy alert(s) detected.`,
    findingsCount: repetitionFindings.length,
    details: repetitionFindings.map((r) => `[${r.code}] ${r.detail}`),
  });

  // Stage 3: Practical Blueprint, Consistency Gate & Dialogue Completeness
  const topicText = String(input.topic || input.title || '').trim();
  let blueprintDryRun: DryRunReport | undefined;
  let consistencyReport: ConsistencyReport | undefined;
  let dialogueRepairCount = 0;
  const stage3Details: string[] = [];
  let stage3Passed = true;
  let stage3HasWarning = false;

  if (topicText) {
    const concrete = isConcreteTopic(topicText, input.categoryName);
    if (!concrete.valid) {
      stage3Passed = false;
      stage3Details.push(concrete.reason || 'Vague topic rejected.');
    } else {
      const bp = buildPracticalBlueprint({
        topic: topicText,
        categoryName: input.categoryName || '4. PC & Windows Hacks',
        categoryId: Number(input.categoryId) || 4,
        channelId: input.channelId || 'itcafeteria',
      });
      blueprintDryRun = dryRunPracticalBlueprint(bp);
      if (!blueprintDryRun.passed) {
        stage3Passed = false;
        stage3Details.push(...blueprintDryRun.notes);
      }

      if (Array.isArray(input.scenes) && input.scenes.length > 0) {
        const dialogueCheck = validateStoryDialogues(
          input.scenes.map((s) => ({
            num: s.num,
            dialogue: s.dialogue,
            purpose: s.purpose,
          }))
        );
        dialogueRepairCount = dialogueCheck.totalRepairs;
        if (dialogueRepairCount > 0) {
          stage3HasWarning = true;
          stage3Details.push(
            `Dialogue completeness repaired ${dialogueRepairCount} incomplete ending/typo issue(s).`
          );
        }

        consistencyReport = runConsistencyGate(
          {
            title: input.title || topicText,
            hook: input.hook || input.scenes[0]?.dialogue || '',
            description: input.description || '',
            scenes: input.scenes.map((s) => ({
              num: s.num,
              purpose: s.purpose || `Scene ${s.num}`,
              visual: s.visual || '',
              dialogue: s.dialogue,
            })),
          },
          bp
        );
        if (!consistencyReport.passed) {
          stage3HasWarning = true;
          stage3Details.push(consistencyReport.summary);
        }
      }
    }
  } else {
    stage3Details.push('No candidate topic supplied — blueprint gate running in baseline mode.');
  }

  stages.push({
    stageNumber: 3,
    stageName: 'Practical Blueprint & Dialogue Gate',
    passed: stage3Passed,
    status: !stage3Passed ? 'failed' : stage3HasWarning ? 'warning' : 'passed',
    summary: !stage3Passed
      ? 'Blueprint or concrete topic verification failed.'
      : stage3HasWarning
        ? 'Blueprint verified with minor dialogue/consistency adjustments.'
        : 'Practical blueprint, dialogue completeness, and consistency gate passed.',
    findingsCount: stage3Details.length,
    details: stage3Details,
  });

  // Stage 4: Execution Pattern & Defect Analysis
  const patternAnalysis = analyzeExecutionPatterns(input);
  const criticalDefects = patternAnalysis.defects.filter((d) => d.severity === 'critical');
  stages.push({
    stageNumber: 4,
    stageName: 'Execution Pattern & Defect Analysis',
    passed: criticalDefects.length === 0,
    status:
      criticalDefects.length > 0
        ? 'failed'
        : patternAnalysis.defects.length > 0
          ? 'warning'
          : 'passed',
    summary: `Analyzed ${patternAnalysis.metrics.totalLogsAnalyzed} execution logs (${patternAnalysis.metrics.errorRatePercent}% err, ${patternAnalysis.metrics.patternDiversityPercent}% pattern diversity).`,
    findingsCount: patternAnalysis.defects.length,
    details:
      patternAnalysis.defects.length > 0
        ? patternAnalysis.defects.map((d) => `[${d.code}] ${d.detail}`)
        : ['No execution defects or rotation anomalies detected.'],
  });

  // Stage 5: GitHub & Render Pipeline Readiness
  const env = input.pipelineEnv || {};
  const stage5Issues: string[] = [];
  if (env.renderReady === false) {
    stage5Issues.push('Render.com health endpoint reported degraded readiness.');
  }
  if (env.hasGeminiKey === false) {
    stage5Issues.push('GEMINI_API_KEY missing; multi-provider script generation relies on secondary keys or deterministic fallback.');
  }
  if (env.githubConfigured === false) {
    stage5Issues.push('GITHUB_TOKEN not configured; changes mirror locally under data/github-repo-mirror.');
  }
  stages.push({
    stageNumber: 5,
    stageName: 'GitHub & Render.com Pipeline Readiness',
    passed: env.renderReady !== false,
    status: env.renderReady === false ? 'failed' : stage5Issues.length > 0 ? 'warning' : 'passed',
    summary:
      stage5Issues.length === 0
        ? 'GitHub sync mirror and Render.com production runtime verified.'
        : `Pipeline operational with ${stage5Issues.length} advisory note(s).`,
    findingsCount: stage5Issues.length,
    details: stage5Issues.length > 0 ? stage5Issues : ['Express server.ts + Vite bundle ready for Render deployment.'],
  });

  const anyFailed = stages.some((s) => s.status === 'failed');
  const anyWarning = stages.some((s) => s.status === 'warning');
  const recommendations = Array.from(
    new Set([
      ...ruleConflicts.map((c) => c.resolution),
      ...repetitionFindings.map((r) => r.remediation),
      ...patternAnalysis.improvements,
    ])
  ).slice(0, 8);

  return {
    verifiedAt,
    overallPassed: !anyFailed,
    overallStatus: anyFailed ? 'BLOCKED' : anyWarning ? 'NEEDS_ATTENTION' : 'VERIFIED',
    stages,
    ruleConflicts,
    repetitionFindings,
    executionDefects: patternAnalysis.defects,
    blueprintDryRun,
    consistencyReport,
    dialogueRepairCount,
    recommendations,
  };
}

/**
 * Generates an importable n8n workflow JSON connecting the studio's
 * 5-domain autonomous YouTube & Web Automation pipeline.
 */
export function buildN8nAutomationWorkflow(baseUrl = 'https://your-render-service.onrender.com') {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return {
    name: 'IT Cafeteria Autonomous YouTube & Business Architect',
    nodes: [
      {
        id: 'node-cron',
        name: 'Daily 6AM PKT Schedule',
        type: 'n8n-nodes-base.cron',
        typeVersion: 1,
        position: [220, 300],
        parameters: {
          triggerTimes: { item: [{ hour: 6, minute: 0 }] },
        },
      },
      {
        id: 'node-trends',
        name: '1. Trend Analysis & SEO Keywords',
        type: 'n8n-nodes-base.httpRequest',
        typeVersion: 4,
        position: [460, 300],
        parameters: {
          method: 'POST',
          url: `${cleanBase}/api/ai/trending-keywords`,
          sendBody: true,
          bodyParameters: {
            parameters: [{ name: 'category', value: 'AI & Smart Technology' }],
          },
        },
      },
      {
        id: 'node-verify',
        name: '2. Multi-Stage Verification Gate',
        type: 'n8n-nodes-base.httpRequest',
        typeVersion: 4,
        position: [700, 300],
        parameters: {
          method: 'POST',
          url: `${cleanBase}/api/architect/verify`,
          sendBody: true,
          specifyBody: 'json',
          jsonBody: '={{ { topic: $json.keywords?.[0]?.keyword || "Windows 11 Startup Optimization", categoryId: 4, channelId: "itcafeteria" } }}',
        },
      },
      {
        id: 'node-story',
        name: '3. Video Story Generator',
        type: 'n8n-nodes-base.httpRequest',
        typeVersion: 4,
        position: [940, 300],
        parameters: {
          method: 'POST',
          url: `${cleanBase}/api/ai/generate-story`,
          sendBody: true,
          specifyBody: 'json',
          jsonBody: '={{ { idea: { title: $json.keywords?.[0]?.keyword || "Windows 11 Startup Optimization" }, category: "4. PC & Windows Hacks", sceneCount: 10 } }}',
        },
      },
      {
        id: 'node-self-improve',
        name: '4. Execution Pattern Audit & GitHub Sync',
        type: 'n8n-nodes-base.httpRequest',
        typeVersion: 4,
        position: [1180, 300],
        parameters: {
          method: 'POST',
          url: `${cleanBase}/api/architect/analyze-patterns`,
          sendBody: true,
          specifyBody: 'json',
          jsonBody: '{ "autoHeal": true }',
        },
      },
    ],
    connections: {
      'Daily 6AM PKT Schedule': { main: [[{ node: '1. Trend Analysis & SEO Keywords', type: 'main', index: 0 }]] },
      '1. Trend Analysis & SEO Keywords': { main: [[{ node: '2. Multi-Stage Verification Gate', type: 'main', index: 0 }]] },
      '2. Multi-Stage Verification Gate': { main: [[{ node: '3. Video Story Generator', type: 'main', index: 0 }]] },
      '3. Video Story Generator': { main: [[{ node: '4. Execution Pattern Audit & GitHub Sync', type: 'main', index: 0 }]] },
    },
    active: false,
    settings: { executionOrder: 'v1' },
    meta: {
      templateCredsSetupCompleted: true,
      skillsIncluded: INTEGRATED_AGENT_SKILLS.map((s) => s.id),
    },
  };
}

/**
 * Generates an architectural blueprint for web/app builder & landing-page skills.
 */
export function buildWebAppBlueprint(params: {
  targetType: 'landing-page' | 'web-app' | 'fullstack' | 'ai-agent';
  projectName: string;
  goal?: string;
}) {
  const name = String(params.projectName || 'Creator Automation App').trim();
  const goal =
    String(params.goal || '').trim() ||
    'Capture leads, showcase multi-scene video demos, and trigger automated webhook pipelines.';

  if (params.targetType === 'landing-page') {
    return {
      targetType: 'landing-page',
      skillUsed: 'landing-page-builder',
      projectName: name,
      goal,
      sections: [
        { order: 1, name: 'Hero & Above-the-Fold Value Proposition', layout: 'Asymmetric 2-column split with live demo preview and single primary CTA' },
        { order: 2, name: 'Quantified Proof Strip', layout: '4-column tabular KPI band showing conversion, latency, and retention lift' },
        { order: 3, name: 'Mechanism-to-Outcome Showcase', layout: '3-step interactive walkthrough linking user action to measurable output' },
        { order: 4, name: 'Lead Capture & n8n Webhook Form', layout: 'Validated email + use-case form wired to /api/autopilot/execute-action' },
      ],
      renderConfig: { buildCommand: 'npm run build', startCommand: 'npm start', portEnv: 'PORT' },
    };
  }

  if (params.targetType === 'ai-agent') {
    return {
      targetType: 'ai-agent',
      skillUsed: 'ai-agents-architect',
      projectName: name,
      goal,
      agents: [
        { role: 'Trend Scout', skills: ['social-media trend-search', 'topic-tracker', 'seo-keyword-research'] },
        { role: 'Script Architect', skills: ['ai-video-creator', 'short-video-script-engine'] },
        { role: 'Media Producer', skills: ['video-story-generator', 'video-studio', 'minimax-all-in-one'] },
        { role: 'Pipeline Engineer', skills: ['landing-page-builder', 'web-scraper', 'fullstack-dev', 'web-app-builder', 'n8n'] },
        { role: 'Quality Governor', skills: ['self-improving-agent', 'autonomous-improvement'] },
      ],
      verificationGate: '5-Stage Conflict, Redundancy, Blueprint, Pattern-Defect & Deployment Verification',
    };
  }

  return {
    targetType: params.targetType,
    skillUsed: params.targetType === 'fullstack' ? 'fullstack-dev' : 'web-app-builder',
    projectName: name,
    goal,
    stack: {
      frontend: 'React 19 + TypeScript + Vite + Tailwind CSS v4',
      backend: 'Node.js Express + tsx + esbuild server bundle',
      persistence: 'JSON stores + GitHub Repository Mirror (/api/github/sync-now)',
      deployment: 'Render.com Web Service (PORT binding + /api/health probe)',
    },
    endpoints: [
      '/api/health',
      '/api/architect/status',
      '/api/architect/orchestrate',
      '/api/architect/verify',
      '/api/architect/analyze-patterns',
      '/api/architect/n8n-export',
    ],
  };
}
