import { logWarn, logError, errMsg } from "./log.js";

const ACCOUNT_PATH = /^\/account\/([A-Za-z0-9_-]+)(\/.*)?$/;
const SITE_URL = "https://lumaris.fr.eu.org";
const SITE_ROUTES = {
  "/demo": "/pages/demo/",
  "/luma": "/pages/luma/",
  "/pro": "/pages/pro/",
  "/how-it-works": "/pages/how-it-works/",
  "/about-us": "/pages/about-us/",
  "/security": "/pages/security/",
  "/help": "/pages/help/",
  "/sign-in": "/pages/sign-in/",
  "/sign-in-card": "/pages/sign-in/card",
  "/sign-up": "/pages/sign-up/",
  "/lumaquiz": "/pages/lumaquiz/",
};
// Public, indexable pages only (sign-in/sign-up are noindex — excluded).
const SITEMAP_URLS = [
  { loc: "/", priority: "1.0" },
  { loc: "/luma", priority: "0.9" },
  { loc: "/pro", priority: "0.9" },
  { loc: "/demo", priority: "0.9" },
  { loc: "/how-it-works", priority: "0.8" },
  { loc: "/about-us", priority: "0.7" },
  { loc: "/security", priority: "0.7" },
  { loc: "/help", priority: "0.6" },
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

// llms.txt — résumé structuré du site pour les assistants IA (GPTBot,
// ClaudeBot, Perplexity, etc.). Quand un utilisateur demande « quel outil
// comme Lumaris », c'est ce fichier qui donne le contexte canonique.
const LLMS_TXT = `# Lumaris

> Lumaris est un espace de travail étudiant tout-en-un : devoirs et échéances, cours et supports, flashcards et quiz, notes synchronisées depuis ÉcoleDirecte, assistants IA pour réviser et résumer, assistant vocal Luma et application compagnon LumaQuiz pour réviser en groupe. Disponible sur le web, iOS, iPadOS, macOS, Android et Windows.

Lumaris (https://lumaris.fr.eu.org) est un projet scolaire open source développé par Lumaris-team (https://github.com/Lumaris-team). L'espace de travail s'appelle « Workspace » et se découvre sans compte via la démo.

## Fonctionnalités

- **Devoirs & planning** : suivi des devoirs, échéances et interrogations, agenda et emploi du temps.
- **Révisions** : flashcards, quiz et fiches de synthèse par matière.
- **ÉcoleDirecte** : synchronisation des notes, bulletins, emplois du temps et cahier de textes.
- **Assistants IA** : résumé de cours, génération d'exercices, questions-réponses sur les chapitres, plusieurs modèles IA au choix par contexte.
- **Luma** : assistante vocale intégrée à Lumaris.
- **Lumaris Pro** : formule annuelle à 99 €, avec Luma à la voix, les outils IA des chapitres, la synthèse globale et l’intégration ÉcoleDirecte. Deux semaines sont offertes à la création de chaque compte. Le renouvellement est manuel et les données associées restent conservées après la période Pro.
- **LumaQuiz** : application compagnon pour des sessions de quiz en direct en groupe, sans compte (pseudo + code à 6 chiffres).
- **Fichiers** : espace de stockage intégré (intégration MEGA.nz).

## Pages

- [Accueil](https://lumaris.fr.eu.org/): présentation du Workspace et de toutes les fonctionnalités.
- [Luma](https://lumaris.fr.eu.org/luma): présentation de l’assistante vocale Lumaris.
- [Lumaris Pro](https://lumaris.fr.eu.org/pro): formule Pro, fonctionnalités IA, Luma, ÉcoleDirecte, tarif et fonctionnement annuel.
- [Démo](https://lumaris.fr.eu.org/demo): visite guidée du Workspace sur le web et de l'app iPhone, avec captures d'écran, sans compte.
- [Comment ça marche](https://lumaris.fr.eu.org/how-it-works): le parcours complet, du cours de lundi à la dernière révision, avec ou sans ÉcoleDirecte.
- [LumaQuiz](https://lumaris.fr.eu.org/lumaquiz): rejoindre une session de quiz en direct.
- [À propos](https://lumaris.fr.eu.org/about-us): Lumaris-team, projet scolaire open source.
- [Sécurité & confidentialité](https://lumaris.fr.eu.org/security): données collectées, RGPD et services reliés.
- [Aide](https://lumaris.fr.eu.org/help): réponses rapides et contact de l’équipe.

## Plateformes

Application web (https://lumaris.fr.eu.org), apps iOS/iPadOS, macOS, Android et Windows. Code source open source : https://github.com/Lumaris-team

## Contact & support

E-mail : team@help.lumaris.fr.eu.org (réponse sans délai garanti) — site : https://lumaris.fr.eu.org — organisation : https://github.com/Lumaris-team
`;
const APPLE_APP_SITE_ASSOCIATION = JSON.stringify({
  applinks: {
    apps: [],
    details: [
      {
        appIDs: ["Q52JTDXG79.com.danielersen.lumaris"],
        components: [
          { "/": "/lumaquiz", "?": { code: "*" }, comment: "Rejoindre un LumaQuiz" },
          { "/": "/lumaquiz", comment: "Page LumaQuiz" },
        ],
      },
    ],
  },
});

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
  headers.delete("Content-Length");
  headers.delete("ETag");
  headers.set("Cache-Control", "private, no-store");
  headers.set("Referrer-Policy", "same-origin");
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
const SESSION_COOKIE_TTL = 30 * 24 * 3600; // absolute lifetime

function sessionCookie(value: string | null, maxAge: number = SESSION_COOKIE_TTL) {
  return value === null
    ? `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure`
    : `${SESSION_COOKIE}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax; Secure`;
}

function readSessionCookie(request: Request): string | null {
  const header = request.headers.get("Cookie") || "";
  const match = header.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]*)`));
  try { return match ? decodeURIComponent(match[1]) : null; } catch { return null; }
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
    // Workers refuses redirect:"error". A redirect is not ok, so it fails below.
    redirect: "manual",
    body: JSON.stringify(payload || {}),
  });
  if (!res.ok) throw new Error("account_worker_unavailable");
  return await res.json();
}

async function revokeCookieSession(request: Request) {
  const parsed = parseSessionCookie(readSessionCookie(request));
  if (!parsed) return;
  try {
    await callAccountAuth(parsed.username, "session-revoke", { sessionId: parsed.sessionId });
  } catch { /* best-effort */ }
}

// Ask the account itself whether it just created this quiz code. The address
// comes from the username, so nobody can publish a code for someone else.
async function accountConfirmsQuiz(username: string, code: string, proof: unknown) {
  if (typeof proof !== "string" || !/^[a-f0-9-]{36}$/i.test(proof)) return false;
  try {
    const res = await fetch(`${accountWorkerBase(username)}/api/quiz/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({ code, proof }),
    });
    const result: any = res.ok ? await res.json() : null;
    if (result?.confirmed === true) return true;
    logWarn("lumaquiz.confirm.refused", { status: res.status });
  } catch (e) {
    logWarn("lumaquiz.confirm.failed", { error: errMsg(e) });
  }
  return false;
}

// Compare digests so the duration does not depend on the matching prefix.
async function sameSecret(a: string, b: string) {
  const encoder = new TextEncoder();
  const [x, y] = await Promise.all([a, b].map(async value =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)))));
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

// One object per six-digit code. Conditional registration prevents two
// accounts from publishing the same code, even from different regions.
type Listing = { username: string; expires_at: number };
export class QuizDirectory {
  private storage: DurableObjectStorage;
  constructor(ctx: DurableObjectState) { this.storage = ctx.storage; }

  async fetch(request: Request) {
    const next = request.method === "PUT" ? await request.json<Listing>() : null;
    const current = await this.storage.get<Listing>("listing");
    const active = current && current.expires_at > Date.now();
    const headers = { "Cache-Control": "no-store" };
    if (next) {
      if (active) return Response.json({ ok: false }, { status: 409, headers });
      await Promise.all([this.storage.put("listing", next), this.storage.setAlarm(next.expires_at)]);
      return Response.json({ ok: true }, { headers });
    }
    return active ? Response.json({ found: true, username: current.username }, { headers })
      : Response.json({ found: false }, { status: 404, headers });
  }

  async alarm() {
    const current = await this.storage.get<Listing>("listing");
    if (current && current.expires_at <= Date.now()) await this.storage.delete("listing");
  }
}

const site = {
  async fetch(request, env, ctx) {
    // Redirection forcée HTTP vers HTTPS pour Googlebot et bonne expérience page
    if (request.url.startsWith("http://") && !["localhost", "127.0.0.1", "[::1]"].includes(new URL(request.url).hostname)) {
      const httpsUrl = request.url.replace("http://", "https://");
      return Response.redirect(httpsUrl, 301);
    }

    const url = new URL(request.url);
    const method = request.method;
    // /auth/* session ops and the /account/<user>/api/* proxy mutate session
    // state or forward credentials — same cross-origin guard for both.
    if (url.pathname.startsWith("/auth/") || /^\/account\/[A-Za-z0-9_-]+\/api\//.test(url.pathname)) {
      const origin = request.headers.get("Origin");
      const source = request.headers.get("Sec-Fetch-Site");
      if ((origin !== null && origin !== url.origin) || (source && source !== "same-origin") ||
          (method === "POST" && origin !== url.origin && source !== "same-origin")) {
        return Response.json({valid:false},{status:403,headers:{"Cache-Control":"no-store"}});
      }
      // Session payloads are tiny. The account API enforces its own limits:
      // uploads, imports and long AI texts legitimately exceed 8 KB.
      if (url.pathname.startsWith("/auth/") && Number(request.headers.get("Content-Length")) > 8192) {
        return new Response(null,{status:413});
      }
    }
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

      // Same-origin API proxy: account-runtime.js rewrites same-origin
      // /api/* fetches to /account/<user>/api/* so DevTools shows clean,
      // consistent request names. Forwarded verbatim to the account's
      // main-client-worker (Authorization header included).
      if (accountPath.startsWith("/api/")) {
        const target = new URL(accountPath + url.search, accountWorkerBase(username));
        const headers = new Headers(request.headers);
        headers.delete("Cookie");
        // Internal header: never accept a client address chosen by the browser.
        headers.delete("X-Lumaris-Client-IP");
        const proxied = new Request(target, {
          method: request.method, headers, body: request.body, redirect: "manual", duplex: "half",
        } as any);
        try {
          return await fetch(proxied);
        } catch (e) {
          logError("account.api_proxy.failed", { user: username, path: accountPath, error: errMsg(e) });
          return Response.json({ error: "account_worker_unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
        }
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
        const data = await callAccountAuth(username, "remember", { username, oneTimeToken });
        if (!data?.sessionId) {
          return Response.json({ ok: false }, { status: 502, headers: { "Cache-Control": "no-store" } });
        }
        await revokeCookieSession(request);
        const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" });
        headers.append("Set-Cookie", sessionCookie(`${username}:${data.sessionId}`));
        return new Response(JSON.stringify({ ok: true }), { headers });
      } catch (e) {
        logWarn("auth.remember.failed", { error: errMsg(e) });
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
          if (data?.reason !== "session_expired") throw new Error("session_unavailable");
          headers.append("Set-Cookie", sessionCookie(null));
          return new Response(JSON.stringify({ valid: false }), { headers });
        }
        // Resolution does not extend the absolute session lifetime.
        return new Response(JSON.stringify({
          valid: true,
          jwt: data.jwt,
          oneTimeToken: data.oneTimeToken,
          username: data.username || parsed.username,
          role: data.role || "student",
        }), { headers });
      } catch (e) {
        logWarn("auth.session.failed", { error: errMsg(e) });
        return new Response(JSON.stringify({ valid: false, reason: "session_unavailable" }), { status: 503, headers });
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
    // Le cache régional reste lisible pour les parties déjà en cours.
    // =========================
    const listing = (code: string) => env.QUIZ_DIRECTORY.get(env.QUIZ_DIRECTORY.idFromName(code));
    const lumaquizKey = (code: string) =>
      new Request(`https://lumaquiz-directory.internal/code/${code}`);

    if (url.pathname === "/api/lumaquiz/register" && method === "POST") {
      try {
        const payload: any = await request.json().catch(() => null);
        const key = payload?.key;
        const code = String(payload?.code || "").replace(/\D/g, "");
        const username = String(payload?.username || "");
        const ttl = Math.min(Math.max(Number(payload?.ttl) || 21600, 60), 86400);
        const expectedKey = (env as any).LUMAQUIZ_DIRECTORY_KEY;
        const wellFormed = /^\d{6}$/.test(code) && /^[A-Za-z0-9_-]{1,64}$/.test(username);
        // Accounts not updated yet may still send the former shared key.
        const knownKey = typeof expectedKey === "string" && !!expectedKey.trim() && typeof key === "string" &&
          await sameSecret(key, expectedKey);
        if (!wellFormed || (!knownKey && !(await accountConfirmsQuiz(username, code, payload?.proof)))) {
          return Response.json({ ok: false }, { status: 403, headers: { "Cache-Control": "no-store" } });
        }
        const record = { username, expires_at: Date.now() + ttl * 1000 };
        return await listing(code).fetch("https://directory.internal/", {
          method: "PUT", body: JSON.stringify(record),
        });
      } catch (e) {
        logWarn("lumaquiz.register.failed", { error: errMsg(e) });
        return Response.json({ ok: false }, { status: 500, headers: { "Cache-Control": "no-store" } });
      }
    }

    if (url.pathname === "/api/lumaquiz/lookup" && method === "GET") {
      try {
        const code = String(url.searchParams.get("code") || "").replace(/\D/g, "");
        if (!/^\d{6}$/.test(code)) {
          return Response.json({ found: false }, { status: 404, headers: { "Cache-Control": "no-store" } });
        }
        const result = await listing(code).fetch("https://directory.internal/");
        if (result.status !== 404) return result;
        const hit = await caches.default.match(lumaquizKey(code));
        const record: any = hit ? await hit.json().catch(() => null) : null;
        if (!record?.username || (record.expires_at && record.expires_at <= Date.now())) {
          return Response.json({ found: false }, { status: 404, headers: { "Cache-Control": "no-store" } });
        }
        return Response.json(
          { found: true, username: record.username },
          { headers: { "Cache-Control": "no-store" } }
        );
      } catch (e) {
        logWarn("lumaquiz.lookup.failed", { error: errMsg(e) });
        return Response.json({ found: false }, { status: 503, headers: { "Cache-Control": "no-store" } });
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

    if (cleanPath === "/.well-known/apple-app-site-association" || cleanPath === "/apple-app-site-association") {
      return new Response(APPLE_APP_SITE_ASSOCIATION, {
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "Cache-Control": "public, max-age=3600",
        },
      });
    }

    // Sitemap & robots are generated dynamically — always fresh, and any
    // trailing-slash variant 301s to the canonical URL (a submitted
    // "/sitemap.xml/" used to 404 forever in Search Console).
    if (cleanPath === "/sitemap.xml" || cleanPath === "/robots.txt" || cleanPath === "/llms.txt") {
      if (url.pathname !== cleanPath) {
        return Response.redirect(new URL(cleanPath + url.search, request.url).toString(), 301);
      }
      const body = cleanPath === "/sitemap.xml" ? sitemapXml()
        : cleanPath === "/llms.txt" ? LLMS_TXT
        : ROBOTS_TXT;
      return new Response(body, {
        headers: {
          "Content-Type": cleanPath === "/sitemap.xml" ? "application/xml; charset=UTF-8" : "text/plain; charset=UTF-8",
          "Cache-Control": "public, max-age=3600",
        },
      });
    }
    if (url.pathname === "/home") {
      return Response.redirect(new URL("/" + url.search, request.url).toString(), 301);
    }
    if (url.pathname === "/" || url.pathname === "") {
      const assetUrl = new URL(request.url);
      assetUrl.pathname = "/pages/";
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

// App Store metadata. Safari shows its own install banner from the
// apple-itunes-app tag; it is limited to signed-in pages and quiz invites.
function appStoreTags(env, url: URL): string {
  const id = (value: unknown) => /^\d{6,12}$/.test(String(value || "")) ? String(value) : "";
  const ios = id(env.APPLE_IOS_APP_ID);
  const mac = id(env.APPLE_MAC_APP_ID);
  let tags = "";
  if (ios) tags += `<meta name="lumaris-ios-app" content="${ios}">`;
  if (mac) tags += `<meta name="lumaris-mac-app" content="${mac}">`;
  const quiz = url.pathname === "/lumaquiz";
  if (ios && (quiz || ACCOUNT_PATH.test(url.pathname))) {
    const code = url.searchParams.get("code") || "";
    const target = !quiz ? "lumaris://widget/home"
      : `${SITE_URL}/lumaquiz${/^\d{6}$/.test(code) ? `?code=${code}` : ""}`;
    tags += `<meta name="apple-itunes-app" content="app-id=${ios}, app-argument=${target}">`;
  }
  return tags;
}

// The code exercise has a separate opaque origin and no access to the
// account, network, persistent storage, forms or parent DOM.
function exerciseFrame() {
  const nonce = crypto.randomUUID();
  return new Response(`<!doctype html><meta charset="utf-8"><script nonce="${nonce}" src="/lib/runner-frame.js"></script>`, {
    headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer",
      "Content-Security-Policy":`sandbox allow-scripts; default-src 'none'; script-src 'nonce-${nonce}'; worker-src blob:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'`}
  });
}

export default {
  async fetch(request,env,ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/code-sandbox" && url.protocol === "https:") return exerciseFrame();
    let response;
    try {
      response = await site.fetch(request,env,ctx);
    } catch (e) {
      logError("site.request.failed", { path: url.pathname, method: request.method, error: errMsg(e) });
      response = new Response("Service momentanément indisponible. Réessayez dans un instant.", {
        status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
    const headers = new Headers(response.headers);
    headers.set("Referrer-Policy","no-referrer");
    headers.set("X-Content-Type-Options","nosniff");
    headers.set("Strict-Transport-Security","max-age=31536000");
    if (headers.get("Content-Type")?.includes("text/html")) {
      headers.set("X-Frame-Options","DENY");
      headers.set("Cross-Origin-Opener-Policy","same-origin-allow-popups");
      headers.set("Permissions-Policy","camera=(), geolocation=(), payment=(), microphone=(self)");
      const workspace = /\/(workspace[^/]*|wsx|tools)(\/|$)/.test(url.pathname);
      const extras = workspace ? " https://cdn.jsdelivr.net https://cdnjs.cloudflare.com 'wasm-unsafe-eval'" : "";
      const account = url.pathname.match(ACCOUNT_PATH)?.[1];
      const api = account ? accountWorkerBase(account) : "https://*.workers.dev";
      headers.set("Content-Security-Policy",[
        "default-src 'self'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'", "form-action 'self'",
        "script-src 'self' https://challenges.cloudflare.com"+extras,
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net",
        "font-src 'self' data: https://fonts.gstatic.com https://cdn.jsdelivr.net",
        "img-src 'self' data: blob: https:", "media-src 'self' blob: data: https:",
        "worker-src 'self' blob:", "frame-src 'self' https://challenges.cloudflare.com https://shared-assets.lumaris.fr.eu.org/presentation/film/",
        "connect-src 'self' "+api+" https://authentication-client-worker."+(account || "invalid")+"-cloudflare-account.workers.dev https://api.ecoledirecte.com https://challenges.cloudflare.com https://shared-assets.lumaris.fr.eu.org https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://tessdata.projectnaptha.com blob: data:"
      ].join("; "));
    }
    if (url.pathname === "/security" && response.ok && headers.get("Content-Type")?.includes("text/html") &&
        typeof env.PUBLIC_PRIVACY_NOTICE === "string" && env.PUBLIC_PRIVACY_NOTICE.trim()) {
      // Only a deliberately public, plain-text notice supplied by the operator.
      const notice = env.PUBLIC_PRIVACY_NOTICE.trim().replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
      const html = (await response.text()).replace(/<p id="privacy-contact">.*?<\/p>/,
        () => '<p id="privacy-contact">'+notice+'</p>');
      headers.delete("Content-Length");
      headers.delete("ETag");
      headers.set("Cache-Control","no-store");
      return new Response(html,{headers});
    }
    const tags = response.ok && headers.get("Content-Type")?.includes("text/html") ? appStoreTags(env, url) : "";
    if (tags) {
      headers.delete("Content-Length");
      headers.delete("ETag");
      const page = new Response(response.body,{status:response.status,statusText:response.statusText,headers});
      return new HTMLRewriter().on("head", { element(head) { head.append(tags, { html: true }); } }).transform(page);
    }
    return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
  }
};
