import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Brain,
  Cpu,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  Terminal,
} from 'lucide-react';
import type { SessionLogRecord, SurvivalStats } from '../../shared/types.ts';

interface SessionSummaryItem {
  sessionId: string;
  createdAt: string;
  updatedAt: string;
  currentTurn: number;
  act: 1 | 2 | 3;
  location: string;
  lastTier: string;
  lastModel?: string;
  lastActiveModelTier?: string;
  seeded?: boolean;
  stats: SurvivalStats;
  game_over: boolean;
  ending_type: string;
  decisionCount: number;
}

const STAT_LABELS: Array<[keyof SurvivalStats, string, string]> = [
  ['scrap', 'Scrap', 'bg-amber-400'],
  ['rations', 'Rations', 'bg-emerald-400'],
  ['battery', 'Battery', 'bg-cyan-400'],
  ['trust', 'Trust', 'bg-indigo-400'],
  ['threat', 'Threat', 'bg-rose-500'],
];

function formatConfidence(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `${Math.round(value * 100)}%`;
}

export function DirectorView() {
  const [sessions, setSessions] = useState<SessionSummaryItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [followLatest, setFollowLatest] = useState(true);
  const [detail, setDetail] = useState<SessionLogRecord | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  const fetchDashboard = useCallback(async () => {
    try {
      const listResp = await fetch('/api/sessions', { cache: 'no-store' });
      if (!listResp.ok) {
        throw new Error(`HTTP ${listResp.status}`);
      }
      const listJson = (await listResp.json()) as { sessions: SessionSummaryItem[] };
      setSessions(listJson.sessions);

      const latestId = listJson.sessions[0]?.sessionId ?? null;
      const targetId = followLatest
        ? latestId
        : selectedId && listJson.sessions.some((s) => s.sessionId === selectedId)
          ? selectedId
          : latestId;

      if (targetId && targetId !== selectedId) {
        setSelectedId(targetId);
      }

      if (targetId) {
        const detailResp = await fetch(
          `/api/sessions/${encodeURIComponent(targetId)}`,
          { cache: 'no-store' }
        );
        if (detailResp.ok) {
          const detailJson = (await detailResp.json()) as { session: SessionLogRecord };
          setDetail(detailJson.session);
        }
      } else {
        setDetail(null);
      }

      setError(null);
      setLastUpdated(new Date().toLocaleTimeString());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach /api/sessions');
    }
  }, [followLatest, selectedId]);

  useEffect(() => {
    void fetchDashboard();
    const timer = window.setInterval(() => {
      void fetchDashboard();
    }, 1500);

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel('dead-channel-sync');
        channel.onmessage = () => {
          void fetchDashboard();
        };
      } catch {
        channel = null;
      }
    }

    return () => {
      window.clearInterval(timer);
      channel?.close();
    };
  }, [fetchDashboard]);

  const navigateToPlayer = () => {
    if (window.location.hash.startsWith('#/director')) {
      window.location.hash = '';
    } else {
      window.location.href = '/';
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="border-b border-zinc-800 bg-zinc-900/80 px-4 py-3">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Terminal className="h-5 w-5 text-amber-400" />
            <div>
              <h1 className="font-mono text-sm font-bold uppercase tracking-widest text-zinc-100">
                DEAD CHANNEL // DIRECTOR &amp; JUDGE TELEMETRY
              </h1>
              <p className="font-mono text-[11px] text-zinc-400">
                Hidden stats, Decisions API gate, active model tier, and campaign seed (live 1.5s poll + tab sync)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 font-mono text-xs">
            <span className="inline-flex items-center gap-1.5 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[10px] text-emerald-300">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
              LIVE{lastUpdated ? ` · ${lastUpdated}` : ''}
              {detail ? ` · T${detail.currentTurn}` : ''}
            </span>
            <button
              type="button"
              onClick={() => {
                setFollowLatest(true);
                if (sessions[0]?.sessionId) {
                  setSelectedId(sessions[0].sessionId);
                }
              }}
              className={`inline-flex items-center gap-1 rounded border px-2.5 py-1.5 text-[11px] transition ${
                followLatest
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                  : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-amber-500/50'
              }`}
            >
              {followLatest ? 'Auto-Following Latest' : 'Follow Latest'}
            </button>
            <button
              type="button"
              onClick={() => void fetchDashboard()}
              className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-zinc-200 hover:border-amber-500/50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={navigateToPlayer}
              className="inline-flex items-center gap-1 rounded border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-amber-200 hover:bg-amber-500/25"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Player Console
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-4 p-4 lg:grid-cols-12">
        {/* Session Selector */}
        <aside className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-900/60 p-3 lg:col-span-4">
          <div className="mb-2 flex items-center justify-between font-mono text-xs font-bold uppercase tracking-wider text-zinc-300">
            <span>Recent Sessions ({sessions.length})</span>
          </div>

          {error && (
            <div className="rounded border border-rose-500/40 bg-rose-500/10 p-2 font-mono text-xs text-rose-300">
              {error}
            </div>
          )}

          {sessions.length === 0 ? (
            <p className="py-6 text-center font-mono text-xs text-zinc-500">
              No turns logged yet. Play a turn in the Player Console to stream telemetry here.
            </p>
          ) : (
            <div className="space-y-2">
              {sessions.map((s) => {
                const active = s.sessionId === selectedId;
                return (
                  <button
                    key={s.sessionId}
                    type="button"
                    onClick={() => {
                      setFollowLatest(false);
                      setSelectedId(s.sessionId);
                    }}
                    className={`w-full rounded-md border p-3 text-left transition ${
                      active
                        ? 'border-amber-500/60 bg-amber-500/10'
                        : 'border-zinc-800 bg-zinc-950/70 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 font-mono text-xs">
                      <span className="font-bold text-zinc-100">{s.sessionId}</span>
                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-amber-300">
                        {s.lastActiveModelTier ?? s.lastTier}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-zinc-400">
                      <span>
                        Act {s.act} · Turn {s.currentTurn}
                      </span>
                      <span>{s.decisionCount} logs</span>
                    </div>
                    <div className="mt-1 truncate text-[11px] text-zinc-500">
                      {s.location}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        {/* Session Telemetry & Decision Log */}
        <section className="space-y-4 lg:col-span-8">
          {!detail ? (
            <div className="flex h-64 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900/40 font-mono text-xs text-zinc-500">
              Select a session to inspect hidden stats and decision history.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {/* Hidden Stats Snapshot */}
                <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-4">
                  <div className="mb-3 flex items-center justify-between font-mono text-xs font-bold uppercase tracking-wider text-zinc-200">
                    <span className="flex items-center gap-1.5">
                      <Activity className="h-4 w-4 text-amber-400" />
                      Hidden Stats ({detail.sessionId})
                    </span>
                    <span className="text-amber-300">
                      ACT {detail.act} · T{detail.currentTurn}
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {STAT_LABELS.map(([key, label, bar]) => (
                      <div key={key}>
                        <div className="mb-1 flex justify-between font-mono text-xs">
                          <span className="text-zinc-300">{label}</span>
                          <span className="font-bold text-zinc-100">
                            {detail.stats[key]}/100
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-zinc-800">
                          <div
                            className={`h-full rounded-full ${bar}`}
                            style={{ width: `${detail.stats[key]}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Inventory, Memory & Engine Status */}
                <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-900/70 p-4">
                  <div>
                    <div className="mb-1 flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-zinc-200">
                      <Cpu className="h-4 w-4 text-cyan-400" />
                      Active State &amp; Model Tier
                    </div>
                    <div className="font-mono text-xs text-zinc-400">
                      Location: <span className="text-zinc-200">{detail.location}</span>
                    </div>
                    <div className="mt-1 font-mono text-xs text-zinc-400">
                      Active Tier:{' '}
                      <span className="text-amber-300">
                        {detail.lastActiveModelTier ?? detail.lastTier}
                      </span>
                      {detail.lastModel && (
                        <span className="ml-1.5 text-zinc-500">({detail.lastModel})</span>
                      )}
                      {detail.game_over && (
                        <span className="ml-2 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-300">
                          {detail.ending_type}
                        </span>
                      )}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {detail.inventory.map((item) => (
                        <span
                          key={item}
                          className="rounded border border-zinc-700 bg-zinc-950 px-2 py-0.5 font-mono text-[11px] text-zinc-300"
                        >
                          {item}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="border-t border-zinc-800 pt-2.5">
                    <div className="mb-1.5 flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-zinc-200">
                      <Brain className="h-4 w-4 text-amber-400" />
                      Overseer Memory Facts
                    </div>
                    <ul className="space-y-1">
                      {detail.memory_facts.map((fact, idx) => (
                        <li
                          key={idx}
                          className="text-xs leading-snug text-zinc-300"
                        >
                          • {fact}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>

              {/* Hidden Campaign Seed (gemini-4-carbon) */}
              {detail.campaign_seed && (
                <div className="rounded-lg border border-amber-500/30 bg-zinc-900/70 p-4">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-mono text-xs font-bold uppercase tracking-wider text-amber-300">
                    <span className="flex items-center gap-1.5">
                      <KeyRound className="h-4 w-4" />
                      Hidden Sector 04 Campaign Seed
                    </span>
                    <span className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-300">
                      {detail.campaign_seed.source} · {detail.campaign_seed.model}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 font-mono text-xs text-zinc-300 md:grid-cols-3">
                    <div className="rounded border border-zinc-800 bg-zinc-950/70 p-2.5">
                      <div className="mb-1 text-[10px] uppercase text-zinc-500">
                        Overseer Motive
                      </div>
                      <p className="leading-relaxed">{detail.campaign_seed.overseer_motive}</p>
                    </div>
                    <div className="rounded border border-zinc-800 bg-zinc-950/70 p-2.5">
                      <div className="mb-1 text-[10px] uppercase text-zinc-500">
                        Sector Twist
                      </div>
                      <p className="leading-relaxed">{detail.campaign_seed.sector_twist}</p>
                    </div>
                    <div className="rounded border border-zinc-800 bg-zinc-950/70 p-2.5">
                      <div className="mb-1 text-[10px] uppercase text-zinc-500">
                        Bunker Secret
                      </div>
                      <p className="leading-relaxed">{detail.campaign_seed.bunker_secret}</p>
                    </div>
                  </div>
                </div>
              )}

              {/* Decision Timeline */}
              <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-4">
                <div className="mb-3 flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-wider text-zinc-200">
                  <ShieldAlert className="h-4 w-4 text-amber-400" />
                  Decision Timeline ({detail.decisions.length} turns)
                </div>

                <div className="space-y-2.5">
                  {[...detail.decisions].reverse().map((d, i) => (
                    <div
                      key={`${d.timestamp}-${i}`}
                      className="rounded-md border border-zinc-800 bg-zinc-950/80 p-3 font-mono text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 pb-1.5">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                            T{d.turn} · ACT {d.act}
                          </span>
                          <span className="text-zinc-200">{d.location}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[10px]">
                          <span
                            className={`rounded px-1.5 py-0.5 font-bold ${
                              d.action_status === 'VALID'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-amber-500/15 text-amber-300'
                            }`}
                          >
                            {d.action_status}
                          </span>
                          <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-cyan-300">
                            {d.active_model_tier ?? d.tier}
                            {d.model ? ` · ${d.model}` : ''}
                          </span>
                        </div>
                      </div>

                      <div className="mt-2 text-zinc-100">
                        &gt; {d.player_action}
                      </div>

                      {d.mara_reply && (
                        <div className="mt-1 text-[11px] leading-snug text-zinc-400">
                          Mara: {d.mara_reply}
                        </div>
                      )}

                      {/* Decisions API Pre-Gate Telemetry */}
                      {(d.decision_route || typeof d.decision_confidence === 'number') && (
                        <div className="mt-2 flex flex-wrap items-center gap-2 rounded border border-zinc-800/80 bg-zinc-900/60 px-2 py-1 text-[10px] text-zinc-300">
                          <span className="text-zinc-500">GATE:</span>
                          <span>
                            route=<strong className="text-amber-300">{d.decision_route ?? '—'}</strong>
                          </span>
                          <span>
                            conf=<strong className="text-zinc-100">{formatConfidence(d.decision_confidence)}</strong>
                          </span>
                          {d.suspicion_risk && (
                            <span>
                              suspicion=<strong className="text-zinc-100">{d.suspicion_risk}</strong>
                            </span>
                          )}
                          {typeof d.decision_latency_ms === 'number' && (
                            <span className="text-zinc-500">{d.decision_latency_ms}ms</span>
                          )}
                          {d.escalation_reason && (
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">
                              escalated: {d.escalation_reason}
                            </span>
                          )}
                        </div>
                      )}

                      <div className="mt-2 flex flex-wrap gap-2 text-[10px] text-zinc-400">
                        <span>Scrap: {d.stats.scrap} ({d.state_deltas.scrap >= 0 ? `+${d.state_deltas.scrap}` : d.state_deltas.scrap})</span>
                        <span>Rations: {d.stats.rations} ({d.state_deltas.rations >= 0 ? `+${d.state_deltas.rations}` : d.state_deltas.rations})</span>
                        <span>Battery: {d.stats.battery} ({d.state_deltas.battery >= 0 ? `+${d.state_deltas.battery}` : d.state_deltas.battery})</span>
                        <span>Trust: {d.stats.trust} ({d.state_deltas.trust >= 0 ? `+${d.state_deltas.trust}` : d.state_deltas.trust})</span>
                        <span>Threat: {d.stats.threat} ({d.state_deltas.threat >= 0 ? `+${d.state_deltas.threat}` : d.state_deltas.threat})</span>
                      </div>

                      {d.fallback_reason && (
                        <div className="mt-1.5 text-[10px] text-rose-300">
                          Fallback reason: {d.fallback_reason}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
