import { MessageSquare, Sparkles } from 'lucide-react';
import type { ChoiceOption } from '../../shared/types.ts';

interface PromptSidePanelProps {
  choices: ChoiceOption[];
  disabled: boolean;
  gamepadConnected: boolean;
  selectedIndex: number;
  onSelectChoice: (index: number) => void;
  onSendSpark: (text: string) => void;
}

const STORY_SPARKS = [
  "Ask what she's not telling you",
  'Question why she knows this sector',
  'Refuse and go your own way',
  'Stay quiet and listen to the dark',
] as const;

export function PromptSidePanel({
  choices,
  disabled,
  gamepadConnected,
  selectedIndex,
  onSelectChoice,
  onSendSpark,
}: PromptSidePanelProps) {
  return (
    <aside className="plate-surface flex flex-col justify-between gap-4 rounded-sm p-3.5 lg:h-full lg:overflow-y-auto">
      <div className="space-y-4">
        <div className="flex items-center gap-2 border-b border-[#34322b] pb-2.5">
          <MessageSquare className="h-4 w-4 text-[#d98a2b]" />
          <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-[#e6dfd3]">
            Ideas to Say
          </h2>
        </div>

        {/* Top Section: Current Turn Dynamic Replies */}
        <div className="space-y-2">
          <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#8a8275]">
            Say or Click
          </div>
          <div className="space-y-2">
            {choices.map((choice, idx) => {
              const isPadSelected = gamepadConnected && selectedIndex === idx;
              return (
                <button
                  key={choice.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onSelectChoice(idx)}
                  className={`tactile-key flex w-full items-start gap-2.5 rounded-sm border px-3 py-2.5 text-left text-xs leading-snug transition ${
                    isPadSelected
                      ? 'border-[#d98a2b] bg-[#2d2114] text-[#f0b463]'
                      : 'border-[#333029] bg-[#161512] text-[#e6dfd3] hover:border-[#8a571c] hover:bg-[#1e1c17]'
                  } disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none`}
                >
                  <span className="mt-0.5 shrink-0 rounded-[2px] border border-[#35332d] bg-[#22211d] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#a8a092]">
                    {idx + 1}
                  </span>
                  <span>{choice.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Bottom Section: Static Plot-Twist Sparks */}
        <div className="space-y-2 border-t border-[#34322b] pt-3.5">
          <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#8a8275]">
            <Sparkles className="h-3 w-3 text-[#d98a2b]" />
            Push the Story
          </div>
          <div className="space-y-1.5">
            {STORY_SPARKS.map((spark) => (
              <button
                key={spark}
                type="button"
                disabled={disabled}
                onClick={() => onSendSpark(spark)}
                className="well-surface block w-full rounded-sm px-3 py-2 text-left text-xs text-[#cbc2b2] transition hover:border-[#8a571c] hover:bg-[#1c1a16] hover:text-[#f0b463] disabled:cursor-not-allowed disabled:opacity-50"
              >
                &ldquo;{spark}&rdquo;
              </button>
            ))}
          </div>
        </div>
      </div>

      <p className="border-t border-[#34322b] pt-2.5 text-[11px] leading-relaxed text-[#7e776b]">
        Speak freely into the mic in your own words, or click any line above to send it now.
      </p>
    </aside>
  );
}
