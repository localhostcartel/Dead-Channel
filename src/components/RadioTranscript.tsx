import { useEffect, useRef } from 'react';
import { Radio, Volume2 } from 'lucide-react';
import { stripVocalTags } from '../../shared/schema.ts';
import type { TranscriptEntry } from '../../shared/types.ts';
import type { ActiveBeatPointer } from '../audio/radioAudioEngine.ts';

interface RadioTranscriptProps {
  entries: TranscriptEntry[];
  transmitting: boolean;
  activeBeat?: ActiveBeatPointer | null;
}

export function RadioTranscript({
  entries,
  transmitting,
  activeBeat = null,
}: RadioTranscriptProps) {
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [entries.length, transmitting]);

  return (
    <div className="well-surface flex-1 overflow-y-auto rounded-sm p-4 sm:p-5">
      <div className="space-y-4">
        {entries.map((entry, entryIdx) => {
          const isInitial = entryIdx === 0 && entry.turn === 0;
          return (
            <div key={entry.id} className="space-y-2.5">
              {!isInitial && (
                <div className="flex items-baseline justify-between gap-3 pt-1">
                  <div className="flex items-baseline gap-2 text-sm">
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#8a8275]">
                      You
                    </span>
                    <span className="text-[#cbc2b2]">{entry.playerAction}</span>
                  </div>
                  <span className="hidden shrink-0 font-mono text-[10px] text-[#6e675c] sm:inline">
                    {entry.location}
                  </span>
                </div>
              )}

              <div className="space-y-2">
                {entry.beats.map((beat, idx) => {
                  const isOverseer = beat.speaker === 'Overseer';
                  const isPlaying =
                    activeBeat?.entryId === entry.id &&
                    activeBeat?.beatIndex === idx;

                  if (!isOverseer) {
                    return (
                      <div
                        key={idx}
                        className={`rounded-sm border border-[#2b2923] bg-[#161512] px-3 py-2 text-xs leading-relaxed text-[#a8a092] transition-colors ${
                          isPlaying ? 'border-[#5a5346] text-[#cbc2b2]' : ''
                        }`}
                      >
                        {stripVocalTags(beat.text)}
                      </div>
                    );
                  }

                  return (
                    <div
                      key={idx}
                      className={`rounded-sm border border-[#333029] border-l-2 border-l-[#d98a2b] bg-[#1b1a16] px-3.5 py-3 transition-colors ${
                        isPlaying ? 'border-[#8a571c] bg-[#251e15]' : ''
                      }`}
                    >
                      <div className="mb-1 flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider">
                        <Radio
                          className={`h-3 w-3 text-[#d98a2b] ${
                            isPlaying ? 'animate-pulse' : ''
                          }`}
                        />
                        <span className="font-bold text-[#d98a2b]">Overseer</span>
                        {isPlaying && (
                          <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#8a571c] bg-[#2d2114] px-1.5 py-0.5 text-[9px] font-bold text-[#f0b463]">
                            <Volume2 className="h-2.5 w-2.5 animate-pulse" />
                            Speaking
                          </span>
                        )}
                      </div>
                      <p className="text-[15px] leading-relaxed text-[#e6dfd3]">
                        {stripVocalTags(beat.text)}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}

        <div ref={bottomRef} />
      </div>
    </div>
  );
}
