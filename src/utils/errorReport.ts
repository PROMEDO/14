/** Send browser errors to admin «سجل الأخطاء». At most 5 per page load, never throws. */
let sent = 0;
const seen = new Set<string>();

export function reportClientError(msg: unknown, stack?: unknown, src: 'browser' | 'pos' = 'browser'): void {
  try {
    const m = String((msg as any)?.message ?? msg ?? '').slice(0, 500);
    if (!m || sent >= 5 || seen.has(m)) return;
    // Noise from extensions, cancelled loads and old cached chunks after a deploy.
    if (/ResizeObserver loop|Script error\.?$|extension:\/\/|AbortError|Load failed|NetworkError|Failed to fetch|Java object is gone|WebViewJavascriptBridge|iabjs:\/\//i.test(m)) return;
    seen.add(m);
    sent += 1;
    const body = JSON.stringify({ src, msg: m, stack: String((msg as any)?.stack ?? stack ?? '').slice(0, 3000), path: location.pathname });
    if (navigator.sendBeacon) navigator.sendBeacon('/api/client-error', new Blob([body], { type: 'application/json' }));
    else void fetch('/api/client-error', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true });
  } catch {
    // ignore
  }
}

export function installErrorReporter(src: 'browser' | 'pos' = 'browser'): void {
  window.addEventListener('error', (e) => reportClientError(e.error || e.message, undefined, src));
  window.addEventListener('unhandledrejection', (e) => reportClientError((e as PromiseRejectionEvent).reason, undefined, src));
}
