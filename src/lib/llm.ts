import type { LlmRequest, LlmResponse } from './llmTypes';
import { t } from '../i18n';

export { parseJson } from './parseJson';

/**
 * Story AI. The server routes the request to the backend chosen in the settings
 * (fal/OpenRouter, Anthropic API or the local Claude CLI).
 */
export async function llm(system: string, prompt: string, opts: { temperature?: number; maxTokens?: number } = {}): Promise<LlmResponse> {
  const body: LlmRequest = { system, prompt, maxTokens: opts.maxTokens ?? 16000, temperature: opts.temperature };
  let res: Response;
  try {
    res = await fetch('/api/llm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error(t('common.backend.unreachable'));
  }
  const data = (await res.json().catch(() => null)) as (LlmResponse & { error?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.error ?? t('common.backend.httpError', { status: res.status }));
  return data;
}
