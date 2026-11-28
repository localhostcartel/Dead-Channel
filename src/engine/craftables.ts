import type { CraftableDefinition } from '../../shared/types.ts';

export const CRAFTABLES: CraftableDefinition[] = [
  {
    id: 'Crowbar',
    name: 'Crowbar',
    description: 'Reinforced rebar pry-bar for forcing sealed bunker hatches.',
    scrapCost: 15,
    batteryCost: 0,
    effectSummary: '+Salvage yield, quiet bunker entry',
  },
  {
    id: 'Signal Booster',
    name: 'Signal Booster',
    description: 'Boosts your walkie-talkie range so her voice stays clear in deep cover.',
    scrapCost: 25,
    batteryCost: 10,
    effectSummary: '+Trust, unlocks clean extraction lock',
  },
  {
    id: 'Flare Gun',
    name: 'Flare Gun',
    description: 'Salvaged maritime launcher with two magnesium shells.',
    scrapCost: 30,
    batteryCost: 0,
    effectSummary: 'Deters Stalkers & signals evac chopper',
  },
];
