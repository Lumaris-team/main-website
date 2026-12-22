// Local pages share a native transition. Only fade out manually when
// leaving the site for an external game worker.
export async function redirect(url) {
  if (new URL(url, location.href).origin === location.origin) {
    location.assign(url);
    return;
  }
  let fade;
  const restore = () => {
    fade?.cancel();
  };
  window.addEventListener('pagehide', restore, {once:true});
  if (document.visibilityState === 'visible' && document.body.animate &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    fade = document.body.animate([{opacity:1}, {opacity:.25}], {
      duration:160, easing:'ease-out', fill:'forwards'
    });
    await fade.finished.catch(() => {});
  }
  // Recover the form if navigation is cancelled or the page is restored.
  setTimeout(restore, 1200);
  location.assign(url);
}
