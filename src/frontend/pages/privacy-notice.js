const KEY = "lumaris_cookie_notice_v2";
const alreadySeen = (() => { try { return Boolean(localStorage.getItem(KEY)); } catch { return false; } })();
if (!alreadySeen) {

const notice = document.createElement("aside");
notice.className = "privacy-notice";
notice.setAttribute("role", "region");
notice.setAttribute("aria-labelledby", "privacy-notice-title");
notice.innerHTML = `
  <div class="privacy-notice-mark" aria-hidden="true">✓</div>
  <div class="privacy-notice-copy">
    <h2 id="privacy-notice-title">Cookies indispensables</h2>
    <p>Ils servent à la session et à la sécurité de connexion. Aucun cookie publicitaire ou de suivi d’audience.</p>
    <a href="/security#cookies">En savoir plus</a>
  </div>
  <button class="privacy-notice-close" type="button" aria-label="Compris, fermer cette information">Compris</button>`;
const style = document.createElement("style");
style.textContent = `
.privacy-notice{position:fixed;z-index:1400;right:max(18px,env(safe-area-inset-right));bottom:calc(18px + env(safe-area-inset-bottom));display:grid;grid-template-columns:38px minmax(0,1fr) auto;align-items:start;gap:12px;width:min(510px,calc(100vw - 28px));padding:16px;border:1px solid #d5deff2b;border-radius:20px;background:#0d1325f2;color:#f5f6fc;box-shadow:0 24px 70px #0008;font:14px/1.5 Manrope,-apple-system,system-ui,sans-serif;backdrop-filter:blur(20px) saturate(1.25);animation:privacy-notice-in .35s cubic-bezier(.22,1,.36,1)}
@keyframes privacy-notice-in{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
.privacy-notice-mark{display:grid;place-items:center;width:36px;height:36px;border-radius:12px;background:#8cecff18;border:1px solid #8cecff35;color:#8cecff;font-weight:800}
.privacy-notice h2{margin:0;color:#fff;font-size:14px;letter-spacing:-.02em}
.privacy-notice p{margin:4px 0 5px;color:#c0c8dd;font-size:12px;line-height:1.5}
.privacy-notice a{color:#8cecff;font-size:12px;text-decoration:underline;text-underline-offset:3px}
.privacy-notice-close{align-self:center;min-height:38px;padding:0 13px;border:0;border-radius:12px;background:#8cecff;color:#071123;font:700 12px Manrope,-apple-system,system-ui,sans-serif;cursor:pointer}
.privacy-notice-close:hover{background:#b4f1ff}
.privacy-notice-close:focus-visible{outline:2px solid #fff;outline-offset:3px}
@media(max-width:520px){.privacy-notice{right:10px;bottom:calc(10px + env(safe-area-inset-bottom));grid-template-columns:30px minmax(0,1fr);gap:10px;padding:13px;border-radius:16px}.privacy-notice-mark{width:30px;height:30px;border-radius:10px}.privacy-notice-close{grid-column:2;justify-self:end;min-height:34px}.privacy-notice p{font-size:11.5px}}
@media(prefers-reduced-motion:reduce){.privacy-notice{animation:none}}
`;
const show = () => {
  if (!document.querySelector('site-navbar[site="main-website"]')) return;
  document.head.append(style);
  document.body.append(notice);
  notice.querySelector("button").addEventListener("click", () => {
    try { localStorage.setItem(KEY, "seen"); } catch { /* closing still works */ }
    notice.remove();
    style.remove();
  });
};
if (document.body) show();
else document.addEventListener("DOMContentLoaded", show, { once: true });
}
