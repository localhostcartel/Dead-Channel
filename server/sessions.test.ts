import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApp } from './index.ts';
import { SessionStore } from './sessions.ts';
import { evaluateActionGate } from './decisions.ts';

test('GET /api/sessions and GET /api/sessions/:sessionId expose decision timeline', async () => {
  const store = new SessionStore(null); // pure in-memory for isolated test
  const app = createApp(store);
  const server = http.createServer(app);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const logResp = await fetch(`${baseUrl}/api/sessions/log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'DC-TEST-01',
        priorState: {
          turn: 0,
          act: 1,
          location: 'Sector 04 — Lookout Ridge',
          stats: { scrap: 20, rations: 65, battery: 78, trust: 45, threat: 22 },
          inventory: ['Handheld Transceiver'],
          memory_facts: ['Link locked'],
          scene_mood: 'tense',
        },
        playerAction: 'Sweep ranger lockers',
        envelope: {
          tier: 'OFFLINE_RADIO',
          model: 'deterministic-sector04-3act-v2',
          result: {
            action_status: 'VALID',
            act: 1,
            location: 'Sector 04 — Ashline Ranger Shack',
            radio_beats: [{ speaker: 'Overseer', tone: 'calm', text: 'Good work.' }],
            state_deltas: { scrap: 14, rations: 8, battery: 4, trust: 5, threat: 2 },
            new_items: [],
            memory_facts: ['Swept lockers'],
            scene_mood: 'calm',
            choices: [
              { id: 'c1', label: 'A', risk: 'low' },
              { id: 'c2', label: 'B', risk: 'med' },
              { id: 'c3', label: 'C', risk: 'high' },
            ],
            game_over: false,
            ending_type: 'NONE',
          },
        },
      }),
    });
    assert.equal(logResp.status, 200);

    const listResp = await fetch(`${baseUrl}/api/sessions`);
    assert.equal(listResp.status, 200);
    const listBody = (await listResp.json()) as {
      sessions: Array<{ sessionId: string; act: number; location: string; decisionCount: number }>;
    };
    assert.equal(listBody.sessions.length, 1);
    assert.equal(listBody.sessions[0].sessionId, 'DC-TEST-01');
    assert.equal(listBody.sessions[0].act, 1);
    assert.equal(listBody.sessions[0].decisionCount, 1);

    const detailResp = await fetch(`${baseUrl}/api/sessions/DC-TEST-01`);
    assert.equal(detailResp.status, 200);
    const detailBody = (await detailResp.json()) as {
      session: {
        stats: { scrap: number };
        decisions: Array<{ player_action: string; tier: string }>;
      };
    };
    assert.equal(detailBody.session.stats.scrap, 34);
    assert.equal(detailBody.session.decisions[0].player_action, 'Sweep ranger lockers');
    assert.equal(detailBody.session.decisions[0].tier, 'OFFLINE_RADIO');

    const missingResp = await fetch(`${baseUrl}/api/sessions/UNKNOWN`);
    assert.equal(missingResp.status, 404);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('production SPA fallback serves index.html on /director without intercepting /api routes', async () => {
  const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-dist-'));
  fs.writeFileSync(
    path.join(tmpDist, 'index.html'),
    '<!doctype html><html><body>DEAD_CHANNEL_SPA</body></html>',
    'utf-8'
  );

  const store = new SessionStore(null);
  const app = createApp(store, { distDir: tmpDist, forceSpaFallback: true });
  const server = http.createServer(app);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const directorResp = await fetch(`${baseUrl}/director`);
    assert.equal(directorResp.status, 200);
    const html = await directorResp.text();
    assert.match(html, /DEAD_CHANNEL_SPA/);

    const apiMissing = await fetch(`${baseUrl}/api/nonexistent`);
    assert.equal(apiMissing.status, 404);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDist, { recursive: true, force: true });
  }
});

test('POST /api/campaign/seed persists fallback seed when API key is absent and caches per sessionId', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const store = new SessionStore(null);
  const app = createApp(store);
  const server = http.createServer(app);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const first = await fetch(`${baseUrl}/api/campaign/seed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'DC-SEED-01' }),
    });
    assert.equal(first.status, 200);
    const firstBody = (await first.json()) as {
      ok: boolean;
      sessionId: string;
      seed: { overseer_motive: string; source: string; model: string };
    };
    assert.equal(firstBody.ok, true);
    assert.equal(firstBody.sessionId, 'DC-SEED-01');
    assert.equal(firstBody.seed.source, 'fallback');
    assert.equal(firstBody.seed.model, 'gemini-4-carbon');
    assert.ok(firstBody.seed.overseer_motive.length > 0);

    const second = await fetch(`${baseUrl}/api/campaign/seed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'DC-SEED-01' }),
    });
    assert.equal(second.status, 200);
    const secondBody = (await second.json()) as {
      seed: { overseer_motive: string };
    };
    assert.equal(secondBody.seed.overseer_motive, firstBody.seed.overseer_motive);
  } finally {
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('evaluateActionGate evaluates gemini-decision-1 responses and gracefully bypasses on failure', async () => {
  const state = {
    turn: 1,
    act: 1 as const,
    location: 'Sector 04 — Lookout Ridge',
    stats: { scrap: 20, rations: 65, battery: 78, trust: 45, threat: 22 },
    inventory: ['Handheld Transceiver'],
    memory_facts: ['Link locked'],
    scene_mood: 'tense' as const,
  };

  const bypassed = await evaluateActionGate({
    state,
    lastSummary: 'Carrier active.',
    playerAction: { type: 'choice', id: 'c1', text: 'Sweep lockers' },
  });
  assert.equal(bypassed.status, 'bypassed');
  assert.equal(bypassed.action_route, 'valid');
  assert.equal(bypassed.model, 'gemini-decision-1');

  const evaluated = await evaluateActionGate({
    state,
    lastSummary: 'Carrier active.',
    playerAction: { type: 'custom', text: 'Pry open depot door with Crowbar' },
    caller: async (payload) => {
      assert.equal(payload.model, 'gemini-decision-1');
      return {
        answers: {
          action_route: {
            type: 'choice',
            choice: 'impossible',
            confidence: 0.92,
            probabilities: { impossible: 0.92, valid: 0.08 },
          },
          suspicion_risk: {
            type: 'score',
            score: 2.1,
            confidence: 0.88,
          },
        },
      };
    },
  });
  assert.equal(evaluated.status, 'evaluated');
  assert.equal(evaluated.action_route, 'impossible');
  assert.equal(evaluated.confidence, 0.88);
  assert.equal(evaluated.suspicion_risk, 'guarded');

  const errorBypass = await evaluateActionGate({
    state,
    lastSummary: 'Carrier active.',
    playerAction: { type: 'choice', id: 'c1', text: 'Listen' },
    caller: async () => {
      throw new Error('503 unavailable');
    },
  });
  assert.equal(errorBypass.status, 'bypassed');
  assert.match(errorBypass.bypass_reason ?? '', /503 unavailable/);
});
