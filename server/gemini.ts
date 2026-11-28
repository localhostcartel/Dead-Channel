import { GoogleGenAI, ThinkingLevel, Type, type Schema } from '@google/genai';
import {
  GEMINI_4_CARBON,
  GEMINI_4_HYDROGEN,
  GEMINI_4_NEON,
  NARRATIVE_CLOUD_FALLBACK_CHAIN,
  isGemini4Model,
} from '../shared/models.ts';
import {
  extractJsonObject,
  normalizeAct,
  normalizeCampaignSeed,
  normalizeTurnResponse,
  sanitizeCampaignSeed,
  sanitizeCompactState,
  ZERO_DELTAS,
} from '../shared/schema.ts';
import { SYSTEM_PROMPT, buildUserAudioTurnPrompt, buildUserTurnPrompt } from '../shared/prompt.ts';
import type {
  AudioTurnRequest,
  CampaignSeed,
  CompactGameState,
  DecisionGateResult,
  EngineTier,
  TurnEnvelope,
  TurnRequest,
  TurnResponse,
} from '../shared/types.ts';
import { evaluateActionGate } from './decisions.ts';

const MODEL_TIMEOUT_MS = 8500;
const SEED_TIMEOUT_MS = 6000;
const ESCALATION_CONFIDENCE_THRESHOLD = 0.75;

const TURN_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    action_status: {
      type: Type.STRING,
      enum: ['VALID', 'IMPOSSIBLE', 'OUT_OF_SCOPE'],
    },
    act: {
      type: Type.INTEGER,
    },
    location: {
      type: Type.STRING,
    },
    radio_beats: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          speaker: { type: Type.STRING, enum: ['Overseer', 'System'] },
          tone: { type: Type.STRING },
          text: { type: Type.STRING },
        },
        required: ['speaker', 'tone', 'text'],
      },
    },
    state_deltas: {
      type: Type.OBJECT,
      properties: {
        scrap: { type: Type.INTEGER },
        rations: { type: Type.INTEGER },
        battery: { type: Type.INTEGER },
        trust: { type: Type.INTEGER },
        threat: { type: Type.INTEGER },
      },
      required: ['scrap', 'rations', 'battery', 'trust', 'threat'],
    },
    new_items: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    memory_facts: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    scene_mood: {
      type: Type.STRING,
      enum: ['calm', 'tense', 'danger', 'ending'],
    },
    choices: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          label: { type: Type.STRING },
          risk: { type: Type.STRING, enum: ['low', 'med', 'high'] },
        },
        required: ['id', 'label', 'risk'],
      },
    },
    game_over: { type: Type.BOOLEAN },
    ending_type: {
      type: Type.STRING,
      enum: ['NONE', 'RESCUE', 'LOST_SIGNAL'],
    },
  },
  required: [
    'action_status',
    'act',
    'location',
    'radio_beats',
    'state_deltas',
    'new_items',
    'memory_facts',
    'scene_mood',
    'choices',
    'game_over',
    'ending_type',
  ],
};

const CAMPAIGN_SEED_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    overseer_motive: { type: Type.STRING },
    sector_twist: { type: Type.STRING },
    bunker_secret: { type: Type.STRING },
  },
  required: ['overseer_motive', 'sector_twist', 'bunker_secret'],
};

export interface NarrativeRoutePlan {
  model: string;
  tier: Extract<EngineTier, 'CLOUD_PRIMARY' | 'CLOUD_ESCALATION'>;
  activeModelTier: string;
  thinkingLevel: ThinkingLevel.MEDIUM | ThinkingLevel.HIGH;
  escalationReason?: string;
}

export function selectNarrativeRoutePlan(
  state: CompactGameState,
  decision?: DecisionGateResult
): NarrativeRoutePlan {
  const reasons: string[] = [];

  const nextAct = normalizeAct(undefined, state.turn + 1);
  if (
    (state.act === 1 && state.turn >= 5) ||
    (state.act === 2 && state.turn >= 13) ||
    nextAct !== state.act
  ) {
    reasons.push('act_transition');
  }

  if (
    state.turn >= 15 ||
    state.scene_mood === 'ending' ||
    state.stats.battery <= 15 ||
    state.stats.rations <= 15 ||
    state.stats.threat >= 85
  ) {
    reasons.push('ending_turn');
  }

  if (
    decision &&
    decision.status === 'evaluated' &&
    decision.confidence < ESCALATION_CONFIDENCE_THRESHOLD
  ) {
    reasons.push('low_decision_confidence');
  }

  if (reasons.length > 0) {
    return {
      model: GEMINI_4_NEON,
      tier: 'CLOUD_ESCALATION',
      activeModelTier: 'NEON (HIGH)',
      thinkingLevel: ThinkingLevel.HIGH,
      escalationReason: reasons.join('+'),
    };
  }

  return {
    model: GEMINI_4_HYDROGEN,
    tier: 'CLOUD_PRIMARY',
    activeModelTier: 'HYDROGEN (MEDIUM)',
    thinkingLevel: ThinkingLevel.MEDIUM,
  };
}

/**
 * Enforces strict Gemini 4 API hygiene:
 * never pass temperature, topP, topK, thinkingBudget, or MINIMAL thinkingLevel.
 */
export function buildNarrativeGenerateConfig(params: {
  model: string;
  systemInstruction: string;
  responseSchema: Schema;
  abortSignal: AbortSignal;
  thinkingLevel?: ThinkingLevel.MEDIUM | ThinkingLevel.HIGH;
}) {
  const { model, systemInstruction, responseSchema, abortSignal, thinkingLevel } = params;
  const config: Record<string, unknown> = {
    systemInstruction,
    responseMimeType: 'application/json',
    responseSchema,
    abortSignal,
  };

  if (isGemini4Model(model)) {
    config.thinkingConfig = {
      thinkingLevel: thinkingLevel ?? ThinkingLevel.MEDIUM,
    };
  }

  if (isGemini4Model(model)) {
    const tc = config.thinkingConfig as Record<string, unknown> | undefined;
    if (
      'temperature' in config ||
      'topP' in config ||
      'topK' in config ||
      (tc && ('thinkingBudget' in tc || tc.thinkingLevel === ThinkingLevel.MINIMAL))
    ) {
      throw new Error(`Gemini 4 parameter compliance violation for ${model}`);
    }
  }

  return config;
}

function isRetryableCloudError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return true;
  const e = err as { status?: number; code?: number; message?: string };
  const status = e.status ?? e.code;
  if (status === 429 || status === 503 || status === 500 || status === 504) {
    return true;
  }
  const msg = String(e.message ?? err).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('503') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('aborted') ||
    msg.includes('overloaded') ||
    msg.includes('resource_exhausted') ||
    msg.includes('unavailable') ||
    msg.includes('not found') ||
    msg.includes('model')
  );
}

function buildEffectiveSystemPrompt(
  campaignSeed?: CampaignSeed,
  decision?: DecisionGateResult
): string {
  const extras: string[] = [];

  if (campaignSeed) {
    extras.push(
      `HIDDEN CAMPAIGN SEED (DO NOT REVEAL ALL AT ONCE — WEAVE GRADUALLY ACROSS ACTS 1-3):\n- Overseer Motive: ${campaignSeed.overseer_motive}\n- Sector 04 Twist: ${campaignSeed.sector_twist}\n- Bunker Zero Secret: ${campaignSeed.bunker_secret}`
    );
  }

  if (decision && decision.status === 'evaluated') {
    extras.push(
      `PRE-GATE SIGNAL (gemini-decision-1):\n- action_route: ${decision.action_route} (confidence ${decision.action_route_confidence.toFixed(2)})\n- suspicion_risk: ${decision.suspicion_risk} (score ${decision.suspicion_score.toFixed(2)})`
    );
  }

  if (extras.length === 0) return SYSTEM_PROMPT;
  return `${SYSTEM_PROMPT}\n\n${extras.join('\n\n')}`;
}

async function callGeminiWithContents(
  ai: GoogleGenAI,
  model: string,
  contents: Parameters<GoogleGenAI['models']['generateContent']>[0]['contents'],
  priorState: TurnRequest['state'],
  systemInstruction: string,
  thinkingLevel?: ThinkingLevel.MEDIUM | ThinkingLevel.HIGH
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MODEL_TIMEOUT_MS);

  try {
    const config = buildNarrativeGenerateConfig({
      model,
      systemInstruction,
      responseSchema: TURN_RESPONSE_SCHEMA,
      abortSignal: controller.signal,
      thinkingLevel,
    });

    const generatePromise = ai.models.generateContent({
      model,
      contents,
      config,
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
      controller.signal.addEventListener(
        'abort',
        () => reject(new Error(`Gemini timeout after ${MODEL_TIMEOUT_MS}ms`)),
        { once: true }
      );
    });

    const response = await Promise.race([generatePromise, timeoutPromise]);
    const text = response.text;
    if (!text) {
      throw new Error(`Empty response from ${model}`);
    }
    const parsed = extractJsonObject(text);
    return normalizeTurnResponse(
      parsed,
      priorState.stats,
      priorState.act,
      priorState.location
    );
  } finally {
    clearTimeout(timer);
  }
}

function looksLikeOutOfScopeAnswer(response: TurnResponse): boolean {
  const joined = response.radio_beats.map((b) => b.text).join(' ');
  return (
    response.action_status === 'VALID' ||
    /```|\bdef\s+\w+\s*\(|\bimport\s+\w+|\bfunction\s+\w+\s*\(|console\.log|print\(/i.test(
      joined
    )
  );
}

export function enforceDecisionGatePolicy(
  response: TurnResponse,
  priorState: CompactGameState,
  decision: DecisionGateResult
): TurnResponse {
  if (decision.action_route !== 'out_of_scope') {
    return response;
  }

  const needsDeflection = looksLikeOutOfScopeAnswer(response);
  return {
    ...response,
    action_status: 'OUT_OF_SCOPE',
    act: priorState.act,
    location: priorState.location,
    state_deltas: { ...ZERO_DELTAS },
    new_items: [],
    memory_facts: [],
    scene_mood: priorState.scene_mood,
    game_over: false,
    ending_type: 'NONE',
    radio_beats: needsDeflection
      ? [
          {
            speaker: 'Overseer',
            tone: 'guarded',
            text: "Don't play games with me on this line. Keep your head in Sector 04 and tell me what's around you.",
          },
        ]
      : response.radio_beats,
  };
}

async function runWithCloudFallback(params: {
  apiKey: string;
  contents: Parameters<GoogleGenAI['models']['generateContent']>[0]['contents'];
  priorState: TurnRequest['state'];
  decision: DecisionGateResult;
  campaignSeed?: CampaignSeed;
}): Promise<TurnEnvelope> {
  const { apiKey, contents, priorState, decision, campaignSeed } = params;
  const ai = new GoogleGenAI({ apiKey });
  const plan = selectNarrativeRoutePlan(priorState, decision);
  const systemInstruction = buildEffectiveSystemPrompt(campaignSeed, decision);

  const primaryStarted = Date.now();
  try {
    const rawResult = await callGeminiWithContents(
      ai,
      plan.model,
      contents,
      priorState,
      systemInstruction,
      plan.thinkingLevel
    );
    const result = enforceDecisionGatePolicy(rawResult, priorState, decision);
    return {
      result,
      tier: plan.tier,
      model: plan.model,
      active_model_tier: plan.activeModelTier,
      escalation_reason: plan.escalationReason,
      decision,
      latency_ms: Date.now() - primaryStarted,
    };
  } catch (primaryErr) {
    if (!isRetryableCloudError(primaryErr)) {
      throw primaryErr;
    }

    const failureReasons: string[] = [
      `${plan.model}: ${primaryErr instanceof Error ? primaryErr.message : 'Primary model error'}`,
    ];

    for (const fallbackModel of NARRATIVE_CLOUD_FALLBACK_CHAIN) {
      const fbStarted = Date.now();
      try {
        const rawResult = await callGeminiWithContents(
          ai,
          fallbackModel,
          contents,
          priorState,
          systemInstruction
        );
        const result = enforceDecisionGatePolicy(rawResult, priorState, decision);
        return {
          result,
          tier: 'CLOUD_FALLBACK',
          model: fallbackModel,
          active_model_tier:
            fallbackModel === NARRATIVE_CLOUD_FALLBACK_CHAIN[0]
              ? 'FLASH'
              : 'FLASH_LITE',
          escalation_reason: plan.escalationReason,
          decision,
          latency_ms: Date.now() - fbStarted,
          fallback_reason: failureReasons.join(' | '),
        };
      } catch (fbErr) {
        if (!isRetryableCloudError(fbErr)) {
          throw fbErr;
        }
        failureReasons.push(
          `${fallbackModel}: ${fbErr instanceof Error ? fbErr.message : 'Fallback model error'}`
        );
      }
    }

    throw new Error(failureReasons.join(' | '));
  }
}

export async function generateCampaignSeed(
  apiKey: string | undefined,
  sessionId: string
): Promise<CampaignSeed> {
  const cleanKey = apiKey?.trim();
  if (!cleanKey) {
    return normalizeCampaignSeed(null, GEMINI_4_CARBON, 'fallback');
  }

  const ai = new GoogleGenAI({ apiKey: cleanKey });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEED_TIMEOUT_MS);

  try {
    const config = buildNarrativeGenerateConfig({
      model: GEMINI_4_CARBON,
      systemInstruction:
        'You generate concise, grounded narrative campaign seeds for DEAD CHANNEL, a 1980s forestry radio survival RPG set in ash-choked Sector 04. Return strict JSON only.',
      responseSchema: CAMPAIGN_SEED_SCHEMA,
      abortSignal: controller.signal,
      thinkingLevel: ThinkingLevel.MEDIUM,
    });

    const seedPromise = ai.models.generateContent({
      model: GEMINI_4_CARBON,
      contents: `Generate one unique hidden campaign seed for run ${sessionId} in Sector 04. Keep each field 1-2 taut sentences suitable for slow-burn radio discovery across Acts 1-3.`,
      config,
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
      controller.signal.addEventListener(
        'abort',
        () => reject(new Error(`Campaign seed timeout after ${SEED_TIMEOUT_MS}ms`)),
        { once: true }
      );
    });

    const response = await Promise.race([seedPromise, timeoutPromise]);
    if (!response.text) {
      return normalizeCampaignSeed(null, GEMINI_4_CARBON, 'fallback');
    }
    const parsed = extractJsonObject(response.text);
    return normalizeCampaignSeed(parsed, GEMINI_4_CARBON, 'gemini-4-carbon');
  } catch {
    return normalizeCampaignSeed(null, GEMINI_4_CARBON, 'fallback');
  } finally {
    clearTimeout(timer);
  }
}

export async function generateCloudTurn(
  apiKey: string,
  req: TurnRequest,
  campaignSeed?: CampaignSeed
): Promise<TurnEnvelope> {
  const cleanReq: TurnRequest = {
    ...req,
    state: sanitizeCompactState(req.state),
    ...(req.campaign_seed ? { campaign_seed: sanitizeCampaignSeed(req.campaign_seed) } : {}),
  };

  const decision = await evaluateActionGate({
    apiKey,
    state: cleanReq.state,
    lastSummary: cleanReq.last_summary,
    playerAction: cleanReq.player_action,
  });

  return runWithCloudFallback({
    apiKey,
    contents: buildUserTurnPrompt(cleanReq),
    priorState: cleanReq.state,
    decision,
    campaignSeed: campaignSeed ?? cleanReq.campaign_seed,
  });
}

export async function generateCloudAudioTurn(
  apiKey: string,
  req: AudioTurnRequest,
  campaignSeed?: CampaignSeed
): Promise<TurnEnvelope> {
  const cleanState = sanitizeCompactState(req.state);
  const cleanSeed =
    campaignSeed ??
    (req.campaign_seed ? sanitizeCampaignSeed(req.campaign_seed) : undefined);

  const decision = await evaluateActionGate({
    apiKey,
    state: cleanState,
    lastSummary: req.last_summary,
    playerTranscript: req.player_transcript?.trim() || undefined,
    audio: req.audio,
  });

  const contents = [
    {
      role: 'user' as const,
      parts: [
        {
          inlineData: {
            data: req.audio.data,
            mimeType: req.audio.mimeType,
          },
        },
        {
          text: buildUserAudioTurnPrompt(cleanState, req.last_summary),
        },
      ],
    },
  ];

  return runWithCloudFallback({
    apiKey,
    contents,
    priorState: cleanState,
    decision,
    campaignSeed: cleanSeed,
  });
}
