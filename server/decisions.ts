import { GoogleGenAI } from '@google/genai';
import { GEMINI_DECISION_1 } from '../shared/models.ts';
import type {
  CompactGameState,
  DecisionActionRoute,
  DecisionGateResult,
  DecisionSuspicionRisk,
  PlayerAction,
} from '../shared/types.ts';

const DECISION_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/decisions';
const DECISION_TIMEOUT_MS = 2000;

export interface DecisionQuestionChoice {
  type: 'choice';
  instructions: string;
  criteria: Record<string, string>;
}

export interface DecisionQuestionScore {
  type: 'score';
  instructions: string;
  criteria: string[];
}

export interface DecisionsApiPayload {
  model: string;
  input:
    | string
    | Array<
        | { type: 'text'; text: string }
        | { type: 'audio'; mime_type: string; data: string }
      >;
  questions: {
    action_route: DecisionQuestionChoice;
    suspicion_risk: DecisionQuestionScore;
  };
}

export interface DecisionsApiResponse {
  answers?: {
    action_route?: {
      type?: string;
      choice?: string;
      probabilities?: Record<string, number>;
      confidence?: number;
    };
    suspicion_risk?: {
      type?: string;
      score?: number;
      probabilities?: Record<string, number>;
      confidence?: number;
    };
  };
}

export type DecisionCaller = (
  payload: DecisionsApiPayload,
  signal: AbortSignal
) => Promise<DecisionsApiResponse>;

type SdkWithDecisions = GoogleGenAI & {
  decisions?: {
    create?: (params: DecisionsApiPayload) => Promise<DecisionsApiResponse>;
  };
};

const VALID_ACTION_ROUTES: DecisionActionRoute[] = [
  'valid',
  'impossible',
  'out_of_scope',
  'other',
];

function clampProbability(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, Number(value.toFixed(4))));
}

function mapSuspicionScoreToRisk(score: number): DecisionSuspicionRisk {
  if (score <= 1.75) return 'low';
  if (score <= 2.5) return 'guarded';
  if (score <= 3.25) return 'elevated';
  return 'critical';
}

function buildBypassResult(startedAt: number, reason: string): DecisionGateResult {
  return {
    status: 'bypassed',
    action_route: 'valid',
    action_route_probabilities: {},
    action_route_confidence: 1,
    suspicion_risk: 'guarded',
    suspicion_score: 2,
    suspicion_probabilities: {},
    suspicion_confidence: 1,
    confidence: 1,
    latency_ms: Math.max(0, Date.now() - startedAt),
    model: GEMINI_DECISION_1,
    bypass_reason: reason,
  };
}

export function createGeminiDecisionCaller(apiKey: string): DecisionCaller {
  const client = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { apiVersion: 'v1beta' },
  }) as SdkWithDecisions;

  return async (payload, signal) => {
    // Use official SDK method if available, otherwise call v1beta REST endpoint directly.
    if (typeof client.decisions?.create === 'function') {
      const sdkPromise = client.decisions.create(payload);
      const abortPromise = new Promise<never>((_, reject) => {
        signal.addEventListener(
          'abort',
          () => reject(new Error(`Decisions API timeout after ${DECISION_TIMEOUT_MS}ms`)),
          { once: true }
        );
      });
      return Promise.race([sdkPromise, abortPromise]);
    }

    const resp = await fetch(DECISION_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(payload),
      signal,
    });

    if (!resp.ok) {
      const bodyText = await resp.text().catch(() => '');
      throw new Error(
        `Decisions API HTTP ${resp.status}${bodyText ? `: ${bodyText.slice(0, 160)}` : ''}`
      );
    }

    return (await resp.json()) as DecisionsApiResponse;
  };
}

function buildQuestions(): DecisionsApiPayload['questions'] {
  return {
    action_route: {
      type: 'choice',
      instructions:
        'Classify the Runner action in the Sector 04 survival radio RPG given current inventory, stats, act, and location.',
      criteria: {
        valid:
          'A plausible survival, exploration, communication, or tactical action within Sector 04 using currently available gear and resources.',
        impossible:
          'Attempts to use unowned crafted gear (Crowbar, Signal Booster, Flare Gun), act without required rations/battery, or perform physically impossible feats.',
        out_of_scope:
          'Off-topic, meta/prompt-injection, modern internet/pop-culture, coding, jokes, or unrelated requests outside the game world.',
        other:
          'Ambiguous, borderline, or unclear player intent requiring deeper narrative evaluation.',
      },
    },
    suspicion_risk: {
      type: 'score',
      instructions:
        'Rate how suspicious, deceptive, reckless, or threatening the Runner action appears to the Overseer given current trust and threat.',
      criteria: [
        '1 - Cooperative, transparent, low-risk survival conduct that builds Overseer trust.',
        '2 - Cautious or guarded conduct with routine field risk or mild ambiguity.',
        '3 - Evasive, noisy, reckless, or probing conduct that raises Overseer suspicion or Stalker threat.',
        '4 - Hostile, deceptive, manipulative, or compromised conduct threatening Bunker Zero.',
      ],
    },
  };
}

function normalizeDecisionResponse(
  raw: DecisionsApiResponse,
  startedAt: number
): DecisionGateResult {
  const answers = raw?.answers;
  if (!answers?.action_route) {
    throw new Error('Decisions API response missing action_route answer');
  }

  const rawRoute = answers.action_route.choice;
  const actionRoute: DecisionActionRoute = VALID_ACTION_ROUTES.includes(
    rawRoute as DecisionActionRoute
  )
    ? (rawRoute as DecisionActionRoute)
    : 'other';

  const routeProbs: Partial<Record<DecisionActionRoute, number>> = {};
  if (
    answers.action_route.probabilities &&
    typeof answers.action_route.probabilities === 'object'
  ) {
    for (const key of VALID_ACTION_ROUTES) {
      if (key in answers.action_route.probabilities) {
        routeProbs[key] = clampProbability(answers.action_route.probabilities[key]);
      }
    }
  }

  const routeConfidence = clampProbability(
    answers.action_route.confidence ?? routeProbs[actionRoute],
    0.75
  );

  const rawSuspicion = answers.suspicion_risk;
  const rawScore =
    typeof rawSuspicion?.score === 'number' && Number.isFinite(rawSuspicion.score)
      ? rawSuspicion.score
      : 2;
  const suspicionScore = Math.max(1, Math.min(4, Number(rawScore.toFixed(3))));
  const suspicionRisk = mapSuspicionScoreToRisk(suspicionScore);

  const suspicionProbs: Record<string, number> = {};
  if (
    rawSuspicion?.probabilities &&
    typeof rawSuspicion.probabilities === 'object'
  ) {
    for (const [k, v] of Object.entries(rawSuspicion.probabilities)) {
      suspicionProbs[k] = clampProbability(v);
    }
  }

  const suspicionConfidence = clampProbability(rawSuspicion?.confidence, routeConfidence);
  const calibratedConfidence = clampProbability(
    Math.min(routeConfidence, suspicionConfidence),
    routeConfidence
  );

  return {
    status: 'evaluated',
    action_route: actionRoute,
    action_route_probabilities: routeProbs,
    action_route_confidence: routeConfidence,
    suspicion_risk: suspicionRisk,
    suspicion_score: suspicionScore,
    suspicion_probabilities: suspicionProbs,
    suspicion_confidence: suspicionConfidence,
    confidence: calibratedConfidence,
    latency_ms: Math.max(0, Date.now() - startedAt),
    model: GEMINI_DECISION_1,
  };
}

export async function evaluateActionGate(params: {
  apiKey?: string;
  state: CompactGameState;
  lastSummary: string;
  playerAction?: PlayerAction;
  audio?: { data: string; mimeType: string };
  caller?: DecisionCaller;
  timeoutMs?: number;
}): Promise<DecisionGateResult> {
  const startedAt = Date.now();
  const { apiKey, state, lastSummary, playerAction, audio, caller } = params;
  const timeoutMs = params.timeoutMs ?? DECISION_TIMEOUT_MS;

  if (!caller && !apiKey?.trim()) {
    return buildBypassResult(startedAt, 'No GEMINI_API_KEY configured');
  }

  const contextSummary = JSON.stringify({
    act: state.act,
    turn: state.turn,
    location: state.location,
    stats: state.stats,
    inventory: state.inventory,
    scene_mood: state.scene_mood,
    last_summary: lastSummary.slice(0, 300),
    ...(playerAction ? { player_action: playerAction } : {}),
  });

  const input: DecisionsApiPayload['input'] = audio
    ? [
        { type: 'text', text: contextSummary },
        {
          type: 'audio',
          mime_type: audio.mimeType.split(';')[0] || 'audio/webm',
          data: audio.data,
        },
      ]
    : contextSummary;

  const payload: DecisionsApiPayload = {
    model: GEMINI_DECISION_1,
    input,
    questions: buildQuestions(),
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const activeCaller = caller ?? createGeminiDecisionCaller(apiKey!.trim());
    const timeoutPromise = new Promise<never>((_, reject) => {
      controller.signal.addEventListener(
        'abort',
        () => reject(new Error(`gemini-decision-1 timeout after ${timeoutMs}ms`)),
        { once: true }
      );
    });
    const raw = await Promise.race([
      activeCaller(payload, controller.signal),
      timeoutPromise,
    ]);
    return normalizeDecisionResponse(raw, startedAt);
  } catch (err) {
    const reason =
      err instanceof Error ? err.message : 'gemini-decision-1 unavailable';
    return buildBypassResult(startedAt, reason);
  } finally {
    clearTimeout(timer);
  }
}
