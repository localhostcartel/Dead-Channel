import { BatteryWarning, MapPin, Package, Plus } from 'lucide-react';
import type {
  CraftableDefinition,
  SurvivalStats,
} from '../../shared/types.ts';
import { CRAFTABLES } from '../engine/craftables.ts';

interface SurvivalSidebarProps {
  location: string;
  stats: SurvivalStats;
  inventory: string[];
  gameOver: boolean;
  onCraft: (tool: CraftableDefinition) => void;
}

const DISPLAY_ITEM_LABELS: Record<string, string> = {
  'Handheld Transceiver': 'Field Radio',
};

function formatItemName(item: string): string {
  return DISPLAY_ITEM_LABELS[item] ?? item;
}

export function SurvivalSidebar({
  location,
  stats,
  inventory,
  gameOver,
  onCraft,
}: SurvivalSidebarProps) {
  const isLowBattery = stats.battery < 30;
  const craftableReady = CRAFTABLES.filter(
    (tool) =>
      !gameOver &&
      !inventory.includes(tool.id) &&
      stats.scrap >= tool.scrapCost &&
      stats.battery > tool.batteryCost
  );

  return (
    <div className="plate-surface flex flex-wrap items-center justify-between gap-2 rounded-sm px-3 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="flex items-center gap-1 pr-1.5 font-mono text-[11px] text-[#a8a092]">
          <MapPin className="h-3 w-3 shrink-0 text-[#d98a2b]" />
          {location}
        </span>

        <span className="hidden h-3.5 w-px bg-[#35332d] sm:inline-block" />

        <Package className="ml-0.5 h-3 w-3 shrink-0 text-[#8a8275]" />
        {inventory.length === 0 ? (
          <span className="font-mono text-[11px] text-[#7e776b]">No gear</span>
        ) : (
          inventory.map((item) => (
            <span
              key={item}
              className="well-surface rounded-[2px] px-2 py-0.5 font-mono text-[11px] text-[#d5cdbf]"
            >
              {formatItemName(item)}
            </span>
          ))
        )}

        {craftableReady.map((tool) => (
          <button
            key={tool.id}
            type="button"
            onClick={() => onCraft(tool)}
            title={tool.description}
            className="inline-flex items-center gap-1 rounded-[2px] border border-[#8a571c] bg-[#2d2114] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#f0b463] transition hover:bg-[#3a2a19]"
          >
            <Plus className="h-2.5 w-2.5" />
            Craft {tool.name}
          </button>
        ))}
      </div>

      {isLowBattery && (
        <div
          className="flex items-center gap-1.5 rounded-[2px] border border-[#753222] bg-[#2b1915] px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#e08975]"
          role="status"
        >
          <span className="h-2 w-2 animate-ping rounded-full bg-[#b8442a]" />
          <BatteryWarning className="h-3 w-3" />
          Low Battery
        </div>
      )}
    </div>
  );
}
