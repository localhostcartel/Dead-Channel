import { useEffect, useRef } from 'react';
import { Activity, Radio, Volume2 } from 'lucide-react';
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
    <div className="well-surface flex-1 overflow-y-auto rounded-sm p-3.5">
      <div className="space-y-3.5">
        {entries.map((entry) => (
          <div
            key={entry.id}
            className="plate-surface rounded-sm p-3.5 transition-colors"
          >
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-[#34322b] pb-2">
              <div className="flex items-center gap-2">
                <span className="well-surface rounded-[2px] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#a8a092]">
                  ACT {entry.act}
                </span>
                <span className="font-mono text-xs font-medium text-[#e6dfd3]">
                  &gt; {entry.playerAction}
                </span>
              </div>

              <span className="font-mono text-[10px] uppercase tracking-wide text-[#8a8275]">
                {entry.location}
              </span>
            </div>

            <div className="space-y-2.5">
              {entry.beats.map((beat, idx) => {
                const isOverseer = beat.speaker === 'Overseer';
                const isPlaying =
                  activeBeat?.entryId === entry.id &&
                  activeBeat?.beatIndex === idx;
                return (
                  <div
                    key={idx}
                    className={`flex gap-2.5 rounded-[2px] border px-2.5 py-2 transition-colors ${
                      isOverseer
                        ? 'border-[#333029] border-l-2 border-l-[#d98a2b] bg-[#1a1916]'
                        : 'border-[#2e2c26] border-l-2 border-l-[#7b7465] bg-[#161512]'
                    } ${
                      isPlaying
                        ? isOverseer
                          ? 'border-[#8a571c] bg-[#261f16]'
                          : 'border-[#6d6657] bg-[#1f1d18]'
                        : ''
                    }`}
                  >
                    <div className="mt-0.5 shrink-0">
                      {isOverseer ? (
                        <Radio
                          className={`h-3.5 w-3.5 text-[#d98a2b] ${
                            isPlaying ? 'animate-pulse' : ''
                          }`}
                        />
                      ) : (
                        <Activity
                          className={`h-3.5 w-3.5 text-[#9c9484] ${
                            isPlaying ? 'animate-pulse' : ''
                          }`}
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="mb-0.5 flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider">
                        <span
                          className={
                            isOverseer
                              ? 'font-bold text-[#d98a2b]'
                              : 'font-bold text-[#b8b0a0]'
                          }
                        >
                          {isOverseer ? 'OVERSEER' : 'REPEATER'}
                        </span>
                        <span className="text-[#787166]">[{beat.tone}]</span>
                        {isPlaying && (
                          <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#8a571c] bg-[#2d2114] px-1.5 py-0.5 text-[9px] font-bold text-[#f0b463]">
                            <Volume2 className="h-2.5 w-2.5 animate-pulse" />
                            ON AIR
                          </span>
                        )}
                      </div>
                      <p
                        className={`leading-relaxed ${
                          isOverseer
                            ? 'text-sm text-[#e6dfd3]'
                            : 'font-mono text-xs text-[#cbc2b2]'
                        }`}
                      >
                        {stripVocalTags(beat.text)}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        <div ref={bottomRef} />
      </div>
    </div>
  );
}
