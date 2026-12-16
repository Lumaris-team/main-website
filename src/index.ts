const ACCOUNT_PATH = /^\/account\/([A-Za-z0-9_-]+)(\/.*)?$/;
const SITE_URL = "https://lumaris.fr.eu.org";
const SITE_ROUTES = {
  "/how-it-works": "/pages/how-it-works/index.html",
  "/about-us": "/pages/about-us/index.html",
  "/security": "/pages/security/index.html",
  "/sign-in": "/pages/sign-in/index.html",
  "/sign-in-card": "/pages/sign-in/card.html",
  "/sign-up": "/pages/sign-up/index.html",
  "/lumaquiz": "/pages/lumaquiz/index.html",
};
// Public, indexable pages only (sign-in/sign-up are noindex — excluded).
const SITEMAP_URLS = [
  { loc: "/", priority: "1.0" },
  { loc: "/how-it-works", priority: "0.8" },
  { loc: "/about-us", priority: "0.7" },
  { loc: "/security", priority: "0.7" },
  { loc: "/lumaquiz", priority: "0.8" },
];

function sitemapXml() {
  const lastmod = new Date().toISOString().slice(0, 10);
  const urls = SITEMAP_URLS
    .map(({ loc, priority }) =>
      `  <url>\n    <loc>${SITE_URL}${loc}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>${priority}</priority>\n  </url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

const ROBOTS_TXT = `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`;

function rewriteAccountHtml(html, username) {
  const prefix = `/account/${username}`;
  return html
    .replace("</head>", '  <script src="/account-runtime.js"></script>\n</head>')
    .replaceAll('href="/pages/', `href="${prefix}/pages/`)
    .replaceAll("href='/pages/", `href='${prefix}/pages/`)
    .replaceAll('src="/pages/', `src="${prefix}/pages/`)
    .replaceAll("src='/pages/", `src='${prefix}/pages/`)
    .replaceAll('href="/assets/', `href="${prefix}/assets/`)
    .replaceAll('src="/assets/', `src="${prefix}/assets/`)
    .replaceAll('href="/lib/', `href="${prefix}/lib/`)
    .replaceAll('src="/lib/', `src="${prefix}/lib/`)
    .replaceAll('href="/styles/', `href="${prefix}/styles/`)
    .replaceAll('src="/styles/', `src="${prefix}/styles/`)
    .replaceAll('window.location.href = "/pages/', `window.location.href = "${prefix}/pages/`)
    .replaceAll("window.location.href = '/pages/", `window.location.href = '${prefix}/pages/`)
    .replaceAll('import { guardPage } from "/lib/auth.js";', `import { guardPage } from "${prefix}/lib/auth.js";`)
    .replaceAll('import { hideLoadingOverlay } from "/lib/loading.js";', `import { hideLoadingOverlay } from "${prefix}/lib/loading.js";`)
    .replaceAll('import { navigateWithAuth } from "/lib/auth.js";', `import { navigateWithAuth } from "${prefix}/lib/auth.js";`)
    .replaceAll('import { authedFetch } from "/lib/auth.js";', `import { authedFetch } from "${prefix}/lib/auth.js";`)
    .replaceAll('import { getTurnstileToken, preloadTurnstile } from "/lib/turnstile.js";', `import { getTurnstileToken, preloadTurnstile } from "${prefix}/lib/turnstile.js";`);
}

async function serveAccountPage(request, env, username, accountPath) {
  let assetPath = accountPath || "/pages/home";
  if (assetPath === "/" || assetPath === "/pages" || assetPath === "/pages/") {
    assetPath = "/pages/home";
  } else if (assetPath === "/settings") {
    assetPath = `/pages${assetPath}`;
  }
  // Cache-bust alias: the edge cache keys on URL (query strings ignored) and
  // can hold stale workspace assets for a long time. /pages/wsx/* serves the
  // same files under fresh URLs → guaranteed cache MISS.
  const WS_ALIAS = "/pages/wsx";
  const wsAlias = assetPath === WS_ALIAS || assetPath.startsWith(`${WS_ALIAS}/`);
  if (wsAlias) {
    const rest = assetPath.slice(WS_ALIAS.length);
    assetPath = `/account-pages/workspace${rest}`;
    if (!/\.[a-z0-9]+$/i.test(assetPath)) {
      assetPath = assetPath.replace(/\/+$/, "") + "/";
    }
  } else if (assetPath.startsWith("/pages/")) {
    if (/\.html$/i.test(assetPath) || !/\.[a-z0-9]+$/i.test(assetPath)) {
      // Page route: request the directory (trailing slash) so ASSETS serves
      // index.html directly with a 200 instead of redirecting to it.
      assetPath = assetPath.replace(/\.html$/i, "").replace(/\/+$/, "") + "/";
    }
    assetPath = `/account-pages/${assetPath.slice("/pages/".length)}`;
  } else if (assetPath.startsWith("/assets/")) {
    assetPath = `/account-assets/${assetPath.slice("/assets/".length)}`;
  } else if (assetPath.startsWith("/lib/") || assetPath.startsWith("/styles/")) {
    // Serve lib and styles directly from frontend
    assetPath = assetPath;
  }

  const assetUrl = new URL(request.url);
  assetUrl.pathname = assetPath;
  const response = await env.ASSETS.fetch(new Request(assetUrl, request));
  if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) {
    return response;
  }
  let html = rewriteAccountHtml(await response.text(), username);
  if (wsAlias) {
    // Keep every workspace asset URL inside the alias so nothing falls back
    // to the stale-cached /pages/workspace/* URLs.
    const p = `/account/${username}`;
    html = html
      .replaceAll(`${p}/pages/workspace/`, `${p}${WS_ALIAS}/`)
      .replaceAll(`${p}/pages/workspace"`, `${p}${WS_ALIAS}"`)
      .replaceAll(`${p}/pages/workspace'`, `${p}${WS_ALIAS}'`);
  }
  const headers = new Headers(response.headers);
  headers.set("Content-Type", "text/html; charset=UTF-8");
  return new Response(html, { status: response.status, headers });
}

// =========================
// 🍪 Persistent session ("rester connecté")
// First-party HttpOnly cookie on the site domain — the workers.dev API
// hostname is cross-origin (third-party cookies get blocked), so the cookie
// lives here and this worker proxies session ops to the per-account
// main-client-worker. Cookie value: "<username>:<sessionId>".
// =========================
const SESSION_COOKIE = "lumaris_session";
const SESSION_COOKIE_TTL = 30 * 24 * 3600; // seconds — sliding, renewed on use

function sessionCookie(value: string | null, maxAge: number = SESSION_COOKIE_TTL) {
  return value === null
    ? `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`
    : `${SESSION_COOKIE}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax; Secure`;
}

function readSessionCookie(request: Request): string | null {
  const header = request.headers.get("Cookie") || "";
  const match = header.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

function parseSessionCookie(raw: string | null): { username: string; sessionId: string } | null {
  if (!raw) return null;
  const sep = raw.indexOf(":");
  if (sep < 1) return null;
  const username = raw.slice(0, sep);
  const sessionId = raw.slice(sep + 1);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(username) || !sessionId || sessionId.length > 128) return null;
  return { username, sessionId };
}

function accountWorkerBase(username: string) {
  return `https://main-client-worker.${encodeURIComponent(username)}-cloudflare-account.workers.dev`;
}

async function callAccountAuth(username: string, path: string, payload: any): Promise<any> {
  const res = await fetch(`${accountWorkerBase(username)}/api/auth/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {}),
  });
  return await res.json().catch(() => null);
}

async function revokeCookieSession(request: Request) {
  const parsed = parseSessionCookie(readSessionCookie(request));
  if (!parsed) return;
  try {
    await callAccountAuth(parsed.username, "session-revoke", { sessionId: parsed.sessionId });
  } catch { /* best-effort */ }
}

export default {
  async fetch(request, env, ctx) {
    // Redirection forcée HTTP vers HTTPS pour Googlebot et bonne expérience page
    if (request.url.startsWith("http://")) {
      const httpsUrl = request.url.replace("http://", "https://");
      return Response.redirect(httpsUrl, 301);
    }

    const url = new URL(request.url);
    const method = request.method;
    const accountMatch = url.pathname.match(ACCOUNT_PATH);
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, DELETE, PUT, PATCH, OPTIONS",
      "Access-Control-Allow-Headers": "*"
    };

    if (accountMatch) {
      const username = accountMatch[1];
      const accountPath = accountMatch[2] || "/";
      if (accountPath === "/pages/auth" || accountPath === "/pages/auth/") {
        return Response.redirect(new URL("/sign-in", request.url).toString(), 302);
      }
      
      // Handle lib and styles for account pages - serve directly from frontend
      if (accountPath.startsWith("/lib/") || accountPath.startsWith("/styles/")) {
        const assetUrl = new URL(request.url);
        assetUrl.pathname = accountPath;
        return env.ASSETS.fetch(new Request(assetUrl, request));
      }
      
      return serveAccountPage(request, env, username, accountPath);
    }

    // ---- Persistent session routes (first-party cookie) ----
    // NOTE: paths live under /auth/ (not /api/) — account-runtime.js rewrites
    // same-origin /api/* fetches to the workers.dev API host.
    if (url.pathname === "/auth/remember" && method === "POST") {
      try {
        const payload: any = await request.json().catch(() => null);
        const username = String(payload?.username || "").trim();
        const oneTimeToken = String(payload?.oneTimeToken || "");
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(username) || !oneTimeToken || oneTimeToken.length > 256) {
          return Response.json({ ok: false }, { status: 400, headers: { "Cache-Control": "no-store" } });
        }
        // Revoke the previous persistent session before replacing the cookie.
        await revokeCookieSession(request);
        const data = await callAccountAuth(username, "remember", { username, oneTimeToken });
        if (!data?.sessionId) {
          return Response.json({ ok: false }, { status: 502, headers: { "Cache-Control": "no-store" } });
        }
        const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" });
        headers.append("Set-Cookie", sessionCookie(`${username}:${data.sessionId}`));
        return new Response(JSON.stringify({ ok: true }), { headers });
      } catch {
        return Response.json({ ok: false }, { status: 500, headers: { "Cache-Control": "no-store" } });
      }
    }

    if (url.pathname === "/auth/session" && method === "GET") {
      const parsed = parseSessionCookie(readSessionCookie(request));
      const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" });
      if (!parsed) return new Response(JSON.stringify({ valid: false }), { headers });
      try {
        const data = await callAccountAuth(parsed.username, "session-resolve", { sessionId: parsed.sessionId });
        if (!data?.jwt || !data?.oneTimeToken) {
          headers.append("Set-Cookie", sessionCookie(null));
          return new Response(JSON.stringify({ valid: false }), { headers });
        }
        // Sliding renewal: re-issue the cookie so its 30-day window matches
        // the server-side session expiry.
        headers.append("Set-Cookie", sessionCookie(`${parsed.username}:${parsed.sessionId}`));
        return new Response(JSON.stringify({
          valid: true,
          jwt: data.jwt,
          oneTimeToken: data.oneTimeToken,
          username: data.username || parsed.username,
          role: data.role || "student",
        }), { headers });
      } catch {
        return new Response(JSON.stringify({ valid: false }), { headers });
      }
    }

    if (url.pathname === "/auth/logout" && method === "POST") {
      try { await revokeCookieSession(request); } catch { /* best-effort */ }
      const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" });
      headers.append("Set-Cookie", sessionCookie(null));
      return new Response(JSON.stringify({ ok: true }), { headers });
    }

    // =========================
    // 🧠 LumaQuiz directory — code à 6 chiffres → compte
    // main-client-worker enregistre chaque quiz créé ; la page publique
    // /lumaquiz interroge lookup pour router le joueur vers le bon worker.
    // =========================
    if (url.pathname === "/api/lumaquiz/register" && method === "POST") {
      try {
        const payload: any = await request.json().catch(() => null);
        const key = String(payload?.key || "");
        const code = String(payload?.code || "").replace(/\D/g, "");
        const username = String(payload?.username || "");
        const ttl = Math.min(Math.max(Number(payload?.ttl) || 21600, 60), 86400);
        const expectedKey = String((env as any).LUMAQUIZ_DIRECTORY_KEY || "");
        if (!expectedKey || key !== expectedKey || !/^\d{6}$/.test(code) ||
            !/^[A-Za-z0-9_-]{1,64}$/.test(username)) {
          return Response.json({ ok: false }, { status: 403, headers: { "Cache-Control": "no-store" } });
        }
        const db = (env as any).LUMAQUIZ_DB;
        if (!db) return Response.json({ ok: false, error: "no_db" }, { status: 500 });
        await db.prepare(
          "CREATE TABLE IF NOT EXISTS lumaquiz_codes (code TEXT PRIMARY KEY, username TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)"
        ).run();
        const now = Date.now();
        await db.prepare(
          "INSERT INTO lumaquiz_codes (code, username, created_at, expires_at) VALUES (?, ?, ?, ?) " +
          "ON CONFLICT(code) DO UPDATE SET username = excluded.username, created_at = excluded.created_at, expires_at = excluded.expires_at"
        ).bind(code, username, now, now + ttl * 1000).run();
        return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
      } catch {
        return Response.json({ ok: false }, { status: 500, headers: { "Cache-Control": "no-store" } });
      }
    }

    if (url.pathname === "/api/lumaquiz/lookup" && method === "GET") {
      try {
        const code = String(url.searchParams.get("code") || "").replace(/\D/g, "");
        if (!/^\d{6}$/.test(code)) {
          return Response.json({ found: false }, { status: 404, headers: { "Cache-Control": "no-store" } });
        }
        const db = (env as any).LUMAQUIZ_DB;
        if (!db) return Response.json({ found: false }, { status: 404, headers: { "Cache-Control": "no-store" } });
        const row = await db.prepare(
          "SELECT username FROM lumaquiz_codes WHERE code = ? AND expires_at > ?"
        ).bind(code, Date.now()).first();
        if (!row?.username) {
          return Response.json({ found: false }, { status: 404, headers: { "Cache-Control": "no-store" } });
        }
        return Response.json(
          { found: true, username: row.username },
          { headers: { "Cache-Control": "no-store" } }
        );
      } catch {
        return Response.json({ found: false }, { status: 404, headers: { "Cache-Control": "no-store" } });
      }
    }
    // =========================
    // 🌐 SITE (Cloudflare assets)
    // =========================
    // Add CORS headers for assets to allow browser loading
    if (url.pathname.startsWith("/assets/") && method === "GET") {
      const assetResponse = await env.ASSETS.fetch(request);
      
      if (assetResponse.ok) {
        const responseHeaders = new Headers(assetResponse.headers);
        Object.entries(corsHeaders).forEach(([key, value]) => responseHeaders.set(key, value));
        return new Response(assetResponse.body, {
          status: assetResponse.status,
          headers: responseHeaders
        });
      }
      return assetResponse;
    }
    const cleanPath = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;

    // Sitemap & robots are generated dynamically — always fresh, and any
    // trailing-slash variant 301s to the canonical URL (a submitted
    // "/sitemap.xml/" used to 404 forever in Search Console).
    if (cleanPath === "/sitemap.xml" || cleanPath === "/robots.txt") {
      if (url.pathname !== cleanPath) {
        return Response.redirect(new URL(cleanPath + url.search, request.url).toString(), 301);
      }
      const isSitemap = cleanPath === "/sitemap.xml";
      return new Response(isSitemap ? sitemapXml() : ROBOTS_TXT, {
        headers: {
          "Content-Type": isSitemap ? "application/xml; charset=UTF-8" : "text/plain; charset=UTF-8",
          "Cache-Control": "public, max-age=3600",
        },
      });
    }
    if (url.pathname === "/home") {
      return Response.redirect(new URL("/" + url.search, request.url).toString(), 301);
    }
    if (url.pathname === "/" || url.pathname === "") {
      const assetUrl = new URL(request.url);
      assetUrl.pathname = "/pages/index.html";
      const pageResponse = await env.ASSETS.fetch(new Request(assetUrl, {
        method: "GET",
        headers: request.headers,
        redirect: "follow"
      }));
      return new Response(pageResponse.body, {
        status: pageResponse.status,
        headers: pageResponse.headers
      });
    }
    if (SITE_ROUTES[cleanPath]) {
      // Single canonical URL per page: "/how-it-works/" -> "/how-it-works"
      if (url.pathname !== cleanPath) {
        return Response.redirect(new URL(cleanPath + url.search, request.url).toString(), 301);
      }
      const assetUrl = new URL(request.url);
      assetUrl.pathname = SITE_ROUTES[cleanPath];
      return env.ASSETS.fetch(new Request(assetUrl, {
        method,
        headers: request.headers,
        redirect: "follow"
      }));
    }
    return env.ASSETS.fetch(request);
  }
};
