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
  Mic,
  MicOff,
  Send,
  SkipForward,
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
import { PromptSidePanel } from './components/PromptSidePanel.tsx';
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
import {
  broadcastSessionSync,
  resolveTurn,
} from './engine/turnOrchestrator.ts';
import { useGamepad } from './hooks/useGamepad.ts';
import { usePushToTalk } from './hooks/usePushToTalk.ts';

type PttMode = 'tap' | 'hold' | 'auto';

function formatTxTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem < 10 ? `0${rem}` : rem}`;
}

function seedCampaignSession(session: GameSession): void {
  const compact: CompactGameState = {
    turn: session.turn,
    act: session.act,
    location: session.location,
    stats: session.stats,
    inventory: session.inventory,
    memory_facts: session.memory_facts.slice(-8),
    scene_mood: session.scene_mood,
  };

  void fetch('/api/sessions/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: session.sessionId, state: compact }),
  })
    .then(() => {
      broadcastSessionSync(session.sessionId, 'start');
    })
    .catch(() => {});

  void fetch('/api/campaign/seed', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: session.sessionId }),
  })
    .then(() => {
      broadcastSessionSync(session.sessionId, 'start');
    })
    .catch(() => {});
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
  const wasSpeakingRef = useRef(false);

  useEffect(() => {
    if (createdFreshRef.current) {
      createdFreshRef.current = false;
      seedCampaignSession(session);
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
      broadcastSessionSync(session.sessionId, 'turn');
    },
    [session.stats, session.sessionId]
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

  // Hands-Free Auto-Listen: open mic after Overseer finishes speaking
  useEffect(() => {
    const isSpeaking = Boolean(activeBeat);
    const justFinishedSpeaking = wasSpeakingRef.current && !isSpeaking;
    wasSpeakingRef.current = isSpeaking;

    if (
      !justFinishedSpeaking ||
      pttMode !== 'auto' ||
      bootLocked ||
      muted ||
      transmitting ||
      ptt.recording ||
      ptt.processing ||
      session.game_over ||
      ptt.permissionState === 'denied' ||
      ptt.permissionState === 'unsupported'
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      ptt.startPtt({ autoListen: true });
    }, 240);

    return () => window.clearTimeout(timer);
  }, [
    activeBeat,
    pttMode,
    bootLocked,
    muted,
    transmitting,
    ptt,
    session.game_over,
  ]);

  const handleSelectChoice = useCallback(
    (index: number) => {
      const choice = session.choices[index];
      if (!choice) return;
      if (ptt.recording) {
        ptt.cancelPtt();
      }
      void dispatchAction({
        type: 'choice',
        id: choice.id,
        text: choice.label,
      });
    },
    [session.choices, dispatchAction, ptt]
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
    onPttStart: () => ptt.startPtt({ autoListen: pttMode === 'auto' }),
    onPttEnd: ptt.stopPtt,
  });

  triggerRumbleRef.current = gamepad.triggerRumble;

  // Keyboard shortcuts: 1/2/3 suggested replies, / focus input, Space skip voice, V hold PTT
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
        ptt.startPtt({ autoListen: false });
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
    if (ptt.recording) {
      ptt.cancelPtt();
    }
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
        playerAction: `Put together ${tool.name}`,
        beats: [
          {
            speaker: 'System' as const,
            tone: 'workbench',
            text: `You put together a ${tool.name} and pack it away.`,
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
          new Set([...prev.memory_facts, `Put together ${tool.name}`])
        ).slice(-14),
        transcript: [...prev.transcript, entry],
      };
    });

    const nextCraftStats = clampStats({
      ...session.stats,
      scrap: session.stats.scrap - tool.scrapCost,
      battery: session.stats.battery - tool.batteryCost,
    });
    const nextCraftState: CompactGameState = {
      turn: session.turn,
      act: session.act,
      location: session.location,
      stats: nextCraftStats,
      inventory: [...session.inventory, tool.id],
      memory_facts: Array.from(
        new Set([...session.memory_facts, `Put together ${tool.name}`])
      ).slice(-8),
      scene_mood: session.scene_mood,
    };
    void fetch('/api/sessions/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: session.sessionId,
        state: nextCraftState,
        gameOver: session.game_over,
        endingType: session.ending_type,
      }),
    })
      .then(() => {
        broadcastSessionSync(session.sessionId, 'sync');
      })
      .catch(() => {});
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
    if (nextMuted && ptt.recording) {
      ptt.cancelPtt();
    } else if (!nextMuted) {
      radioAudioEngine.unlockAndStartAmbient(session.scene_mood);
    }
  };

  const handleSelectPttMode = (mode: PttMode) => {
    setPttMode(mode);
    if (mode !== 'auto' && ptt.recording && ptt.autoListening) {
      ptt.cancelPtt();
    }
  };

  const handleNewRun = () => {
    if (ptt.recording) {
      ptt.cancelPtt();
    }
    radioAudioEngine.clearQueueAndStop();
    const fresh = archiveAndStartNewSession(session.sessionId);
    setSession(fresh);
    setResumableId(getResumableSessionId(fresh.sessionId));
    setCustomInput('');
    setBootLocked(true);
    seedCampaignSession(fresh);
  };

  const handleResumePrevious = () => {
    if (ptt.recording) {
      ptt.cancelPtt();
    }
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
    if (activeBeat) {
      radioAudioEngine.skipCurrent();
    }
    if (pttMode === 'hold') {
      ptt.startPtt({ autoListen: false });
    } else {
      ptt.togglePtt({ autoListen: pttMode === 'auto' });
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

  const talkButtonLabel = ptt.recording
    ? pttMode === 'hold'
      ? `Listening ${formatTxTimer(ptt.elapsedSeconds)} · Release to Send`
      : ptt.autoListening
        ? ptt.speechDetected
          ? `Listening ${formatTxTimer(ptt.elapsedSeconds)} · Auto-Send on Pause`
          : `Auto-Listen ${formatTxTimer(ptt.elapsedSeconds)} · Speak Now`
        : `Listening ${formatTxTimer(ptt.elapsedSeconds)} · Tap to Send`
    : ptt.processing
      ? 'Sending...'
      : pttMode === 'hold'
        ? 'Hold to Talk'
        : pttMode === 'auto'
          ? 'Talk (Auto-Listen)'
          : 'Talk';

  return (
    <div className="chassis-grain min-h-screen bg-[#171614] text-[#e6dfd3]">
      {bootLocked && <BootAcquisitionScreen onKeyRadio={handleUnlockRadio} />}
      {isTuning && <FrequencyTuningOverlay location={session.location} />}

      <main className="mx-auto grid max-w-6xl grid-cols-1 gap-3.5 p-3 sm:p-4 lg:h-screen lg:grid-cols-12">
        <div className="flex min-h-[540px] flex-col gap-2.5 lg:col-span-8 lg:min-h-0">
          {/* Top: Clean title + subtle live waveform + minimal status */}
          <WaveformBanner
            mood={session.scene_mood}
            transmitting={isTuning}
            speaking={Boolean(activeBeat)}
            recording={ptt.recording}
            muted={muted}
            resumableId={resumableId}
            gamepadConnected={gamepad.connected}
            gamepadName={gamepad.gamepadName}
            onToggleMute={handleToggleMute}
            onResumePrevious={handleResumePrevious}
            onNewRun={handleNewRun}
          />

          {/* Compact, unobtrusive gear strip */}
          <SurvivalSidebar
            location={session.location}
            stats={session.stats}
            inventory={session.inventory}
            gameOver={session.game_over}
            onCraft={handleCraft}
          />

          {/* Center: Spacious, calm conversation transcript */}
          <RadioTranscript
            entries={session.transcript}
            transmitting={isTuning}
            activeBeat={activeBeat}
          />

          {/* Bottom: Primary voice-first control dock */}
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
                        ? 'YOU MADE IT OUT'
                        : 'SIGNAL LOST'}
                    </div>
                    <p className="text-xs text-[#cbc2b2]">
                      {session.ending_type === 'RESCUE'
                        ? 'You cleared Sector 04 and caught the rescue flight above the ash.'
                        : 'The dark closed in before the rescue helicopter could reach your ridge.'}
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
            <section className="plate-surface space-y-2.5 rounded-sm p-3">
              {/* Primary Voice Row: Prominent Talk Button + Tap/Hold/Auto Switch */}
              <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                <button
                  type="button"
                  disabled={isTuning || pttUnavailable}
                  onPointerDown={handlePttPointerDown}
                  onPointerUp={handlePttPointerUp}
                  onPointerCancel={handlePttPointerCancel}
                  title={
                    ptt.permissionState === 'denied'
                      ? 'Microphone permission denied — type or pick a reply on the right'
                      : ptt.permissionState === 'unsupported'
                        ? 'Microphone unavailable in this browser'
                        : pttMode === 'hold'
                          ? 'Hold to talk, release to send (or hold V)'
                          : pttMode === 'auto'
                            ? 'Auto-listens after Overseer speaks and sends after a pause'
                            : 'Tap once to talk, tap again to send'
                  }
                  className={`tactile-key flex min-w-0 flex-1 select-none touch-none items-center justify-center gap-2.5 rounded-sm border px-4 py-3 font-mono text-xs font-bold uppercase tracking-wider transition ${
                    ptt.recording
                      ? 'border-[#d98a2b] bg-[#362511] text-[#f4c078]'
                      : pttUnavailable
                        ? 'cursor-not-allowed border-[#2e2c26] bg-[#1b1a17] text-[#655f55] shadow-none'
                        : 'border-[#8a571c] bg-[#2d2114] text-[#f0b463] hover:bg-[#3a2a19]'
                  }`}
                >
                  {pttUnavailable ? (
                    <MicOff className="h-4 w-4 shrink-0" />
                  ) : ptt.recording ? (
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#d98a2b] transition-transform"
                      style={{
                        transform: `scale(${1 + ptt.micLevel * 0.55})`,
                      }}
                    />
                  ) : (
                    <Mic className="h-4 w-4 shrink-0 text-[#d98a2b]" />
                  )}
                  <span className="truncate">{talkButtonLabel}</span>
                </button>

                {ptt.recording && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => ptt.stopPtt()}
                      className="tactile-key inline-flex items-center gap-1 rounded-sm border border-[#4c593a] bg-[#20241b] px-3 py-3 font-mono text-xs font-bold uppercase tracking-wider text-[#b7c89c] transition hover:bg-[#2a3023]"
                      title="Send voice reply immediately"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Send
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleMute}
                      className="tactile-key inline-flex items-center gap-1 rounded-sm border border-[#753222] bg-[#2b1915] px-2.5 py-3 font-mono text-xs font-bold uppercase tracking-wider text-[#e08975] transition hover:bg-[#38211c]"
                      title="Stop mic and mute audio"
                    >
                      <VolumeX className="h-3.5 w-3.5" />
                      Mute
                    </button>
                  </div>
                )}

                {activeBeat && !ptt.recording && (
                  <button
                    type="button"
                    onClick={handleSkipVoice}
                    className="tactile-key inline-flex shrink-0 items-center gap-1 rounded-sm border border-[#4a463d] bg-[#24221d] px-3 py-3 font-mono text-xs font-semibold uppercase tracking-wider text-[#cbc2b2] transition hover:border-[#8a571c] hover:text-[#f0b463]"
                    title="Skip current voice line (Space)"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                    Skip
                  </button>
                )}

                {/* Lightweight Tap | Hold | Auto selector */}
                <div
                  className="well-surface flex shrink-0 items-center rounded-sm p-1 font-mono text-[10px] font-bold uppercase tracking-wider"
                  role="radiogroup"
                  aria-label="Voice mode"
                >
                  {(['tap', 'hold', 'auto'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      aria-checked={pttMode === mode}
                      disabled={isTuning}
                      onClick={() => handleSelectPttMode(mode)}
                      className={`rounded-[2px] px-2.5 py-2 transition ${
                        pttMode === mode
                          ? 'border border-[#8a571c] bg-[#2d2114] text-[#f0b463]'
                          : 'border border-transparent text-[#8a8275] hover:text-[#cbc2b2]'
                      } disabled:cursor-not-allowed`}
                      title={
                        mode === 'tap'
                          ? 'Tap once to talk, tap again to send'
                          : mode === 'hold'
                            ? 'Hold to talk, release to send'
                            : 'Hands-free: opens mic automatically after Overseer speaks'
                      }
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>

              {(ptt.liveTranscript || ptt.statusHint) && (
                <div className="well-surface rounded-[2px] px-2.5 py-1.5 font-mono text-[11px] text-[#a8a092]">
                  <span className="block truncate">
                    {ptt.liveTranscript
                      ? `Hearing: "${ptt.liveTranscript}"`
                      : ptt.statusHint}
                  </span>
                </div>
              )}

              {/* Clean single-line text fallback */}
              <form onSubmit={handleCustomSubmit} className="flex items-center gap-2">
                <input
                  ref={inputRef}
                  type="text"
                  value={customInput}
                  onChange={(e) => setCustomInput(e.target.value)}
                  disabled={isTuning}
                  maxLength={300}
                  placeholder="Or type a reply ('/' to focus)..."
                  className="well-surface min-w-0 flex-1 rounded-sm px-3 py-2 text-sm text-[#e6dfd3] placeholder:text-[#7e776b] focus:border-[#d98a2b] focus:outline-none disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={isTuning || !customInput.trim()}
                  className="tactile-key inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-[#3a372f] bg-[#24221d] px-3.5 py-2 font-mono text-xs font-semibold uppercase tracking-wider text-[#e6dfd3] transition hover:border-[#8a571c] hover:text-[#f0b463] disabled:cursor-not-allowed disabled:border-[#2e2c26] disabled:bg-[#1c1b18] disabled:text-[#655f55] disabled:shadow-none"
                >
                  <Send className="h-3.5 w-3.5" />
                  Send
                </button>
              </form>
            </section>
          )}
        </div>

        {/* Right Side Panel: Ideas to Say */}
        <div className="lg:col-span-4 lg:min-h-0">
          <PromptSidePanel
            choices={session.choices}
            disabled={isTuning || session.game_over}
            gamepadConnected={gamepad.connected}
            selectedIndex={gamepad.selectedIndex}
            onSelectChoice={handleSelectChoice}
            onSendSpark={(text) => {
              if (ptt.recording) {
                ptt.cancelPtt();
              }
              void dispatchAction({ type: 'custom', text });
            }}
          />
        </div>
      </main>
    </div>
  );
}

export default App;
