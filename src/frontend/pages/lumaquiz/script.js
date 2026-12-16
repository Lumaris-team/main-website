// /lumaquiz — résolution du code 6 chiffres vers le worker du compte
// qui héberge la partie, puis redirection avec pseudo + code en query.

const form = document.getElementById('joinForm');
const pseudoInput = document.getElementById('pseudo');
const codeInput = document.getElementById('code');
const joinBtn = document.getElementById('joinBtn');
const joinError = document.getElementById('joinError');

const params = new URLSearchParams(location.search);
if (params.get('pseudo')) pseudoInput.value = params.get('pseudo').slice(0, 20);
if (params.get('code')) codeInput.value = params.get('code').replace(/\D/g, '').slice(0, 6);

codeInput.addEventListener('input', () => {
  codeInput.value = codeInput.value.replace(/\D/g, '').slice(0, 6);
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  joinError.textContent = '';
  const pseudo = pseudoInput.value.trim();
  const code = codeInput.value.trim();
  if (!pseudo || pseudo.length > 20) {
    joinError.textContent = 'Entre un pseudo (1 à 20 caractères).';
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
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.found || !data.username) {
      joinError.textContent = 'Aucune partie trouvée pour ce code — vérifie le code ou demande à l\'hôte de recréer le quiz.';
      joinBtn.disabled = false;
      joinBtn.textContent = 'Rejoindre la partie';
      return;
    }
    const workerBase = `https://lumaquiz-client-worker.${encodeURIComponent(data.username)}-cloudflare-account.workers.dev`;
    const qs = new URLSearchParams({ code, pseudo });
    location.href = `${workerBase}/?${qs.toString()}`;
  } catch {
    joinError.textContent = 'Impossible de joindre le serveur — réessaie dans un instant.';
    joinBtn.disabled = false;
    joinBtn.textContent = 'Rejoindre la partie';
  }
});
