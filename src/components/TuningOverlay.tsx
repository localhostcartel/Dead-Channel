import { useEffect, useState } from 'react';
import { Radio } from 'lucide-react';
import type { CampaignAct } from '../../shared/types.ts';

interface BootAcquisitionScreenProps {
  onKeyRadio: () => void;
}

const SCAN_FREQUENCIES = [
  { freq: '144.050 MHz', label: 'DEAD BAND', locked: false },
  { freq: '145.820 MHz', label: 'ASH SCATTER', locked: false },
  { freq: '147.310 MHz', label: 'GHOST CARRIER', locked: false },
  { freq: '148.725 MHz', label: 'SECTOR 04 WATCHTOWER', locked: true },
];

const DIAL_TICKS = [144, 145, 146, 147, 148, 149, 150];
// Needle positions in % across 144..150 MHz corresponding to scan steps
const NEEDLE_PCT = [10, 31, 56, 78.75];

export function BootAcquisitionScreen({ onKeyRadio }: BootAcquisitionScreenProps) {
  const [step, setStep] = useState(0);

  useEffect(() => {
    const timers = [
      window.setTimeout(() => setStep(1), 420),
      window.setTimeout(() => setStep(2), 880),
      window.setTimeout(() => setStep(3), 1350),
    ];
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        onKeyRadio();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onKeyRadio]);

  const locked = step >= 3;
  const needleLeft = NEEDLE_PCT[Math.min(step, NEEDLE_PCT.length - 1)];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#171614]/95 p-6">
      <div className="plate-surface relative w-full max-w-lg rounded-sm p-6">
        {/* Corner hardware screws */}
        <span className="screw-head absolute left-2.5 top-2.5" aria-hidden="true" />
        <span className="screw-head absolute right-2.5 top-2.5" aria-hidden="true" />
        <span className="screw-head absolute bottom-2.5 left-2.5" aria-hidden="true" />
        <span className="screw-head absolute bottom-2.5 right-2.5" aria-hidden="true" />

        <div className="mb-5 flex items-center justify-between border-b border-[#34322b] pb-4 pt-1">
          <div className="flex items-center gap-3">
            <div className="well-surface flex h-10 w-10 items-center justify-center rounded-sm text-[#d98a2b]">
              <Radio className={`h-5 w-5 ${locked ? '' : 'animate-pulse'}`} />
            </div>
            <div>
              <h1 className="font-mono text-base font-bold tracking-[0.18em] text-[#e6dfd3]">
                DEAD CHANNEL
              </h1>
              <p className="font-mono text-[11px] uppercase tracking-wider text-[#d98a2b]">
                USFS-STYLE VHF TRANSCEIVER · SECTOR 04
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider">
            <span
              className={`h-2.5 w-2.5 rounded-full border border-[#171614] ${
                locked ? 'bg-[#7b915c]' : 'bg-[#d98a2b] animate-pulse'
              }`}
            />
            <span className={locked ? 'text-[#b7c89c]' : 'text-[#e5a957]'}>
              {locked ? 'LOCKED' : 'TUNING'}
            </span>
          </div>
        </div>

        {/* Analog Watchtower Frequency Dial */}
        <div className="well-surface mb-5 rounded-sm p-3.5">
          <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-[#8a8275]">
            <span>VHF BAND 7B DIAL</span>
            <span className="text-[#d98a2b]">
              {SCAN_FREQUENCIES[Math.min(step, 3)].freq}
            </span>
          </div>

          <div className="relative h-12 rounded-[2px] border border-[#322f28] bg-[#1b1915] px-3 pt-2">
            {/* Warm backlit amber scale glow */}
            <div
              className="pointer-events-none absolute inset-0 opacity-20"
              style={{
                background:
                  'radial-gradient(ellipse at center, #d98a2b 0%, transparent 72%)',
              }}
            />

            {/* Tick marks */}
            <div className="relative flex h-5 items-end justify-between border-b border-[#4c463a]">
              {DIAL_TICKS.map((mhz) => (
                <div key={mhz} className="flex flex-col items-center">
                  <span className="font-mono text-[9px] text-[#a8a092]">{mhz}</span>
                  <span className="mt-0.5 h-2 w-px bg-[#8a8275]" />
                </div>
              ))}
            </div>

            {/* Minor tick marks */}
            <div className="flex justify-between px-1 pt-0.5">
              {Array.from({ length: 25 }).map((_, i) => (
                <span key={i} className="h-1 w-px bg-[#4a463d]" />
              ))}
            </div>

            {/* Sweeping amber needle */}
            <div
              className="absolute bottom-1 top-1 w-0.5 bg-[#d98a2b] transition-all duration-300 ease-out"
              style={{ left: `${needleLeft}%` }}
            >
              <span className="absolute -left-[3px] top-0 h-2 w-2 rounded-[1px] bg-[#f0b463]" />
            </div>
          </div>
        </div>

        {/* Frequency Scan Log */}
        <div className="well-surface mb-5 space-y-1.5 rounded-sm p-3.5 font-mono text-xs">
          {SCAN_FREQUENCIES.slice(0, step + 1).map((item) => (
            <div
              key={item.freq}
              className={`flex items-center justify-between ${
                item.locked ? 'font-semibold text-[#b7c89c]' : 'text-[#8a8275]'
              }`}
            >
              <span>
                &gt; {item.freq} · {item.label}
              </span>
              <span>{item.locked ? 'CARRIER LOCK' : 'NO CARRIER'}</span>
            </div>
          ))}
        </div>

        <p className="mb-5 text-center text-xs leading-relaxed text-[#a8a092]">
          Emergency Band 7B established above the ash canopy. Key your handset to open speaker audio and reach the Sector 04 watchtower.
        </p>

        <button
          type="button"
          onClick={onKeyRadio}
          className="tactile-key w-full rounded-sm border border-[#8a571c] bg-[#2d2114] px-5 py-3 font-mono text-xs font-bold uppercase tracking-[0.16em] text-[#f0b463] transition hover:bg-[#3a2a19]"
        >
          Key Handset [Enter / Space]
        </button>
      </div>
    </div>
  );
}

interface FrequencyTuningOverlayProps {
  act: CampaignAct;
  location: string;
}

const FIELD_NOTES = [
  'INTERCEPTED WEATHER LOG: Ash ceiling thickening at 400m. Thermal scatter rising.',
  'FIELD NOTE · OVERSEER: Keep handheld cells warm inside your coat between calls.',
  'REPEATER LOG: Distant acoustic ping detected along Sector 04 ridge perimeter.',
  'SURVIVAL ADVISORY: Stalker sweeps intensify whenever open-air carriers stay lit too long.',
  'DISPATCH LOG: Evac Bird Echo-9 holding outside the storm wall awaiting transponder lock.',
];

export function FrequencyTuningOverlay({
  act,
  location,
}: FrequencyTuningOverlayProps) {
  const [noteIdx, setNoteIdx] = useState(() =>
    Math.floor(Math.random() * FIELD_NOTES.length)
  );
  const [freqOffset, setFreqOffset] = useState(725);

  useEffect(() => {
    const noteTimer = window.setInterval(() => {
      setNoteIdx((i) => (i + 1) % FIELD_NOTES.length);
    }, 2400);
    const freqTimer = window.setInterval(() => {
      setFreqOffset(715 + Math.floor(Math.random() * 21));
    }, 180);

    return () => {
      window.clearInterval(noteTimer);
      window.clearInterval(freqTimer);
    };
  }, []);

  const needlePct = 72 + ((freqOffset - 715) / 21) * 14;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#171614]/80 p-4"
      role="status"
      aria-live="polite"
    >
      <div className="plate-surface relative w-full max-w-md rounded-sm p-5">
        <span className="screw-head absolute left-2 top-2" aria-hidden="true" />
        <span className="screw-head absolute right-2 top-2" aria-hidden="true" />
        <span className="screw-head absolute bottom-2 left-2" aria-hidden="true" />
        <span className="screw-head absolute bottom-2 right-2" aria-hidden="true" />

        <div className="mb-3 flex items-center justify-between pt-0.5">
          <div className="flex items-center gap-2 font-mono text-xs font-bold tracking-wider text-[#d98a2b]">
            <Radio className="h-4 w-4 animate-pulse" />
            TUNING CARRIER · 148.{freqOffset} MHz
          </div>
          <span className="font-mono text-[10px] uppercase tracking-wider text-[#a8a092]">
            ACT {act}
          </span>
        </div>

        {/* Analog watchtower tuning scale */}
        <div className="well-surface relative mb-3 h-10 overflow-hidden rounded-sm px-3 pt-1.5">
          <div
            className="pointer-events-none absolute inset-0 opacity-20"
            style={{
              background:
                'radial-gradient(ellipse at center, #d98a2b 0%, transparent 72%)',
            }}
          />
          <div className="flex justify-between border-b border-[#4c463a] pb-1 font-mono text-[9px] text-[#8a8275]">
            <span>145</span>
            <span>146</span>
            <span>147</span>
            <span className="text-[#d98a2b]">148</span>
            <span>149</span>
          </div>
          <div className="flex justify-between pt-1">
            {Array.from({ length: 24 }).map((_, i) => (
              <span key={i} className="h-1.5 w-px bg-[#4a463d]" />
            ))}
          </div>
          <div
            className="absolute bottom-1 top-1 w-0.5 bg-[#d98a2b] transition-all duration-150"
            style={{ left: `${needlePct}%` }}
          />
        </div>

        <div className="well-surface rounded-sm p-3 font-mono text-[11px] leading-relaxed text-[#cbc2b2]">
          <div className="mb-1 text-[10px] uppercase tracking-wider text-[#8a8275]">
            {location}
          </div>
          {FIELD_NOTES[noteIdx]}
        </div>
      </div>
    </div>
  );
}
