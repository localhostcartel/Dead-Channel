import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyTurnResponseToStats,
  isValidAudioTurnRequest,
  isValidTurnRequest,
  normalizeTurnResponse,
  sanitizeCampaignSeed,
  stripVocalTags,
} from '../shared/schema.ts';

test('isValidTurnRequest validates compact payload with act and location', () => {
  const valid = {
    state: {
      turn: 1,
      act: 1,
      location: 'Sector 04 — Lookout Ridge',
      stats: { scrap: 20, rations: 60, battery: 75, trust: 45, threat: 25 },
      inventory: ['Handheld Transceiver'],
      memory_facts: ['Link locked'],
      scene_mood: 'tense',
    },
    last_summary: 'Overseer warned about Stalkers.',
    player_action: { type: 'choice', id: 'c1', text: 'Search lockers' },
  };
  assert.equal(isValidTurnRequest(valid), true);
  assert.equal(
    isValidTurnRequest({ ...valid, player_action: { type: 'custom', text: '' } }),
    false
  );
  assert.equal(
    isValidTurnRequest({
      ...valid,
      state: { ...valid.state, act: 4 },
    }),
    false
  );
  assert.equal(isValidTurnRequest(null), false);
});

test('normalizeTurnResponse enforces zero deltas and preserves act/location when action_status !== VALID', () => {
  const currentStats = { scrap: 20, rations: 60, battery: 75, trust: 45, threat: 25 };
  const raw = {
    action_status: 'OUT_OF_SCOPE',
    act: 3,
    location: 'Should Be Ignored',
    radio_beats: [{ speaker: 'Overseer', tone: 'static', text: '*kssshh* Stay on frequency.' }],
    state_deltas: { scrap: 50, rations: -10, battery: -20, trust: 15, threat: 30 },
    new_items: ['Magic Sword'],
    memory_facts: ['Asked for pizza'],
    scene_mood: 'tense',
    choices: [
      { id: 'c1', label: 'Move', risk: 'low' },
      { id: 'c2', label: 'Search', risk: 'med' },
      { id: 'c3', label: 'Sprint', risk: 'high' },
    ],
    game_over: false,
    ending_type: 'NONE',
  };

  const normalized = normalizeTurnResponse(
    raw,
    currentStats,
    1,
    'Sector 04 — Substation Echo-4'
  );
  assert.equal(normalized.action_status, 'OUT_OF_SCOPE');
  assert.equal(normalized.act, 1);
  assert.equal(normalized.location, 'Sector 04 — Substation Echo-4');
  assert.deepEqual(normalized.state_deltas, {
    scrap: 0,
    rations: 0,
    battery: 0,
    trust: 0,
    threat: 0,
  });
  assert.deepEqual(normalized.new_items, []);
  assert.deepEqual(applyTurnResponseToStats(currentStats, normalized), currentStats);
});

test('normalizeTurnResponse clamps stats strictly within 0-100 and accepts act/location', () => {
  const currentStats = { scrap: 95, rations: 5, battery: 10, trust: 50, threat: 90 };
  const raw = {
    action_status: 'VALID',
    act: 2,
    location: 'Sector 04 — Flooded Rail Yard',
    radio_beats: [{ speaker: 'System', tone: 'salvage', text: 'Found scrap.' }],
    state_deltas: { scrap: 30, rations: -20, battery: -25, trust: 10, threat: 25 },
    new_items: [],
    memory_facts: [],
    scene_mood: 'danger',
    choices: [
      { id: 'c1', label: 'A', risk: 'low' },
      { id: 'c2', label: 'B', risk: 'med' },
      { id: 'c3', label: 'C', risk: 'high' },
    ],
    game_over: false,
    ending_type: 'NONE',
  };

  const normalized = normalizeTurnResponse(raw, currentStats);
  assert.equal(normalized.act, 2);
  assert.equal(normalized.location, 'Sector 04 — Flooded Rail Yard');
  const next = applyTurnResponseToStats(currentStats, normalized);
  assert.deepEqual(next, {
    scrap: 100,
    rations: 0,
    battery: 0,
    trust: 60,
    threat: 100,
  });
});

test('stripVocalTags removes inline vocal performance cues cleanly for transcript display', () => {
  const raw = '<sigh> Wait—don’t open that door yet. <short pause> I hear footsteps... <gasp>';
  assert.equal(
    stripVocalTags(raw),
    'Wait—don’t open that door yet. I hear footsteps...'
  );
  assert.equal(stripVocalTags('Clean line without tags.'), 'Clean line without tags.');
});

test('TurnRequest and AudioTurnRequest validate and sanitize optional campaign_seed', () => {
  const baseState = {
    turn: 2,
    act: 1,
    location: 'Sector 04 — Lookout Ridge',
    stats: { scrap: 20, rations: 60, battery: 75, trust: 45, threat: 25 },
    inventory: ['Handheld Transceiver'],
    memory_facts: ['Link locked'],
    scene_mood: 'tense',
  };
  const validSeed = {
    overseer_motive: '  Hiding relay audit logs from Sector Command.  ',
    sector_twist: 'Stalkers home in on Band 7B harmonics.',
    bunker_secret: 'Manual scrubber override key sits in Sub-Level Two.',
    model: 'gemini-4-carbon',
    source: 'gemini-4-carbon' as const,
    seeded_at: '2026-11-27T07:00:00.000Z',
  };

  assert.equal(
    isValidTurnRequest({
      state: baseState,
      last_summary: 'Carrier active.',
      player_action: { type: 'choice', id: 'c1', text: 'Check ridge' },
      campaign_seed: validSeed,
    }),
    true
  );

  assert.equal(
    isValidAudioTurnRequest({
      state: baseState,
      last_summary: 'Carrier active.',
      audio: { data: 'ZmFrZUF1ZGlv', mimeType: 'audio/webm' },
      campaign_seed: validSeed,
    }),
    true
  );

  assert.equal(
    isValidTurnRequest({
      state: baseState,
      last_summary: 'Carrier active.',
      player_action: { type: 'choice', id: 'c1', text: 'Check ridge' },
      campaign_seed: { ...validSeed, source: 'invalid-source' },
    }),
    false
  );

  const sanitized = sanitizeCampaignSeed(validSeed);
  assert.equal(sanitized.overseer_motive, 'Hiding relay audit logs from Sector Command.');
  assert.equal(sanitized.seeded_at, '2026-11-27T07:00:00.000Z');
  assert.equal(sanitized.source, 'gemini-4-carbon');
});
