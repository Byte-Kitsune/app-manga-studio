import Anthropic from '@anthropic-ai/sdk';
import type { Effort, LlmImage } from '../src/lib/llmTypes.ts';
import { HttpError } from './errors.ts';

/** List prices in USD per 1M tokens (input, output). Unknown models are booked at 0. */
const PRICES: Record<string, [number, number]> = {
  'claude-fable-5-2': [8, 40],
  'claude-opus-5-5': [4, 20],
  'claude-sonnet-5-5': [2, 10],
  'claude-haiku-5-5': [0.1, 0.5],
};

/** Models that support server-side refusal fallbacks (`fallbacks: "default"`). */
const FALLBACK_MODELS = ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5'];

const clients = new Map<string, Anthropic>();

function client(apiKey: string): Anthropic {
  let c = clients.get(apiKey);
  if (!c) {
    c = new Anthropic({ apiKey });
    clients.set(apiKey, c);
  }
  return c;
}

export interface AnthropicRequest {
  system: string;
  prompt: string;
  image?: LlmImage;
  model: string;
  maxTokens?: number;
  effort?: Effort;
  apiKey: string | undefined;
}

function userContent(req: AnthropicRequest): string | Anthropic.Beta.BetaContentBlockParam[] {
  if (!req.image) return req.prompt;
  const media_type = req.image.mediaType as Anthropic.Beta.BetaBase64ImageSource['media_type'];
  return [
    { type: 'image', source: { type: 'base64', media_type, data: req.image.data } },
    { type: 'text', text: req.prompt },
  ];
}

export async function runAnthropic(req: AnthropicRequest): Promise<{ text: string; cost: number; model: string }> {
  const apiKey = req.apiKey;
  if (!apiKey) {
    throw new HttpError(400, 'No Anthropic API key: enter one in the settings or set ANTHROPIC_API_KEY for the server.');
  }
  const model = req.model || 'claude-opus-5-5';
  const withFallback = FALLBACK_MODELS.includes(model);

  try {
    // Streaming, because chapter drafts get long and would otherwise run into HTTP timeouts.
    const stream = client(apiKey).beta.messages.stream({
      model,
      max_tokens: req.maxTokens ?? 16000,
      system: req.system,
      messages: [{ role: 'user', content: userContent(req) }],
      ...(req.effort ? { output_config: { effort: req.effort } } : {}),
      ...(withFallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
    });
    const msg = await stream.finalMessage();

    if (msg.stop_reason === 'refusal') {
      const cat = msg.stop_details?.category ? ` (${msg.stop_details.category})` : '';
      throw new HttpError(422, `Claude declined the request${cat}. Rephrase it and try again.`);
    }
    if (msg.stop_reason === 'max_tokens') {
      throw new HttpError(422, 'The answer was cut off at the token limit. Request fewer pages at once.');
    }

    const text = msg.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');
    const [inPrice, outPrice] = PRICES[msg.model] ?? PRICES[model] ?? [0, 0];
    const u = msg.usage;
    const inputTokens = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) * 1.25 + (u.cache_read_input_tokens ?? 0) * 0.1;
    const cost = (inputTokens * inPrice + (u.output_tokens ?? 0) * outPrice) / 1_000_000;
    return { text, cost, model: msg.model };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    if (e instanceof Anthropic.AuthenticationError) throw new HttpError(401, 'Invalid Anthropic API key.');
    if (e instanceof Anthropic.NotFoundError) throw new HttpError(400, `Model "${model}" not found.`);
    if (e instanceof Anthropic.RateLimitError) throw new HttpError(429, 'Anthropic API rate limit reached – wait a moment.');
    if (e instanceof Anthropic.APIError) throw new HttpError(502, `Anthropic API error ${e.status ?? ''}: ${e.message}`);
    throw e;
  }
}
