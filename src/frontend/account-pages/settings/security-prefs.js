// Alertes de sécurité — préférences stockées dans workspace_prefs sous les
// clés `security.alert_*` (booléens). Absentes = activées. Le cron
// crons-client-worker les lit pour décider quelles notifications envoyer
// dans le centre de notifications du compte.

import { authedFetch } from "/lib/auth.js";
import { logWarn, errMsg } from "/lib/log.js";

const PREFS = [
  ["security.alert_failed_logins", "secAlertFailed"],
  ["security.alert_rate_limited", "secAlertRateLimited"],
  ["security.alert_new_ip", "secAlertNewIp"],
];

async function api(path, options = {}) {
  const res = await authedFetch(path, options);
  const payload = await res.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!res.ok || data?.error) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

export async function initSecurityPrefs() {
  const boxes = PREFS.map(([key, id]) => [key, document.getElementById(id)]);
  if (!boxes.some(([, el]) => el)) return;

  try {
    const data = await api("/api/settings/workspace", { method: "GET" });
    for (const [key, el] of boxes) {
      if (!el) continue;
      const stored = data?.prefs?.[key]?.value;
      el.checked = stored !== false;
    }
  } catch { /* valeurs par défaut (activées) */ }

  for (const [key, el] of boxes) {
    if (!el) continue;
    el.addEventListener("change", async () => {
      el.disabled = true;
      try {
        await api("/api/settings/workspace", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ setting: key, value: el.checked }),
        });
      } catch (e) {
        logWarn("settings.security_pref.save_failed", { error: errMsg(e) });
        el.checked = !el.checked;
      } finally {
        el.disabled = false;
      }
    });
  }
}
