import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isValidAudioTurnRequest,
  isValidCampaignSeedRequest,
  isValidTtsRequest,
  isValidTurnRequest,
  sanitizeCampaignSeed,
  sanitizeCompactState,
} from '../shared/schema.ts';
import type { CompactGameState, TurnEnvelope } from '../shared/types.ts';
import {
  generateCampaignSeed,
  generateCloudAudioTurn,
  generateCloudTurn,
} from './gemini.ts';
import { SessionStore, sessionStore } from './sessions.ts';
import { createGeminiTtsCaller, generateSpeechAudio } from './tts.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_DIST_DIR = path.resolve(__dirname, '..', 'dist');

export function createApp(
  store: SessionStore = sessionStore,
  options: { distDir?: string; forceSpaFallback?: boolean } = {}
) {
  const app = express();
  const distDir = options.distDir ?? DEFAULT_DIST_DIR;
  const serveSpa = options.forceSpaFallback ?? process.env.NODE_ENV === 'production';

  app.use(cors());
  app.use('/api/turn-audio', express.json({ limit: '4mb' }));
  app.use(express.json({ limit: '128kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'dead-channel-proxy',
      hasKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
      stateless: true,
    });
  });

  app.post('/api/campaign/seed', async (req, res) => {
    if (!isValidCampaignSeedRequest(req.body)) {
      res.status(400).json({
        error: 'Invalid campaign seed payload. Expected { sessionId }.',
        code: 'INVALID_REQUEST',
      });
      return;
    }

    const sessionId = req.body.sessionId.trim().slice(0, 64);
    const existingSeed = store.getCampaignSeed(sessionId);
    if (existingSeed) {
      res.json({
        ok: true,
        sessionId,
        seed: existingSeed,
      });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    const seed = await generateCampaignSeed(apiKey, sessionId);
    store.setCampaignSeed(sessionId, seed);

    res.json({
      ok: true,
      sessionId,
      seed,
    });
  });

  app.get('/api/sessions', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({ sessions: store.listRecent() });
  });

  app.get('/api/sessions/:sessionId', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const record = store.getSession(req.params.sessionId);
    if (!record) {
      res.status(404).json({ error: 'Session not found', code: 'NOT_FOUND' });
      return;
    }
    res.json({ session: record });
  });

  app.post('/api/sessions/start', (req, res) => {
    const body = req.body as {
      sessionId?: string;
      state?: CompactGameState;
    } | null;

    if (!body || typeof body.sessionId !== 'string' || !body.sessionId.trim() || !body.state) {
      res.status(400).json({ error: 'Invalid session start payload', code: 'INVALID_REQUEST' });
      return;
    }

    const record = store.upsertSessionSnapshot({
      sessionId: body.sessionId.trim().slice(0, 64),
      state: sanitizeCompactState(body.state),
      lastTier: 'OFFLINE_RADIO',
      gameOver: false,
      endingType: 'NONE',
    });

    res.json({ ok: true, session: record });
  });

  app.post('/api/sessions/sync', (req, res) => {
    const body = req.body as {
      sessionId?: string;
      state?: CompactGameState;
      gameOver?: boolean;
      endingType?: 'NONE' | 'RESCUE' | 'LOST_SIGNAL';
    } | null;

    if (!body || typeof body.sessionId !== 'string' || !body.sessionId.trim() || !body.state) {
      res.status(400).json({ error: 'Invalid session sync payload', code: 'INVALID_REQUEST' });
      return;
    }

    const record = store.upsertSessionSnapshot({
      sessionId: body.sessionId.trim().slice(0, 64),
      state: sanitizeCompactState(body.state),
      gameOver: body.gameOver,
      endingType: body.endingType,
    });

    res.json({ ok: true, session: record });
  });

  app.post('/api/sessions/log', (req, res) => {
    const body = req.body as {
      sessionId?: string;
      priorState?: CompactGameState;
      playerAction?: string;
      envelope?: TurnEnvelope;
    } | null;

    if (
      !body ||
      typeof body.sessionId !== 'string' ||
      !body.sessionId.trim() ||
      !body.priorState ||
      typeof body.playerAction !== 'string' ||
      !body.envelope?.result
    ) {
      res.status(400).json({ error: 'Invalid session log payload', code: 'INVALID_REQUEST' });
      return;
    }

    const record = store.recordDecision({
      sessionId: body.sessionId.trim().slice(0, 64),
      priorState: sanitizeCompactState(body.priorState),
      playerAction: body.playerAction.trim().slice(0, 500),
      envelope: body.envelope,
    });

    res.json({ ok: true, session: record });
  });

  app.post('/api/turn', async (req, res) => {
    if (!isValidTurnRequest(req.body)) {
      res.status(400).json({
        error: 'Invalid turn payload. Expected { state, last_summary, player_action }.',
        code: 'INVALID_REQUEST',
      });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured; client fallback required.',
        code: 'NO_API_KEY',
      });
      return;
    }

    try {
      const cleanState = sanitizeCompactState(req.body.state);
      const sessionId =
        typeof req.body.sessionId === 'string' && req.body.sessionId.trim()
          ? req.body.sessionId.trim().slice(0, 64)
          : undefined;

      const cleanBody = {
        ...req.body,
        state: cleanState,
        last_summary: req.body.last_summary.slice(0, 400),
        player_action: {
          ...req.body.player_action,
          text: req.body.player_action.text.trim().slice(0, 500),
        },
        ...(req.body.campaign_seed
          ? { campaign_seed: sanitizeCampaignSeed(req.body.campaign_seed) }
          : {}),
      };

      let campaignSeed = sessionId ? store.getCampaignSeed(sessionId) : undefined;
      if (!campaignSeed && cleanBody.campaign_seed) {
        campaignSeed = cleanBody.campaign_seed;
        if (sessionId) {
          store.setCampaignSeed(sessionId, campaignSeed);
        }
      }
      const envelope = await generateCloudTurn(apiKey, cleanBody, campaignSeed);
      if (sessionId) {
        store.recordDecision({
          sessionId,
          priorState: cleanState,
          playerAction: cleanBody.player_action.text,
          envelope,
        });
      }
      res.json(envelope);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Cloud inference failed';
      res.status(503).json({
        error: message,
        code: 'CLOUD_UNAVAILABLE',
      });
    }
  });

  app.post('/api/turn-audio', async (req, res) => {
    if (!isValidAudioTurnRequest(req.body)) {
      res.status(400).json({
        error:
          'Invalid audio turn payload. Expected { state, last_summary, audio: { data, mimeType } }.',
        code: 'INVALID_REQUEST',
      });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured; speech fallback required.',
        code: 'NO_API_KEY',
      });
      return;
    }

    try {
      const cleanState = sanitizeCompactState(req.body.state);
      const sessionId =
        typeof req.body.sessionId === 'string' && req.body.sessionId.trim()
          ? req.body.sessionId.trim().slice(0, 64)
          : undefined;

      const cleanBody = {
        ...req.body,
        state: cleanState,
        last_summary: req.body.last_summary.slice(0, 400),
        ...(typeof req.body.player_transcript === 'string' && req.body.player_transcript.trim()
          ? { player_transcript: req.body.player_transcript.trim().slice(0, 500) }
          : {}),
        ...(req.body.campaign_seed
          ? { campaign_seed: sanitizeCampaignSeed(req.body.campaign_seed) }
          : {}),
      };

      let campaignSeed = sessionId ? store.getCampaignSeed(sessionId) : undefined;
      if (!campaignSeed && cleanBody.campaign_seed) {
        campaignSeed = cleanBody.campaign_seed;
        if (sessionId) {
          store.setCampaignSeed(sessionId, campaignSeed);
        }
      }
      const envelope = await generateCloudAudioTurn(apiKey, cleanBody, campaignSeed);
      if (sessionId) {
        store.recordDecision({
          sessionId,
          priorState: cleanState,
          playerAction: cleanBody.player_transcript || '[VOICE PTT TRANSMISSION]',
          envelope,
        });
      }
      res.json(envelope);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Cloud audio turn failed';
      res.status(503).json({
        error: message,
        code: 'AUDIO_TURN_UNAVAILABLE',
      });
    }
  });

  app.post('/api/tts', async (req, res) => {
    if (!isValidTtsRequest(req.body)) {
      res.status(400).json({
        error: 'Invalid TTS payload. Expected { text, speaker, tone? }.',
        code: 'INVALID_REQUEST',
      });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({
        fallback: 'WEB_SPEECH',
        error: 'GEMINI_API_KEY not configured',
      });
      return;
    }

    try {
      const caller = createGeminiTtsCaller(apiKey);
      const ttsResult = await generateSpeechAudio(req.body, caller);
      res.json(ttsResult);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Cloud TTS unavailable';
      res.status(503).json({
        fallback: 'WEB_SPEECH',
        error: message,
      });
    }
  });

  if (serveSpa && fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get(/^\/(?!api(?:\/|$)).*/, (req, res) => {
      if (req.path === '/director' || req.path.startsWith('/director/')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMainModule) {
  const PORT = Number(process.env.PORT) || 8080;
  const app = createApp();
  app.listen(PORT, '0.0.0.0', () => {
    const hasKey = Boolean(process.env.GEMINI_API_KEY?.trim());
    console.log(
      `[dead-channel-proxy] listening on 0.0.0.0:${PORT} (GEMINI_API_KEY: ${hasKey ? 'SET' : 'MISSING - offline fallback ready'})`
    );
  });
}
