import type {
  ActionStatus,
  AudioTurnRequest,
  CampaignAct,
  CampaignSeed,
  CampaignSeedRequest,
  ChoiceOption,
  ChoiceRisk,
  CompactGameState,
  EndingType,
  RadioBeat,
  SceneMood,
  SurvivalStats,
  TtsRequest,
  TurnRequest,
  TurnResponse,
} from './types.ts';

export const STAT_KEYS: (keyof SurvivalStats)[] = [
  'scrap',
  'rations',
  'battery',
  'trust',
  'threat',
];

export const ZERO_DELTAS: SurvivalStats = {
  scrap: 0,
  rations: 0,
  battery: 0,
  trust: 0,
  threat: 0,
};

export function clampStat(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function clampStats(stats: SurvivalStats): SurvivalStats {
  return {
    scrap: clampStat(stats.scrap),
    rations: clampStat(stats.rations),
    battery: clampStat(stats.battery),
    trust: clampStat(stats.trust),
    threat: clampStat(stats.threat),
  };
}

export function normalizeAct(value: unknown, fallbackTurn = 0): CampaignAct {
  if (value === 1 || value === 2 || value === 3) return value;
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value >= 3) return 3;
    if (value === 2) return 2;
    return 1;
  }
  if (fallbackTurn >= 14) return 3;
  if (fallbackTurn >= 6) return 2;
  return 1;
}

function isValidStateAndSummary(req: Record<string, unknown>): boolean {
  if (!req.state || typeof req.state !== 'object') return false;
  const state = req.state as Record<string, unknown>;
  if (typeof state.turn !== 'number' || !Number.isFinite(state.turn) || state.turn < 0) {
    return false;
  }
  if (state.act !== 1 && state.act !== 2 && state.act !== 3) {
    return false;
  }
  if (typeof state.location !== 'string' || state.location.trim().length === 0) {
    return false;
  }

  if (!state.stats || typeof state.stats !== 'object') return false;
  const stats = state.stats as Record<string, unknown>;
  for (const key of STAT_KEYS) {
    if (typeof stats[key] !== 'number' || !Number.isFinite(stats[key])) {
      return false;
    }
  }

  if (!Array.isArray(state.inventory) || !state.inventory.every((x) => typeof x === 'string')) {
    return false;
  }
  if (
    !Array.isArray(state.memory_facts) ||
    !state.memory_facts.every((x) => typeof x === 'string')
  ) {
    return false;
  }
  if (typeof state.scene_mood !== 'string') return false;
  if (typeof req.last_summary !== 'string') return false;
  if (req.campaign_seed !== undefined && !isValidCampaignSeed(req.campaign_seed)) {
    return false;
  }
  return true;
}

export function isValidCampaignSeed(seed: unknown): seed is CampaignSeed {
  if (!seed || typeof seed !== 'object') return false;
  const s = seed as Record<string, unknown>;
  if (
    typeof s.overseer_motive !== 'string' ||
    s.overseer_motive.trim().length === 0 ||
    s.overseer_motive.length > 500
  ) {
    return false;
  }
  if (
    typeof s.sector_twist !== 'string' ||
    s.sector_twist.trim().length === 0 ||
    s.sector_twist.length > 500
  ) {
    return false;
  }
  if (
    typeof s.bunker_secret !== 'string' ||
    s.bunker_secret.trim().length === 0 ||
    s.bunker_secret.length > 500
  ) {
    return false;
  }
  if (typeof s.model !== 'string' || s.model.trim().length === 0 || s.model.length > 100) {
    return false;
  }
  if (s.source !== 'gemini-4-carbon' && s.source !== 'fallback') {
    return false;
  }
  if (typeof s.seeded_at !== 'string' || s.seeded_at.trim().length === 0 || s.seeded_at.length > 100) {
    return false;
  }
  return true;
}

export function sanitizeCampaignSeed(seed: CampaignSeed): CampaignSeed {
  return {
    overseer_motive: seed.overseer_motive.trim().slice(0, 260),
    sector_twist: seed.sector_twist.trim().slice(0, 260),
    bunker_secret: seed.bunker_secret.trim().slice(0, 260),
    model: seed.model.trim().slice(0, 64),
    source: seed.source === 'gemini-4-carbon' ? 'gemini-4-carbon' : 'fallback',
    seeded_at: seed.seeded_at.trim().slice(0, 64),
  };
}

export function isValidTurnRequest(body: unknown): body is TurnRequest {
  if (!body || typeof body !== 'object') return false;
  const req = body as Record<string, unknown>;
  if (!isValidStateAndSummary(req)) return false;

  if (!req.player_action || typeof req.player_action !== 'object') return false;
  const action = req.player_action as Record<string, unknown>;
  if (action.type !== 'choice' && action.type !== 'custom') return false;
  if (typeof action.text !== 'string' || action.text.trim().length === 0) return false;
  if (action.text.length > 500) return false;

  return true;
}

export function isValidAudioTurnRequest(body: unknown): body is AudioTurnRequest {
  if (!body || typeof body !== 'object') return false;
  const req = body as Record<string, unknown>;
  if (!isValidStateAndSummary(req)) return false;

  if (!req.audio || typeof req.audio !== 'object') return false;
  const audio = req.audio as Record<string, unknown>;
  if (typeof audio.data !== 'string' || audio.data.trim().length === 0) return false;
  if (audio.data.length > 3_500_000) return false;
  if (typeof audio.mimeType !== 'string' || !audio.mimeType.startsWith('audio/')) {
    return false;
  }
  if (
    req.player_transcript !== undefined &&
    (typeof req.player_transcript !== 'string' || req.player_transcript.length > 500)
  ) {
    return false;
  }

  return true;
}

export function stripVocalTags(text: string): string {
  return text
    .replace(/<(?:sigh|short pause|gasp|pause|breath|chuckle|groan)>/gi, ' ')
    .replace(/\s+([,.;!?—])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function isValidTtsRequest(body: unknown): body is TtsRequest {
  if (!body || typeof body !== 'object') return false;
  const req = body as Record<string, unknown>;
  if (typeof req.text !== 'string' || req.text.trim().length === 0 || req.text.length > 800) {
    return false;
  }
  if (req.speaker !== 'Overseer' && req.speaker !== 'System') return false;
  if (req.tone !== undefined && typeof req.tone !== 'string') return false;
  if (req.vocal_context !== undefined) {
    if (!req.vocal_context || typeof req.vocal_context !== 'object') return false;
    const vc = req.vocal_context as Record<string, unknown>;
    if (vc.mood !== undefined && typeof vc.mood !== 'string') return false;
    for (const k of ['threat', 'trust', 'battery'] as const) {
      if (vc[k] !== undefined && (typeof vc[k] !== 'number' || !Number.isFinite(vc[k]))) {
        return false;
      }
    }
  }
  return true;
}

const VALID_STATUSES: ActionStatus[] = ['VALID', 'IMPOSSIBLE', 'OUT_OF_SCOPE'];
const VALID_MOODS: SceneMood[] = ['calm', 'tense', 'danger', 'ending'];
const VALID_RISKS: ChoiceRisk[] = ['low', 'med', 'high'];
const VALID_ENDINGS: EndingType[] = ['NONE', 'RESCUE', 'LOST_SIGNAL'];

const DEFAULT_FALLBACK_CHOICES: ChoiceOption[] = [
  { id: 'c1', label: 'Ask her what she can see from there', risk: 'low' },
  { id: 'c2', label: 'Check the nearby lockers for supplies', risk: 'med' },
  { id: 'c3', label: 'Push further up the dark ridge trail', risk: 'high' },
];

export function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch?.[1]) {
      return JSON.parse(fenceMatch[1].trim());
    }
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Response does not contain valid JSON');
  }
}

export function normalizeTurnResponse(
  raw: unknown,
  currentStats: SurvivalStats,
  fallbackAct: CampaignAct = 1,
  fallbackLocation = 'Sector 04 — Lookout Ridge'
): TurnResponse {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Turn response must be a JSON object');
  }
  const obj = raw as Record<string, unknown>;

  const actionStatus: ActionStatus = VALID_STATUSES.includes(obj.action_status as ActionStatus)
    ? (obj.action_status as ActionStatus)
    : 'VALID';

  const act: CampaignAct =
    actionStatus === 'VALID'
      ? normalizeAct(obj.act ?? fallbackAct)
      : fallbackAct;

  const location =
    actionStatus === 'VALID' &&
    typeof obj.location === 'string' &&
    obj.location.trim().length > 0
      ? obj.location.trim().slice(0, 80)
      : fallbackLocation;

  const rawBeats = Array.isArray(obj.radio_beats) ? obj.radio_beats : [];
  const radioBeats: RadioBeat[] = rawBeats
    .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
    .map((b) => ({
      speaker: b.speaker === 'System' ? ('System' as const) : ('Overseer' as const),
      tone: typeof b.tone === 'string' && b.tone.trim() ? b.tone.trim().slice(0, 40) : 'static',
      text: typeof b.text === 'string' ? b.text.trim() : '',
    }))
    .filter((b) => b.text.length > 0)
    .slice(0, 6);

  if (radioBeats.length === 0) {
    throw new Error('Turn response missing valid radio_beats');
  }

  let stateDeltas: SurvivalStats = { ...ZERO_DELTAS };
  if (actionStatus === 'VALID' && obj.state_deltas && typeof obj.state_deltas === 'object') {
    const rawDeltas = obj.state_deltas as Record<string, unknown>;
    const clampedNext: SurvivalStats = { ...currentStats };
    for (const key of STAT_KEYS) {
      const n =
        typeof rawDeltas[key] === 'number' && Number.isFinite(rawDeltas[key])
          ? Math.round(rawDeltas[key] as number)
          : 0;
      const boundedDelta = Math.max(-50, Math.min(50, n));
      clampedNext[key] = clampStat(currentStats[key] + boundedDelta);
      stateDeltas[key] = clampedNext[key] - currentStats[key];
    }
  }

  const newItems =
    actionStatus === 'VALID' && Array.isArray(obj.new_items)
      ? obj.new_items
          .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          .map((x) => x.trim().slice(0, 60))
          .slice(0, 4)
      : [];

  const memoryFacts = Array.isArray(obj.memory_facts)
    ? obj.memory_facts
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .map((x) => x.trim().slice(0, 120))
        .slice(0, 4)
    : [];

  const sceneMood: SceneMood = VALID_MOODS.includes(obj.scene_mood as SceneMood)
    ? (obj.scene_mood as SceneMood)
    : 'tense';

  const rawChoices = Array.isArray(obj.choices) ? obj.choices : [];
  const parsedChoices: ChoiceOption[] = rawChoices
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
    .map((c, idx) => ({
      id:
        typeof c.id === 'string' && c.id.trim()
          ? c.id.trim().slice(0, 24)
          : `c${idx + 1}`,
      label:
        typeof c.label === 'string' && c.label.trim()
          ? c.label.trim().slice(0, 100)
          : DEFAULT_FALLBACK_CHOICES[idx]?.label ?? 'Hold position and listen',
      risk: VALID_RISKS.includes(c.risk as ChoiceRisk)
        ? (c.risk as ChoiceRisk)
        : 'med',
    }))
    .slice(0, 3);

  while (parsedChoices.length < 3) {
    const fallback = DEFAULT_FALLBACK_CHOICES[parsedChoices.length];
    parsedChoices.push({ ...fallback });
  }

  const gameOver = Boolean(obj.game_over);
  let endingType: EndingType = VALID_ENDINGS.includes(obj.ending_type as EndingType)
    ? (obj.ending_type as EndingType)
    : 'NONE';

  if (!gameOver) {
    endingType = 'NONE';
  } else if (endingType === 'NONE') {
    endingType = currentStats.battery + stateDeltas.battery <= 0 ? 'LOST_SIGNAL' : 'RESCUE';
  }

  return {
    action_status: actionStatus,
    act,
    location,
    radio_beats: radioBeats,
    state_deltas: stateDeltas,
    new_items: newItems,
    memory_facts: memoryFacts,
    scene_mood: gameOver ? 'ending' : sceneMood,
    choices: parsedChoices,
    game_over: gameOver,
    ending_type: endingType,
  };
}

export function buildLastSummary(beats: { speaker: string; text: string }[]): string {
  const combined = beats
    .map((b) => `${b.speaker}: ${b.text}`)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const sentences = combined.match(/[^.!?]+[.!?]+/g);
  if (!sentences || sentences.length === 0) {
    return combined.slice(0, 280);
  }
  return sentences.slice(-2).join(' ').trim().slice(0, 360);
}

export function applyTurnResponseToStats(
  currentStats: SurvivalStats,
  response: TurnResponse
): SurvivalStats {
  if (response.action_status !== 'VALID') {
    return clampStats(currentStats);
  }
  return clampStats({
    scrap: currentStats.scrap + response.state_deltas.scrap,
    rations: currentStats.rations + response.state_deltas.rations,
    battery: currentStats.battery + response.state_deltas.battery,
    trust: currentStats.trust + response.state_deltas.trust,
    threat: currentStats.threat + response.state_deltas.threat,
  });
}

export function sanitizeCompactState(state: CompactGameState): CompactGameState {
  const turn = Math.max(0, Math.floor(state.turn));
  return {
    turn,
    act: normalizeAct(state.act, turn),
    location: state.location.trim().slice(0, 80) || 'Sector 04 — Lookout Ridge',
    stats: clampStats(state.stats),
    inventory: state.inventory.slice(0, 20),
    memory_facts: state.memory_facts.slice(-8),
    scene_mood: VALID_MOODS.includes(state.scene_mood) ? state.scene_mood : 'tense',
  };
}

export function isValidCampaignSeedRequest(body: unknown): body is CampaignSeedRequest {
  if (!body || typeof body !== 'object') return false;
  const req = body as Record<string, unknown>;
  return (
    typeof req.sessionId === 'string' &&
    req.sessionId.trim().length > 0 &&
    req.sessionId.trim().length <= 64
  );
}

export function normalizeCampaignSeed(
  raw: unknown,
  model: string,
  source: 'gemini-4-carbon' | 'fallback'
): CampaignSeed {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const str = (v: unknown, fallback: string, maxLen: number) =>
    typeof v === 'string' && v.trim().length > 0 ? v.trim().slice(0, maxLen) : fallback;

  return {
    overseer_motive: str(
      obj.overseer_motive,
      'Overseer missed the last evac bird intentionally to erase relay logs tying Sector 04 to an unauthorized atmospheric burn.',
      260
    ),
    sector_twist: str(
      obj.sector_twist,
      'The Stalkers are drawn straight to the radio signal coming from Bunker Zero’s basement transmitter.',
      260
    ),
    bunker_secret: str(
      obj.bunker_secret,
      'Sub-Level Two holds an unlogged manual override key that disables the valley ash-scrubbers permanently.',
      260
    ),
    model,
    source,
    seeded_at: new Date().toISOString(),
  };
}
