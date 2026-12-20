import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INTEGRATED_AGENT_SKILLS,
  analyzeExecutionPatterns,
  buildN8nAutomationWorkflow,
  buildWebAppBlueprint,
  detectRedundantContentAndRepetition,
  detectRuleConflicts,
  runMultiStageVerification,
} from './autonomousArchitectEngine';

test('registers all 18 required agent skills across 5 domains', () => {
  const expectedIds = [
    'social-media trend-search',
    'topic-tracker',
    'seo-keyword-research',
    'youtube-outlier-topic-research',
    'youtube-audience-retention-radar',
    'ai-video-creator',
    'short-video-script-engine',
    'video-story-generator',
    'video-studio',
    'minimax-all-in-one',
    'landing-page-builder',
    'web-scraper',
    'fullstack-dev',
    'web-app-builder',
    'n8n',
    'ai-agents-architect',
    'self-improving-agent',
    'autonomous-improvement',
  ];

  const actualIds = INTEGRATED_AGENT_SKILLS.map((s) => s.id);
  assert.equal(actualIds.length, 18);
  for (const id of expectedIds) {
    assert.ok(actualIds.includes(id), `Missing integrated skill: ${id}`);
  }
});

test('detectRuleConflicts catches circular phonetic rules, forbidden words, and tag/ratio conflicts', () => {
  const conflicts = detectRuleConflicts({
    channelId: 'itcafeteria',
    categoryId: 9,
    aspectRatio: '9:16',
    characterTag: '@UNKNOWN-TAG',
    sceneCount: 2,
    customInstructions: 'Is mein turant اردو text shamil karo',
    phoneticRules: [
      { word: 'alpha', fix: 'beta' },
      { word: 'beta', fix: 'alpha' },
      { word: 'waqt', fix: 'waq-t' },
      { word: 'waqt', fix: 'waqt-2' },
    ],
  });

  const codes = new Set(conflicts.map((c) => c.code));
  assert.ok(codes.has('CONFLICT_TAG_CHANNEL_MISMATCH'));
  assert.ok(codes.has('CONFLICT_CATEGORY_RATIO'));
  assert.ok(codes.has('CONFLICT_PHONETIC_CYCLE'));
  assert.ok(codes.has('CONFLICT_PHONETIC_OVERRIDE'));
  assert.ok(codes.has('CONFLICT_SCENE_COUNT_BOUNDS'));
  assert.ok(codes.has('CONFLICT_SCRIPT_CHARSET'));
  assert.ok(codes.has('CONFLICT_PHONETIC_FORBIDDEN_WORD'));
});

test('detectRedundantContentAndRepetition blocks repeated hooks, pattern streaks, and redundant scenes', () => {
  const findings = detectRedundantContentAndRepetition({
    channelId: 'itcafeteria',
    categoryId: 4,
    title: 'Windows 11 Memory Compression Startup Guide',
    scriptPatternId: 'pattern-1',
    recentStories: [
      {
        title: 'Windows 11 Startup Services Audit',
        topic: 'Windows 11 Startup Services Audit',
        patternId: 'pattern-1',
        patternName: 'Direct Problem-Shock Demo',
        order: 1,
        tone: 'Direct',
        angle: 'Fix slow startup',
        hook: 'Kya aap jante hain Windows 11 startup apps memory slow kar rahe hain?',
        scene1Dialogue: 'Kya aap jante hain Windows 11 startup apps memory slow kar rahe hain?',
        scene2Dialogue: 'Task Manager khol kar startup tab check karein.',
        ctaDialogue: 'Save kar lein.',
        timestamp: '2026-12-01T00:00:00Z',
      },
      {
        title: 'Task Manager Power Usage Guide',
        topic: 'Task Manager Power Usage Guide',
        patternId: 'pattern-1',
        patternName: 'Direct Problem-Shock Demo',
        order: 1,
        tone: 'Direct',
        angle: 'Fix power drain',
        hook: 'Purana hook',
        scene1Dialogue: 'Purana opener',
        scene2Dialogue: 'Step two',
        ctaDialogue: 'Subscribe',
        timestamp: '2026-11-30T00:00:00Z',
      },
    ],
    scenes: [
      {
        num: 1,
        dialogue: 'Kya aap jante hain Windows 11 startup apps memory slow kar rahe hain?',
      },
      {
        num: 2,
        dialogue: 'Kya aap jante hain Windows 11 startup apps memory slow kar rahe hain?',
      },
    ],
  });

  const codes = new Set(findings.map((f) => f.code));
  assert.ok(codes.has('RECENT_HOOK_REPEAT'));
  assert.ok(codes.has('PATTERN_STREAK_REPETITION'));
  assert.ok(codes.has('INTRA_STORY_SCENE_REDUNDANCY'));
});

test('analyzeExecutionPatterns identifies failure spikes, consecutive log errors, and pattern drift', () => {
  const result = analyzeExecutionPatterns({
    executionLogs: [
      { status: 'error', durationMs: 500, timestamp: '2026-12-01T01:00:00Z', functionName: 'Story Gen' },
      { status: 'error', durationMs: 600, timestamp: '2026-12-01T00:55:00Z', functionName: 'Story Gen' },
    ],
    registryFunctions: [
      {
        id: 'fn-test',
        name: 'Story Generator',
        actionKey: 'GEN_STORY',
        endpoint: '/api/ai/generate-story',
        enabled: false,
        status: 'error',
        runCount: 4,
        successCount: 1,
        errorCount: 3,
        lastDurationMs: 14500,
      },
    ],
    recentStories: Array.from({ length: 4 }).map((_, i) => ({
      title: `Windows 11 Startup Hack Part ${i + 1}`,
      topic: `Windows 11 Startup Hack Part ${i + 1}`,
      patternId: 'pattern-1',
      patternName: 'Direct Problem-Shock Demo',
      order: 1,
      tone: 'Direct',
      angle: 'Startup hack',
      hook: 'Hook',
      scene1Dialogue: 'Scene 1',
      scene2Dialogue: 'Scene 2',
      ctaDialogue: 'CTA',
      timestamp: '2026-12-01T00:00:00Z',
    })),
  });

  const codes = new Set(result.defects.map((d) => d.code));
  assert.ok(codes.has('DEFECT_ENDPOINT_FAILURE_SPIKE'));
  assert.ok(codes.has('DEFECT_HIGH_LATENCY'));
  assert.ok(codes.has('DEFECT_CONSECUTIVE_EXECUTION_FAILURES'));
  assert.ok(codes.has('DEFECT_PAUSED_AGENT_FUNCTIONS'));
  assert.ok(codes.has('DEFECT_PATTERN_ROTATION_DRIFT'));
  assert.ok(codes.has('DEFECT_HISTORICAL_STORY_REPETITION'));
  assert.equal(result.metrics.patternDiversityPercent, 25);
});

test('runMultiStageVerification produces 5 stages and builds n8n/app blueprints', () => {
  const report = runMultiStageVerification({
    channelId: 'itcafeteria',
    categoryId: 4,
    aspectRatio: '9:16',
    characterTag: '@WM25-1',
    topic: 'Windows 11 Winget Bulk App Upgrade Workflow',
    sceneCount: 10,
    pipelineEnv: { hasGeminiKey: true, githubConfigured: true, renderReady: true },
  });

  assert.equal(report.stages.length, 5);
  assert.equal(report.overallPassed, true);

  const n8n = buildN8nAutomationWorkflow('https://studio.onrender.com');
  assert.equal(n8n.nodes.length, 5);
  assert.equal(n8n.meta.skillsIncluded.length, 18);

  const bp = buildWebAppBlueprint({ targetType: 'ai-agent', projectName: 'IT Cafeteria Agent' });
  assert.equal(bp.targetType, 'ai-agent');
});
