// Free model keys are often rate limited for a minute at a time. A model call that
// gets HTTP 429 or a 5xx is sent again after a pause (the provider's Retry-After
// when it gives one), a few times, with a plain status line for the visitor. Only
// POSTs to an OpenAI-style /chat/completions endpoint are retried; nothing else is.

export const RETRY = { attempts: 4, baseMs: 2000, maxMs: 30000 };

export function retryDelayMs(response, attempt, retry = RETRY) {
  const header = response?.headers?.get?.("Retry-After");
  if (header) {
    const seconds = Number(header);
    const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
    if (Number.isFinite(ms) && ms >= 0) return Math.min(retry.maxMs, Math.max(500, ms));
  }
  return Math.min(retry.maxMs, retry.baseMs * 2 ** (attempt - 1));
}

function isModelCall(input, init) {
  const url = typeof input === "string" ? input : input?.url || "";
  const method = (init?.method || input?.method || "GET").toUpperCase();
  return method === "POST" && /\/chat\/completions(\?|$)/.test(url);
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener?.("abort", () => { clearTimeout(timer); reject(signal.reason || new DOMException("Aborted", "AbortError")); }, { once: true });
  });
}

/**
 * Wrap window.fetch once. onStatus(text) shows progress; onStatus(null) clears it.
 */
export function installModelRetry(target = globalThis, onStatus = () => {}, retry = RETRY) {
  if (target.fetch.__lostlineRetry) return;
  const original = target.fetch.bind(target);
  const wrapped = async (input, init) => {
    if (!isModelCall(input, init)) return original(input, init);
    for (let attempt = 1; ; attempt++) {
      const response = await original(input, init);
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= retry.attempts) {
        if (attempt > 1) onStatus(null);
        return response;
      }
      const delay = retryDelayMs(response, attempt, retry);
      const reason = response.status === 429 ? "is rate limiting" : `had an error (HTTP ${response.status})`;
      onStatus(`Your model provider ${reason}. Retrying in ${Math.ceil(delay / 1000)} s (try ${attempt + 1} of ${retry.attempts}).`);
      await response.body?.cancel?.().catch(() => {});
      await wait(delay, init?.signal);
    }
  };
  wrapped.__lostlineRetry = true;
  target.fetch = wrapped;
}
