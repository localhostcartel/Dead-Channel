import { sanitizeCompactState } from '../../shared/schema.ts';
import type { TurnEnvelope, TurnRequest } from '../../shared/types.ts';
import { runOfflineTurn } from './offlineEngine.ts';
import {
  WEBGPU_MODEL_ID,
  detectWebGPUAdapter,
  runWebGPUTurn,
} from './webgpuClient.ts';

const CLIENT_PROXY_TIMEOUT_MS = 18000;

export function broadcastSessionSync(
  sessionId: string | undefined,
  event: 'turn' | 'start' | 'sync' = 'turn'
): void {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined' || !sessionId) {
    return;
  }
  try {
    const channel = new BroadcastChannel('dead-channel-sync');
    channel.postMessage({ sessionId, event, timestamp: Date.now() });
    channel.close();
  } catch {
    // Ignore BroadcastChannel errors in restricted environments
  }
}

function logFallbackDecisionSilently(
  req: TurnRequest,
  envelope: TurnEnvelope
): void {
  if (!req.sessionId) return;
  void fetch('/api/sessions/log', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId: req.sessionId,
      priorState: req.state,
      playerAction: req.player_action.text,
      envelope,
    }),
  })
    .then(() => {
      broadcastSessionSync(req.sessionId, 'turn');
    })
    .catch(() => {});
}

export async function resolveTurn(
  rawReq: TurnRequest
): Promise<TurnEnvelope> {
  const req: TurnRequest = {
    ...rawReq,
    state: sanitizeCompactState(rawReq.state),
    last_summary: rawReq.last_summary.slice(0, 400),
  };

  let cloudFailureReason: string | undefined;

  // Tier 1 + Tier 2: Cloud Proxy (/api/turn -> gemini-4-hydrogen/neon -> gemini-3.8-flash -> gemini-3.5-flash-lite)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CLIENT_PROXY_TIMEOUT_MS);
  try {
    const resp = await fetch('/api/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
      signal: controller.signal,
    });

    if (resp.ok) {
      return (await resp.json()) as TurnEnvelope;
    }

    const errPayload = (await resp.json().catch(() => null)) as {
      error?: string;
    } | null;
    cloudFailureReason = errPayload?.error || `Proxy HTTP ${resp.status}`;
  } catch (err) {
    cloudFailureReason =
      err instanceof Error ? err.message : 'Cloud proxy unreachable';
  } finally {
    clearTimeout(timer);
  }

  // Tier 3: Silent WebGPU fallback (gemma3-1b-it-q4f16_1-MLC) gated by navigator.gpu
  const canTryWebGPU = await detectWebGPUAdapter();
  if (canTryWebGPU) {
    const started = Date.now();
    try {
      const result = await runWebGPUTurn(req);
      const envelope: TurnEnvelope = {
        result,
        tier: 'LOCAL_WEBGPU',
        model: WEBGPU_MODEL_ID,
        active_model_tier: 'WEBGPU',
        latency_ms: Date.now() - started,
        fallback_reason: cloudFailureReason,
      };
      logFallbackDecisionSilently(req, envelope);
      return envelope;
    } catch (gpuErr) {
      const gpuMsg =
        gpuErr instanceof Error ? gpuErr.message : 'WebGPU execution failed';
      cloudFailureReason = `${cloudFailureReason ?? 'Cloud unavailable'} | WebGPU: ${gpuMsg}`;
    }
  }

  // Tier 4: Zero-Fail Offline Radio 3-Act deterministic story engine (silent)
  const startedOffline = Date.now();
  const envelope: TurnEnvelope = {
    result: runOfflineTurn(req),
    tier: 'OFFLINE_RADIO',
    model: 'deterministic-sector04-3act-v2',
    active_model_tier: 'OFFLINE',
    latency_ms: Date.now() - startedOffline,
    fallback_reason: cloudFailureReason,
  };
  logFallbackDecisionSilently(req, envelope);
  return envelope;
}
