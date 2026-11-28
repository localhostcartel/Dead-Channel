export type ActionStatus = 'VALID' | 'IMPOSSIBLE' | 'OUT_OF_SCOPE';
export type Speaker = 'Overseer' | 'System';
export type SceneMood = 'calm' | 'tense' | 'danger' | 'ending';
export type ChoiceRisk = 'low' | 'med' | 'high';
export type EndingType = 'NONE' | 'RESCUE' | 'LOST_SIGNAL';
export type CampaignAct = 1 | 2 | 3;

export type EngineTier =
  | 'CLOUD_PRIMARY'
  | 'CLOUD_ESCALATION'
  | 'CLOUD_FALLBACK'
  | 'LOCAL_WEBGPU'
  | 'OFFLINE_RADIO';

export type DecisionActionRoute =
  | 'valid'
  | 'impossible'
  | 'out_of_scope'
  | 'other';

export type DecisionSuspicionRisk =
  | 'low'
  | 'guarded'
  | 'elevated'
  | 'critical';

export interface DecisionGateResult {
  status: 'evaluated' | 'bypassed';
  action_route: DecisionActionRoute;
  action_route_probabilities: Partial<Record<DecisionActionRoute, number>>;
  action_route_confidence: number;
  suspicion_risk: DecisionSuspicionRisk;
  suspicion_score: number;
  suspicion_probabilities: Record<string, number>;
  suspicion_confidence: number;
  confidence: number;
  latency_ms: number;
  model: string;
  bypass_reason?: string;
}

export interface CampaignSeed {
  overseer_motive: string;
  sector_twist: string;
  bunker_secret: string;
  model: string;
  source: 'gemini-4-carbon' | 'fallback';
  seeded_at: string;
}

export interface CampaignSeedRequest {
  sessionId: string;
}

export interface CampaignSeedResponse {
  ok: boolean;
  sessionId: string;
  seed: CampaignSeed;
}

export interface SurvivalStats {
  scrap: number;
  rations: number;
  battery: number;
  trust: number;
  threat: number;
}

export interface RadioBeat {
  speaker: Speaker;
  tone: string;
  text: string;
}

export interface ChoiceOption {
  id: string;
  label: string;
  risk: ChoiceRisk;
}

export interface TurnResponse {
  action_status: ActionStatus;
  act: CampaignAct;
  location: string;
  radio_beats: RadioBeat[];
  state_deltas: SurvivalStats;
  new_items: string[];
  memory_facts: string[];
  scene_mood: SceneMood;
  choices: ChoiceOption[];
  game_over: boolean;
  ending_type: EndingType;
}

export interface TurnEnvelope {
  result: TurnResponse;
  tier: EngineTier;
  model?: string;
  active_model_tier?: string;
  escalation_reason?: string;
  decision?: DecisionGateResult;
  latency_ms?: number;
  fallback_reason?: string;
}

export interface CompactGameState {
  turn: number;
  act: CampaignAct;
  location: string;
  stats: SurvivalStats;
  inventory: string[];
  memory_facts: string[];
  scene_mood: SceneMood;
}

export interface PlayerAction {
  type: 'choice' | 'custom';
  id?: string;
  text: string;
}

export interface TurnRequest {
  sessionId?: string;
  state: CompactGameState;
  last_summary: string;
  player_action: PlayerAction;
  campaign_seed?: CampaignSeed;
}

export interface AudioTurnRequest {
  sessionId?: string;
  state: CompactGameState;
  last_summary: string;
  player_transcript?: string;
  audio: {
    data: string;
    mimeType: string;
  };
  campaign_seed?: CampaignSeed;
}

export interface TtsVocalContext {
  mood?: SceneMood | string;
  threat?: number;
  trust?: number;
  battery?: number;
}

export interface TtsRequest {
  text: string;
  speaker: Speaker;
  tone?: string;
  vocal_context?: TtsVocalContext;
}

export interface TtsSuccessResponse {
  audioBase64: string;
  mimeType: string;
  voice: string;
  model: string;
}

export interface TtsFallbackResponse {
  fallback: 'WEB_SPEECH';
  error: string;
}

export interface TranscriptEntry {
  id: string;
  turn: number;
  act: CampaignAct;
  location: string;
  playerAction: string;
  beats: RadioBeat[];
  actionStatus: ActionStatus;
  tier: EngineTier;
  deltas: SurvivalStats;
  timestamp: string;
}

export interface CraftableDefinition {
  id: 'Crowbar' | 'Signal Booster' | 'Flare Gun';
  name: string;
  description: string;
  scrapCost: number;
  batteryCost: number;
  effectSummary: string;
}

export interface GameSession {
  sessionId: string;
  createdAt: string;
  updatedAt: string;
  turn: number;
  act: CampaignAct;
  location: string;
  stats: SurvivalStats;
  inventory: string[];
  memory_facts: string[];
  scene_mood: SceneMood;
  choices: ChoiceOption[];
  transcript: TranscriptEntry[];
  last_summary: string;
  game_over: boolean;
  ending_type: EndingType;
  last_tier: EngineTier;
  last_raw_json: TurnResponse | null;
}

export interface SessionDecisionEntry {
  timestamp: string;
  turn: number;
  act: CampaignAct;
  location: string;
  player_action: string;
  mara_reply?: string;
  action_status: ActionStatus;
  stats: SurvivalStats;
  state_deltas: SurvivalStats;
  inventory: string[];
  memory_facts: string[];
  scene_mood: SceneMood;
  tier: EngineTier;
  model?: string;
  active_model_tier?: string;
  escalation_reason?: string;
  decision_route?: DecisionActionRoute | 'bypassed';
  decision_confidence?: number;
  suspicion_risk?: DecisionSuspicionRisk;
  decision_latency_ms?: number;
  fallback_reason?: string;
  ending_type: EndingType;
}

export interface SessionLogRecord {
  sessionId: string;
  createdAt: string;
  updatedAt: string;
  currentTurn: number;
  act: CampaignAct;
  location: string;
  stats: SurvivalStats;
  inventory: string[];
  memory_facts: string[];
  lastTier: EngineTier;
  lastModel?: string;
  lastActiveModelTier?: string;
  campaign_seed?: CampaignSeed;
  game_over: boolean;
  ending_type: EndingType;
  decisions: SessionDecisionEntry[];
}
