import { extractJsonObject, normalizeTurnResponse } from '../../shared/schema.ts';
import { SYSTEM_PROMPT, buildUserTurnPrompt } from '../../shared/prompt.ts';
import type { TurnRequest, TurnResponse } from '../../shared/types.ts';

export const WEBGPU_MODEL_ID = 'gemma3-1b-it-q4f16_1-MLC';

export type WebGPUStatus = 'idle' | 'unsupported' | 'loading' | 'ready' | 'error';

export function hasWebGPUFeature(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    'gpu' in navigator &&
    Boolean((navigator as Navigator & { gpu?: unknown }).gpu)
  );
}

export async function detectWebGPUAdapter(): Promise<boolean> {
  if (!hasWebGPUFeature()) return false;
  try {
    const gpu = (navigator as Navigator & { gpu: { requestAdapter: () => Promise<unknown | null> } }).gpu;
    const adapter = await gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

interface LazyEngineHandle {
  chat: {
    completions: {
      create: (params: {
        messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
        temperature?: number;
        max_tokens?: number;
        response_format?: { type: 'json_object' };
      }) => Promise<{
        choices: Array<{ message?: { content?: string | null } }>;
      }>;
    };
  };
}

let engineInstance: LazyEngineHandle | null = null;
let engineInitPromise: Promise<LazyEngineHandle> | null = null;

export async function ensureWebGPUEngine(
  onProgress?: (text: string) => void
): Promise<LazyEngineHandle> {
  if (engineInstance) return engineInstance;
  if (engineInitPromise) return engineInitPromise;

  engineInitPromise = (async () => {
    const adapterOk = await detectWebGPUAdapter();
    if (!adapterOk) {
      throw new Error('WebGPU adapter unavailable');
    }

    const { CreateWebWorkerMLCEngine } = await import('@mlc-ai/web-llm');
    const worker = new Worker(
      new URL('./webgpu.worker.ts', import.meta.url),
      { type: 'module' }
    );

    const engine = await CreateWebWorkerMLCEngine(worker, WEBGPU_MODEL_ID, {
      initProgressCallback: (report) => {
        onProgress?.(report.text);
      },
    });

    engineInstance = engine as unknown as LazyEngineHandle;
    return engineInstance;
  })();

  try {
    return await engineInitPromise;
  } catch (err) {
    engineInitPromise = null;
    throw err;
  }
}

export async function runWebGPUTurn(
  req: TurnRequest,
  onProgress?: (text: string) => void
): Promise<TurnResponse> {
  const engine = await ensureWebGPUEngine(onProgress);
  const completion = await engine.chat.completions.create({
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: buildUserTurnPrompt(req) },
    ],
    temperature: 0.6,
    max_tokens: 650,
    response_format: { type: 'json_object' },
  });

  const content = completion.choices[0]?.message?.content;
  if (!content) {
    throw new Error('WebGPU model returned empty completion');
  }

  const parsed = extractJsonObject(content);
  return normalizeTurnResponse(
    parsed,
    req.state.stats,
    req.state.act,
    req.state.location
  );
}
