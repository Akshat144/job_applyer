import {
  ApiKeyEntry,
  KeySwitchEvent,
  PROVIDER_META,
  formatMaskedKeyLabel,
} from '../types';
import { todayIso } from './localStore';

export const COOLDOWN_MS = 60_000;

interface ProviderCallError extends Error {
  httpStatus?: number;
  isNetwork?: boolean;
}

function makeCallError(message: string, httpStatus?: number, isNetwork = false): ProviderCallError {
  const err = new Error(message) as ProviderCallError;
  err.httpStatus = httpStatus;
  err.isNetwork = isNetwork;
  return err;
}

function scrubSecret(text: string, secret: string): string {
  if (!secret || secret.length < 6) return text;
  return text.split(secret).join('***');
}

function formatNowStamp(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${todayIso()} ${hh}:${mm}:${ss}`;
}

export function extractJsonObject<T>(text: string, fallback: T): T {
  const trimmed = (text || '').trim();
  if (!trimmed) return fallback;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      try {
        return JSON.parse(fenced[1].trim()) as T;
      } catch {
        // continue
      }
    }
    const objStart = trimmed.indexOf('{');
    const objEnd = trimmed.lastIndexOf('}');
    if (objStart !== -1 && objEnd > objStart) {
      try {
        return JSON.parse(trimmed.slice(objStart, objEnd + 1)) as T;
      } catch {
        // continue
      }
    }
    return fallback;
  }
}

async function callSingleKey(
  entry: ApiKeyEntry,
  prompt: string,
  jsonMode: boolean
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);

  try {
    if (entry.provider === 'gemini') {
      const model = entry.model.trim() || PROVIDER_META.gemini.defaultModel;
      const body: Record<string, unknown> = {
        model,
        input: prompt,
        generation_config: { thinking_level: 'minimal' },
        store: false,
      };
      if (jsonMode) {
        body.response_format = { type: 'text', mime_type: 'application/json' };
      }

      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': entry.secret,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const rawText = await res.text();
      if (!res.ok) {
        throw makeCallError(
          scrubSecret(`HTTP ${res.status}: ${rawText.slice(0, 160)}`, entry.secret),
          res.status
        );
      }

      const data = JSON.parse(rawText) as {
        output_text?: string;
        steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
      };

      if (data.output_text) return data.output_text.trim();
      const parts: string[] = [];
      for (const step of data.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text' && block.text) parts.push(block.text);
          }
        }
      }
      return parts.join('').trim();
    }

    if (entry.provider === 'groq') {
      const model = entry.model.trim() || PROVIDER_META.groq.defaultModel;
      const body: Record<string, unknown> = {
        model,
        messages: [{ role: 'user', content: prompt }],
      };
      if (jsonMode) {
        body.response_format = { type: 'json_object' };
      }

      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${entry.secret}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const rawText = await res.text();
      if (!res.ok) {
        throw makeCallError(
          scrubSecret(`HTTP ${res.status}: ${rawText.slice(0, 160)}`, entry.secret),
          res.status
        );
      }

      const data = JSON.parse(rawText) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return String(data.choices?.[0]?.message?.content || '').trim();
    }

    // OpenRouter (OpenAI-compatible)
    const model = entry.model.trim() || PROVIDER_META.openrouter.defaultModel;
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${entry.secret}`,
        'HTTP-Referer': typeof window !== 'undefined' ? window.location.origin : '',
        'X-Title': 'ApplyDesk',
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: controller.signal,
    });

    const rawText = await res.text();
    if (!res.ok) {
      throw makeCallError(
        scrubSecret(`HTTP ${res.status}: ${rawText.slice(0, 160)}`, entry.secret),
        res.status
      );
    }

    const data = JSON.parse(rawText) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return String(data.choices?.[0]?.message?.content || '').trim();
  } catch (err) {
    if (err instanceof Error && 'httpStatus' in err) throw err;
    const msg = err instanceof Error ? err.message : 'Network / CORS error';
    throw makeCallError(scrubSecret(msg, entry.secret), undefined, true);
  } finally {
    clearTimeout(timer);
  }
}

export interface RotationRunResult {
  ok: boolean;
  text: string;
  usedKey: ApiKeyEntry | null;
  switchCount: number;
  updatedKeys: ApiKeyEntry[];
  switches: KeySwitchEvent[];
  error?: string;
}

export async function runWithKeyPool(options: {
  keys: ApiKeyEntry[];
  task: 'Gmail Sync' | 'Tailor Note';
  prompt: string;
  jsonMode?: boolean;
}): Promise<RotationRunResult> {
  const { task, prompt, jsonMode = false } = options;
  const now = Date.now();
  const today = todayIso();

  // Refresh expired cooldowns & stale daily counts first
  const working: ApiKeyEntry[] = options.keys.map((k) => {
    const next = { ...k };
    if (next.usageDate !== today) {
      next.usageDate = today;
      next.requestsToday = 0;
    }
    if (next.status === 'cooldown' && next.cooldownUntil && next.cooldownUntil <= now) {
      next.status = 'active';
      next.cooldownUntil = null;
      next.lastError = '';
    }
    return next;
  });

  if (working.length === 0) {
    return {
      ok: false,
      text: '',
      usedKey: null,
      switchCount: 0,
      updatedKeys: working,
      switches: [],
      error: 'No API keys in pool. Add a Gemini, Groq, or OpenRouter key in Profile & Feed or Run Log.',
    };
  }

  // Order: Gemini -> Groq -> OpenRouter, preserving user order inside each provider
  const candidates = working
    .filter((k) => k.enabled && k.status === 'active' && k.secret.trim().length > 0)
    .sort((a, b) => PROVIDER_META[a.provider].order - PROVIDER_META[b.provider].order);

  if (candidates.length === 0) {
    const coolingCount = working.filter((k) => k.enabled && k.status === 'cooldown').length;
    const errorMsg =
      coolingCount > 0
        ? `All enabled API keys are cooling down (${coolingCount} cooling). Wait up to 60s or click Reset in Run Log.`
        : 'No active enabled API keys available. Enable, add, or reset a key in Profile & Feed or Run Log.';
    return {
      ok: false,
      text: '',
      usedKey: null,
      switchCount: 0,
      updatedKeys: working,
      switches: [],
      error: errorMsg,
    };
  }

  const switches: KeySwitchEvent[] = [];
  let lastErrorText = '';

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const nextCandidate = candidates[i + 1] ?? null;
    const workIdx = working.findIndex((k) => k.id === candidate.id);

    try {
      const output = await callSingleKey(candidate, prompt, jsonMode);
      if (workIdx >= 0) {
        working[workIdx] = {
          ...working[workIdx],
          status: 'active',
          cooldownUntil: null,
          lastError: '',
          requestsToday: working[workIdx].requestsToday + 1,
          usageDate: today,
        };
      }
      return {
        ok: true,
        text: output,
        usedKey: workIdx >= 0 ? working[workIdx] : candidate,
        switchCount: switches.length,
        updatedKeys: working,
        switches,
      };
    } catch (err) {
      const callErr = err as ProviderCallError;
      const status = callErr.httpStatus;
      const msgLower = (callErr.message || '').toLowerCase();
      let reason = 'Request failed';

      if (status === 429 || msgLower.includes('resource_exhausted') || msgLower.includes('rate limit')) {
        reason = '429 Rate Limit (cooldown 60s)';
        if (workIdx >= 0) {
          working[workIdx] = {
            ...working[workIdx],
            status: 'cooldown',
            cooldownUntil: Date.now() + COOLDOWN_MS,
            lastError: '429 Rate Limit',
          };
        }
      } else if (
        status === 401 ||
        status === 403 ||
        msgLower.includes('api_key_invalid') ||
        msgLower.includes('invalid api key') ||
        msgLower.includes('unauthorized')
      ) {
        reason = `HTTP ${status || 401} Invalid Key`;
        if (workIdx >= 0) {
          working[workIdx] = {
            ...working[workIdx],
            status: 'invalid',
            cooldownUntil: null,
            lastError: reason,
          };
        }
      } else if (callErr.isNetwork) {
        reason = 'Network / CORS blocked';
        if (workIdx >= 0) {
          working[workIdx] = {
            ...working[workIdx],
            lastError: 'Network / CORS blocked',
          };
        }
      } else {
        reason = status ? `HTTP ${status}` : 'Upstream error';
        if (workIdx >= 0) {
          working[workIdx] = {
            ...working[workIdx],
            lastError: reason,
          };
        }
      }

      lastErrorText = `${formatMaskedKeyLabel(candidate)}: ${reason}`;
      switches.push({
        timestamp: formatNowStamp(),
        task,
        fromKey: formatMaskedKeyLabel(candidate),
        toKey: nextCandidate ? formatMaskedKeyLabel(nextCandidate) : 'None remaining',
        reason,
      });
    }
  }

  return {
    ok: false,
    text: '',
    usedKey: null,
    switchCount: switches.length,
    updatedKeys: working,
    switches,
    error: `All active keys failed. Last error: ${lastErrorText}`,
  };
}
