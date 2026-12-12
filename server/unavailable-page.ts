/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

function escapeHtmlAttr(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface UnavailableHtmlOptions {
  baseDomain?: string;
  homeHref?: string;
  title?: string;
  heading?: string;
  description?: string;
}

export function renderUnavailableHtmlPage(opts: UnavailableHtmlOptions = {}): string {
  const safeBase = escapeHtmlAttr(opts.baseDomain || 'menuplus.io');
  const safeHomeHref = escapeHtmlAttr(opts.homeHref || '/');
  const titleText = escapeHtmlAttr(opts.title || 'الصفحة غير متوفرة | Menu Plus');
  const headingText = escapeHtmlAttr(opts.heading || 'عذراً، هذه الصفحة غير متوفرة');
  const descText = escapeHtmlAttr(
    opts.description ||
      'الرابط الذي تحاول الوصول إليه غير متاح حالياً، قد يكون غير صحيح أو لا تملك صلاحية لعرضه.'
  );

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${titleText}</title>
  <meta name="description" content="${descText}" />
  <link rel="icon" type="image/png" href="/assets/aistudio/icon_f95f5a07.png?v=2" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Zain:wght@300;400;700;800&display=swap" />
  <style>
    :root {
      color-scheme: light dark;
      --bg: #F1F5F9;
      --ink: #0F172A;
      --muted: #475569;
      --brand: #0F766E;
      --accent: #059669;
      --line: rgba(15, 23, 42, 0.09);
      --grid: rgba(15, 23, 42, 0.085);
      --glass: linear-gradient(145deg, rgba(255, 255, 255, 0.72) 0%, rgba(255, 255, 255, 0.44) 55%, rgba(238, 250, 246, 0.56) 100%);
      --rim: rgba(15, 23, 42, 0.10);
      --sec-bg: rgba(255, 255, 255, 0.66);
      --sec-hover: rgba(255, 255, 255, 0.92);
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #07130e;
        --ink: #F1F5F9;
        --muted: #94A3B8;
        --brand: #10B981;
        --accent: #059669;
        --line: rgba(255, 255, 255, 0.09);
        --grid: rgba(52, 211, 153, 0.065);
        --glass: linear-gradient(145deg, rgba(15, 31, 24, 0.78) 0%, rgba(10, 22, 17, 0.58) 55%, rgba(12, 28, 22, 0.72) 100%);
        --rim: rgba(52, 211, 153, 0.22);
        --sec-bg: rgba(255, 255, 255, 0.06);
        --sec-hover: rgba(255, 255, 255, 0.12);
      }
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { min-height: 100%; overflow-x: hidden; }
    body {
      min-height: 100dvh;
      display: grid;
      place-items: center;
      padding: 24px 16px;
      background-color: var(--bg);
      background-image:
        linear-gradient(to right, var(--grid) 1px, transparent 1px),
        linear-gradient(to bottom, var(--grid) 1px, transparent 1px);
      background-size: 32px 32px;
      color: var(--ink);
      font-family: "Zain", system-ui, -apple-system, "Segoe UI", Arial, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .shell {
      width: 100%;
      max-width: 480px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 20px;
    }
    .card {
      width: 100%;
      background: var(--glass);
      backdrop-filter: blur(12px) saturate(1.45);
      -webkit-backdrop-filter: blur(12px) saturate(1.45);
      border: 1px solid var(--rim);
      border-radius: 28px;
      padding: 36px 28px 32px;
      text-align: center;
      box-shadow: 0 20px 50px rgba(2, 6, 23, 0.10);
    }
    .emblem {
      width: 64px;
      height: 64px;
      margin: 0 auto 20px;
      border-radius: 18px;
      display: grid;
      place-items: center;
      color: var(--brand);
      background: rgba(16, 185, 129, 0.10);
      border: 1px solid rgba(16, 185, 129, 0.24);
    }
    .meta {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      font-size: 13.5px;
      font-weight: 700;
      color: var(--brand);
      font-variant-numeric: tabular-nums;
      margin-bottom: 10px;
    }
    h1 {
      font-size: clamp(23px, 4.2vw, 30px);
      font-weight: 800;
      line-height: 1.24;
      text-wrap: balance;
      margin-bottom: 12px;
      color: var(--ink);
    }
    p {
      font-size: 15.5px;
      line-height: 1.7;
      color: var(--muted);
      max-width: 38ch;
      margin: 0 auto;
    }
    .divider {
      height: 1px;
      width: 100%;
      background: var(--line);
      margin: 24px 0 22px;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 10px;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      min-height: 44px;
      padding: 0 20px;
      border-radius: 14px;
      font-family: inherit;
      font-size: 14.5px;
      font-weight: 700;
      text-decoration: none;
      white-space: nowrap;
      cursor: pointer;
      transition: transform 0.16s ease, background-color 0.16s ease, border-color 0.16s ease;
    }
    .btn:focus-visible {
      outline: 2px solid var(--brand);
      outline-offset: 2px;
    }
    .btn-primary {
      background: linear-gradient(135deg, #0F766E, #059669);
      color: #FFFFFF;
      border: 1px solid rgba(255, 255, 255, 0.16);
    }
    .btn-primary:hover { transform: translateY(-1px); }
    .btn-secondary {
      background: var(--sec-bg);
      color: var(--ink);
      border: 1px solid var(--line);
    }
    .btn-secondary:hover {
      background: var(--sec-hover);
      transform: translateY(-1px);
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 13.5px;
      font-weight: 700;
      color: var(--muted);
      text-decoration: none;
      padding: 6px 10px;
    }
    .brand:hover { color: var(--ink); }
    @media (max-width: 420px) {
      .card { padding: 28px 20px 24px; border-radius: 24px; }
      .actions { flex-direction: column; width: 100%; }
      .btn { width: 100%; }
    }
  </style>
</head>
<body>
  <main class="shell" aria-labelledby="unavail-title">
    <section class="card">
      <div class="emblem" aria-hidden="true">
        <svg width="34" height="34" viewBox="0 0 36 36" fill="none">
          <path d="M18 4.5L28.5 8.8V17.4C28.5 24.1 23.9 29.5 18 31.5C12.1 29.5 7.5 24.1 7.5 17.4V8.8L18 4.5Z" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M14.2 14.2L21.8 21.8M21.8 14.2L14.2 21.8" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/>
        </svg>
      </div>
      <div class="meta">
        <span>404</span>
        <span aria-hidden="true">·</span>
        <span>الصفحة غير متوفرة</span>
      </div>
      <h1 id="unavail-title">${headingText}</h1>
      <p>${descText}</p>
      <div class="divider" aria-hidden="true"></div>
      <div class="actions">
        <a id="unavail-home" class="btn btn-primary" href="${safeHomeHref}">العودة إلى الرئيسية</a>
        <button id="unavail-back" class="btn btn-secondary" type="button">الرجوع للصفحة السابقة</button>
      </div>
    </section>
    <a class="brand" href="${safeHomeHref}" aria-label="${safeBase}">Menu Plus</a>
  </main>
  <script>
    (function () {
      var backBtn = document.getElementById('unavail-back');
      var homeLink = document.getElementById('unavail-home');
      if (backBtn) {
        backBtn.addEventListener('click', function () {
          if (window.history.length > 1) {
            var startUrl = window.location.href;
            window.history.back();
            window.setTimeout(function () {
              if (window.location.href === startUrl) {
                window.location.href = (homeLink && homeLink.getAttribute('href')) || '/';
              }
            }, 400);
          } else {
            window.location.href = (homeLink && homeLink.getAttribute('href')) || '/';
          }
        });
      }
    })();
  </script>
</body>
</html>`;
}
