// Propose l'app adaptée à l'appareil. Sans numéro App Store dans
// lib/app-store.js, la page annonce simplement que l'app arrive.
import { appStoreUrl } from "/lib/app-store.js";

function detectPlatform() {
  const agent = navigator.userAgent;
  if (/iPhone|iPod/.test(agent)) return "iphone";
  // iPadOS se présente comme un Mac, mais avec un écran tactile.
  if (/iPad/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1)) return "ipad";
  if (/Macintosh/.test(agent)) return "mac";
  return "other";
}

const root = document.querySelector("[data-install-app]");
if (root) {
  const platform = detectPlatform();
  const isMac = platform === "mac";
  const titles = {
    iphone: "Lumaris pour ton iPhone",
    ipad: "Lumaris pour ton iPad",
    mac: "Lumaris pour ton Mac",
    other: "Lumaris sur iPhone, iPad et Mac",
  };
  root.querySelector("[data-install-title]").textContent = titles[platform];

  for (const link of root.querySelectorAll("[data-install-link]")) {
    const kind = link.dataset.installLink;
    const recommended = platform !== "other" && kind === (isMac ? "mac" : "ios");
    link.classList.toggle("primary", recommended);
    if (recommended) link.parentElement.prepend(link);
    const url = appStoreUrl(kind);
    if (url) {
      link.href = url;
      link.removeAttribute("aria-disabled");
      link.textContent = kind === "mac" ? "Installer sur Mac" : "Installer sur iPhone et iPad";
    }
  }
}
