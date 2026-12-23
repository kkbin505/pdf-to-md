import { requestUrl } from 'obsidian';

export type Provider = 'openai' | 'qwen' | 'gemini' | 'claude' | 'local';

export interface ModelInfo {
  id: string;
  name: string;
}

export const PROVIDERS: { id: Provider; name: string }[] = [
  { id: 'openai', name: 'OpenAI' },
  { id: 'gemini', name: 'Google Gemini' },
  { id: 'claude', name: 'Anthropic Claude' },
  { id: 'qwen', name: 'Alibaba Qwen (千问)' },
  { id: 'local', name: 'Local (Ollama / LM Studio / llama.cpp)' },
];

/** Built-in list, used before the first refresh or when the API is unreachable. */
export const FALLBACK_MODELS: Record<Provider, ModelInfo[]> = {
  openai: [
    { id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna' },
    { id: 'gpt-5.4-mini', name: 'GPT-5.4 Mini' },
    { id: 'gpt-5.4', name: 'GPT-5.4' },
  ],
  gemini: [
    { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' },
    { id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash' },
    { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' },
    { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' },
  ],
  claude: [
    { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' },
    { id: 'claude-haiku-4-5-20251001', name: 'Claude Haiku 4.5' },
    { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6' },
    { id: 'claude-opus-4-7', name: 'Claude Opus 4.7' },
  ],
  qwen: [
    { id: 'qwen3-vl-plus', name: 'qwen3-vl-plus' },
    { id: 'qwen3.5-plus', name: 'qwen3.5-plus' },
    { id: 'qwen3.5-ocr', name: 'qwen3.5-ocr' },
    { id: 'qwen-vl-ocr', name: 'qwen-vl-ocr' },
  ],
  local: [{ id: 'glm-ocr:bf16', name: 'glm-ocr:bf16' }],
};

export const DEFAULT_MODELS: Record<Provider, string> = {
  openai: 'gpt-5.6-luna',
  gemini: 'gemini-3.8-flash',
  claude: 'claude-haiku-5-5',
  qwen: 'qwen3-vl-plus',
  local: 'glm-ocr:bf16',
};

// Any GPT-4+ / o-series chat model; future generations (gpt-6, gpt-7…) match automatically.
// Excluded: non-chat endpoints (pro / codex are Responses-API only), audio, realtime/live, image,
// and domain-specific variants (healthcare) that clutter the list.
const OPENAI_EXCLUDE = /embedding|tts|whisper|dall-e|audio|realtime|live|transcribe|search|moderation|image|codex|instruct|-pro\b|healthcare/i;
const OPENAI_INCLUDE = /^(gpt-[4-9]|o\d|chatgpt-)/i;
// Excluded: image generators (image / nano-banana), audio-only (transcribe, tts), agents (computer-use, customtools).
const GEMINI_EXCLUDE = /embedding|aqa|imagen|image|nano-banana|tts|transcribe|veo|learnlm|robotics|computer-use|customtools/i;
// Vision: VL / OCR / omni models, and Qwen 3.5+ which is natively multimodal.
// Realtime models are WebSocket-only; audio/speech/translation models take no images.
const QWEN_INCLUDE = /vl|omni|qvq|ocr|^qwen3\.[5-9]|^qwen[4-9]|^gui-/i;
const QWEN_EXCLUDE = /realtime|audio|speech|tts|asr|-mt-|character|coder|embedding|rerank|image|livetranslate|^qwen3\.7-max/i;

interface IdList { data?: { id: string; display_name?: string }[] }
interface GeminiList { models?: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[] }

async function getJson<T>(url: string, headers: Record<string, string>): Promise<T> {
  let response;
  try {
    response = await requestUrl({ url, method: 'GET', headers, throw: false });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`Network error: ${msg}`);
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error(`Unauthorized (${response.status}): check your API key`);
  }
  if (response.status >= 400) {
    throw new Error(`HTTP ${response.status}: ${response.text.substring(0, 200)}`);
  }
  try {
    return response.json as T;
  } catch {
    throw new Error(`Invalid JSON response: ${response.text.substring(0, 200)}`);
  }
}

function sortModels(models: ModelInfo[]): ModelInfo[] {
  const seen = new Set<string>();
  return models
    .filter(m => (seen.has(m.id) ? false : (seen.add(m.id), true)))
    .sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }));
}

/** Fetch the provider's current model list, filtered to models usable for image → Markdown. */
export async function fetchModels(
  provider: Provider,
  apiKey: string,
  localBaseUrl: string
): Promise<ModelInfo[]> {
  switch (provider) {
    case 'openai': {
      const data = await getJson<IdList>('https://api.openai.com/v1/models', {
        Authorization: `Bearer ${apiKey}`,
      });
      return sortModels(
        (data?.data ?? [])
          .map(m => String(m.id))
          .filter(id => OPENAI_INCLUDE.test(id) && !OPENAI_EXCLUDE.test(id))
          .map(id => ({ id, name: id }))
      );
    }

    case 'gemini': {
      const data = await getJson<GeminiList>(
        `https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&key=${encodeURIComponent(apiKey)}`,
        {}
      );
      return sortModels(
        (data?.models ?? [])
          .filter(m => (m.supportedGenerationMethods ?? []).includes('generateContent'))
          .map(m => ({
            id: String(m.name).replace(/^models\//, ''),
            name: m.displayName ? `${m.displayName} (${String(m.name).replace(/^models\//, '')})` : String(m.name),
          }))
          .filter(m => m.id.startsWith('gemini-') && !GEMINI_EXCLUDE.test(m.id))
      );
    }

    case 'claude': {
      const data = await getJson<IdList>('https://api.anthropic.com/v1/models?limit=1000', {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      });
      // API already returns newest first — keep that order.
      return (data?.data ?? []).map(m => ({
        id: String(m.id),
        name: m.display_name ? `${m.display_name} (${m.id})` : String(m.id),
      }));
    }

    case 'qwen': {
      const data = await getJson<IdList>('https://dashscope.aliyuncs.com/compatible-mode/v1/models', {
        Authorization: `Bearer ${apiKey}`,
      });
      return sortModels(
        (data?.data ?? [])
          .map(m => String(m.id))
          .filter(id => QWEN_INCLUDE.test(id) && !QWEN_EXCLUDE.test(id))
          .map(id => ({ id, name: id }))
      );
    }

    case 'local': {
      const base = (localBaseUrl || 'http://localhost:11434/v1').replace(/\/$/, '');
      const headers: Record<string, string> = {};
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
      const data = await getJson<IdList>(`${base}/models`, headers);
      return sortModels(
        (data?.data ?? []).map(m => ({ id: String(m.id), name: String(m.id) }))
      );
    }
  }
}
