import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
} from 'react';
import {
  CheckCircle2,
  Gamepad2,
  History,
  Mic,
  MicOff,
  Radio,
  RotateCcw,
  Send,
  SkipForward,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import {
  ZERO_DELTAS,
  applyTurnResponseToStats,
  buildLastSummary,
  clampStats,
} from '../shared/schema.ts';
import type {
  ChoiceOption,
  CompactGameState,
  CraftableDefinition,
  GameSession,
  PlayerAction,
  TurnEnvelope,
} from '../shared/types.ts';
import {
  radioAudioEngine,
  type ActiveBeatPointer,
} from './audio/radioAudioEngine.ts';
import { DirectorView } from './components/DirectorView.tsx';
import { RadioTranscript } from './components/RadioTranscript.tsx';
import { SurvivalSidebar } from './components/SurvivalSidebar.tsx';
import {
  BootAcquisitionScreen,
  FrequencyTuningOverlay,
} from './components/TuningOverlay.tsx';
import { WaveformBanner } from './components/WaveformBanner.tsx';
import {
  archiveAndStartNewSession,
  createInitialSession,
  getResumableSessionId,
  loadActiveSession,
  resumePreviousSession,
  saveSession,
} from './engine/sessionStorage.ts';
import { resolveTurn } from './engine/turnOrchestrator.ts';
import { useGamepad } from './hooks/useGamepad.ts';
import { usePushToTalk } from './hooks/usePushToTalk.ts';

type PttMode = 'tap' | 'hold';

const RISK_BADGE: Record<ChoiceOption['risk'], string> = {
  low: 'border-[#4c593a] bg-[#20241b] text-[#b7c89c]',
  med: 'border-[#78501c] bg-[#292014] text-[#e5a957]',
  high: 'border-[#753222] bg-[#2b1915] text-[#e08975]',
};

function formatTxTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem < 10 ? `0${rem}` : rem}`;
}

function seedCampaignSession(sessionId: string): void {
  void fetch('/api/campaign/seed', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  }).catch(() => {});
}

function isDirectorRoute(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.location.pathname === '/director' ||
    window.location.hash.startsWith('#/director')
  );
}

export function App() {
  const [directorMode, setDirectorMode] = useState<boolean>(isDirectorRoute);

  useEffect(() => {
    const syncRoute = () => setDirectorMode(isDirectorRoute());
    window.addEventListener('hashchange', syncRoute);
    window.addEventListener('popstate', syncRoute);
    return () => {
      window.removeEventListener('hashchange', syncRoute);
      window.removeEventListener('popstate', syncRoute);
    };
  }, []);

  if (directorMode) {
    return <DirectorView />;
  }

  return <PlayerConsole />;
}

function PlayerConsole() {
  const createdFreshRef = useRef(false);
  const [session, setSession] = useState<GameSession>(() => {
    const existing = loadActiveSession();
    if (existing) return existing;
    createdFreshRef.current = true;
    const fresh = createInitialSession();
    saveSession(fresh);
    return fresh;
  });

  const [bootLocked, setBootLocked] = useState(true);
  const [resumableId, setResumableId] = useState<string | null>(() =>
    getResumableSessionId(session.sessionId)
  );
  const [customInput, setCustomInput] = useState('');
  const [transmitting, setTransmitting] = useState(false);
  const [muted, setMuted] = useState(false);
  const [pttMode, setPttMode] = useState<PttMode>('tap');
  const [activeBeat, setActiveBeat] = useState<ActiveBeatPointer | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (createdFreshRef.current) {
      createdFreshRef.current = false;
      seedCampaignSession(session.sessionId);
    }
    // Only seed on initial fresh mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    saveSession(session);
    setResumableId(getResumableSessionId(session.sessionId));
  }, [session]);

  useEffect(() => {
    radioAudioEngine.setOnActiveBeatChange(setActiveBeat);
    return () => {
      radioAudioEngine.setTuningHum(false);
      radioAudioEngine.clearQueueAndStop();
    };
  }, []);

  useEffect(() => {
    if (!bootLocked) {
      void radioAudioEngine.setMood(session.scene_mood);
    }
  }, [session.scene_mood, bootLocked]);

  const compactState: CompactGameState = useMemo(
    () => ({
      turn: session.turn,
      act: session.act,
      location: session.location,
      stats: session.stats,
      inventory: session.inventory,
      memory_facts: session.memory_facts.slice(-8),
      scene_mood: session.scene_mood,
    }),
    [
      session.turn,
      session.act,
      session.location,
      session.stats,
      session.inventory,
      session.memory_facts,
      session.scene_mood,
    ]
  );

  const triggerRumbleRef = useRef<(intensity?: 'med' | 'high') => void>(() => {});

  const applyTurnEnvelope = useCallback(
    (envelope: TurnEnvelope, actionLabel: string) => {
      const res = envelope.result;
      const entryId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      setSession((prev) => {
        const nextStats = applyTurnResponseToStats(prev.stats, res);
        const isHighThreat =
          res.scene_mood === 'danger' ||
          res.state_deltas.threat >= 12 ||
          nextStats.threat >= 70 ||
          res.ending_type === 'LOST_SIGNAL';

        if (isHighThreat) {
          triggerRumbleRef.current('high');
        } else if (res.action_status === 'IMPOSSIBLE') {
          triggerRumbleRef.current('med');
        }

        const mergedInventory = Array.from(
          new Set([...prev.inventory, ...res.new_items])
        );
        const mergedFacts = Array.from(
          new Set([...prev.memory_facts, ...res.memory_facts])
        ).slice(-14);

        const nextTurn =
          res.action_status === 'VALID' ? prev.turn + 1 : prev.turn;

        const entry = {
          id: entryId,
          turn: nextTurn,
          act: res.act,
          location: res.location,
          playerAction: actionLabel,
          beats: res.radio_beats,
          actionStatus: res.action_status,
          tier: envelope.tier,
          deltas: res.state_deltas,
          timestamp: new Date().toISOString(),
        };

        return {
          ...prev,
          updatedAt: new Date().toISOString(),
          turn: nextTurn,
          act: res.act,
          location: res.location,
          stats: nextStats,
          inventory: mergedInventory,
          memory_facts: mergedFacts,
          scene_mood: res.scene_mood,
          choices: res.choices,
          transcript: [...prev.transcript, entry],
          last_summary:
            res.action_status === 'VALID'
              ? buildLastSummary(res.radio_beats)
              : prev.last_summary,
          game_over: res.game_over,
          ending_type: res.ending_type,
          last_tier: envelope.tier,
          last_raw_json: res,
        };
      });

      radioAudioEngine.unlockAndStartAmbient(res.scene_mood);
      const nextStatsForVoice = applyTurnResponseToStats(session.stats, res);
      radioAudioEngine.enqueueBeats(entryId, res.radio_beats, true, {
        mood: res.scene_mood,
        threat: nextStatsForVoice.threat,
        trust: nextStatsForVoice.trust,
        battery: nextStatsForVoice.battery,
      });
    },
    [session.stats]
  );

  const dispatchAction = useCallback(
    async (action: PlayerAction) => {
      if (transmitting || session.game_over) return;
      const trimmed = action.text.trim();
      if (!trimmed) return;

      radioAudioEngine.unlockAndStartAmbient(session.scene_mood);
      radioAudioEngine.setTuningHum(true);
      setTransmitting(true);
      try {
        const envelope = await resolveTurn({
          sessionId: session.sessionId,
          state: compactState,
          last_summary: session.last_summary,
          player_action: { ...action, text: trimmed },
        });

        applyTurnEnvelope(envelope, trimmed);
      } finally {
        radioAudioEngine.setTuningHum(false);
        setTransmitting(false);
      }
    },
    [
      transmitting,
      session.game_over,
      session.sessionId,
      session.scene_mood,
      session.last_summary,
      compactState,
      applyTurnEnvelope,
    ]
  );

  const handleFallbackTranscript = useCallback(
    (transcript: string) => {
      void dispatchAction({ type: 'custom', text: transcript });
    },
    [dispatchAction]
  );

  const ptt = usePushToTalk({
    disabled: bootLocked || transmitting || session.game_over,
    getSessionId: () => session.sessionId,
    getCompactState: () => compactState,
    getLastSummary: () => session.last_summary,
    onAudioTurnSuccess: applyTurnEnvelope,
    onFallbackTranscript: handleFallbackTranscript,
  });

  useEffect(() => {
    radioAudioEngine.setTuningHum(ptt.processing);
  }, [ptt.processing]);

  const handleSelectChoice = useCallback(
    (index: number) => {
      const choice = session.choices[index];
      if (!choice) return;
      void dispatchAction({
        type: 'choice',
        id: choice.id,
        text: choice.label,
      });
    },
    [session.choices, dispatchAction]
  );

  const handleSkipVoice = useCallback(() => {
    radioAudioEngine.skipCurrent();
  }, []);

  const gamepad = useGamepad({
    choiceCount: session.choices.length,
    disabled: bootLocked || transmitting || session.game_over,
    onSelectChoice: handleSelectChoice,
    onToggleJsonDrawer: () => {},
    onSkipVoice: handleSkipVoice,
    onPttStart: ptt.startPtt,
    onPttEnd: ptt.stopPtt,
  });

  triggerRumbleRef.current = gamepad.triggerRumble;

  // Keyboard shortcuts: 1/2/3 choices, / focus input, Space skip voice, V hold PTT
  useEffect(() => {
    if (bootLocked) return;

    const isTypingTarget = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      return (
        el?.tagName === 'INPUT' ||
        el?.tagName === 'TEXTAREA' ||
        el?.isContentEditable
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;

      if (e.key === '/') {
        e.preventDefault();
        inputRef.current?.focus();
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        radioAudioEngine.skipCurrent();
        return;
      }

      if ((e.key === 'v' || e.key === 'V') && !e.repeat) {
        e.preventDefault();
        radioAudioEngine.unlockAndStartAmbient(session.scene_mood);
        ptt.startPtt();
        return;
      }

      if (e.key === '1' || e.key === '2' || e.key === '3') {
        const idx = Number(e.key) - 1;
        gamepad.setSelectedIndex(idx);
        handleSelectChoice(idx);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'v' || e.key === 'V') {
        ptt.stopPtt();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [bootLocked, handleSelectChoice, gamepad, ptt, session.scene_mood]);

  const handleCustomSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!customInput.trim() || transmitting || session.game_over) return;
    const text = customInput.trim();
    setCustomInput('');
    void dispatchAction({ type: 'custom', text });
  };

  const handleCraft = (tool: CraftableDefinition) => {
    if (session.game_over || session.inventory.includes(tool.id)) return;
    if (
      session.stats.scrap < tool.scrapCost ||
      session.stats.battery <= tool.batteryCost
    ) {
      return;
    }

    radioAudioEngine.unlockAndStartAmbient(session.scene_mood);

    setSession((prev) => {
      const nextStats = clampStats({
        ...prev.stats,
        scrap: prev.stats.scrap - tool.scrapCost,
        battery: prev.stats.battery - tool.batteryCost,
      });
      const entry = {
        id: `craft-${Date.now()}`,
        turn: prev.turn,
        act: prev.act,
        location: prev.location,
        playerAction: `ASSEMBLED ${tool.name.toUpperCase()}`,
        beats: [
          {
            speaker: 'System' as const,
            tone: 'workbench',
            text: `${tool.name} assembled and stowed in Field Pack.`,
          },
        ],
        actionStatus: 'VALID' as const,
        tier: prev.last_tier,
        deltas: {
          ...ZERO_DELTAS,
          scrap: -tool.scrapCost,
          battery: -tool.batteryCost,
        },
        timestamp: new Date().toISOString(),
      };

      return {
        ...prev,
        updatedAt: new Date().toISOString(),
        stats: nextStats,
        inventory: [...prev.inventory, tool.id],
        memory_facts: Array.from(
          new Set([...prev.memory_facts, `Assembled ${tool.name} in Field Pack`])
        ).slice(-14),
        transcript: [...prev.transcript, entry],
      };
    });
  };

  const handleUnlockRadio = () => {
    setBootLocked(false);
    radioAudioEngine.unlockAndStartAmbient(session.scene_mood);
    const latest = session.transcript[session.transcript.length - 1];
    if (latest) {
      radioAudioEngine.enqueueBeats(latest.id, latest.beats, true, {
        mood: session.scene_mood,
        threat: session.stats.threat,
        trust: session.stats.trust,
        battery: session.stats.battery,
      });
    }
  };

  const handleToggleMute = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    radioAudioEngine.setMuted(nextMuted);
    if (!nextMuted) {
      radioAudioEngine.unlockAndStartAmbient(session.scene_mood);
    }
  };

  const handleNewRun = () => {
    radioAudioEngine.clearQueueAndStop();
    const fresh = archiveAndStartNewSession(session.sessionId);
    setSession(fresh);
    setResumableId(getResumableSessionId(fresh.sessionId));
    setCustomInput('');
    setBootLocked(true);
    seedCampaignSession(fresh.sessionId);
  };

  const handleResumePrevious = () => {
    radioAudioEngine.clearQueueAndStop();
    const restored = resumePreviousSession(session.sessionId);
    if (!restored) return;
    setSession(restored);
    setResumableId(getResumableSessionId(restored.sessionId));
  };

  const isTuning = transmitting || ptt.processing;
  const pttUnavailable =
    ptt.permissionState === 'denied' || ptt.permissionState === 'unsupported';

  const handlePttPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (isTuning || pttUnavailable) return;

    e.preventDefault();
    activePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors in synthetic test environments
    }

    radioAudioEngine.unlockAndStartAmbient(session.scene_mood);
    if (pttMode === 'tap') {
      ptt.togglePtt();
    } else {
      ptt.startPtt();
    }
  };

  const handlePttPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    if (pttMode === 'hold') {
      ptt.stopPtt();
    }
  };

  const handlePttPointerCancel = (e: PointerEvent<HTMLButtonElement>) => {
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    if (pttMode === 'hold') {
      ptt.stopPtt();
    }
  };

  return (
    <div className="chassis-grain min-h-screen bg-[#171614] text-[#e6dfd3]">
      {bootLocked && <BootAcquisitionScreen onKeyRadio={handleUnlockRadio} />}
      {isTuning && (
        <FrequencyTuningOverlay act={session.act} location={session.location} />
      )}

      {/* Top Physical Radio Chassis Header */}
      <header className="sticky top-0 z-30 border-b border-[#32302a] bg-[#1c1b18]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <Radio className="h-5 w-5 text-[#d98a2b]" />
              <h1 className="font-mono text-base font-bold tracking-[0.18em] text-[#e6dfd3]">
                DEAD CHANNEL
              </h1>
            </div>
            <span className="well-surface hidden rounded-[2px] px-2 py-0.5 font-mono text-[11px] text-[#a8a092] sm:inline-block">
              SECTOR 04 · {session.sessionId}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Session Resume / New Run toggle */}
            <div className="plate-surface flex items-center overflow-hidden rounded-sm font-mono text-[11px]">
              <button
                type="button"
                onClick={handleResumePrevious}
                disabled={!resumableId}
                title={
                  resumableId
                    ? `Resume previous session ${resumableId}`
                    : 'Your run auto-saves on every transmission'
                }
                className="flex items-center gap-1 px-2.5 py-1.5 text-[#cbc2b2] transition hover:bg-[#2c2a24] disabled:cursor-not-allowed disabled:text-[#655f55]"
              >
                <History className="h-3.5 w-3.5" />
                Resume Session
              </button>
              <span className="h-4 w-px bg-[#35332d]" />
              <button
                type="button"
                onClick={handleNewRun}
                className="flex items-center gap-1 px-2.5 py-1.5 text-[#e5a957] transition hover:bg-[#2c2a24]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                New Run
              </button>
            </div>

            {gamepad.connected && (
              <span
                className="flex items-center gap-1 rounded-sm border border-[#4c593a] bg-[#20241b] px-2 py-1.5 font-mono text-[11px] text-[#b7c89c]"
                title={gamepad.gamepadName ?? 'Gamepad connected'}
              >
                <Gamepad2 className="h-3.5 w-3.5" />
                PAD
              </span>
            )}

            {/* Audio Mute & Skip controls */}
            <button
              type="button"
              onClick={handleToggleMute}
              className={`tactile-key flex items-center gap-1.5 rounded-sm border px-2.5 py-1.5 font-mono text-[11px] transition ${
                muted
                  ? 'border-[#753222] bg-[#2b1915] text-[#e08975]'
                  : 'border-[#35332d] bg-[#22211d] text-[#e6dfd3] hover:border-[#8a571c]'
              }`}
              title={muted ? 'Unmute radio voiceover & ambient soundbed' : 'Mute radio audio'}
            >
              {muted ? (
                <VolumeX className="h-3.5 w-3.5" />
              ) : (
                <Volume2 className="h-3.5 w-3.5 text-[#d98a2b]" />
              )}
              {muted ? 'Muted' : 'Audio'}
            </button>

            {activeBeat && (
              <button
                type="button"
                onClick={handleSkipVoice}
                className="tactile-key flex items-center gap-1 rounded-sm border border-[#8a571c] bg-[#2d2114] px-2 py-1.5 font-mono text-[11px] text-[#f0b463] transition hover:bg-[#3a2a19]"
                title="Skip current voice beat (Space or Gamepad B)"
              >
                <SkipForward className="h-3.5 w-3.5" />
                Skip [Space]
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main 2-Column Analog Forestry Field Transceiver */}
      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-4 p-4 lg:grid-cols-12">
        <section className="flex h-[calc(100vh-6.5rem)] min-h-[540px] flex-col gap-3 lg:col-span-8">
          <WaveformBanner
            mood={session.scene_mood}
            act={session.act}
            location={session.location}
            transmitting={isTuning}
            speaking={Boolean(activeBeat)}
            recording={ptt.recording}
          />

          <RadioTranscript
            entries={session.transcript}
            transmitting={isTuning}
            activeBeat={activeBeat}
          />

          {session.game_over ? (
            <div
              className={`rounded-sm border p-4 ${
                session.ending_type === 'RESCUE'
                  ? 'border-[#4c593a] bg-[#20241b]'
                  : 'border-[#753222] bg-[#2b1915]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {session.ending_type === 'RESCUE' ? (
                    <CheckCircle2 className="h-6 w-6 text-[#9ab079]" />
                  ) : (
                    <WifiOff className="h-6 w-6 text-[#b8442a]" />
                  )}
                  <div>
                    <div className="font-mono text-sm font-bold tracking-wider text-[#e6dfd3]">
                      {session.ending_type === 'RESCUE'
                        ? 'EXTRACTION CONFIRMED · ECHO-9 AIRBORNE'
                        : 'CARRIER LOST · DEAD FREQUENCY'}
                    </div>
                    <p className="text-xs text-[#cbc2b2]">
                      {session.ending_type === 'RESCUE'
                        ? 'You outlasted Sector 04 and made evac with Overseer on Band 7B.'
                        : 'The ash claimed Band 7B before Evac Bird Echo-9 could lock your signal.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleNewRun}
                  className="tactile-key rounded-sm border border-[#8a571c] bg-[#2d2114] px-4 py-2 font-mono text-xs font-bold uppercase tracking-wider text-[#f0b463] transition hover:bg-[#3a2a19]"
                >
                  Start New Run
                </button>
              </div>
            </div>
          ) : (
            <div className="plate-surface space-y-2.5 rounded-sm p-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {session.choices.map((choice, idx) => {
                  const isPadSelected =
                    gamepad.connected && gamepad.selectedIndex === idx;
                  return (
                    <button
                      key={choice.id}
                      type="button"
                      disabled={isTuning}
                      onClick={() => handleSelectChoice(idx)}
                      className={`tactile-key group flex flex-col justify-between rounded-sm border p-2.5 text-left transition ${
                        isPadSelected
                          ? 'border-[#d98a2b] bg-[#2d2114]'
                          : 'border-[#333029] bg-[#161512] hover:border-[#8a571c] hover:bg-[#1d1b17]'
                      } disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none`}
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <span className="rounded-[2px] border border-[#35332d] bg-[#22211d] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#cbc2b2] group-hover:border-[#8a571c] group-hover:text-[#f0b463]">
                          [{idx + 1}]
                        </span>
                        <span
                          className={`rounded-[2px] border px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase ${RISK_BADGE[choice.risk]}`}
                        >
                          {choice.risk} risk
                        </span>
                      </div>
                      <span className="text-xs font-medium leading-snug text-[#e6dfd3]">
                        {choice.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              <form onSubmit={handleCustomSubmit} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                <input
                  ref={inputRef}
                  type="text"
                  value={customInput}
                  onChange={(e) => setCustomInput(e.target.value)}
                  disabled={isTuning}
                  maxLength={300}
                  placeholder="Speak or act on Band 7B ('/' to focus, Enter to send, hold V for PTT)..."
                  className="well-surface min-w-0 flex-1 rounded-sm px-3 py-2 text-sm text-[#e6dfd3] placeholder:text-[#7e776b] focus:border-[#d98a2b] focus:outline-none disabled:opacity-50"
                />

                {/* Tactile Hold | Tap PTT mode switch */}
                <div
                  className="well-surface flex shrink-0 items-center rounded-sm p-0.5 font-mono text-[10px] font-bold uppercase tracking-wider"
                  role="radiogroup"
                  aria-label="Push-to-talk mode"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={pttMode === 'hold'}
                    disabled={ptt.recording || isTuning}
                    onClick={() => setPttMode('hold')}
                    className={`rounded-[2px] px-2 py-1.5 transition ${
                      pttMode === 'hold'
                        ? 'border border-[#8a571c] bg-[#2d2114] text-[#f0b463]'
                        : 'border border-transparent text-[#8a8275] hover:text-[#cbc2b2]'
                    } disabled:cursor-not-allowed`}
                    title="Hold button to record, release to transmit"
                  >
                    Hold
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={pttMode === 'tap'}
                    disabled={ptt.recording || isTuning}
                    onClick={() => setPttMode('tap')}
                    className={`rounded-[2px] px-2 py-1.5 transition ${
                      pttMode === 'tap'
                        ? 'border border-[#8a571c] bg-[#2d2114] text-[#f0b463]'
                        : 'border border-transparent text-[#8a8275] hover:text-[#cbc2b2]'
                    } disabled:cursor-not-allowed`}
                    title="Click once to start recording, click again to transmit"
                  >
                    Tap
                  </button>
                </div>

                {/* Pointer-events PTT Handset Key */}
                <button
                  type="button"
                  disabled={isTuning || pttUnavailable}
                  onPointerDown={handlePttPointerDown}
                  onPointerUp={handlePttPointerUp}
                  onPointerCancel={handlePttPointerCancel}
                  title={
                    ptt.permissionState === 'denied'
                      ? 'Microphone permission denied — use text input or choices'
                      : ptt.permissionState === 'unsupported'
                        ? 'Microphone recording unsupported in this browser'
                        : pttMode === 'tap'
                          ? 'Click to start mic, click again to transmit (or hold V / Gamepad X)'
                          : 'Hold to Talk (or hold V key / Gamepad X, max 8s)'
                  }
                  className={`tactile-key inline-flex shrink-0 select-none touch-none items-center gap-1.5 rounded-sm border px-3 py-2 font-mono text-xs font-bold uppercase tracking-wider transition ${
                    ptt.recording
                      ? 'border-[#d98a2b] bg-[#362511] text-[#f4c078]'
                      : pttUnavailable
                        ? 'cursor-not-allowed border-[#2e2c26] bg-[#1b1a17] text-[#655f55] shadow-none'
                        : 'border-[#4a463d] bg-[#282621] text-[#e6dfd3] hover:border-[#8a571c] hover:text-[#f0b463]'
                  }`}
                >
                  {pttUnavailable ? (
                    <MicOff className="h-3.5 w-3.5" />
                  ) : ptt.recording ? (
                    <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-[#d98a2b]" />
                  ) : (
                    <Mic className="h-3.5 w-3.5 text-[#d98a2b]" />
                  )}
                  {ptt.recording ? (
                    <span>
                      TX {formatTxTimer(ptt.elapsedSeconds)} ·{' '}
                      {pttMode === 'tap' ? 'Click to Transmit' : 'Release to Transmit'}
                    </span>
                  ) : ptt.processing ? (
                    'DECODING...'
                  ) : pttMode === 'tap' ? (
                    'Tap to Talk'
                  ) : (
                    'Hold to Talk'
                  )}
                </button>

                <button
                  type="submit"
                  disabled={isTuning || !customInput.trim()}
                  className="tactile-key inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-[#8a571c] bg-[#2d2114] px-4 py-2 font-mono text-xs font-bold uppercase tracking-wider text-[#f0b463] transition hover:bg-[#3a2a19] disabled:cursor-not-allowed disabled:border-[#2e2c26] disabled:bg-[#1c1b18] disabled:text-[#655f55] disabled:shadow-none"
                >
                  <Send className="h-3.5 w-3.5" />
                  Send
                </button>
              </form>

              {(ptt.liveTranscript || ptt.statusHint) && (
                <div className="well-surface flex items-center justify-between gap-2 rounded-[2px] px-2.5 py-1.5 font-mono text-[11px] text-[#a8a092]">
                  <span className="truncate">
                    {ptt.liveTranscript
                      ? `PTT Hearing: "${ptt.liveTranscript}"`
                      : ptt.statusHint}
                  </span>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Right Panel: Field Pack & Hardware Indicators */}
        <div className="lg:col-span-4">
          <SurvivalSidebar
            act={session.act}
            location={session.location}
            stats={session.stats}
            inventory={session.inventory}
            gameOver={session.game_over}
            onCraft={handleCraft}
          />
        </div>
      </main>
    </div>
  );
}

export default App;
