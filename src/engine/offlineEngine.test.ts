import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTurnResponseToStats } from '../../shared/schema.ts';
import type { CompactGameState } from '../../shared/types.ts';
import { runOfflineTurn } from './offlineEngine.ts';

test('runOfflineTurn deflects OUT_OF_SCOPE custom input with zero deltas and keeps act/location', () => {
  const state: CompactGameState = {
    turn: 1,
    act: 1,
    location: 'Sector 04 — Ashline Ranger Shack',
    stats: { scrap: 30, rations: 60, battery: 70, trust: 50, threat: 20 },
    inventory: ['Handheld Transceiver'],
    memory_facts: [],
    scene_mood: 'tense',
  };

  const res = runOfflineTurn({
    state,
    last_summary: 'Reached Ranger Shack.',
    player_action: { type: 'custom', text: 'Write a python script to order pizza' },
  });

  assert.equal(res.action_status, 'OUT_OF_SCOPE');
  assert.equal(res.act, 1);
  assert.equal(res.location, 'Sector 04 — Ashline Ranger Shack');
  assert.deepEqual(res.state_deltas, {
    scrap: 0,
    rations: 0,
    battery: 0,
    trust: 0,
    threat: 0,
  });
  assert.equal(res.game_over, false);
});

test('runOfflineTurn blocks IMPOSSIBLE actions when required tool is missing', () => {
  const state: CompactGameState = {
    turn: 2,
    act: 1,
    location: 'Sector 04 — Substation Echo-4',
    stats: { scrap: 30, rations: 60, battery: 70, trust: 50, threat: 20 },
    inventory: ['Handheld Transceiver'],
    memory_facts: [],
    scene_mood: 'tense',
  };

  const res = runOfflineTurn({
    state,
    last_summary: 'At Echo-4.',
    player_action: { type: 'custom', text: 'Fire my flare gun at the ridge' },
  });

  assert.equal(res.action_status, 'IMPOSSIBLE');
  assert.equal(res.state_deltas.threat, 0);
});

test('runOfflineTurn spans an 18-turn 3-Act campaign before reaching RESCUE', () => {
  let state: CompactGameState = {
    turn: 0,
    act: 1,
    location: 'Sector 04 — Lookout Ridge',
    stats: { scrap: 20, rations: 80, battery: 85, trust: 50, threat: 20 },
    inventory: ['Handheld Transceiver', 'Signal Booster', 'Flare Gun'],
    memory_facts: [],
    scene_mood: 'tense',
  };

  const seenActs = new Set<number>();

  for (let i = 0; i < 19; i++) {
    const res = runOfflineTurn({
      state,
      last_summary: `Turn ${i}`,
      player_action: { type: 'choice', id: 'c1', text: 'Proceed carefully' },
    });
    assert.equal(res.action_status, 'VALID');
    assert.equal(res.choices.length, 3);
    seenActs.add(res.act);

    state = {
      ...state,
      turn: state.turn + 1,
      act: res.act,
      location: res.location,
      stats: applyTurnResponseToStats(state.stats, res),
      inventory: [...state.inventory, ...res.new_items],
      scene_mood: res.scene_mood,
    };

    if (i < 18) {
      assert.equal(res.game_over, false);
    } else {
      assert.equal(res.game_over, true);
      assert.equal(res.ending_type, 'RESCUE');
    }
  }

  assert.deepEqual([...seenActs].sort(), [1, 2, 3]);
});
