// The same panel can be redrawn by a search, a refresh or an API response.
// Only animate navigation, leaving focus, input and scroll positions untouched.
const previous = new WeakMap();
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

export function revealPanel(panel, key) {
  const last = previous.get(panel);
  if (last?.key === key) return;
  last?.animation?.cancel();
  const entry = { key };
  previous.set(panel, entry);
  if (!last || reduced.matches || !panel.animate) return;
  entry.animation = panel.animate(
    [{ opacity: .25, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
    { duration: 230, easing: 'cubic-bezier(.22,1,.36,1)' }
  );
}
