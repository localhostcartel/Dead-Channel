export const GEMINI_4_CARBON = 'gemini-4-carbon' as const;
export const GEMINI_4_NEON = 'gemini-4-neon' as const;
export const GEMINI_4_HYDROGEN = 'gemini-4-hydrogen' as const;
export const GEMINI_DECISION_1 = 'gemini-decision-1' as const;
export const GEMINI_3_8_FLASH = 'gemini-3.8-flash' as const;
export const GEMINI_3_5_FLASH_LITE = 'gemini-3.5-flash-lite' as const;
export const GEMINI_3_8_FLASH_TTS = 'gemini-3.8-flash-tts' as const;
export const GEMINI_3_8_FLASH_LITE_TTS = 'gemini-3.8-flash-lite-tts' as const;
export const WEBGPU_LOCAL_MODEL = 'gemma3-1b-it-q4f16_1-MLC' as const;

export const MODELS = {
  CARBON: GEMINI_4_CARBON,
  NEON: GEMINI_4_NEON,
  HYDROGEN: GEMINI_4_HYDROGEN,
  DECISION: GEMINI_DECISION_1,
  FLASH_FALLBACK: GEMINI_3_8_FLASH,
  FLASH_LITE_FALLBACK: GEMINI_3_5_FLASH_LITE,
  TTS_PRIMARY: GEMINI_3_8_FLASH_TTS,
  TTS_FALLBACK: GEMINI_3_8_FLASH_LITE_TTS,
  WEBGPU: WEBGPU_LOCAL_MODEL,
} as const;

export const GEMINI_4_MODEL_IDS = [
  GEMINI_4_CARBON,
  GEMINI_4_NEON,
  GEMINI_4_HYDROGEN,
] as const;

export const NARRATIVE_CLOUD_FALLBACK_CHAIN = [
  GEMINI_3_8_FLASH,
  GEMINI_3_5_FLASH_LITE,
] as const;

export const TTS_CLOUD_MODELS = [
  GEMINI_3_8_FLASH_TTS,
  GEMINI_3_8_FLASH_LITE_TTS,
] as const;

export type ModelId = (typeof MODELS)[keyof typeof MODELS];
export type Gemini4ModelId = (typeof GEMINI_4_MODEL_IDS)[number];

/**
 * Type guard identifying Gemini 4 models that require strict parameter hygiene
 * (no temperature, topP, topK, thinkingBudget, or MINIMAL thinkingLevel).
 */
export function isGemini4Model(modelId: string): modelId is Gemini4ModelId {
  return (GEMINI_4_MODEL_IDS as readonly string[]).includes(modelId);
}
