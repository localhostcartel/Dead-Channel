import {
  CheckCircle2,
  Flame,
  Hammer,
  MapPin,
  Package,
  Radio,
  Wrench,
} from 'lucide-react';
import type {
  CampaignAct,
  CraftableDefinition,
  SurvivalStats,
} from '../../shared/types.ts';
import { CRAFTABLES } from '../engine/craftables.ts';

interface SurvivalSidebarProps {
  act: CampaignAct;
  location: string;
  stats: SurvivalStats;
  inventory: string[];
  gameOver: boolean;
  onCraft: (tool: CraftableDefinition) => void;
}

const TOOL_ICONS: Record<CraftableDefinition['id'], typeof Hammer> = {
  Crowbar: Hammer,
  'Signal Booster': Radio,
  'Flare Gun': Flame,
};

const ACT_ROMAN: Record<CampaignAct, string> = {
  1: 'ACT I · CONTACT',
  2: 'ACT II · EXPLORATION',
  3: 'ACT III · EXTRACTION',
};

function getBatteryLed(battery: number): {
  ledClass: string;
  label: string;
  textClass: string;
} {
  if (battery < 20) {
    return {
      ledClass: 'bg-[#b8442a] animate-ping',
      label: 'CRITICAL CELL',
      textClass: 'text-[#e08975]',
    };
  }
  if (battery < 45) {
    return {
      ledClass: 'bg-[#d98a2b] animate-pulse',
      label: 'LOW CHARGE',
      textClass: 'text-[#e5a957]',
    };
  }
  return {
    ledClass: 'bg-[#7b915c]',
    label: 'CELL GOOD',
    textClass: 'text-[#b7c89c]',
  };
}

function getInterferenceProfile(threat: number): {
  barsLit: number;
  label: string;
  color: string;
} {
  if (threat >= 65) {
    return {
      barsLit: 5,
      label: 'HEAVY JAMMING',
      color: 'bg-[#b8442a]',
    };
  }
  if (threat >= 35) {
    return {
      barsLit: 3,
      label: 'MODERATE STATIC',
      color: 'bg-[#d98a2b]',
    };
  }
  return {
    barsLit: 1,
    label: 'QUIET BAND',
    color: 'bg-[#7b915c]',
  };
}

export function SurvivalSidebar({
  act,
  location,
  stats,
  inventory,
  gameOver,
  onCraft,
}: SurvivalSidebarProps) {
  const craftableIds = new Set<string>(CRAFTABLES.map((c) => c.id));
  const scavengedItems = inventory.filter((item) => !craftableIds.has(item));

  const batteryLed = getBatteryLed(stats.battery);
  const interference = getInterferenceProfile(stats.threat);

  return (
    <aside className="flex flex-col gap-3">
      {/* Hardware Status Plate */}
      <section className="plate-surface rounded-sm p-3.5">
        <div className="mb-3 flex items-center justify-between border-b border-[#34322b] pb-2">
          <span className="font-mono text-[11px] font-bold tracking-wider text-[#d98a2b]">
            {ACT_ROMAN[act]}
          </span>
          <span className="flex items-center gap-1 font-mono text-[10px] text-[#a8a092]">
            <MapPin className="h-3 w-3 text-[#d98a2b]" />
            {location}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          {/* Hardware Battery Lamp */}
          <div className="well-surface rounded-sm p-2.5">
            <div className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-[#8a8275]">
              Power Cell
            </div>
            <div className="flex items-center gap-2">
              <span className="relative flex h-3 w-3 shrink-0 items-center justify-center rounded-full border border-[#3a372f] bg-[#1b1a17]">
                <span className={`h-2 w-2 rounded-full ${batteryLed.ledClass}`} />
              </span>
              <span className={`font-mono text-[11px] font-semibold ${batteryLed.textClass}`}>
                {batteryLed.label}
              </span>
            </div>
          </div>

          {/* Signal Interference Bar */}
          <div className="well-surface rounded-sm p-2.5">
            <div className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-[#8a8275]">
              Interference
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-end gap-0.5" aria-label={interference.label}>
                {[1, 2, 3, 4, 5].map((lvl) => (
                  <span
                    key={lvl}
                    className={`w-1 rounded-[1px] ${
                      lvl <= interference.barsLit ? interference.color : 'bg-[#2c2a24]'
                    }`}
                    style={{ height: `${5 + lvl * 2}px` }}
                  />
                ))}
              </div>
              <span className="truncate font-mono text-[10px] text-[#cbc2b2]">
                {interference.label}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Field Pack: Craftable Tools (Qualitative Affordance Only) */}
      <section className="plate-surface rounded-sm p-3.5">
        <div className="mb-2.5 flex items-center justify-between border-b border-[#34322b] pb-2">
          <h2 className="flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-[#e6dfd3]">
            <Wrench className="h-3.5 w-3.5 text-[#d98a2b]" />
            Field Pack · Workbench
          </h2>
        </div>

        <div className="space-y-2">
          {CRAFTABLES.map((tool) => {
            const owned = inventory.includes(tool.id);
            const hasScrap = stats.scrap >= tool.scrapCost;
            const hasBattery = stats.battery > tool.batteryCost;
            const canAssemble = hasScrap && hasBattery;
            const Icon = TOOL_ICONS[tool.id];

            return (
              <div
                key={tool.id}
                className={`rounded-sm border p-2.5 transition-colors ${
                  owned
                    ? 'border-[#4c593a] bg-[#20241b]'
                    : 'well-surface'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          owned ? 'text-[#9ab079]' : 'text-[#d98a2b]'
                        }`}
                      />
                      <span className="text-xs font-semibold text-[#e6dfd3]">
                        {tool.name}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] leading-snug text-[#a8a092]">
                      {tool.description}
                    </p>
                  </div>

                  {owned ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-[2px] border border-[#4c593a] bg-[#262b1f] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#b7c89c]">
                      <CheckCircle2 className="h-3 w-3" />
                      PACKED
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={!canAssemble || gameOver}
                      onClick={() => onCraft(tool)}
                      className="tactile-key shrink-0 rounded-[2px] border border-[#8a571c] bg-[#2d2114] px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#f0b463] transition hover:bg-[#3a2a19] disabled:cursor-not-allowed disabled:border-[#2e2c26] disabled:bg-[#1c1b18] disabled:text-[#655f55] disabled:shadow-none"
                    >
                      ASSEMBLE
                    </button>
                  )}
                </div>

                {!owned && (
                  <div className="mt-1.5 font-mono text-[10px]">
                    {canAssemble ? (
                      <span className="text-[#b7c89c]">
                        Enough salvage in pack to assemble {tool.name}
                      </span>
                    ) : !hasScrap ? (
                      <span className="text-[#7e776b]">
                        Need more salvage to assemble {tool.name}
                      </span>
                    ) : (
                      <span className="text-[#d98a2b]">
                        Power cell too weak to wire {tool.name}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Scavenged Items */}
      <section className="plate-surface rounded-sm p-3.5">
        <div className="mb-2 flex items-center gap-1.5 border-b border-[#34322b] pb-1.5 font-mono text-xs font-bold uppercase tracking-wider text-[#d5cdbf]">
          <Package className="h-3.5 w-3.5 text-[#a8a092]" />
          Carried Gear &amp; Salvage
        </div>
        <div className="flex flex-wrap gap-1.5">
          {scavengedItems.length === 0 ? (
            <span className="font-mono text-xs text-[#7e776b]">Pack empty</span>
          ) : (
            scavengedItems.map((item) => (
              <span
                key={item}
                className="well-surface rounded-[2px] px-2 py-0.5 font-mono text-[11px] text-[#d5cdbf]"
              >
                {item}
              </span>
            ))
          )}
        </div>
      </section>
    </aside>
  );
}
