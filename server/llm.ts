import type { LlmRequest, LlmResponse } from '../src/lib/llmTypes.ts';
import { runAnthropic } from './anthropic.ts';
import { runClaudeCli } from './claudeCli.ts';
import { runFalText } from './fal.ts';
import { getSecret, getSettings } from './storage.ts';

/** Story AI: routes to the backend chosen in the generation settings. */
export async function runLlm(req: LlmRequest): Promise<LlmResponse> {
  const s = await getSettings();
  const maxTokens = req.maxTokens ?? 16000;
  switch (s.llmBackend) {
    case 'anthropic': {
      const r = await runAnthropic({
        system: req.system,
        prompt: req.prompt,
        image: req.image,
        model: s.anthropicModel,
        maxTokens,
        effort: s.llmEffort,
        apiKey: await getSecret('anthropicApiKey'),
      });
      return { ...r, via: 'Claude API' };
    }
    case 'claude-cli': {
      const r = await runClaudeCli({
        system: req.system,
        prompt: req.prompt,
        image: req.image,
        model: s.claudeCliModel,
        effort: s.llmEffort,
        timeoutMs: s.llmTimeoutSec * 1000,
      });
      return { ...r, via: 'Claude CLI' };
    }
    default: {
      const r = await runFalText(s, req.system, req.prompt, { temperature: req.temperature, maxTokens });
      return { ...r, model: s.llmModel, via: 'fal/OpenRouter' };
    }
  }
}
