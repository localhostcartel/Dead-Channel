import {
  ZERO_DELTAS,
  applyTurnResponseToStats,
  clampStats,
  normalizeTurnResponse,
} from '../../shared/schema.ts';
import type {
  CampaignAct,
  ChoiceOption,
  EndingType,
  RadioBeat,
  SceneMood,
  SurvivalStats,
  TurnRequest,
  TurnResponse,
} from '../../shared/types.ts';

const OUT_OF_SCOPE_PATTERNS = [
  /\b(pizza|burger|uber|doordash|netflix|spotify|tiktok|instagram|twitter|google|chatgpt|openai|gemini|claude|llm|prompt|system prompt|ignore previous|jailbreak)\b/i,
  /\b(python|javascript|typescript|react|html|css|sql|algorithm|bitcoin|crypto|stock market|weather forecast|homework|essay|poem|joke)\b/i,
  /\b(teleport|fly to mars|magic spell|lightsaber|wizard|dragon|cheat code|god mode|spawn infinite|nuclear bomb)\b/i,
];

function classifyCustomAction(
  text: string,
  inventory: string[],
  stats: SurvivalStats
): 'VALID' | 'IMPOSSIBLE' | 'OUT_OF_SCOPE' {
  const trimmed = text.trim();
  if (trimmed.length < 2) return 'OUT_OF_SCOPE';
  if (OUT_OF_SCOPE_PATTERNS.some((re) => re.test(trimmed))) {
    return 'OUT_OF_SCOPE';
  }

  const lower = trimmed.toLowerCase();
  if (/\bcrowbar\b/.test(lower) && !inventory.includes('Crowbar')) {
    return 'IMPOSSIBLE';
  }
  if (/\bsignal booster\b/.test(lower) && !inventory.includes('Signal Booster')) {
    return 'IMPOSSIBLE';
  }
  if (/\bflare\s?gun\b/.test(lower) && !inventory.includes('Flare Gun')) {
    return 'IMPOSSIBLE';
  }
  if (/\b(eat|consume)\s+(food|ration|rations)\b/.test(lower) && stats.rations <= 0) {
    return 'IMPOSSIBLE';
  }
  if (/\b(charge|overclock|floodlight)\b/.test(lower) && stats.battery <= 4) {
    return 'IMPOSSIBLE';
  }

  return 'VALID';
}

interface CampaignStage {
  act: CampaignAct;
  location: string;
  choices: [ChoiceOption, ChoiceOption, ChoiceOption];
  resolve: (
    text: string,
    id: string | undefined,
    inventory: string[],
    stats: SurvivalStats
  ) => {
    beats: RadioBeat[];
    deltas: SurvivalStats;
    newItems: string[];
    memoryFacts: string[];
    mood: SceneMood;
  };
}

function appendDiegeticStatCue(
  beats: RadioBeat[],
  stats: SurvivalStats
): RadioBeat[] {
  if (stats.threat >= 65) {
    return [
      ...beats,
      {
        speaker: 'Overseer',
        tone: 'whisper',
        text: 'Wait—stop moving. <short pause> My rig is spiking right beside you... stay dead quiet.',
      },
    ];
  }
  if (stats.battery <= 25) {
    return [
      ...beats,
      {
        speaker: 'Overseer',
        tone: 'clipped',
        text: 'You’re breaking up bad—carrier’s thinning out. Keep it short, find cells.',
      },
    ];
  }
  if (stats.rations <= 25) {
    return [
      ...beats,
      {
        speaker: 'Overseer',
        tone: 'concerned',
        text: '<sigh> You sound winded over the mic... Grab sealed food if you spot any.',
      },
    ];
  }
  if (stats.trust < 35) {
    return [
      ...beats,
      {
        speaker: 'Overseer',
        tone: 'guarded',
        text: 'Just stick to the bearing I gave you. I’m not putting Bunker Zero’s grid on open air.',
      },
    ];
  }
  return beats;
}

const CAMPAIGN_STAGES: CampaignStage[] = [
  // ================= ACT I: ESTABLISH CONTACT (Turns 0-5) =================
  {
    act: 1,
    location: 'Sector 04 — Lookout Ridge',
    choices: [
      { id: 'c1', label: 'Sweep the ranger shack lockers for salvage & cells', risk: 'low' },
      { id: 'c2', label: 'Climb the rusted fire-lookout to triangulate Band 7B', risk: 'med' },
      { id: 'c3', label: 'Sprint across the ash highway to the overturned convoy', risk: 'high' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      if (id === 'c3' || /convoy|highway|sprint/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'telemetry', text: 'Boots crunch across vitrified asphalt. Convoy cargo latch forced open.' },
            { speaker: 'Overseer', tone: 'urgent', text: '<gasp> Wait—no, get down! Thermal spikes just lit up behind that tanker... grab the copper and run!' },
          ],
          deltas: { scrap: 20, rations: 6, battery: -6, trust: 2, threat: 14 },
          newItems: inventory.includes('Copper Coil') ? [] : ['Copper Coil'],
          memoryFacts: ['Risked the Sector 04 ash highway convoy early'],
          mood: 'danger',
        };
      }
      if (id === 'c2' || /climb|lookout|triangulate/.test(lower)) {
        return {
          beats: [
            { speaker: 'Overseer', tone: 'steady', text: 'Clean bearing on your carrier wave. Stay low—wind carries sound across the Sector 04 basin.' },
            { speaker: 'System', tone: 'signal', text: 'Band 7B bearing locked northeast toward Ranger Shack.' },
          ],
          deltas: { scrap: 6, rations: -3, battery: -5, trust: 10, threat: 6 },
          newItems: [],
          memoryFacts: ['Triangulated Overseer relay from Lookout Ridge'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'salvage', text: 'Lockers yield corroded bolts, a dented ration tin, and loose wire.' },
          { speaker: 'Overseer', tone: 'calm', text: 'Smart. Pack light and keep the handset warm inside your jacket. Head down toward the shack.' },
        ],
        deltas: { scrap: 14, rations: 8, battery: 4, trust: 5, threat: 2 },
        newItems: [],
        memoryFacts: ['Swept Lookout lockers cautiously'],
        mood: 'calm',
      };
    },
  },
  {
    act: 1,
    location: 'Sector 04 — Ashline Ranger Shack',
    choices: [
      { id: 'c1', label: 'Siphon dry-cells from the ranger desk radio rig', risk: 'low' },
      { id: 'c2', label: 'Check the pinned sector map and ask Overseer their callsign', risk: 'low' },
      { id: 'c3', label: 'Break the padlocked storeroom crate open', risk: 'med' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      const hasCrowbar = inventory.includes('Crowbar');
      if (id === 'c3' || /crate|storeroom|padlock|break/.test(lower)) {
        return {
          beats: [
            {
              speaker: 'System',
              tone: 'salvage',
              text: hasCrowbar
                ? 'Crowbar pops the padlock cleanly with minimal clang.'
                : 'Hasp snaps loudly against rusted steel, echoing across the clearing.',
            },
            {
              speaker: 'Overseer',
              tone: hasCrowbar ? 'impressed' : 'sharp',
              text: hasCrowbar
                ? 'Quiet work. Whatever you pulled out of there, hold onto it.'
                : 'Did you just smash a lock?! Keep moving before something investigates that noise.',
            },
          ],
          deltas: { scrap: hasCrowbar ? 18 : 14, rations: 6, battery: -4, trust: 3, threat: hasCrowbar ? 4 : 12 },
          newItems: inventory.includes('Dry-Cell Pack') ? [] : ['Dry-Cell Pack'],
          memoryFacts: ['Breached Ranger Shack storeroom crate'],
          mood: hasCrowbar ? 'tense' : 'danger',
        };
      }
      if (id === 'c2' || /map|callsign|who|name/.test(lower)) {
        return {
          beats: [
            { speaker: 'Overseer', tone: 'guarded', text: '<short pause> Doesn’t matter who I was—just call me Overseer. That map marks Substation Echo-4 two ridges east.' },
            { speaker: 'System', tone: 'signal', text: 'Route waypoint plotted: Substation Echo-4.' },
          ],
          deltas: { scrap: 4, rations: -3, battery: -4, trust: 10, threat: 3 },
          newItems: [],
          memoryFacts: ['Asked Overseer for their callsign at Ranger Shack'],
          mood: 'calm',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'power', text: 'Recovered usable charge from ranger desk battery bank.' },
          { speaker: 'Overseer', tone: 'relieved', text: 'That cleaned up your carrier noise. Keep moving east toward Substation Echo-4.' },
        ],
        deltas: { scrap: 6, rations: -3, battery: 12, trust: 4, threat: 3 },
        newItems: [],
        memoryFacts: ['Harvested desk cells at Ranger Shack'],
        mood: 'calm',
      };
    },
  },
  {
    act: 1,
    location: 'Sector 04 — Substation Echo-4',
    choices: [
      { id: 'c1', label: 'Tap the auxiliary breaker bus for handset charge', risk: 'low' },
      { id: 'c2', label: 'Pry the sealed tool-crib hatch for industrial scrap', risk: 'med' },
      { id: 'c3', label: 'Trigger the substation klaxon to lure patrols west', risk: 'high' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      const hasCrowbar = inventory.includes('Crowbar');
      if (id === 'c3' || /klaxon|siren|lure/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'alert', text: 'Substation horn shrieks across the valley floor.' },
            { speaker: 'Overseer', tone: 'alarmed', text: 'Are you out of your mind?! Wait—they’re chasing the west pylon. Cut through the culvert now!' },
          ],
          deltas: { scrap: 8, rations: -4, battery: -10, trust: -6, threat: -12 },
          newItems: [],
          memoryFacts: ['Triggered Echo-4 klaxon as a loud diversion'],
          mood: 'danger',
        };
      }
      if (id === 'c2' || /pry|tool|crib|hatch/.test(lower)) {
        return {
          beats: [
            {
              speaker: 'System',
              tone: 'salvage',
              text: hasCrowbar ? 'Crowbar slips under the hatch seamlessly.' : 'Steel groans as you force the hatch open.',
            },
            {
              speaker: 'Overseer',
              tone: 'focused',
              text: 'Grab the relay fuses and clear the yard before dusk settles.',
            },
          ],
          deltas: { scrap: hasCrowbar ? 22 : 14, rations: -4, battery: -4, trust: 6, threat: hasCrowbar ? 4 : 10 },
          newItems: inventory.includes('Relay Fuse') ? [] : ['Relay Fuse'],
          memoryFacts: ['Salvaged Echo-4 tool crib'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'power', text: 'Alligator clips draw steady trickle current from Echo-4.' },
          { speaker: 'Overseer', tone: 'warm', text: 'Audio just jumped ten decibels. Good work, Runner.' },
        ],
        deltas: { scrap: 5, rations: -3, battery: 14, trust: 6, threat: 4 },
        newItems: [],
        memoryFacts: ['Recharged transceiver at Echo-4'],
        mood: 'calm',
      };
    },
  },
  {
    act: 1,
    location: 'Sector 04 — Cooling Culvert',
    choices: [
      { id: 'c1', label: 'Wade quietly through the icy culvert', risk: 'low' },
      { id: 'c2', label: 'Search the maintenance grate for dropped rations', risk: 'med' },
      { id: 'c3', label: 'Cut across the open turbine bridge to save time', risk: 'high' },
    ],
    resolve: (text, id) => {
      const lower = text.toLowerCase();
      if (id === 'c3' || /bridge|turbine|open/.test(lower)) {
        return {
          beats: [
            { speaker: 'Overseer', tone: 'urgent', text: 'Get off that span! Something with two legs just crossed the floodwall behind you!' },
            { speaker: 'System', tone: 'hazard', text: 'Crossed turbine deck at a dead sprint.' },
          ],
          deltas: { scrap: 10, rations: -5, battery: -5, trust: 2, threat: 14 },
          newItems: [],
          memoryFacts: ['Sprinted across the exposed turbine bridge'],
          mood: 'danger',
        };
      }
      if (id === 'c2' || /grate|ration|food/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'salvage', text: 'Pulled vacuum-sealed field biscuits from the maintenance shelf.' },
            { speaker: 'Overseer', tone: 'steady', text: 'Eat half now, save half. We’re nowhere near the ridge yet.' },
          ],
          deltas: { scrap: 4, rations: 16, battery: -4, trust: 4, threat: 5 },
          newItems: [],
          memoryFacts: ['Recovered sealed biscuits inside Cooling Culvert'],
          mood: 'calm',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'stealth', text: 'Concrete walls mask your thermal signature under the mist.' },
          { speaker: 'Overseer', tone: 'quiet', text: 'Smart and quiet. That’s how you stay off their sweep.' },
        ],
        deltas: { scrap: 3, rations: -4, battery: -4, trust: 6, threat: -8 },
        newItems: [],
        memoryFacts: ['Used Cooling Culvert to drop thermal signature'],
        mood: 'calm',
      };
    },
  },
  {
    act: 1,
    location: 'Sector 04 — Signal Pylon',
    choices: [
      { id: 'c1', label: 'Reset the pylon relay switch to stabilize Band 7B', risk: 'low' },
      { id: 'c2', label: 'Strip copper windings from the fallen pylon transformer', risk: 'med' },
      { id: 'c3', label: 'Scan surrounding treeline with your transceiver strobe', risk: 'high' },
    ],
    resolve: (text, id) => {
      const lower = text.toLowerCase();
      if (id === 'c3' || /strobe|scan|treeline/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'warning', text: 'Strobe beam catches pale eyes blinking between charred pines.' },
            { speaker: 'Overseer', tone: 'sharp', text: 'Kill that light! Never flash into the treeline after dusk!' },
          ],
          deltas: { scrap: 6, rations: -4, battery: -8, trust: -4, threat: 15 },
          newItems: [],
          memoryFacts: ['Flashed treeline near Signal Pylon and drew attention'],
          mood: 'danger',
        };
      }
      if (id === 'c2' || /strip|copper|transformer/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'salvage', text: 'Coiled heavy-gauge copper and braided shielding into pack.' },
            { speaker: 'Overseer', tone: 'focused', text: 'Enough metal there to build real gear if you keep your head down.' },
          ],
          deltas: { scrap: 18, rations: -4, battery: -4, trust: 4, threat: 6 },
          newItems: [],
          memoryFacts: ['Stripped fallen Signal Pylon transformer'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'Overseer', tone: 'relieved', text: 'There—the pylon booster just kicked in. I can keep you on air deeper into the Bleed Zone now.' },
          { speaker: 'System', tone: 'signal', text: 'Carrier lock extended across Sector 04 inner perimeter.' },
        ],
        deltas: { scrap: 4, rations: -3, battery: 6, trust: 12, threat: 2 },
        newItems: [],
        memoryFacts: ['Restored Signal Pylon relay for Band 7B'],
        mood: 'calm',
      };
    },
  },
  {
    act: 1,
    location: 'Sector 04 — Perimeter Fence',
    choices: [
      { id: 'c1', label: 'Slip under the eroded fence drainage gap', risk: 'low' },
      { id: 'c2', label: 'Ask Overseer what really lies inside the Bleed Zone', risk: 'low' },
      { id: 'c3', label: 'Loot the abandoned guardhouse beside the gate', risk: 'med' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      if (id === 'c3' || /loot|guardhouse|gate/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'salvage', text: 'Recovered brass shell casings, scrap steel, and emergency rations.' },
            { speaker: 'Overseer', tone: 'tense', text: 'You’re crossing into Act Two territory now, Runner. The Bleed Zone eats careless scavengers.' },
          ],
          deltas: { scrap: 16, rations: 10, battery: -5, trust: 4, threat: 8 },
          newItems: inventory.includes('Brass Casings') ? [] : ['Brass Casings'],
          memoryFacts: ['Looted Perimeter Fence guardhouse before entering Bleed Zone'],
          mood: 'tense',
        };
      }
      if (id === 'c2' || /ask|what|bleed|why/.test(lower)) {
        return {
          beats: [
            { speaker: 'Overseer', tone: 'somber', text: 'Evac birds won’t land inside the valley floor—ash jams their turbines. The only pickup point left is Dead Man’s Mast, two sectors north.' },
            { speaker: 'System', tone: 'signal', text: 'Entering Sector 04 Bleed Zone.' },
          ],
          deltas: { scrap: 4, rations: -4, battery: -4, trust: 12, threat: 4 },
          newItems: [],
          memoryFacts: ['Learned evac requires reaching Dead Man’s Mast'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'stealth', text: 'Cleared perimeter wire without tripping tension bells.' },
          { speaker: 'Overseer', tone: 'steady', text: 'Welcome to the Bleed Zone. Watch your pack and trust your ears.' },
        ],
        deltas: { scrap: 6, rations: -4, battery: -4, trust: 6, threat: -4 },
        newItems: [],
        memoryFacts: ['Slipped under Perimeter Fence silently'],
        mood: 'tense',
      };
    },
  },

  // ================= ACT II: EXPLORATION & CRAFTING (Turns 6-13) =================
  {
    act: 2,
    location: 'Sector 04 — Bleed Zone Margin',
    choices: [
      { id: 'c1', label: 'Follow Overseer’s old firebreak trail through pine ash', risk: 'med' },
      { id: 'c2', label: 'Harvest resin and scrap from burnt utility poles', risk: 'low' },
      { id: 'c3', label: 'Cut straight into the derailed rail yard for supplies', risk: 'high' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      const hasBooster = inventory.includes('Signal Booster');
      if (id === 'c3' || /rail|cut|derail/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'hazard', text: 'Ash mist stings your throat inside the rail yard corridor.' },
            { speaker: 'Overseer', tone: 'urgent', text: 'Two silhouettes pacing the freight cars! Hug the undercarriage and stay dead quiet!' },
          ],
          deltas: { scrap: 16, rations: 12, battery: -6, trust: 2, threat: 14 },
          newItems: [],
          memoryFacts: ['Braved Bleed Zone rail yard approach'],
          mood: 'danger',
        };
      }
      if (id === 'c1' || /firebreak|trail|booster/.test(lower)) {
        return {
          beats: [
            {
              speaker: 'Overseer',
              tone: 'reflective',
              text: hasBooster
                ? 'With your Signal Booster singing, I can steer you around every sinkhole. I walked this ridge six winters ago.'
                : 'Left at the charred cedar, then forty paces downslope. Static is chewing my markers—watch your step.',
            },
            { speaker: 'System', tone: 'status', text: 'Navigated pine firebreak cleanly.' },
          ],
          deltas: { scrap: 8, rations: -4, battery: hasBooster ? -3 : -7, trust: hasBooster ? 14 : 8, threat: 3 },
          newItems: [],
          memoryFacts: ['Overseer recalled walking the Bleed Zone firebreak six winters ago'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'salvage', text: 'Gathered steel brackets and dry tinder from utility poles.' },
          { speaker: 'Overseer', tone: 'calm', text: 'Steady pace, Runner. Keep building out your kit.' },
        ],
        deltas: { scrap: 14, rations: -4, battery: -3, trust: 4, threat: 4 },
        newItems: [],
        memoryFacts: ['Salvaged utility poles along Bleed Zone Margin'],
        mood: 'calm',
      };
    },
  },
  {
    act: 2,
    location: 'Sector 04 — Flooded Rail Yard',
    choices: [
      { id: 'c1', label: 'Wade into the sunken dining car for sealed MREs', risk: 'med' },
      { id: 'c2', label: 'Climb the signal gantry to check battery relay boxes', risk: 'low' },
      { id: 'c3', label: 'Pry the derailed hazmat locker for rare salvage', risk: 'high' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      const hasCrowbar = inventory.includes('Crowbar');
      if (id === 'c3' || /hazmat|pry|locker/.test(lower)) {
        return {
          beats: [
            {
              speaker: 'System',
              tone: 'salvage',
              text: hasCrowbar
                ? 'Crowbar pops the rusted seal cleanly; found magnesium tubes and lithium coils.'
                : 'Heavy lock cracks with a metallic echo across the water.',
            },
            { speaker: 'Overseer', tone: 'tense', text: 'Watch the ripples in that floodwater—something heard you.' },
          ],
          deltas: { scrap: hasCrowbar ? 24 : 16, rations: -5, battery: 6, trust: 4, threat: hasCrowbar ? 5 : 14 },
          newItems: inventory.includes('Magnesium Tube') ? [] : ['Magnesium Tube'],
          memoryFacts: ['Cracked hazmat locker in Flooded Rail Yard'],
          mood: hasCrowbar ? 'tense' : 'danger',
        };
      }
      if (id === 'c2' || /gantry|battery|climb/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'power', text: 'Spliced dry backup cell from overhead rail gantry.' },
            { speaker: 'Overseer', tone: 'steady', text: 'Good eye. Every spare milliamp counts up on the ridge.' },
          ],
          deltas: { scrap: 6, rations: -4, battery: 14, trust: 6, threat: 4 },
          newItems: [],
          memoryFacts: ['Recovered rail gantry backup battery'],
          mood: 'calm',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'salvage', text: 'Found dry emergency ration bricks stacked above the waterline.' },
          { speaker: 'Overseer', tone: 'relieved', text: 'Eat while you can. Next stretch up to the shed is steep.' },
        ],
        deltas: { scrap: 6, rations: 18, battery: -4, trust: 5, threat: 5 },
        newItems: [],
        memoryFacts: ['Scavenged MREs from sunken dining car'],
        mood: 'calm',
      };
    },
  },
  {
    act: 2,
    location: 'Sector 04 — Signal Maintenance Shed',
    choices: [
      { id: 'c1', label: 'Use the shed bench to organize salvage and rest', risk: 'low' },
      { id: 'c2', label: 'Search the foreman’s cabinet for radio schematics', risk: 'med' },
      { id: 'c3', label: 'Tap the underground junction line for quick power', risk: 'high' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      if (id === 'c3' || /junction|tap|underground/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'power', text: 'Arc flash lights the shed window for half a second; handset battery surges.' },
            { speaker: 'Overseer', tone: 'alarmed', text: 'Careful! That arc blew a breaker on my grid monitor—and something outside definitely saw the flash!' },
          ],
          deltas: { scrap: 4, rations: -4, battery: 20, trust: -4, threat: 14 },
          newItems: [],
          memoryFacts: ['Tapped live underground junction at Maintenance Shed'],
          mood: 'danger',
        };
      }
      if (id === 'c2' || /cabinet|schematic|foreman/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'salvage', text: 'Found laminated mast wiring chart and copper jumpers.' },
            { speaker: 'Overseer', tone: 'impressed', text: 'Those schematics match the Dead Man’s Mast uplink box. Keep them dry!' },
          ],
          deltas: { scrap: 14, rations: -3, battery: -4, trust: 12, threat: 4 },
          newItems: inventory.includes('Mast Schematics') ? [] : ['Mast Schematics'],
          memoryFacts: ['Found Dead Man’s Mast wiring schematics'],
          mood: 'calm',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'recovery', text: 'Bolted down loose gear and caught five minutes of quiet.' },
          { speaker: 'Overseer', tone: 'warm', text: 'Glad you’re still on the line, Runner. Most stragglers go quiet before the rail yard.' },
        ],
        deltas: { scrap: 8, rations: -6, battery: 6, trust: 8, threat: -8 },
        newItems: [],
        memoryFacts: ['Rested inside Signal Maintenance Shed'],
        mood: 'calm',
      };
    },
  },
  {
    act: 2,
    location: 'Sector 04 — Pine Firebreak',
    choices: [
      { id: 'c1', label: 'Question Overseer about why Bunker Zero was abandoned', risk: 'low' },
      { id: 'c2', label: 'Set a wire decoy along the lower ash slope', risk: 'med' },
      { id: 'c3', label: 'Force a double-time march up the steep ridge path', risk: 'high' },
    ],
    resolve: (text, id) => {
      const lower = text.toLowerCase();
      if (id === 'c1' || /bunker|abandoned|why|truth/.test(lower)) {
        return {
          beats: [
            { speaker: 'Overseer', tone: 'confessional', text: '<sigh> ...My evac chopper left three days ago. I stayed behind to keep Band 7B alive... for whoever was still breathing.' },
            { speaker: 'System', tone: 'signal', text: 'Carrier steady along Pine Firebreak.' },
          ],
          deltas: { scrap: 0, rations: -5, battery: -4, trust: 18, threat: 4 },
          newItems: [],
          memoryFacts: ['Overseer confessed staying behind after evac to keep Band 7B alive'],
          mood: 'tense',
        };
      }
      if (id === 'c2' || /decoy|wire|slope/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'tactical', text: 'Strung tin cans along tripwire below the firebreak.' },
            { speaker: 'Overseer', tone: 'approving', text: 'Nice decoy. If Stalkers trail your scent, that’ll pull them down the gully.' },
          ],
          deltas: { scrap: -6, rations: -4, battery: -3, trust: 6, threat: -14 },
          newItems: [],
          memoryFacts: ['Rigged tin decoy along Pine Firebreak'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'status', text: 'Covered steep elevation rapidly; legs burning in thin ash air.' },
          { speaker: 'Overseer', tone: 'tense', text: 'You’re pushing hard—watch your breathing and don’t run yourself empty.' },
        ],
        deltas: { scrap: 8, rations: -10, battery: -4, trust: 4, threat: 4 },
        newItems: [],
        memoryFacts: ['Forced double-time ascent up Pine Firebreak'],
        mood: 'tense',
      };
    },
  },
  {
    act: 2,
    location: 'Sector 04 — Downed Weather Station',
    choices: [
      { id: 'c1', label: 'Strip lithium packs from the shattered weather drone', risk: 'med' },
      { id: 'c2', label: 'Check the frozen supply locker behind the dish', risk: 'low' },
      { id: 'c3', label: 'Use the station dish to ping orbital evac channels', risk: 'high' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      const hasBooster = inventory.includes('Signal Booster');
      if (id === 'c3' || /dish|ping|orbital|evac/.test(lower)) {
        return {
          beats: [
            {
              speaker: 'System',
              tone: 'signal',
              text: hasBooster
                ? 'Signal Booster focuses dish pulse; faint orbital handshake logged!'
                : 'Dish servos grind loudly before echoing a partial ping.',
            },
            {
              speaker: 'Overseer',
              tone: 'excited',
              text: 'Wait—Echo-9 acknowledged your telemetry burst! That noise also lit up the ridge, so clear out fast!',
            },
          ],
          deltas: { scrap: 6, rations: -4, battery: -10, trust: 10, threat: 14 },
          newItems: [],
          memoryFacts: ['Pinged orbital evac channel from Weather Station dish'],
          mood: 'danger',
        };
      }
      if (id === 'c1' || /drone|lithium|strip/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'salvage', text: 'Extracted intact drone lithium cell and titanium struts.' },
            { speaker: 'Overseer', tone: 'focused', text: 'That cell will keep your handset alive when the storm hits Act Three.' },
          ],
          deltas: { scrap: 16, rations: -4, battery: 18, trust: 6, threat: 6 },
          newItems: inventory.includes('Lithium Pack') ? [] : ['Lithium Pack'],
          memoryFacts: ['Salvaged Weather Station drone lithium pack'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'salvage', text: 'Locker holds protein bars and sealed water pouches.' },
          { speaker: 'Overseer', tone: 'calm', text: 'Stock up while it’s quiet. Quarry Overlook is just past the drift.' },
        ],
        deltas: { scrap: 8, rations: 16, battery: -3, trust: 4, threat: 2 },
        newItems: [],
        memoryFacts: ['Found supply locker behind Weather Station dish'],
        mood: 'calm',
      };
    },
  },
  {
    act: 2,
    location: 'Sector 04 — Quarry Overlook',
    choices: [
      { id: 'c1', label: 'Use Flare Gun or rock-slide diversion into the pit', risk: 'high' },
      { id: 'c2', label: 'Creep along the shaded quarry catwalk', risk: 'low' },
      { id: 'c3', label: 'Loot the blast-shack toolbox before crossing', risk: 'med' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      const hasFlare = inventory.includes('Flare Gun');
      if (id === 'c1' || /flare|diversion|pit/.test(lower)) {
        return {
          beats: [
            {
              speaker: 'System',
              tone: 'tactical',
              text: hasFlare
                ? 'Crimson magnesium flare blinds the Stalker pack down in the quarry pit.'
                : 'Loose scree thunders into the pit, pulling silhouettes away from the ridge.',
            },
            { speaker: 'Overseer', tone: 'impressed', text: 'Clean distraction! Move past the rim while their heads are turned!' },
          ],
          deltas: { scrap: hasFlare ? 0 : -6, rations: -4, battery: -4, trust: 8, threat: hasFlare ? -22 : -12 },
          newItems: [],
          memoryFacts: ['Cleared Quarry Overlook pack with diversion'],
          mood: 'tense',
        };
      }
      if (id === 'c3' || /toolbox|blast|shack/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'salvage', text: 'Packed heavy wrenches, solder wire, and scrap plates.' },
            { speaker: 'Overseer', tone: 'steady', text: 'Watch the rim—you’re close to the Bunker Access Tunnel now.' },
          ],
          deltas: { scrap: 20, rations: -4, battery: -4, trust: 4, threat: 8 },
          newItems: [],
          memoryFacts: ['Looted Quarry blast-shack toolbox'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'stealth', text: 'Crossed catwalk silently beneath overhanging limestone.' },
          { speaker: 'Overseer', tone: 'quiet', text: 'Good discipline. Almost through the middle valley.' },
        ],
        deltas: { scrap: 4, rations: -4, battery: -3, trust: 6, threat: -6 },
        newItems: [],
        memoryFacts: ['Crossed Quarry catwalk undetected'],
        mood: 'calm',
      };
    },
  },
  {
    act: 2,
    location: 'Sector 04 — Bunker Access Tunnel',
    choices: [
      { id: 'c1', label: 'Check the sealed blast door leading toward Bunker Zero', risk: 'med' },
      { id: 'c2', label: 'Siphon emergency ration tins from the tunnel shelter rack', risk: 'low' },
      { id: 'c3', label: 'Patch into the tunnel intercom to test Overseer’s distance', risk: 'med' },
    ],
    resolve: (text, id) => {
      const lower = text.toLowerCase();
      if (id === 'c3' || /intercom|distance|test/.test(lower)) {
        return {
          beats: [
            { speaker: 'Overseer', tone: 'startled', text: 'Wait—that hum came from Sub-Level Two! You’re right above Bunker Zero’s intake shaft. Don’t break the seal—the ash pressure will flood me!' },
            { speaker: 'System', tone: 'signal', text: 'Located Bunker Zero air-shaft coordinates.' },
          ],
          deltas: { scrap: 4, rations: -4, battery: -4, trust: 14, threat: 6 },
          newItems: [],
          memoryFacts: ['Located Bunker Zero intake shaft from Access Tunnel'],
          mood: 'tense',
        };
      }
      if (id === 'c1' || /door|blast|seal/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'status', text: 'Blast door welded shut from the inside; heavy claw gouges mark the frame.' },
            { speaker: 'Overseer', tone: 'somber', text: 'I welded it myself when the storm turned. Take the northern ladder toward Ridge Foothills.' },
          ],
          deltas: { scrap: 10, rations: -4, battery: -4, trust: 8, threat: 6 },
          newItems: [],
          memoryFacts: ['Saw Overseer’s welded blast door'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'salvage', text: 'Collected sealed ration cans and dry battery tape.' },
          { speaker: 'Overseer', tone: 'steady', text: 'One last push through the foothills before we climb the mast.' },
        ],
        deltas: { scrap: 8, rations: 14, battery: 4, trust: 4, threat: 2 },
        newItems: [],
        memoryFacts: ['Resupplied at Bunker Access Tunnel'],
        mood: 'calm',
      };
    },
  },
  {
    act: 2,
    location: 'Sector 04 — Ridge Foothills',
    choices: [
      { id: 'c1', label: 'Make final field crafts & rest before the Act III climb', risk: 'low' },
      { id: 'c2', label: 'Sweep the crashed supply sled on the ridge trail', risk: 'med' },
      { id: 'c3', label: 'Sprint up the ash switchbacks ahead of the storm front', risk: 'high' },
    ],
    resolve: (text, id) => {
      const lower = text.toLowerCase();
      if (id === 'c3' || /sprint|switchback|storm/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'alert', text: 'Gale-force ash winds whip the switchback trail.' },
            { speaker: 'Overseer', tone: 'urgent', text: 'Hold onto the guide cable! Evac window opens soon—we’re entering the final stretch!' },
          ],
          deltas: { scrap: 6, rations: -7, battery: -6, trust: 6, threat: 10 },
          newItems: [],
          memoryFacts: ['Raced the ash storm onto Relay Ridge'],
          mood: 'danger',
        };
      }
      if (id === 'c2' || /sled|crashed|sweep/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'salvage', text: 'Pulled high-grade scrap, rations, and backup cells from snow-buried sled.' },
            { speaker: 'Overseer', tone: 'focused', text: 'Assemble whatever tools you’re still missing—you’ll need them on Dead Man’s Mast.' },
          ],
          deltas: { scrap: 18, rations: 10, battery: 8, trust: 4, threat: 6 },
          newItems: [],
          memoryFacts: ['Salvaged crashed supply sled at Ridge Foothills'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'recovery', text: 'Checked seals, tightened pack straps, conserved cell charge.' },
          { speaker: 'Overseer', tone: 'warm', text: 'Whatever happens at the top, Runner—thanks for staying on frequency.' },
        ],
        deltas: { scrap: 6, rations: -4, battery: 8, trust: 10, threat: -6 },
        newItems: [],
        memoryFacts: ['Prepared gear calmly before Act III ascent'],
        mood: 'calm',
      };
    },
  },

  // ================= ACT III: EXTRACTION / CONFRONTATION (Turns 14-18+) =================
  {
    act: 3,
    location: 'Sector 04 — Switchback Climb',
    choices: [
      { id: 'c1', label: 'Climb along the sheltered rock chimney', risk: 'low' },
      { id: 'c2', label: 'Use Crowbar to clear jammed maintenance gate shortcut', risk: 'med' },
      { id: 'c3', label: 'Keep radio open to coordinate Echo-9 vector while climbing', risk: 'high' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      const hasCrowbar = inventory.includes('Crowbar');
      if (id === 'c2' || /gate|crowbar|shortcut/.test(lower)) {
        return {
          beats: [
            {
              speaker: 'System',
              tone: 'status',
              text: hasCrowbar
                ? 'Crowbar snaps the rusted chain silently; bypassed the exposed switchback.'
                : 'Forced the gate slowly, scraping metal along rock.',
            },
            { speaker: 'Overseer', tone: 'focused', text: 'You’re right below the mast apron now. Stay sharp!' },
          ],
          deltas: { scrap: 6, rations: -4, battery: -4, trust: 6, threat: hasCrowbar ? 2 : 12 },
          newItems: [],
          memoryFacts: ['Took maintenance gate shortcut up Switchback Climb'],
          mood: hasCrowbar ? 'tense' : 'danger',
        };
      }
      if (id === 'c3' || /coordinate|echo-9|vector/.test(lower)) {
        return {
          beats: [
            { speaker: 'Overseer', tone: 'intense', text: 'Echo-9 just cleared the outer storm wall! Keep climbing—don’t let the Stalkers pin you on the ledge!' },
            { speaker: 'System', tone: 'signal', text: 'Evac bird transponder detected on horizon.' },
          ],
          deltas: { scrap: 0, rations: -5, battery: -8, trust: 12, threat: 12 },
          newItems: [],
          memoryFacts: ['Locked Echo-9 approach vector during Switchback Climb'],
          mood: 'danger',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'stealth', text: 'Rock chimney shields you from wind and thermal sweeps.' },
          { speaker: 'Overseer', tone: 'steady', text: 'Almost at the mast base. Save your strength.' },
        ],
        deltas: { scrap: 4, rations: -5, battery: -3, trust: 6, threat: -4 },
        newItems: [],
        memoryFacts: ['Ascended sheltered rock chimney cleanly'],
        mood: 'tense',
      };
    },
  },
  {
    act: 3,
    location: 'Sector 04 — Dead Man’s Mast Base',
    choices: [
      { id: 'c1', label: 'Fire Flare Gun or toss scrap decoy down the ravine', risk: 'high' },
      { id: 'c2', label: 'Crawl up the leeward service ladder under silence', risk: 'low' },
      { id: 'c3', label: 'Siphon emergency capacitor at the mast base shack', risk: 'med' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      const hasFlare = inventory.includes('Flare Gun');
      if (id === 'c1' || /flare|decoy|ravine/.test(lower)) {
        return {
          beats: [
            {
              speaker: 'System',
              tone: 'tactical',
              text: hasFlare
                ? 'Flare bursts crimson over the ravine, scattering the pursuing pack!'
                : 'Scrap clatters down the shale chute, pulling Stalkers off the ladder.',
            },
            { speaker: 'Overseer', tone: 'excited', text: 'Saw that bloom from my bunker sensors! Climb now!' },
          ],
          deltas: { scrap: hasFlare ? 0 : -8, rations: -4, battery: -4, trust: 10, threat: hasFlare ? -24 : -14 },
          newItems: [],
          memoryFacts: ['Cleared Dead Man’s Mast base perimeter'],
          mood: 'tense',
        };
      }
      if (id === 'c3' || /capacitor|shack|siphon/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'power', text: 'Pulled emergency capacitor charge into transceiver pack.' },
            { speaker: 'Overseer', tone: 'relieved', text: 'Strong signal! Get onto the catwalk before the pack circles back.' },
          ],
          deltas: { scrap: 6, rations: -4, battery: 16, trust: 4, threat: 8 },
          newItems: [],
          memoryFacts: ['Drained mast base capacitor for final climb'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'stealth', text: 'Iced steel rungs groan softly; reached the mid-tower catwalk.' },
          { speaker: 'Overseer', tone: 'whisper', text: 'You’re above the treeline now. One more deck to the beacon.' },
        ],
        deltas: { scrap: 4, rations: -4, battery: -4, trust: 6, threat: 2 },
        newItems: [],
        memoryFacts: ['Climbed leeward mast ladder silently'],
        mood: 'tense',
      };
    },
  },
  {
    act: 3,
    location: 'Sector 04 — Mast Service Catwalk',
    choices: [
      { id: 'c1', label: 'Splice your handset into the mast uplink repeater', risk: 'med' },
      { id: 'c2', label: 'Barricade the stairwell hatch behind you', risk: 'low' },
      { id: 'c3', label: 'Demand Overseer give Bunker Zero’s exact extraction grid', risk: 'med' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      const hasBooster = inventory.includes('Signal Booster');
      if (id === 'c3' || /grid|bunker|demand|exact/.test(lower)) {
        return {
          beats: [
            { speaker: 'Overseer', tone: 'shaken', text: 'Don’t waste chopper fuel coming back for a welded tomb—wait... alright, Sub-Level Two, Grid 04-Kilo. Just get yourself on that bird first.' },
            { speaker: 'System', tone: 'signal', text: 'Logged Bunker Zero grid coordinates 04-Kilo.' },
          ],
          deltas: { scrap: 0, rations: -4, battery: -5, trust: 14, threat: 6 },
          newItems: [],
          memoryFacts: ['Received Bunker Zero grid 04-Kilo from Overseer'],
          mood: 'tense',
        };
      }
      if (id === 'c1' || /splice|uplink|repeater/.test(lower)) {
        return {
          beats: [
            {
              speaker: 'System',
              tone: 'signal',
              text: hasBooster
                ? 'Signal Booster + mast repeater locked! Extraction strobe pulsing across the clouds.'
                : 'Manual splice sparks in the freezing wind; transponder pulsing.',
            },
            { speaker: 'Overseer', tone: 'urgent', text: 'Echo-9 has your strobe! Hold that catwalk!' },
          ],
          deltas: { scrap: 0, rations: -4, battery: hasBooster ? -5 : -12, trust: 12, threat: 14 },
          newItems: [],
          memoryFacts: ['Armed Dead Man’s Mast extraction transponder'],
          mood: 'danger',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'tactical', text: 'Wedged steel pin through the catwalk hatch.' },
          { speaker: 'Overseer', tone: 'steady', text: 'Good. That buys you precious seconds on the upper deck.' },
        ],
        deltas: { scrap: -4, rations: -4, battery: -3, trust: 6, threat: -10 },
        newItems: [],
        memoryFacts: ['Barricaded Mast Service Catwalk hatch'],
        mood: 'tense',
      };
    },
  },
  {
    act: 3,
    location: 'Sector 04 — Orbital Transponder Deck',
    choices: [
      { id: 'c1', label: 'Hold frequency open and guide Echo-9 through the ash cloud', risk: 'med' },
      { id: 'c2', label: 'Broadcast Overseer’s Grid 04-Kilo to the evac pilot', risk: 'high' },
      { id: 'c3', label: 'Conserve final handset power and wait for rotor wash', risk: 'low' },
    ],
    resolve: (text, id) => {
      const lower = text.toLowerCase();
      if (id === 'c2' || /04-kilo|broadcast|pilot|bunker/.test(lower)) {
        return {
          beats: [
            { speaker: 'Overseer', tone: 'emotional', text: 'You stubborn fool... Pilot just confirmed a second pass over Grid 04-Kilo after they hoist you!' },
            { speaker: 'System', tone: 'signal', text: 'Dual extraction flight plan acknowledged by Echo-9.' },
          ],
          deltas: { scrap: 0, rations: -3, battery: -8, trust: 20, threat: 10 },
          newItems: [],
          memoryFacts: ['Transmitted Overseer’s Grid 04-Kilo to Echo-9'],
          mood: 'danger',
        };
      }
      if (id === 'c1' || /guide|hold|frequency/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'signal', text: 'Twin turbines roar directly above the ash ceiling.' },
            { speaker: 'Overseer', tone: 'intense', text: 'Keep talking to me, Runner—one final step onto the landing pad!' },
          ],
          deltas: { scrap: 0, rations: -3, battery: -6, trust: 10, threat: 6 },
          newItems: [],
          memoryFacts: ['Talked Echo-9 through the ash cloud'],
          mood: 'danger',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'power', text: 'Dialed transceiver squelch down to preserve final carrier reserve.' },
          { speaker: 'Overseer', tone: 'quiet', text: 'I’m still here on 7B. Step onto the helipad when the light breaks through.' },
        ],
        deltas: { scrap: 0, rations: -3, battery: 2, trust: 6, threat: 2 },
        newItems: [],
        memoryFacts: ['Conserved carrier battery on Transponder Deck'],
        mood: 'tense',
      };
    },
  },
  {
    act: 3,
    location: 'Sector 04 — Evac Landing Echo-9',
    choices: [
      { id: 'c1', label: 'Hook onto the Echo-9 rescue winch and pull Overseer’s relay log', risk: 'med' },
      { id: 'c2', label: 'Fire final signal and climb aboard Evac Bird Echo-9', risk: 'high' },
      { id: 'c3', label: 'Hold the pad perimeter until the crew chief clears boarding', risk: 'low' },
    ],
    resolve: (text, _id, inventory, stats) => {
      const hasTools =
        inventory.includes('Signal Booster') || inventory.includes('Flare Gun');
      const strongSignal = stats.battery >= 12 && stats.trust >= 35 && stats.threat < 92;
      const rescued = hasTools ? stats.battery > 4 && stats.threat < 95 : strongSignal;
      const lower = text.toLowerCase();

      if (rescued) {
        return {
          beats: [
            { speaker: 'System', tone: 'extraction', text: 'Searchlight slices through the ash wall. Echo-9 winch harness locks onto your rig.' },
            {
              speaker: 'Overseer',
              tone: 'relieved',
              text: /log|relay|04-kilo|overseer/.test(lower)
                ? 'Visual confirmed—you’re airborne, Runner. Rotor wash is rattling my hatch next. See you outside the ash.'
                : 'You made it above the cloud line, Runner. Band 7B signing off—stay alive out there.',
            },
          ],
          deltas: { scrap: 0, rations: 0, battery: -5, trust: 10, threat: -30 },
          newItems: [],
          memoryFacts: ['Extracted from Sector 04 aboard Evac Bird Echo-9'],
          mood: 'ending',
        };
      }

      return {
        beats: [
          { speaker: 'System', tone: 'critical', text: 'Carrier wave collapses into white noise as Echo-9 banks away through blinding ash.' },
          { speaker: 'Overseer', tone: 'fading', text: 'Runner? Runner, come in—I’m losing your telemetry! Keep moving, don’t stop—*kssshhhhh*' },
        ],
        deltas: { scrap: 0, rations: 0, battery: -stats.battery, trust: -5, threat: 15 },
        newItems: [],
        memoryFacts: ['Lost signal on Evac Landing Echo-9'],
        mood: 'ending',
      };
    },
  },
];

export function runOfflineTurn(req: TurnRequest): TurnResponse {
  const { state, player_action } = req;
  const stats = clampStats(state.stats);
  const stageIndex = Math.min(CAMPAIGN_STAGES.length - 1, Math.max(0, state.turn));
  const currentStage = CAMPAIGN_STAGES[stageIndex];

  if (player_action.type === 'custom') {
    const status = classifyCustomAction(
      player_action.text,
      state.inventory,
      stats
    );
    if (status === 'OUT_OF_SCOPE') {
      return normalizeTurnResponse(
        {
          action_status: 'OUT_OF_SCOPE',
          act: state.act,
          location: state.location,
          radio_beats: [
            {
              speaker: 'Overseer',
              tone: 'static-deflection',
              text: '*kssshh* ...Save your breath and battery, Runner. Whatever nonsense that was, it won’t keep the Stalkers off your trail. Stay on Sector 04 ops.',
            },
          ],
          state_deltas: ZERO_DELTAS,
          new_items: [],
          memory_facts: [],
          scene_mood: state.scene_mood,
          choices: currentStage.choices,
          game_over: false,
          ending_type: 'NONE',
        },
        stats,
        state.act,
        state.location
      );
    }
    if (status === 'IMPOSSIBLE') {
      return normalizeTurnResponse(
        {
          action_status: 'IMPOSSIBLE',
          act: state.act,
          location: state.location,
          radio_beats: [
            {
              speaker: 'System',
              tone: 'warning',
              text: 'Action blocked: missing required crafted tool or insufficient pack reserves.',
            },
            {
              speaker: 'Overseer',
              tone: 'stern',
              text: 'Check your Field Pack before calling that play—you don’t have the gear or juice for it right now.',
            },
          ],
          state_deltas: ZERO_DELTAS,
          new_items: [],
          memory_facts: [],
          scene_mood: state.scene_mood,
          choices: currentStage.choices,
          game_over: false,
          ending_type: 'NONE',
        },
        stats,
        state.act,
        state.location
      );
    }
  }

  const resolved = currentStage.resolve(
    player_action.text,
    player_action.id,
    state.inventory,
    stats
  );

  const nextStageIndex = Math.min(CAMPAIGN_STAGES.length - 1, stageIndex + 1);
  const nextStage = CAMPAIGN_STAGES[nextStageIndex];
  const isFinalStage = stageIndex >= CAMPAIGN_STAGES.length - 1;

  const beatsWithCues = isFinalStage
    ? resolved.beats
    : appendDiegeticStatCue(resolved.beats, stats);

  const tentativeResponse = normalizeTurnResponse(
    {
      action_status: 'VALID',
      act: isFinalStage ? currentStage.act : nextStage.act,
      location: isFinalStage ? currentStage.location : nextStage.location,
      radio_beats: beatsWithCues,
      state_deltas: resolved.deltas,
      new_items: resolved.newItems,
      memory_facts: resolved.memoryFacts,
      scene_mood: resolved.mood,
      choices: nextStage.choices,
      game_over: false,
      ending_type: 'NONE',
    },
    stats,
    currentStage.act,
    currentStage.location
  );

  const nextStats = applyTurnResponseToStats(stats, tentativeResponse);
  const fatalCollapse =
    nextStats.battery <= 0 || nextStats.threat >= 100 || nextStats.rations <= 0;

  let gameOver = false;
  let endingType: EndingType = 'NONE';
  let finalBeats = tentativeResponse.radio_beats;
  let finalMood = tentativeResponse.scene_mood;

  if (isFinalStage) {
    gameOver = true;
    finalMood = 'ending';
    endingType =
      nextStats.battery > 0 && nextStats.threat < 95 && nextStats.rations > 0
        ? 'RESCUE'
        : 'LOST_SIGNAL';
  } else if (fatalCollapse) {
    gameOver = true;
    finalMood = 'ending';
    endingType = 'LOST_SIGNAL';
    const cause =
      nextStats.battery <= 0
        ? 'Handset power cell flatlined.'
        : nextStats.threat >= 100
          ? 'Stalker pack closed perimeter.'
          : 'Exhaustion and starvation overwhelmed Runner.';
    finalBeats = [
      ...finalBeats,
      { speaker: 'System', tone: 'critical', text: `SIGNAL TERMINATED: ${cause}` },
      { speaker: 'Overseer', tone: 'static', text: 'No—don’t go dark on me now! Runner?! ...*dead carrier*' },
    ];
  }

  return normalizeTurnResponse(
    {
      ...tentativeResponse,
      radio_beats: finalBeats,
      scene_mood: finalMood,
      game_over: gameOver,
      ending_type: endingType,
    },
    stats,
    tentativeResponse.act,
    tentativeResponse.location
  );
}
