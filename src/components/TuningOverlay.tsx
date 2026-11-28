import { useEffect, useState } from 'react';
import { Radio } from 'lucide-react';

interface BootAcquisitionScreenProps {
  onKeyRadio: () => void;
}

export function BootAcquisitionScreen({ onKeyRadio }: BootAcquisitionScreenProps) {
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setConnected(true), 800);
    return () => window.clearTimeout(timer);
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#171614]/95 p-6">
      <div className="plate-surface relative w-full max-w-md rounded-sm p-7 text-center">
        <span className="screw-head absolute left-2.5 top-2.5" aria-hidden="true" />
        <span className="screw-head absolute right-2.5 top-2.5" aria-hidden="true" />
        <span className="screw-head absolute bottom-2.5 left-2.5" aria-hidden="true" />
        <span className="screw-head absolute bottom-2.5 right-2.5" aria-hidden="true" />

        <div className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-sm border border-[#35332d] bg-[#131210] text-[#d98a2b]">
          <Radio className={`h-6 w-6 ${connected ? '' : 'animate-pulse'}`} />
        </div>

        <h1 className="font-mono text-lg font-bold tracking-[0.2em] text-[#e6dfd3]">
          DEAD CHANNEL
        </h1>

        <div className="mt-3 flex items-center justify-center gap-2 font-mono text-xs uppercase tracking-wider">
          <span
            className={`h-2 w-2 rounded-full ${
              connected ? 'bg-[#7b915c]' : 'bg-[#d98a2b] animate-pulse'
            }`}
          />
          <span className={connected ? 'text-[#b7c89c]' : 'text-[#e5a957]'}>
            {connected ? 'Voice line open' : 'Connecting...'}
          </span>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-[#a8a092]">
          {connected
            ? 'Someone is on the other end of the walkie-talkie. Open the speaker and talk back.'
            : 'Tuning through the static in the dark...'}
        </p>

        <button
          type="button"
          onClick={onKeyRadio}
          className="tactile-key mt-6 w-full rounded-sm border border-[#8a571c] bg-[#2d2114] px-5 py-3 font-mono text-xs font-bold uppercase tracking-[0.16em] text-[#f0b463] transition hover:bg-[#3a2a19]"
        >
          Press to Answer
        </button>
      </div>
    </div>
  );
}

interface FrequencyTuningOverlayProps {
  location: string;
}

export function FrequencyTuningOverlay({
  location,
}: FrequencyTuningOverlayProps) {
  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-16 z-40 flex justify-center px-4"
      role="status"
      aria-live="polite"
    >
      <div className="plate-surface flex items-center gap-2.5 rounded-sm px-4 py-2 font-mono text-xs text-[#e5a957] shadow-lg">
        <span className="h-2 w-2 animate-pulse rounded-full bg-[#d98a2b]" />
        <span>Connecting...</span>
        <span className="text-[#5a564d]">·</span>
        <span className="text-[#a8a092]">{location}</span>
      </div>
    </div>
  );
}
