/**
 * Which AI service the assistant uses, from the environment (set on Render →
 * Environment). Nothing here is ever sent to the browser except the names.
 *
 *   ANTHROPIC_API_KEY   key for Claude: Anthropic itself or a gateway that speaks its API
 *   ANTHROPIC_BASE_URL  the gateway's address (default https://api.anthropic.com)
 *   ANTHROPIC_MODEL     optional; by default the gateway's model list decides (a fast Sonnet/Haiku first)
 *
 *   AI_API_KEY      key of an OpenAI-compatible service (OpenAI, OpenRouter, a local distributor…)
 *   AI_BASE_URL     its API address, e.g. https://api.openai.com/v1 (default) or https://openrouter.ai/api/v1
 *   AI_MODEL        chat model, e.g. gpt-4o-mini (default)
 *   AI_TTS_MODEL    voice model on the same service (default gpt-4o-mini-tts); AI_TTS_VOICE (default onyx, a male voice)
 *   AI_STT_MODEL    speech-to-text model on the same service (default whisper-1)
 *
 *   GEMINI_API_KEY  key from Google AI Studio (free tier) — used for chat when there is no other key,
 *                   and for the Arabic male voice
 *   GEMINI_MODEL / GEMINI_TTS_MODEL / GEMINI_TTS_VOICE (default Charon, a male voice)
 *
 *   AZURE_SPEECH_KEY + AZURE_SPEECH_REGION  the voice from Azure AI Speech (free tier: 500,000 characters a month);
 *                   AZURE_SPEECH_VOICE (default ar-SA-HamedNeural, a male voice for Modern Standard Arabic)
 *
 *   AI_PROVIDER     force "anthropic", "openai", "gemini" or "local" (local = built-in Arabic commands, no AI service)
 *   AI_VOICE        "off" to never make server voice (the browser's voice is used)
 *
 * Chat uses the first service that has a key, in the order above. The voice uses
 * Azure first, then Gemini, then the OpenAI-compatible service, then the browser.
 */
export interface AiSettings {
  provider: 'anthropic' | 'openai' | 'gemini' | 'local';
  anthropic?: { apiKey: string; baseUrl: string; model?: string };
  openai?: { apiKey: string; baseUrl: string; model: string; ttsModel: string; ttsVoice: string; sttModel: string };
  gemini?: { apiKey: string; model?: string; ttsModel?: string; ttsVoice: string };
  azureSpeech?: { key: string; region: string; endpoint?: string; voiceAr: string; voiceEn: string };
  voice: boolean;
}

/**
 * A value as typed in the settings. Cleans what is easy to paste by mistake:
 * quotes, a "Bearer " prefix, or the whole line "NAME=value".
 */
const env = (name: string) =>
  String(process.env[name] || '')
    .trim()
    .replace(new RegExp(`^${name}\\s*=\\s*`), '')
    .replace(/^["']|["']$/g, '')
    .trim();
/** A key left as the example's placeholder ("MY_GEMINI_API_KEY", "your-key") counts as not set. */
const key = (name: string) => {
  const v = env(name).replace(/^Bearer\s+/i, '').trim();
  return /^(my_|your|<|placeholder|xxx|changeme)/i.test(v) ? '' : v;
};
/** An API address without a trailing slash or an endpoint pasted at its end. */
const address = (value: string, endpoints: RegExp) => value.replace(/\/+$/, '').replace(endpoints, '').replace(/\/+$/, '');

export function aiSettings(): AiSettings {
  const anthropicKey = key('ANTHROPIC_API_KEY') || key('CLAUDE_API_KEY');
  const openaiKey = key('AI_API_KEY') || key('OPENAI_API_KEY');
  const geminiKey = key('GEMINI_API_KEY') || key('GOOGLE_API_KEY');
  const anthropic = anthropicKey
    ? {
        apiKey: anthropicKey,
        baseUrl: address(env('ANTHROPIC_BASE_URL') || 'https://api.anthropic.com', /\/v1(\/messages)?$/i),
        model: env('ANTHROPIC_MODEL') || env('CLAUDE_MODEL') || undefined,
      }
    : undefined;
  const openai = openaiKey
    ? {
        apiKey: openaiKey,
        // The address as pasted from a provider's docs may end with the endpoint itself.
        baseUrl: address(env('AI_BASE_URL') || env('OPENAI_BASE_URL') || 'https://api.openai.com/v1', /\/chat\/completions$/i),
        model: env('AI_MODEL') || 'gpt-4o-mini',
        ttsModel: env('AI_TTS_MODEL') || 'gpt-4o-mini-tts',
        ttsVoice: env('AI_TTS_VOICE') || 'onyx',
        sttModel: env('AI_STT_MODEL') || 'whisper-1',
      }
    : undefined;
  const gemini = geminiKey
    ? {
        apiKey: geminiKey,
        model: env('GEMINI_MODEL') || undefined,
        ttsModel: env('GEMINI_TTS_MODEL') || undefined,
        ttsVoice: env('GEMINI_TTS_VOICE') || 'Charon',
      }
    : undefined;
  const azureKey = key('AZURE_SPEECH_KEY') || key('SPEECH_KEY');
  // "West Europe" as shown in the portal → westeurope
  const azureRegion = (env('AZURE_SPEECH_REGION') || env('SPEECH_REGION')).toLowerCase().replace(/[\s_-]+/g, '');
  const azureEndpoint = env('AZURE_SPEECH_ENDPOINT') || undefined;
  const azureSpeech =
    azureKey && (azureRegion || azureEndpoint)
      ? {
          key: azureKey,
          region: azureRegion,
          endpoint: azureEndpoint,
          voiceAr: env('AZURE_SPEECH_VOICE') || 'ar-SA-HamedNeural',
          voiceEn: env('AZURE_SPEECH_VOICE_EN') || 'en-US-AndrewNeural',
        }
      : undefined;
  const forced = env('AI_PROVIDER').toLowerCase();
  let provider: AiSettings['provider'] = anthropic ? 'anthropic' : openai ? 'openai' : gemini ? 'gemini' : 'local';
  if (forced === 'local') provider = 'local';
  else if ((forced === 'anthropic' || forced === 'claude') && anthropic) provider = 'anthropic';
  else if (forced === 'gemini' && gemini) provider = 'gemini';
  else if (forced === 'openai' && openai) provider = 'openai';
  return { provider, anthropic, openai, gemini, azureSpeech, voice: env('AI_VOICE').toLowerCase() !== 'off' };
}
