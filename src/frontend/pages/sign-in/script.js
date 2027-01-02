import { redirect } from '/pages/redirect.js';
import { getTurnstileToken, preloadTurnstile, resetTurnstile } from "/lib/turnstile.js";
import { storeJWT } from "/lib/auth.js";

const form = document.getElementById("signin-form");
const errorBox = document.getElementById("signin-error");
const toggle = document.getElementById("toggle-password");
const password = document.getElementById("password");
const submit = form.querySelector('button[type="submit"]');
function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}

// « Rester connecté » : le cookie ouvre directement l'espace. Sans ce contrôle,
// revenir par « Se connecter » redemandait le mot de passe à chaque visite.
const landingFor = (username, role) => "/account/" + username + "/pages/" + (role === "parent" ? "parents/" : "home/");
async function resumeSession() {
  if (form.closest(".is-embedded")) return;
  const session = await fetch("/auth/session", {
    credentials: "include", cache: "no-store", signal: AbortSignal.timeout(8000),
  }).then(res => res.ok ? res.json() : null).catch(() => null);
  if (!session?.valid || !session.jwt || !session.oneTimeToken || submit.disabled) return;
  storeJWT(session.jwt, session.oneTimeToken, session.username);
  location.replace(landingFor(session.username, session.role));
}
resumeSession();

preloadTurnstile().catch(() => showError("Vérification indisponible. Vérifiez votre connexion puis réessayez."));
toggle.addEventListener("click", () => {
  const show = password.type === "password";
  password.type = show ? "text" : "password";
  toggle.setAttribute("aria-pressed", String(show));
  toggle.setAttribute("aria-label", show ? "Masquer le mot de passe" : "Afficher le mot de passe");
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  errorBox.hidden = true;
  // Le login se fait par identifiant, jamais par e-mail — mais si le champ
  // contient une adresse (autofill password manager, habitude), on garde
  // seulement la partie locale comme identifiant.
  const rawUsername = form.elements.username.value.trim();
  const username = rawUsername.includes("@") ? rawUsername.split("@")[0].trim() : rawUsername;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(username)) {
    showError("Utilisez votre identifiant Lumaris sans espace ni adresse e-mail.");
    return;
  }
  const turnstileToken = getTurnstileToken();
  if (!turnstileToken) {
    showError("Terminez la vérification Cloudflare avant de vous connecter.");
    preloadTurnstile().catch(() => showError("Impossible de charger la vérification. Vérifiez votre connexion."));
    return;
  }
  const remember = form.elements.remember.checked;
  submit.disabled = true;
  submit.textContent = "Connexion…";
  try {
    const response = await fetch("https://authentication-client-worker." + username + "-cloudflare-account.workers.dev/api/login", {
      method: "POST", redirect: "error", cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password: password.value, turnstileToken, remember }),
      signal: AbortSignal.timeout(15000),
    });
    const data = response.ok && await response.json();
    if (!data?.jwt || !data.oneTimeToken) throw new Error("login_failed");
    storeJWT(data.jwt, data.oneTimeToken, username);
    // Keep credentials out of URLs. Complete the cookie change before navigation.
    const session = await fetch(remember ? "/auth/remember" : "/auth/logout", {
      method: "POST", credentials: "include", cache: "no-store", headers: { "Content-Type": "application/json" },
      body: remember ? JSON.stringify({ username, oneTimeToken: data.oneTimeToken }) : undefined,
      signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    let persistentSessionReady = !remember && !!session?.ok;
    if (remember && session?.ok) {
      const resolved = await fetch("/auth/session", {
        method: "GET", credentials: "include", cache: "no-store",
        signal: AbortSignal.timeout(8000),
      }).then(async (res) => res.ok ? res.json() : null).catch(() => null);
      persistentSessionReady = !!(resolved?.valid && resolved.jwt && resolved.oneTimeToken && resolved.username === username && (resolved.role || "student") === (data.role || "student"));
      if (persistentSessionReady) storeJWT(resolved.jwt, resolved.oneTimeToken, username);
    }
    if (!persistentSessionReady) sessionStorage.setItem("lumaris_session_warning", remember ? "remember" : "logout");
    await redirect(landingFor(username, data.role));
  } catch (error) {
    showError(error.name === "TimeoutError" ? "Le serveur ne répond pas. Réessayez dans un instant."
      : "Connexion impossible. Vérifiez votre identifiant, votre mot de passe et votre connexion.");
    submit.disabled = false;
    submit.textContent = "Se connecter";
    resetTurnstile();
  }
});
