import { redirect } from '/pages/redirect.js';
// /lumaquiz — résolution du code 6 chiffres vers le worker du compte
// qui héberge la partie, puis redirection avec code et pseudo en fragment.

const form = document.getElementById('joinForm');
const pseudoInput = document.getElementById('pseudo');
const codeInput = document.getElementById('code');
const joinBtn = document.getElementById('joinBtn');
const joinError = document.getElementById('joinError');

const params = new URLSearchParams(location.search);
if (params.get('pseudo')) pseudoInput.value = params.get('pseudo').slice(0, 20);
if (params.get('code')) {
  codeInput.value = params.get('code').replace(/\D/g, '').slice(0, 6);
  if (codeInput.value && !pseudoInput.value) pseudoInput.focus();
}

codeInput.addEventListener('input', () => {
  codeInput.value = codeInput.value.replace(/\D/g, '').slice(0, 6);
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (joinBtn.disabled) return;
  joinError.textContent = '';
  const pseudo = pseudoInput.value.trim();
  const code = codeInput.value.trim();
  if (!/^[\p{L}\p{N} _.'-]{1,20}$/u.test(pseudo)) {
    joinError.textContent = 'Choisissez un pseudo de 1 à 20 caractères, avec des lettres ou des chiffres.';
    return;
  }
  if (!/^\d{6}$/.test(code)) {
    joinError.textContent = 'Le code doit contenir 6 chiffres.';
    return;
  }
  joinBtn.disabled = true;
  joinBtn.textContent = 'Recherche de la partie…';
  try {
    const res = await fetch(`/api/lumaquiz/lookup?code=${encodeURIComponent(code)}`, {
      headers: { 'Accept': 'application/json' },
      cache: 'no-store', signal: AbortSignal.timeout(10000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 404) {
      joinError.textContent = "Partie introuvable. Vérifiez le code avec l’hôte ou demandez le lien direct.";
      return;
    }
    if (!res.ok || !data.found || !/^[A-Za-z0-9_-]{1,64}$/.test(data.username || "")) {
      throw new Error("lookup_failed");
    }
    const workerBase = `https://lumaquiz-client-worker.${data.username}-cloudflare-account.workers.dev`;
    const params = new URLSearchParams({ pseudo, join: "1" });
    await redirect(`${workerBase}/?code=${code}#${params}`);
  } catch {
    joinError.textContent = "Le serveur ne répond pas. Réessayez ou demandez le lien direct à l’hôte.";
  } finally {
    joinBtn.disabled = false;
    joinBtn.textContent = "Rejoindre la partie";
  }
});
