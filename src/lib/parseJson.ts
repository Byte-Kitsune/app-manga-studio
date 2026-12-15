import { t as tr } from '../i18n';

/** Extracts the first JSON object from an LLM reply (tolerates ```json fences and preamble). */
export function parseJson<T>(text: string): T {
  let t = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const start = t.search(/[[{]/);
  if (start < 0) throw new Error(tr('lib.json.noJson'));
  const open = t[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < t.length; i++) {
    const ch = t[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) {
        t = t.slice(start, i + 1);
        return JSON.parse(t) as T;
      }
    }
  }
  throw new Error(tr('lib.json.incomplete'));
}
