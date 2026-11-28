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
        text: 'Wait—stop moving. <short pause> Something’s right outside your cover... stay dead quiet.',
      },
    ];
  }
  if (stats.battery <= 25) {
    return [
      ...beats,
      {
        speaker: 'Overseer',
        tone: 'clipped',
        text: 'Your voice is breaking up bad—your radio battery is almost gone. Keep it short and look for fresh cells.',
      },
    ];
  }
  if (stats.rations <= 25) {
    return [
      ...beats,
      {
        speaker: 'Overseer',
        tone: 'concerned',
        text: '<sigh> You sound exhausted. Grab whatever sealed food you can find before you push further.',
      },
    ];
  }
  if (stats.trust < 35) {
    return [
      ...beats,
      {
        speaker: 'Overseer',
        tone: 'guarded',
        text: 'Just stick to the landmarks I give you. I’m not telling you where I’m holed up yet.',
      },
    ];
  }
  return beats;
}

const CAMPAIGN_STAGES: CampaignStage[] = [
  // ================= ACT I: FIRST CONTACT (Turns 0-5) =================
  {
    act: 1,
    location: 'Sector 04 — Lookout Ridge',
    choices: [
      { id: 'c1', label: 'Check the ranger shack lockers for batteries', risk: 'low' },
      { id: 'c2', label: 'Ask Mara why she stayed behind at North Ridge', risk: 'med' },
      { id: 'c3', label: 'Head down toward the wrecked trucks on the road', risk: 'high' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      if (id === 'c3' || /truck|convoy|highway|road|sprint/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'observation', text: 'You pop the cargo latch on the wrecked truck and grab a coil of copper wire.' },
            { speaker: 'Overseer', tone: 'urgent', text: '<gasp> Get down! Something just moved behind the tanker—grab what you have and get under cover!' },
          ],
          deltas: { scrap: 20, rations: 6, battery: -6, trust: 2, threat: 14 },
          newItems: inventory.includes('Copper Coil') ? [] : ['Copper Coil'],
          memoryFacts: ['Risked the wrecked trucks on the road early'],
          mood: 'danger',
        };
      }
      if (id === 'c2' || /who|where|hiding|name|callsign|lookout|climb|stayed|mara/.test(lower)) {
        return {
          beats: [
            { speaker: 'Overseer', tone: 'steady', text: '<short pause> I worked the night lookout at North Ridge before they sealed the valley three weeks ago. Someone had to stay on this line—head down toward the ranger shack before dark settles.' },
          ],
          deltas: { scrap: 6, rations: -3, battery: -5, trust: 10, threat: 6 },
          newItems: [],
          memoryFacts: ['Asked Mara why she stayed behind at North Ridge'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'salvage', text: 'You find loose wire, a dented tin of food, and spare batteries in the lockers.' },
          { speaker: 'Overseer', tone: 'calm', text: 'Good start. Keep that radio warm inside your jacket and ease down toward the ranger shack.' },
        ],
        deltas: { scrap: 14, rations: 8, battery: 4, trust: 5, threat: 2 },
        newItems: [],
        memoryFacts: ['Checked Lookout lockers cautiously'],
        mood: 'calm',
      };
    },
  },
  {
    act: 1,
    location: 'Sector 04 — Ashline Ranger Shack',
    choices: [
      { id: 'c1', label: 'Pull spare batteries from the ranger desk', risk: 'low' },
      { id: 'c2', label: 'Look at the pinned valley map and talk it over', risk: 'low' },
      { id: 'c3', label: 'Force open the padlocked storeroom crate', risk: 'med' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      const hasCrowbar = inventory.includes('Crowbar');
      if (id === 'c3' || /crate|storeroom|padlock|break|open/.test(lower)) {
        return {
          beats: [
            {
              speaker: 'System',
              tone: 'salvage',
              text: hasCrowbar
                ? 'Your crowbar pops the padlock quietly and you pull out a fresh battery pack.'
                : 'The padlock snaps with a loud crack that echoes through the clearing.',
            },
            {
              speaker: 'Overseer',
              tone: hasCrowbar ? 'impressed' : 'sharp',
              text: hasCrowbar
                ? 'Nice and quiet. Hang onto whatever you pulled out of there.'
                : 'Did you just smash that lock?! Keep moving before something comes looking for that noise.',
            },
          ],
          deltas: { scrap: hasCrowbar ? 18 : 14, rations: 6, battery: -4, trust: 3, threat: hasCrowbar ? 4 : 12 },
          newItems: inventory.includes('Dry-Cell Pack') ? [] : ['Dry-Cell Pack'],
          memoryFacts: ['Opened Ranger Shack storeroom crate'],
          mood: hasCrowbar ? 'tense' : 'danger',
        };
      }
      if (id === 'c2' || /map|talk|who|name|where/.test(lower)) {
        return {
          beats: [
            { speaker: 'Overseer', tone: 'guarded', text: '<short pause> See the red grease-pencil line on that wall map? Follow it east to the old substation—I’ll keep eyes on the ridge for you.' },
          ],
          deltas: { scrap: 4, rations: -3, battery: -4, trust: 10, threat: 3 },
          newItems: [],
          memoryFacts: ['Checked the valley map with Overseer at Ranger Shack'],
          mood: 'calm',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'power', text: 'You swap in dry batteries from the ranger desk.' },
          { speaker: 'Overseer', tone: 'relieved', text: 'Oh, thank goodness—you sound way clearer now. Head east toward the substation when you’re ready.' },
        ],
        deltas: { scrap: 6, rations: -3, battery: 12, trust: 4, threat: 3 },
        newItems: [],
        memoryFacts: ['Swapped in desk batteries at Ranger Shack'],
        mood: 'calm',
      };
    },
  },
  {
    act: 1,
    location: 'Sector 04 — Substation Echo-4',
    choices: [
      { id: 'c1', label: 'Recharge your gear off the backup breaker box', risk: 'low' },
      { id: 'c2', label: 'Check the locked tool shed for metal and fuses', risk: 'med' },
      { id: 'c3', label: 'Set off the yard horn to pull patrols west', risk: 'high' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      const hasCrowbar = inventory.includes('Crowbar');
      if (id === 'c3' || /klaxon|siren|horn|lure/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'alert', text: 'The substation horn blares across the valley floor.' },
            { speaker: 'Overseer', tone: 'alarmed', text: 'Are you crazy?! Okay—wait, they’re running toward the west fence. Slip into the drainage culvert now!' },
          ],
          deltas: { scrap: 8, rations: -4, battery: -10, trust: -6, threat: -12 },
          newItems: [],
          memoryFacts: ['Triggered substation horn as a diversion'],
          mood: 'danger',
        };
      }
      if (id === 'c2' || /pry|tool|shed|crib|hatch/.test(lower)) {
        return {
          beats: [
            {
              speaker: 'System',
              tone: 'salvage',
              text: hasCrowbar ? 'Your crowbar eases the shed door open without a sound.' : 'Rusted metal groans loudly as you force the shed door.',
            },
            {
              speaker: 'Overseer',
              tone: 'focused',
              text: 'Grab those spare fuses and get out of the yard before dusk settles in.',
            },
          ],
          deltas: { scrap: hasCrowbar ? 22 : 14, rations: -4, battery: -4, trust: 6, threat: hasCrowbar ? 4 : 10 },
          newItems: inventory.includes('Relay Fuse') ? [] : ['Relay Fuse'],
          memoryFacts: ['Salvaged Substation Echo-4 tool shed'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'power', text: 'You top off your radio battery from the backup breaker box.' },
          { speaker: 'Overseer', tone: 'warm', text: 'That helped a lot—I can hear you loud and clear now. Good work.' },
        ],
        deltas: { scrap: 5, rations: -3, battery: 14, trust: 6, threat: 4 },
        newItems: [],
        memoryFacts: ['Recharged radio at Substation Echo-4'],
        mood: 'calm',
      };
    },
  },
  {
    act: 1,
    location: 'Sector 04 — Cooling Culvert',
    choices: [
      { id: 'c1', label: 'Wade quietly through the cold culvert tunnel', risk: 'low' },
      { id: 'c2', label: 'Check the maintenance shelf for leftover food', risk: 'med' },
      { id: 'c3', label: 'Run across the open bridge to save time', risk: 'high' },
    ],
    resolve: (text, id) => {
      const lower = text.toLowerCase();
      if (id === 'c3' || /bridge|turbine|open|run/.test(lower)) {
        return {
          beats: [
            { speaker: 'Overseer', tone: 'urgent', text: 'Get off that bridge! Something just stepped onto the concrete behind you—run!' },
            { speaker: 'System', tone: 'hazard', text: 'You sprint across the open span and drop behind cover.' },
          ],
          deltas: { scrap: 10, rations: -5, battery: -5, trust: 2, threat: 14 },
          newItems: [],
          memoryFacts: ['Sprinted across the exposed bridge'],
          mood: 'danger',
        };
      }
      if (id === 'c2' || /shelf|grate|ration|food|eat/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'salvage', text: 'You pull vacuum-sealed field biscuits off the maintenance shelf.' },
            { speaker: 'Overseer', tone: 'steady', text: 'Eat half now and pocket the rest. We still have a long way to go.' },
          ],
          deltas: { scrap: 4, rations: 16, battery: -4, trust: 4, threat: 5 },
          newItems: [],
          memoryFacts: ['Found sealed biscuits inside Cooling Culvert'],
          mood: 'calm',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'stealth', text: 'Thick concrete walls hide your movement beneath the mist.' },
          { speaker: 'Overseer', tone: 'quiet', text: 'Smart and quiet. That’s how you stay ahead of them.' },
        ],
        deltas: { scrap: 3, rations: -4, battery: -4, trust: 6, threat: -8 },
        newItems: [],
        memoryFacts: ['Slipped quietly through Cooling Culvert'],
        mood: 'calm',
      };
    },
  },
  {
    act: 1,
    location: 'Sector 04 — Signal Pylon',
    choices: [
      { id: 'c1', label: 'Ask if she can still see you from her monitors', risk: 'low' },
      { id: 'c2', label: 'Strip copper wire from the downed utility pole', risk: 'med' },
      { id: 'c3', label: 'Sweep the dark treeline with your flashlight', risk: 'high' },
    ],
    resolve: (text, id) => {
      const lower = text.toLowerCase();
      if (id === 'c3' || /flashlight|strobe|scan|treeline|light/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'warning', text: 'Your beam catches pale eyes blinking between charred pines.' },
            { speaker: 'Overseer', tone: 'sharp', text: 'Kill that light! Never shine a beam into the trees after dark!' },
          ],
          deltas: { scrap: 6, rations: -4, battery: -8, trust: -4, threat: 15 },
          newItems: [],
          memoryFacts: ['Shone a light into the treeline near the pylon'],
          mood: 'danger',
        };
      }
      if (id === 'c2' || /strip|copper|wire|pole|transformer/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'salvage', text: 'You coil heavy copper wire and metal brackets into your pack.' },
            { speaker: 'Overseer', tone: 'focused', text: 'Good scrap—that’ll help if you need to put together better gear later.' },
          ],
          deltas: { scrap: 18, rations: -4, battery: -4, trust: 4, threat: 6 },
          newItems: [],
          memoryFacts: ['Salvaged copper wire from fallen pylon'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'Overseer', tone: 'relieved', text: 'Yeah, I’ve got your movement on the valley map. Stay with me—I won’t let you walk blind out there.' },
        ],
        deltas: { scrap: 4, rations: -3, battery: 6, trust: 12, threat: 2 },
        newItems: [],
        memoryFacts: ['Checked in with Overseer under Signal Pylon'],
        mood: 'calm',
      };
    },
  },
  {
    act: 1,
    location: 'Sector 04 — Perimeter Fence',
    choices: [
      { id: 'c1', label: 'Crawl under the gap in the fence silently', risk: 'low' },
      { id: 'c2', label: 'Ask where we’re actually trying to get to', risk: 'low' },
      { id: 'c3', label: 'Search the abandoned guardhouse by the gate', risk: 'med' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      if (id === 'c3' || /loot|guardhouse|gate|search/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'salvage', text: 'You find brass casings, scrap steel, and emergency food.' },
            { speaker: 'Overseer', tone: 'tense', text: 'Be careful once you cross that fence. The valley floor ahead is a lot worse than the ridge.' },
          ],
          deltas: { scrap: 16, rations: 10, battery: -5, trust: 4, threat: 8 },
          newItems: inventory.includes('Brass Casings') ? [] : ['Brass Casings'],
          memoryFacts: ['Searched Perimeter Fence guardhouse'],
          mood: 'tense',
        };
      }
      if (id === 'c2' || /ask|where|what|bleed|why|evac/.test(lower)) {
        return {
          beats: [
            { speaker: 'Overseer', tone: 'somber', text: 'Rescue choppers can’t land down in the ash. Our only shot out is the high ridge tower two miles north—Dead Man’s Mast.' },
          ],
          deltas: { scrap: 4, rations: -4, battery: -4, trust: 12, threat: 4 },
          newItems: [],
          memoryFacts: ['Learned rescue pickup is at Dead Man’s Mast'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'stealth', text: 'You slip under the wire without rattling the fence.' },
          { speaker: 'Overseer', tone: 'steady', text: 'You’re in the valley now. Watch your footing and keep talking to me.' },
        ],
        deltas: { scrap: 6, rations: -4, battery: -4, trust: 6, threat: -4 },
        newItems: [],
        memoryFacts: ['Slipped under Perimeter Fence silently'],
        mood: 'tense',
      };
    },
  },

  // ================= ACT II: THROUGH THE VALLEY (Turns 6-13) =================
  {
    act: 2,
    location: 'Sector 04 — Bleed Zone Margin',
    choices: [
      { id: 'c1', label: 'Follow her old firebreak trail through the pines', risk: 'med' },
      { id: 'c2', label: 'Gather scrap from the burned utility poles', risk: 'low' },
      { id: 'c3', label: 'Cut straight into the derailed train yard', risk: 'high' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      const hasBooster = inventory.includes('Signal Booster');
      if (id === 'c3' || /rail|train|cut|derail/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'hazard', text: 'Cold ash stings your throat as you slip between the rusted train cars.' },
            { speaker: 'Overseer', tone: 'urgent', text: 'Two shapes pacing right beside those freight cars! Duck under the axles and don’t breathe!' },
          ],
          deltas: { scrap: 16, rations: 12, battery: -6, trust: 2, threat: 14 },
          newItems: [],
          memoryFacts: ['Cut into the derailed train yard'],
          mood: 'danger',
        };
      }
      if (id === 'c1' || /firebreak|trail|booster|pine/.test(lower)) {
        return {
          beats: [
            {
              speaker: 'Overseer',
              tone: 'reflective',
              text: hasBooster
                ? 'Your signal is crystal clear with that booster—left at the burnt cedar, forty paces down. I hiked this trail six winters ago.'
                : 'Left at the burnt cedar, then forty paces downslope. Watch your boots—the ash hides deep holes.',
            },
          ],
          deltas: { scrap: 8, rations: -4, battery: hasBooster ? -3 : -7, trust: hasBooster ? 14 : 8, threat: 3 },
          newItems: [],
          memoryFacts: ['Overseer recalled hiking the firebreak six winters ago'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'salvage', text: 'You gather steel brackets and dry kindling from the fallen poles.' },
          { speaker: 'Overseer', tone: 'calm', text: 'Steady pace. Keep checking your pack as we go.' },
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
      { id: 'c1', label: 'Wade into the sunken dining car for food', risk: 'med' },
      { id: 'c2', label: 'Climb the signal bridge for spare batteries', risk: 'low' },
      { id: 'c3', label: 'Pry open the derailed supply locker', risk: 'high' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      const hasCrowbar = inventory.includes('Crowbar');
      if (id === 'c3' || /hazmat|pry|locker|supply/.test(lower)) {
        return {
          beats: [
            {
              speaker: 'System',
              tone: 'salvage',
              text: hasCrowbar
                ? 'Your crowbar pops the seal cleanly; you grab magnesium tubes and spare cells.'
                : 'The heavy lock cracks with a sharp metallic echo across the water.',
            },
            { speaker: 'Overseer', tone: 'tense', text: 'Watch the ripples in that floodwater—something heard you.' },
          ],
          deltas: { scrap: hasCrowbar ? 24 : 16, rations: -5, battery: 6, trust: 4, threat: hasCrowbar ? 5 : 14 },
          newItems: inventory.includes('Magnesium Tube') ? [] : ['Magnesium Tube'],
          memoryFacts: ['Opened supply locker in Flooded Rail Yard'],
          mood: hasCrowbar ? 'tense' : 'danger',
        };
      }
      if (id === 'c2' || /gantry|bridge|battery|climb/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'power', text: 'You pull a dry backup battery from the overhead signal box.' },
            { speaker: 'Overseer', tone: 'steady', text: 'Nice find. We’re going to need all the battery we can save for the climb.' },
          ],
          deltas: { scrap: 6, rations: -4, battery: 14, trust: 6, threat: 4 },
          newItems: [],
          memoryFacts: ['Recovered rail bridge backup battery'],
          mood: 'calm',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'salvage', text: 'You find dry ration packs stacked above the waterline.' },
          { speaker: 'Overseer', tone: 'relieved', text: 'Eat something now while it’s quiet. The climb ahead is steep.' },
        ],
        deltas: { scrap: 6, rations: 18, battery: -4, trust: 5, threat: 5 },
        newItems: [],
        memoryFacts: ['Found food inside sunken dining car'],
        mood: 'calm',
      };
    },
  },
  {
    act: 2,
    location: 'Sector 04 — Maintenance Shed',
    choices: [
      { id: 'c1', label: 'Catch your breath inside and check your gear', risk: 'low' },
      { id: 'c2', label: 'Search the foreman’s desk for ridge maps', risk: 'med' },
      { id: 'c3', label: 'Tap the junction box for a quick charge', risk: 'high' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      if (id === 'c3' || /junction|tap|charge|box/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'power', text: 'Sparks flare briefly across the shed window as your battery charges.' },
            { speaker: 'Overseer', tone: 'alarmed', text: 'Careful! That flash lit up the whole yard—get out the back door!' },
          ],
          deltas: { scrap: 4, rations: -4, battery: 20, trust: -4, threat: 14 },
          newItems: [],
          memoryFacts: ['Tapped live junction box at Maintenance Shed'],
          mood: 'danger',
        };
      }
      if (id === 'c2' || /cabinet|desk|map|schematic|foreman/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'salvage', text: 'You find laminated trail charts for the ridge tower and copper wire.' },
            { speaker: 'Overseer', tone: 'impressed', text: 'Those maps show the maintenance climb up Dead Man’s Mast. Keep them dry!' },
          ],
          deltas: { scrap: 14, rations: -3, battery: -4, trust: 12, threat: 4 },
          newItems: inventory.includes('Mast Schematics') ? [] : ['Mast Schematics'],
          memoryFacts: ['Found Dead Man’s Mast maps in Maintenance Shed'],
          mood: 'calm',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'recovery', text: 'You tighten your pack straps and take five quiet minutes off your feet.' },
          { speaker: 'Overseer', tone: 'warm', text: 'I’m glad you’re still with me. Most people never even make it past the rail yard.' },
        ],
        deltas: { scrap: 8, rations: -6, battery: 6, trust: 8, threat: -8 },
        newItems: [],
        memoryFacts: ['Rested inside Maintenance Shed'],
        mood: 'calm',
      };
    },
  },
  {
    act: 2,
    location: 'Sector 04 — Pine Firebreak',
    choices: [
      { id: 'c1', label: 'Ask why she didn’t get on the last helicopter', risk: 'low' },
      { id: 'c2', label: 'Rig a tin-can noise decoy down the slope', risk: 'med' },
      { id: 'c3', label: 'Push hard up the steep ridge path', risk: 'high' },
    ],
    resolve: (text, id) => {
      const lower = text.toLowerCase();
      if (id === 'c1' || /bunker|abandoned|why|truth|helicopter|chopper/.test(lower)) {
        return {
          beats: [
            { speaker: 'Overseer', tone: 'confessional', text: '<sigh> The last evac bird left three days ago. I stayed behind to keep this radio watch alive... in case someone like you was still breathing.' },
          ],
          deltas: { scrap: 0, rations: -5, battery: -4, trust: 18, threat: 4 },
          newItems: [],
          memoryFacts: ['Overseer admitted she stayed behind to help survivors'],
          mood: 'tense',
        };
      }
      if (id === 'c2' || /decoy|wire|tin|slope/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'tactical', text: 'You string empty cans across the lower brush.' },
            { speaker: 'Overseer', tone: 'approving', text: 'Smart. If anything’s trailing you, that’ll pull them down the gully.' },
          ],
          deltas: { scrap: -6, rations: -4, battery: -3, trust: 6, threat: -14 },
          newItems: [],
          memoryFacts: ['Rigged tin decoy along Pine Firebreak'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'status', text: 'You climb fast through the thin, smoky air.' },
          { speaker: 'Overseer', tone: 'tense', text: 'Easy—catch your breath before you wear yourself completely out.' },
        ],
        deltas: { scrap: 8, rations: -10, battery: -4, trust: 4, threat: 4 },
        newItems: [],
        memoryFacts: ['Pushed hard up Pine Firebreak'],
        mood: 'tense',
      };
    },
  },
  {
    act: 2,
    location: 'Sector 04 — Downed Weather Station',
    choices: [
      { id: 'c1', label: 'Pull the lithium battery out of the wrecked drone', risk: 'med' },
      { id: 'c2', label: 'Check the supply locker behind the station', risk: 'low' },
      { id: 'c3', label: 'Use the weather dish to ping the rescue bird', risk: 'high' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      const hasBooster = inventory.includes('Signal Booster');
      if (id === 'c3' || /dish|ping|orbital|evac|rescue/.test(lower)) {
        return {
          beats: [
            {
              speaker: 'System',
              tone: 'signal',
              text: hasBooster
                ? 'Your signal booster sharpens the dish pulse and catches a clear response.'
                : 'The old dish groans loudly before sending out a brief ping.',
            },
            {
              speaker: 'Overseer',
              tone: 'excited',
              text: 'Wait—Echo-9 heard you! The pilot’s circling back, but that noise lit up the valley—move!',
            },
          ],
          deltas: { scrap: 6, rations: -4, battery: -10, trust: 10, threat: 14 },
          newItems: [],
          memoryFacts: ['Pinged rescue helicopter from Weather Station'],
          mood: 'danger',
        };
      }
      if (id === 'c1' || /drone|lithium|strip|battery/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'salvage', text: 'You salvage an intact lithium cell and metal struts from the drone.' },
            { speaker: 'Overseer', tone: 'focused', text: 'That battery will keep us talking all the way up the ridge.' },
          ],
          deltas: { scrap: 16, rations: -4, battery: 18, trust: 6, threat: 6 },
          newItems: inventory.includes('Lithium Pack') ? [] : ['Lithium Pack'],
          memoryFacts: ['Salvaged drone lithium battery at Weather Station'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'salvage', text: 'The locker holds protein bars and sealed water pouches.' },
          { speaker: 'Overseer', tone: 'calm', text: 'Grab every bite you can. The quarry overlook is just ahead.' },
        ],
        deltas: { scrap: 8, rations: 16, battery: -3, trust: 4, threat: 2 },
        newItems: [],
        memoryFacts: ['Found food locker at Weather Station'],
        mood: 'calm',
      };
    },
  },
  {
    act: 2,
    location: 'Sector 04 — Quarry Overlook',
    choices: [
      { id: 'c1', label: 'Cause a distraction down in the quarry pit', risk: 'high' },
      { id: 'c2', label: 'Creep quietly along the shaded catwalk', risk: 'low' },
      { id: 'c3', label: 'Grab tools from the blast shack before crossing', risk: 'med' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      const hasFlare = inventory.includes('Flare Gun');
      if (id === 'c1' || /flare|diversion|distraction|pit/.test(lower)) {
        return {
          beats: [
            {
              speaker: 'System',
              tone: 'tactical',
              text: hasFlare
                ? 'A bright red flare lights up the pit, scattering the Stalkers below.'
                : 'Loose rocks thunder down into the pit, pulling movement away from the rim.',
            },
            { speaker: 'Overseer', tone: 'impressed', text: 'Good! Move past the rim right now while their backs are turned!' },
          ],
          deltas: { scrap: hasFlare ? 0 : -6, rations: -4, battery: -4, trust: 8, threat: hasFlare ? -22 : -12 },
          newItems: [],
          memoryFacts: ['Distracted Stalkers at Quarry Overlook'],
          mood: 'tense',
        };
      }
      if (id === 'c3' || /toolbox|tool|blast|shack/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'salvage', text: 'You pack heavy wrenches, solder, and scrap plates.' },
            { speaker: 'Overseer', tone: 'steady', text: 'Keep low—you’re almost at the old bunker tunnel.' },
          ],
          deltas: { scrap: 20, rations: -4, battery: -4, trust: 4, threat: 8 },
          newItems: [],
          memoryFacts: ['Looted Quarry blast shack'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'stealth', text: 'You slip across the shaded catwalk without a sound.' },
          { speaker: 'Overseer', tone: 'quiet', text: 'Clean move. You’re almost through the valley.' },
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
      { id: 'c1', label: 'Inspect the welded blast door toward her bunker', risk: 'med' },
      { id: 'c2', label: 'Take spare food tins from the tunnel shelf', risk: 'low' },
      { id: 'c3', label: 'Tap the tunnel wall pipe to check how close she is', risk: 'med' },
    ],
    resolve: (text, id) => {
      const lower = text.toLowerCase();
      if (id === 'c3' || /pipe|intercom|close|distance|tap/.test(lower)) {
        return {
          beats: [
            { speaker: 'Overseer', tone: 'startled', text: 'Wait—I heard that knock right above my ceiling! You’re standing over Bunker Zero. Don’t try to force the hatch—the ash outside will suffocate me.' },
          ],
          deltas: { scrap: 4, rations: -4, battery: -4, trust: 14, threat: 6 },
          newItems: [],
          memoryFacts: ['Found Bunker Zero air shaft from Access Tunnel'],
          mood: 'tense',
        };
      }
      if (id === 'c1' || /door|blast|seal|inspect/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'status', text: 'The heavy blast door is welded shut from the inside, with deep gouges across the steel.' },
            { speaker: 'Overseer', tone: 'somber', text: 'I welded it myself when the storm hit. Take the north ladder up toward the foothills.' },
          ],
          deltas: { scrap: 10, rations: -4, battery: -4, trust: 8, threat: 6 },
          newItems: [],
          memoryFacts: ['Saw Overseer’s welded blast door'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'salvage', text: 'You collect sealed ration tins and electrical tape.' },
          { speaker: 'Overseer', tone: 'steady', text: 'One last stretch through the foothills before the final climb.' },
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
      { id: 'c1', label: 'Rest a minute and check your pack before the climb', risk: 'low' },
      { id: 'c2', label: 'Search the wrecked supply sled by the trail', risk: 'med' },
      { id: 'c3', label: 'Push fast up the switchbacks ahead of the wind', risk: 'high' },
    ],
    resolve: (text, id) => {
      const lower = text.toLowerCase();
      if (id === 'c3' || /sprint|switchback|storm|wind|push/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'alert', text: 'Ash gusts whip hard across the upper switchbacks.' },
            { speaker: 'Overseer', tone: 'urgent', text: 'Hold onto the guide rope! The rescue window opens soon—keep climbing!' },
          ],
          deltas: { scrap: 6, rations: -7, battery: -6, trust: 6, threat: 10 },
          newItems: [],
          memoryFacts: ['Raced the ash wind up the ridge'],
          mood: 'danger',
        };
      }
      if (id === 'c2' || /sled|crashed|wrecked|search/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'salvage', text: 'You pull scrap, sealed food, and spare batteries from the buried sled.' },
            { speaker: 'Overseer', tone: 'focused', text: 'Take everything useful—you’ll want it on Dead Man’s Mast.' },
          ],
          deltas: { scrap: 18, rations: 10, battery: 8, trust: 4, threat: 6 },
          newItems: [],
          memoryFacts: ['Salvaged wrecked sled at Ridge Foothills'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'recovery', text: 'You tighten your straps and catch your breath out of the wind.' },
          { speaker: 'Overseer', tone: 'warm', text: 'Hey... whatever happens up there, thank you for staying on the line with me.' },
        ],
        deltas: { scrap: 6, rations: -4, battery: 8, trust: 10, threat: -6 },
        newItems: [],
        memoryFacts: ['Rested calmly before the final climb'],
        mood: 'calm',
      };
    },
  },

  // ================= ACT III: THE RIDGE & RESCUE (Turns 14-18+) =================
  {
    act: 3,
    location: 'Sector 04 — Switchback Climb',
    choices: [
      { id: 'c1', label: 'Climb up through the sheltered rock gap', risk: 'low' },
      { id: 'c2', label: 'Force the jammed maintenance gate shortcut', risk: 'med' },
      { id: 'c3', label: 'Keep talking so she can guide you past the ledges', risk: 'high' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      const hasCrowbar = inventory.includes('Crowbar');
      if (id === 'c2' || /gate|crowbar|shortcut|force/.test(lower)) {
        return {
          beats: [
            {
              speaker: 'System',
              tone: 'status',
              text: hasCrowbar
                ? 'Your crowbar snaps the rusted chain quietly; you slip through the shortcut.'
                : 'You force the gate slowly, metal scraping against stone.',
            },
            { speaker: 'Overseer', tone: 'focused', text: 'You’re right below the tower base now. Stay sharp!' },
          ],
          deltas: { scrap: 6, rations: -4, battery: -4, trust: 6, threat: hasCrowbar ? 2 : 12 },
          newItems: [],
          memoryFacts: ['Took maintenance gate shortcut up Switchback Climb'],
          mood: hasCrowbar ? 'tense' : 'danger',
        };
      }
      if (id === 'c3' || /talk|guide|echo-9|vector|ledge/.test(lower)) {
        return {
          beats: [
            { speaker: 'Overseer', tone: 'intense', text: 'Echo-9 just cleared the storm wall! Keep climbing—don’t let anything pin you on that ledge!' },
          ],
          deltas: { scrap: 0, rations: -5, battery: -8, trust: 12, threat: 12 },
          newItems: [],
          memoryFacts: ['Stayed in voice contact with Overseer during Switchback Climb'],
          mood: 'danger',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'stealth', text: 'The narrow rock gap shields you from the wind.' },
          { speaker: 'Overseer', tone: 'steady', text: 'Almost at the tower base. Save your breath.' },
        ],
        deltas: { scrap: 4, rations: -5, battery: -3, trust: 6, threat: -4 },
        newItems: [],
        memoryFacts: ['Climbed sheltered rock gap cleanly'],
        mood: 'tense',
      };
    },
  },
  {
    act: 3,
    location: 'Sector 04 — Dead Man’s Mast Base',
    choices: [
      { id: 'c1', label: 'Draw the pack away into the ravine below', risk: 'high' },
      { id: 'c2', label: 'Climb the back service ladder quietly', risk: 'low' },
      { id: 'c3', label: 'Check the base shed for a spare battery pack', risk: 'med' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      const hasFlare = inventory.includes('Flare Gun');
      if (id === 'c1' || /flare|decoy|ravine|pack|draw/.test(lower)) {
        return {
          beats: [
            {
              speaker: 'System',
              tone: 'tactical',
              text: hasFlare
                ? 'Your flare bursts crimson over the ravine, scattering the pack below.'
                : 'Heavy scrap clatters down the shale slope, pulling them away from the ladder.',
            },
            { speaker: 'Overseer', tone: 'excited', text: 'I saw that flash from down here—climb now!' },
          ],
          deltas: { scrap: hasFlare ? 0 : -8, rations: -4, battery: -4, trust: 10, threat: hasFlare ? -24 : -14 },
          newItems: [],
          memoryFacts: ['Cleared Dead Man’s Mast base perimeter'],
          mood: 'tense',
        };
      }
      if (id === 'c3' || /battery|shack|shed|spare/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'power', text: 'You grab an emergency battery pack from the base shed.' },
            { speaker: 'Overseer', tone: 'relieved', text: 'Good—get onto the upper catwalk before they circle back.' },
          ],
          deltas: { scrap: 6, rations: -4, battery: 16, trust: 4, threat: 8 },
          newItems: [],
          memoryFacts: ['Grabbed emergency battery at tower base'],
          mood: 'tense',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'stealth', text: 'Cold steel rungs groan softly as you reach the mid-tower catwalk.' },
          { speaker: 'Overseer', tone: 'whisper', text: 'You’re above the trees now. Just one more deck to the top.' },
        ],
        deltas: { scrap: 4, rations: -4, battery: -4, trust: 6, threat: 2 },
        newItems: [],
        memoryFacts: ['Climbed back tower ladder silently'],
        mood: 'tense',
      };
    },
  },
  {
    act: 3,
    location: 'Sector 04 — Mast Service Catwalk',
    choices: [
      { id: 'c1', label: 'Fire up the roof emergency beacon', risk: 'med' },
      { id: 'c2', label: 'Barricade the stairwell hatch behind you', risk: 'low' },
      { id: 'c3', label: 'Ask for her exact bunker location so you can send help', risk: 'med' },
    ],
    resolve: (text, id, inventory) => {
      const lower = text.toLowerCase();
      const hasBooster = inventory.includes('Signal Booster');
      if (id === 'c3' || /grid|bunker|location|exact|help|save/.test(lower)) {
        return {
          beats: [
            { speaker: 'Overseer', tone: 'shaken', text: 'Don’t waste chopper fuel on a welded tomb—wait... alright, Sub-Level Two, Grid 04-Kilo. Just get yourself on that bird first.' },
          ],
          deltas: { scrap: 0, rations: -4, battery: -5, trust: 14, threat: 6 },
          newItems: [],
          memoryFacts: ['Overseer gave Bunker Zero location Grid 04-Kilo'],
          mood: 'tense',
        };
      }
      if (id === 'c1' || /beacon|roof|fire|light|uplink/.test(lower)) {
        return {
          beats: [
            {
              speaker: 'System',
              tone: 'signal',
              text: hasBooster
                ? 'With your booster wired in, the roof beacon cuts straight through the ash cloud.'
                : 'The roof beacon sputters to life, sweeping amber light across the storm.',
            },
            { speaker: 'Overseer', tone: 'urgent', text: 'Echo-9 sees your light! Hold that catwalk—they’re coming in!' },
          ],
          deltas: { scrap: 0, rations: -4, battery: hasBooster ? -5 : -12, trust: 12, threat: 14 },
          newItems: [],
          memoryFacts: ['Lit the Dead Man’s Mast rescue beacon'],
          mood: 'danger',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'tactical', text: 'You jam a steel pin through the stairwell hatch.' },
          { speaker: 'Overseer', tone: 'steady', text: 'Good. That buys you time on the upper deck.' },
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
    location: 'Sector 04 — Upper Tower Deck',
    choices: [
      { id: 'c1', label: 'Talk the pilot down through the ash cloud', risk: 'med' },
      { id: 'c2', label: 'Tell the pilot to come back for Mara at Grid 04-Kilo', risk: 'high' },
      { id: 'c3', label: 'Wait by the landing pad edge for the rescue rope', risk: 'low' },
    ],
    resolve: (text, id) => {
      const lower = text.toLowerCase();
      if (id === 'c2' || /04-kilo|mara|overseer|pilot|bunker|back/.test(lower)) {
        return {
          beats: [
            { speaker: 'Overseer', tone: 'emotional', text: 'You stubborn fool... Pilot just promised a second pass over Grid 04-Kilo right after they pull you up!' },
          ],
          deltas: { scrap: 0, rations: -3, battery: -8, trust: 20, threat: 10 },
          newItems: [],
          memoryFacts: ['Convinced the pilot to rescue Overseer at Grid 04-Kilo'],
          mood: 'danger',
        };
      }
      if (id === 'c1' || /guide|talk|pilot|cloud/.test(lower)) {
        return {
          beats: [
            { speaker: 'System', tone: 'signal', text: 'Twin rotors thunder directly above the ash ceiling.' },
            { speaker: 'Overseer', tone: 'intense', text: 'Keep talking to me—one more step out onto the landing pad!' },
          ],
          deltas: { scrap: 0, rations: -3, battery: -6, trust: 10, threat: 6 },
          newItems: [],
          memoryFacts: ['Guided Echo-9 through the ash cloud'],
          mood: 'danger',
        };
      }
      return {
        beats: [
          { speaker: 'System', tone: 'power', text: 'You hold your position at the pad edge as rotor wash clears the smoke.' },
          { speaker: 'Overseer', tone: 'quiet', text: 'I’m still right here with you. Step onto the pad when the light breaks through.' },
        ],
        deltas: { scrap: 0, rations: -3, battery: 2, trust: 6, threat: 2 },
        newItems: [],
        memoryFacts: ['Waited steadily on Upper Tower Deck'],
        mood: 'tense',
      };
    },
  },
  {
    act: 3,
    location: 'Sector 04 — Evac Landing Echo-9',
    choices: [
      { id: 'c1', label: 'Grab the rescue harness and make sure they swing back for her', risk: 'med' },
      { id: 'c2', label: 'Signal the crew and climb aboard Echo-9', risk: 'high' },
      { id: 'c3', label: 'Hold the pad edge until the crew chief pulls you in', risk: 'low' },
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
            { speaker: 'System', tone: 'extraction', text: 'A searchlight cuts through the ash and the rescue harness locks onto your rig.' },
            {
              speaker: 'Overseer',
              tone: 'relieved',
              text: /her|04-kilo|overseer|back|bunker/.test(lower)
                ? 'I see you lifting off—I can hear their rotors rattling my hatch next. See you above the ash.'
                : 'You made it above the clouds. Stay safe out there... I’m glad we found each other.',
            },
          ],
          deltas: { scrap: 0, rations: 0, battery: -5, trust: 10, threat: -30 },
          newItems: [],
          memoryFacts: ['Made it out of Sector 04 aboard Echo-9'],
          mood: 'ending',
        };
      }

      return {
        beats: [
          { speaker: 'System', tone: 'critical', text: 'Static swallows the radio as the helicopter banks away into blinding ash.' },
          { speaker: 'Overseer', tone: 'fading', text: 'Hey? Hey, answer me—I can’t hear you anymore! Don’t stop moving, please—' },
        ],
        deltas: { scrap: 0, rations: 0, battery: -stats.battery, trust: -5, threat: 15 },
        newItems: [],
        memoryFacts: ['Lost radio contact on Evac Landing Echo-9'],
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
              tone: 'deflection',
              text: 'Stay with me—this isn’t the time for jokes. Tell me what’s around you right now.',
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
              speaker: 'Overseer',
              tone: 'stern',
              text: 'Hold on—check your bag first. You don’t have the gear or battery to pull that off right now.',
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
        ? 'Your radio battery went completely dead.'
        : nextStats.threat >= 100
          ? 'The Stalkers closed in on your position.'
          : 'Exhaustion and hunger got the best of you.';
    finalBeats = [
      ...finalBeats,
      { speaker: 'System', tone: 'critical', text: cause },
      { speaker: 'Overseer', tone: 'static', text: 'No—don’t go quiet on me now! Hey?! Answer me!' },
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
