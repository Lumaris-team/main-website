// Propose l'app adaptée à l'appareil. Les identifiants App Store sont ajoutés
// par le worker (APPLE_IOS_APP_ID / APPLE_MAC_APP_ID) ; sans eux, la page
// annonce simplement que l'app arrive.

const storeId = (name) => {
  const value = document.querySelector(`meta[name="${name}"]`)?.content || "";
  return /^\d{6,12}$/.test(value) ? value : "";
};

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
  const ids = { ios: storeId("lumaris-ios-app"), mac: storeId("lumaris-mac-app") };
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
    if (ids[kind]) {
      link.href = `https://apps.apple.com/app/id${ids[kind]}`;
      link.removeAttribute("aria-disabled");
      link.textContent = kind === "mac" ? "Installer sur Mac" : "Installer sur iPhone et iPad";
    }
  }
}
