import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyTurnResponseToStats, stripVocalTags } from '../shared/schema.ts';
import type {
  CampaignSeed,
  CompactGameState,
  SessionDecisionEntry,
  SessionLogRecord,
  TurnEnvelope,
} from '../shared/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_SESSIONS_FILE =
  process.env.NODE_ENV === 'production'
    ? '/tmp/dead-channel-sessions.json'
    : path.resolve(__dirname, 'data', 'sessions.json');

export class SessionStore {
  private sessions = new Map<string, SessionLogRecord>();
  private persistPath: string | null;

  constructor(persistPath: string | null = DEFAULT_SESSIONS_FILE) {
    this.persistPath = persistPath;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!this.persistPath) return;
    try {
      if (!fs.existsSync(this.persistPath)) return;
      const raw = fs.readFileSync(this.persistPath, 'utf-8');
      const parsed = JSON.parse(raw) as SessionLogRecord[];
      if (Array.isArray(parsed)) {
        for (const rec of parsed) {
          if (rec && typeof rec.sessionId === 'string') {
            this.sessions.set(rec.sessionId, rec);
          }
        }
      }
    } catch {
      // Non-fatal: run strictly in-memory if persistence file is unreadable
    }
  }

  private saveToDisk(): void {
    if (!this.persistPath) return;
    try {
      fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
      const list = Array.from(this.sessions.values()).slice(-50);
      fs.writeFileSync(this.persistPath, JSON.stringify(list, null, 2), 'utf-8');
    } catch {
      // Non-fatal in read-only containers (e.g. Cloud Run)
    }
  }

  public setCampaignSeed(sessionId: string, seed: CampaignSeed): SessionLogRecord {
    const existing = this.sessions.get(sessionId);
    const now = new Date().toISOString();

    const record: SessionLogRecord = existing
      ? {
          ...existing,
          updatedAt: now,
          campaign_seed: seed,
        }
      : {
          sessionId,
          createdAt: now,
          updatedAt: now,
          currentTurn: 0,
          act: 1,
          location: 'Sector 04 — Lookout Ridge',
          stats: {
            scrap: 20,
            rations: 65,
            battery: 78,
            trust: 45,
            threat: 22,
          },
          inventory: ['Field Radio', 'Flashlight'],
          memory_facts: ['Made first voice contact with Overseer'],
          lastTier: 'OFFLINE_RADIO',
          campaign_seed: seed,
          game_over: false,
          ending_type: 'NONE',
          decisions: [],
        };

    this.sessions.set(sessionId, record);
    this.saveToDisk();
    return record;
  }

  public getCampaignSeed(sessionId: string): CampaignSeed | undefined {
    return this.sessions.get(sessionId)?.campaign_seed;
  }

  public upsertSessionSnapshot(params: {
    sessionId: string;
    state: CompactGameState;
    lastTier?: SessionLogRecord['lastTier'];
    gameOver?: boolean;
    endingType?: SessionLogRecord['ending_type'];
  }): SessionLogRecord {
    const { sessionId, state, lastTier, gameOver, endingType } = params;
    const now = new Date().toISOString();
    const existing = this.sessions.get(sessionId);

    const record: SessionLogRecord = {
      sessionId,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      currentTurn: state.turn,
      act: state.act,
      location: state.location,
      stats: { ...state.stats },
      inventory: [...state.inventory],
      memory_facts: Array.from(
        new Set([...(existing?.memory_facts ?? []), ...state.memory_facts])
      ).slice(-16),
      lastTier: lastTier ?? existing?.lastTier ?? 'OFFLINE_RADIO',
      lastModel: existing?.lastModel,
      lastActiveModelTier: existing?.lastActiveModelTier,
      campaign_seed: existing?.campaign_seed,
      game_over: gameOver ?? existing?.game_over ?? false,
      ending_type: endingType ?? existing?.ending_type ?? 'NONE',
      decisions: existing?.decisions ?? [],
    };

    this.sessions.set(sessionId, record);
    this.saveToDisk();
    return record;
  }

  public recordDecision(params: {
    sessionId: string;
    priorState: CompactGameState;
    playerAction: string;
    envelope: TurnEnvelope;
  }): SessionLogRecord {
    const { sessionId, priorState, playerAction, envelope } = params;
    const res = envelope.result;
    const now = new Date().toISOString();

    const nextStats = applyTurnResponseToStats(priorState.stats, res);
    const nextTurn =
      res.action_status === 'VALID' ? priorState.turn + 1 : priorState.turn;

    const mergedInventory = Array.from(
      new Set([...priorState.inventory, ...res.new_items])
    );

    const existing = this.sessions.get(sessionId);
    const mergedFacts = Array.from(
      new Set([
        ...(existing?.memory_facts ?? priorState.memory_facts),
        ...res.memory_facts,
      ])
    ).slice(-16);

    const decisionGate = envelope.decision;
    const decisionRoute = decisionGate
      ? decisionGate.status === 'bypassed'
        ? res.action_status === 'OUT_OF_SCOPE'
          ? 'out_of_scope'
          : 'bypassed'
        : decisionGate.action_route
      : res.action_status === 'OUT_OF_SCOPE'
        ? 'out_of_scope'
        : undefined;

    const maraReply = res.radio_beats
      .filter((b) => b.speaker === 'Overseer')
      .map((b) => stripVocalTags(b.text))
      .filter(Boolean)
      .join(' ')
      .slice(0, 320);

    const decision: SessionDecisionEntry = {
      timestamp: now,
      turn: nextTurn,
      act: res.act,
      location: res.location,
      player_action: playerAction,
      ...(maraReply ? { mara_reply: maraReply } : {}),
      action_status: res.action_status,
      stats: nextStats,
      state_deltas: res.state_deltas,
      inventory: mergedInventory,
      memory_facts: res.memory_facts,
      scene_mood: res.scene_mood,
      tier: envelope.tier,
      model: envelope.model,
      active_model_tier: envelope.active_model_tier,
      escalation_reason: envelope.escalation_reason,
      decision_route: decisionRoute,
      decision_confidence: decisionGate?.confidence,
      suspicion_risk: decisionGate?.suspicion_risk,
      decision_latency_ms: decisionGate?.latency_ms,
      fallback_reason: envelope.fallback_reason,
      ending_type: res.ending_type,
    };

    const record: SessionLogRecord = {
      sessionId,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      currentTurn: nextTurn,
      act: res.act,
      location: res.location,
      stats: nextStats,
      inventory: mergedInventory,
      memory_facts: mergedFacts,
      lastTier: envelope.tier,
      lastModel: envelope.model,
      lastActiveModelTier: envelope.active_model_tier,
      campaign_seed: existing?.campaign_seed,
      game_over: res.game_over,
      ending_type: res.ending_type,
      decisions: [...(existing?.decisions ?? []), decision].slice(-100),
    };

    this.sessions.set(sessionId, record);
    this.saveToDisk();
    return record;
  }

  public listRecent(limit = 25): Array<{
    sessionId: string;
    createdAt: string;
    updatedAt: string;
    currentTurn: number;
    act: SessionLogRecord['act'];
    location: string;
    lastTier: SessionLogRecord['lastTier'];
    lastModel?: string;
    lastActiveModelTier?: string;
    seeded: boolean;
    stats: SessionLogRecord['stats'];
    game_over: boolean;
    ending_type: SessionLogRecord['ending_type'];
    decisionCount: number;
  }> {
    return Array.from(this.sessions.values())
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, limit)
      .map((s) => ({
        sessionId: s.sessionId,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        currentTurn: s.currentTurn,
        act: s.act,
        location: s.location,
        lastTier: s.lastTier,
        lastModel: s.lastModel,
        lastActiveModelTier: s.lastActiveModelTier,
        seeded: Boolean(s.campaign_seed),
        stats: s.stats,
        game_over: s.game_over,
        ending_type: s.ending_type,
        decisionCount: s.decisions.length,
      }));
  }

  public getSession(sessionId: string): SessionLogRecord | null {
    return this.sessions.get(sessionId) ?? null;
  }
}

export const sessionStore = new SessionStore();
