import { Gamepad2, History, Radio, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import type { SceneMood } from '../../shared/types.ts';

interface WaveformBannerProps {
  mood: SceneMood;
  transmitting: boolean;
  speaking?: boolean;
  recording?: boolean;
  muted: boolean;
  resumableId: string | null;
  gamepadConnected: boolean;
  gamepadName: string | null;
  onToggleMute: () => void;
  onResumePrevious: () => void;
  onNewRun: () => void;
}

const MOOD_STYLES: Record<SceneMood, { bar: string; lamp: string; label: string }> = {
  calm: {
    bar: 'bg-[#7b915c]',
    lamp: 'bg-[#7b915c]',
    label: 'Clear',
  },
  tense: {
    bar: 'bg-[#d98a2b]',
    lamp: 'bg-[#d98a2b]',
    label: 'Open',
  },
  danger: {
    bar: 'bg-[#b8442a]',
    lamp: 'bg-[#b8442a]',
    label: 'Danger',
  },
  ending: {
    bar: 'bg-[#d98a2b]',
    lamp: 'bg-[#d98a2b]',
    label: 'Final',
  },
};

const BAR_DELAYS = [0, 0.14, 0.28, 0.09, 0.35, 0.2, 0.42, 0.12, 0.31, 0.05];

export function WaveformBanner({
  mood,
  transmitting,
  speaking = false,
  recording = false,
  muted,
  resumableId,
  gamepadConnected,
  gamepadName,
  onToggleMute,
  onResumePrevious,
  onNewRun,
}: WaveformBannerProps) {
  const style = MOOD_STYLES[mood];
  const isHot = transmitting || speaking || recording;

  const statusLabel = recording
    ? 'Listening'
    : transmitting
      ? 'Connecting'
      : speaking
        ? 'Speaking'
        : style.label;

  const activeLampClass =
    recording || transmitting || speaking ? 'bg-[#d98a2b] animate-pulse' : style.lamp;

  return (
    <header className="plate-surface flex flex-wrap items-center justify-between gap-3 rounded-sm px-3.5 py-2.5">
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2">
          <Radio className="h-4 w-4 text-[#d98a2b]" />
          <h1 className="font-mono text-sm font-bold tracking-[0.18em] text-[#e6dfd3]">
            DEAD CHANNEL
          </h1>
        </div>

        <span className="flex items-center gap-1.5 rounded-sm border border-[#32302a] bg-[#161512] px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#c5bdb0]">
          <span className={`h-2 w-2 rounded-full ${activeLampClass}`} />
          {statusLabel}
        </span>

        {/* Subtle live voice waveform */}
        <div
          className="well-surface hidden h-6 items-center gap-1 rounded-sm px-2 sm:flex"
          aria-label="Live voice waveform"
        >
          {BAR_DELAYS.map((delay, idx) => (
            <span
              key={idx}
              className={`waveform-bar w-0.5 rounded-[1px] transition-colors ${
                recording ? 'bg-[#d98a2b]' : style.bar
              } ${isHot ? 'h-4 opacity-100' : 'h-2.5 opacity-55'}`}
              style={{
                animationDelay: `${delay}s`,
                animationDuration: isHot ? '0.42s' : mood === 'danger' ? '0.7s' : '1.35s',
              }}
            />
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {gamepadConnected && (
          <span
            className="flex items-center gap-1 rounded-sm border border-[#4c593a] bg-[#20241b] px-2 py-1 font-mono text-[10px] text-[#b7c89c]"
            title={gamepadName ?? 'Gamepad connected'}
          >
            <Gamepad2 className="h-3.5 w-3.5" />
            PAD
          </span>
        )}

        <div className="well-surface flex items-center overflow-hidden rounded-sm font-mono text-[11px]">
          {resumableId && (
            <>
              <button
                type="button"
                onClick={onResumePrevious}
                title={`Resume previous session ${resumableId}`}
                className="flex items-center gap-1 px-2.5 py-1 text-[#cbc2b2] transition hover:bg-[#2c2a24]"
              >
                <History className="h-3 w-3" />
                Resume
              </button>
              <span className="h-3.5 w-px bg-[#35332d]" />
            </>
          )}
          <button
            type="button"
            onClick={onNewRun}
            className="flex items-center gap-1 px-2.5 py-1 text-[#e5a957] transition hover:bg-[#2c2a24]"
          >
            <RotateCcw className="h-3 w-3" />
            New Run
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleMute}
          className={`tactile-key flex items-center gap-1.5 rounded-sm border px-2.5 py-1 font-mono text-[11px] transition ${
            muted
              ? 'border-[#753222] bg-[#2b1915] text-[#e08975]'
              : 'border-[#35332d] bg-[#22211d] text-[#e6dfd3] hover:border-[#8a571c]'
          }`}
          title={muted ? 'Unmute radio audio' : 'Mute radio audio'}
        >
          {muted ? (
            <VolumeX className="h-3.5 w-3.5" />
          ) : (
            <Volume2 className="h-3.5 w-3.5 text-[#d98a2b]" />
          )}
          {muted ? 'Muted' : 'Mute'}
        </button>
      </div>
    </header>
  );
}
