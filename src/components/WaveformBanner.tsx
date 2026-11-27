import { Radio, Volume2 } from 'lucide-react';
import type { CampaignAct, SceneMood } from '../../shared/types.ts';

interface WaveformBannerProps {
  mood: SceneMood;
  act: CampaignAct;
  location: string;
  transmitting: boolean;
  speaking?: boolean;
  recording?: boolean;
}

const MOOD_STYLES: Record<
  SceneMood,
  { bar: string; lamp: string; badge: string; label: string }
> = {
  calm: {
    bar: 'bg-[#7b915c]',
    lamp: 'bg-[#7b915c]',
    badge: 'text-[#b7c89c] border-[#4c593a] bg-[#262b1f]',
    label: 'CARRIER CLEAR',
  },
  tense: {
    bar: 'bg-[#d98a2b]',
    lamp: 'bg-[#d98a2b]',
    badge: 'text-[#e5a957] border-[#6d4b21] bg-[#2a2218]',
    label: 'STATIC INTERFERENCE',
  },
  danger: {
    bar: 'bg-[#b8442a]',
    lamp: 'bg-[#b8442a]',
    badge: 'text-[#e08975] border-[#6d2f21] bg-[#2b1a16]',
    label: 'PROXIMITY ALERT',
  },
  ending: {
    bar: 'bg-[#d98a2b]',
    lamp: 'bg-[#d98a2b]',
    badge: 'text-[#e6dfd3] border-[#6d4b21] bg-[#2a2218]',
    label: 'FINAL DISPATCH',
  },
};

const BAR_DELAYS = [0, 0.14, 0.28, 0.09, 0.35, 0.2, 0.42, 0.12, 0.31, 0.05, 0.26, 0.18, 0.38, 0.1];

export function WaveformBanner({
  mood,
  act,
  location,
  transmitting,
  speaking = false,
  recording = false,
}: WaveformBannerProps) {
  const style = MOOD_STYLES[mood];
  const isHot = transmitting || speaking || recording;

  const statusLabel = recording
    ? 'TX MIC LIVE'
    : transmitting
      ? 'TUNING BAND'
      : speaking
        ? 'VOICE CARRIER'
        : style.label;

  const activeLampClass = recording
    ? 'bg-[#d98a2b] animate-pulse'
    : transmitting
      ? 'bg-[#d98a2b] animate-pulse'
      : style.lamp;

  return (
    <div className="plate-surface flex flex-wrap items-center justify-between gap-3 rounded-sm px-3.5 py-2.5">
      <div className="flex items-center gap-3">
        <div className="well-surface relative flex h-9 w-9 items-center justify-center rounded-sm text-[#d98a2b]">
          <Radio className={`h-4 w-4 ${transmitting ? 'animate-pulse' : ''}`} />
          <span
            className={`absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border border-[#171614] ${activeLampClass}`}
          />
        </div>
        <div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs tracking-wider text-[#c5bdb0]">
            <span className="font-semibold text-[#e6dfd3]">BAND 7B · 148.725 MHz</span>
            <span className="text-[#5a564d]">|</span>
            <span className="font-medium text-[#d98a2b]">ACT {act}</span>
            <span className="text-[#5a564d]">|</span>
            <span className="text-[#a8a092]">{location}</span>
          </div>
          <div className="mt-1 flex items-center gap-2">
            <span
              className={`inline-flex items-center rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${
                recording
                  ? 'border-[#8a571c] bg-[#2d2114] text-[#f0b463]'
                  : style.badge
              }`}
            >
              {statusLabel}
            </span>
          </div>
        </div>
      </div>

      {/* Recessed analog VU level readout */}
      <div className="flex items-center gap-2">
        <Volume2 className="h-3.5 w-3.5 text-[#8a8275]" />
        <div
          className="well-surface flex h-7 items-center gap-1 rounded-sm px-2.5"
          aria-label="Radio signal meter"
        >
          {BAR_DELAYS.map((delay, idx) => (
            <span
              key={idx}
              className={`waveform-bar w-1 rounded-[1px] transition-colors ${
                recording ? 'bg-[#d98a2b]' : style.bar
              } ${isHot ? 'h-5 opacity-100' : 'h-3.5 opacity-70'}`}
              style={{
                animationDelay: `${delay}s`,
                animationDuration: isHot ? '0.45s' : mood === 'danger' ? '0.65s' : '1.25s',
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
