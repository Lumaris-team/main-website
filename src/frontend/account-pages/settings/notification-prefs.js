// Notifications push de l'élève — un seul réglage JSON dans workspace_prefs,
// lu par crons-client-worker avant chaque envoi et partagé avec les apps.

import { authedFetch } from "/lib/auth.js";

const SETTING = "notifications.push";
const FIELDS = { enabled: "pushEnabled", marks: "pushMarks", courses: "pushCourses", homeworks: "pushHomeworks" };

async function api(options) {
  const response = await authedFetch("/api/settings/workspace", options);
  const payload = await response.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!response.ok || data?.error) throw new Error(data?.error || `HTTP ${response.status}`);
  return data;
}

export async function initNotificationPrefs() {
  const inputs = Object.fromEntries(Object.entries(FIELDS).map(([key, id]) => [key, document.getElementById(id)]));
  const status = document.getElementById("pushPrefsStatus");
  if (Object.values(inputs).some((input) => !input)) return;

  const setDisabled = (busy) => {
    for (const [key, input] of Object.entries(inputs)) {
      input.disabled = busy || (key !== "enabled" && !inputs.enabled.checked);
    }
  };
  setDisabled(true);

  let saved;
  try {
    const value = (await api({ method: "GET" }))?.prefs?.[SETTING]?.value || {};
    saved = Object.fromEntries(Object.keys(FIELDS).map((key) => [key, value[key] !== false]));
  } catch {
    if (status) status.textContent = "Réglages indisponibles. Rechargez la page.";
    return;
  }
  const render = () => {
    for (const [key, input] of Object.entries(inputs)) input.checked = saved[key];
    setDisabled(false);
  };
  render();

  for (const input of Object.values(inputs)) {
    input.addEventListener("change", async () => {
      const next = Object.fromEntries(Object.entries(inputs).map(([key, field]) => [key, field.checked]));
      setDisabled(true);
      try {
        const data = await api({
          method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ setting: SETTING, value: next }),
        });
        if (!data?.saved?.includes(SETTING)) throw new Error("non confirmé");
        saved = next;
        if (status) status.textContent = "Notifications synchronisées avec vos appareils.";
      } catch (error) {
        if (status) status.textContent = `Enregistrement impossible : ${error.message}`;
      }
      render();
    });
  }
}
