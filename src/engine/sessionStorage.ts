import type { GameSession } from '../../shared/types.ts';
import { ZERO_DELTAS, normalizeAct } from '../../shared/schema.ts';

const ACTIVE_SESSION_KEY = 'dead_channel_active_session_id';
const PREVIOUS_SESSION_KEY = 'dead_channel_previous_session_id';
const SESSION_PREFIX = 'dead_channel_session_';

export function generateSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `DC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  }
  return `DC-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
}

export function createInitialSession(sessionId = generateSessionId()): GameSession {
  const now = new Date().toISOString();
  const openingBeats = [
    {
      speaker: 'System' as const,
      tone: 'signal',
      text: 'EMERGENCY BAND 7B LOCKED // SECTOR 04 ASHLINE PERIMETER // CARRIER ACTIVE.',
    },
    {
      speaker: 'Overseer' as const,
      tone: 'static',
      text: '<short pause> Copy, Runner? Don’t... don’t step into the open street yet. Stalkers sweep Sector 04 at dusk—tell me your play.',
    },
  ];

  return {
    sessionId,
    createdAt: now,
    updatedAt: now,
    turn: 0,
    act: 1,
    location: 'Sector 04 — Lookout Ridge',
    stats: {
      scrap: 20,
      rations: 65,
      battery: 78,
      trust: 45,
      threat: 22,
    },
    inventory: ['Handheld Transceiver', 'Water Filter'],
    memory_facts: ['Runner established initial radio link on Emergency Band 7B'],
    scene_mood: 'tense',
    choices: [
      { id: 'c1', label: 'Sweep the ranger shack lockers for salvage & cells', risk: 'low' },
      { id: 'c2', label: 'Climb the rusted fire-lookout to triangulate Band 7B', risk: 'med' },
      { id: 'c3', label: 'Sprint across the ash highway to the overturned convoy', risk: 'high' },
    ],
    transcript: [
      {
        id: 'init-0',
        turn: 0,
        act: 1,
        location: 'Sector 04 — Lookout Ridge',
        playerAction: 'TUNED TO EMERGENCY BAND 7B',
        beats: openingBeats,
        actionStatus: 'VALID',
        tier: 'OFFLINE_RADIO',
        deltas: { ...ZERO_DELTAS },
        timestamp: now,
      },
    ],
    last_summary:
      'Emergency Band 7B locked in Sector 04. Overseer warns of Stalkers sweeping at dusk and asks for your first move.',
    game_over: false,
    ending_type: 'NONE',
    last_tier: 'OFFLINE_RADIO',
    last_raw_json: null,
  };
}

export function saveSession(session: GameSession): void {
  try {
    localStorage.setItem(
      `${SESSION_PREFIX}${session.sessionId}`,
      JSON.stringify(session)
    );
    localStorage.setItem(ACTIVE_SESSION_KEY, session.sessionId);
  } catch {
    // Ignore storage quota errors
  }
}

export function loadSessionById(sessionId: string): GameSession | null {
  try {
    const raw = localStorage.getItem(`${SESSION_PREFIX}${sessionId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GameSession>;
    if (!parsed || typeof parsed.sessionId !== 'string' || !parsed.stats) {
      return null;
    }
    const turn = typeof parsed.turn === 'number' ? parsed.turn : 0;
    return {
      ...(parsed as GameSession),
      act: normalizeAct(parsed.act, turn),
      location:
        typeof parsed.location === 'string' && parsed.location.trim()
          ? parsed.location
          : 'Sector 04 — Lookout Ridge',
    };
  } catch {
    return null;
  }
}

export function loadActiveSession(): GameSession | null {
  try {
    const id = localStorage.getItem(ACTIVE_SESSION_KEY);
    if (!id) return null;
    return loadSessionById(id);
  } catch {
    return null;
  }
}

export function archiveAndStartNewSession(currentId: string): GameSession {
  try {
    localStorage.setItem(PREVIOUS_SESSION_KEY, currentId);
  } catch {
    // Ignore storage quota errors
  }
  const fresh = createInitialSession();
  saveSession(fresh);
  return fresh;
}

export function getResumableSessionId(currentId: string): string | null {
  try {
    const prevId = localStorage.getItem(PREVIOUS_SESSION_KEY);
    if (prevId && prevId !== currentId && loadSessionById(prevId)) {
      return prevId;
    }
    return null;
  } catch {
    return null;
  }
}

export function resumePreviousSession(currentId: string): GameSession | null {
  const prevId = getResumableSessionId(currentId);
  if (!prevId) return null;
  const restored = loadSessionById(prevId);
  if (!restored) return null;
  try {
    localStorage.setItem(PREVIOUS_SESSION_KEY, currentId);
    localStorage.setItem(ACTIVE_SESSION_KEY, restored.sessionId);
  } catch {
    // Ignore
  }
  return restored;
}
