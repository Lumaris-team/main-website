const ADDRESS = 'team@support.lumaris.fr.eu.org';
// These two topics reach their own mailbox.
const DIRECT = { security: 'vulnerability@support.lumaris.fr.eu.org', data: 'privacy@support.lumaris.fr.eu.org' };
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let launch = () => {};

// The message is prepared in the page only. Nothing is sent to Lumaris until
// the visitor sends the e-mail from their own mail app.
const TOPICS = {
  bug: ['un bug', 'La page ou l’écran concerné :\nCe que je faisais :\nCe qui s’est passé :'],
  login: ['connexion', 'Mon identifiant Lumaris (sans le mot de passe) :\nLe message affiché :\nDepuis quand :'],
  school: ['ÉcoleDirecte', 'Ce qui ne se synchronise pas :\nLe message affiché :\nDernière fois où cela fonctionnait :'],
  security: ['une faille de sécurité', 'L’adresse ou l’écran concerné :\nLes étapes pour reproduire :\nCe qu’une personne mal intentionnée pourrait faire :'],
  data: ['mes données', 'Mon identifiant Lumaris (sans le mot de passe) :\nMa demande (accès, correction, suppression…) :'],
  idea: ['une idée', 'Mon idée :\nCe qu’elle m’aiderait à faire :'],
};
const form = document.querySelector('.help-form');
const addressNode = document.querySelector('[data-to]');
const subjectNode = document.querySelector('[data-subject]');
const bodyNode = document.querySelector('[data-body]');
const send = document.querySelector('[data-send]');
const status = document.querySelector('.help-status');

function updateLetter() {
  const values = new FormData(form);
  const device = values.get('device');
  const [subject, questions] = TOPICS[values.get('topic')] || TOPICS.bug;
  const title = `Lumaris : ${subject} (${device})`;
  const body = `Bonjour,\n\n${questions}\n\nMerci !`;
  const address = DIRECT[values.get('topic')] || ADDRESS;
  addressNode.textContent = address;
  subjectNode.textContent = title;
  if (bodyNode.textContent !== body) {
    bodyNode.textContent = body;
    bodyNode.classList.remove('changed');
    void bodyNode.offsetWidth; // restart the short entrance
    bodyNode.classList.add('changed');
  }
  send.href = `mailto:${address}?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(body.replaceAll('\n', '\r\n'))}`;
}
form.hidden = false;
form.addEventListener('change', updateLetter);
form.addEventListener('submit', event => event.preventDefault());
updateLetter();
send.addEventListener('click', () => launch());
document.querySelector('.help-mail').addEventListener('click', () => launch());

for (const button of document.querySelectorAll('[data-copy]')) {
  if (!navigator.clipboard) break;
  button.hidden = false;
  const label = button.textContent;
  let timer;
  button.addEventListener('click', async () => {
    const letter = button.dataset.copy === 'letter';
    let done = true;
    try {
      await navigator.clipboard.writeText(letter ? `${subjectNode.textContent}\n\n${bodyNode.textContent}` : ADDRESS);
      launch();
    } catch { done = false; }
    button.textContent = done ? 'Copié' : 'Copie impossible';
    button.classList.toggle('done', done);
    status.textContent = !done ? 'La copie a échoué.' : letter ? 'Le message est copié.' : 'L’adresse est copiée.';
    clearTimeout(timer);
    timer = setTimeout(() => {
      button.textContent = label;
      button.classList.remove('done');
      status.textContent = '';
    }, 2200);
  });
}

// A spiral galaxy gathers into an envelope. Copying or sending releases it
// into the galaxy again, then the reply brings it back.
const canvas = document.querySelector('.help-sky');
const context = canvas.getContext('2d');
if (context) {
  const count = innerWidth < 760 ? 1100 : 2300;
  const W = 1, H = .66;
  const edges = [
    [-W, -H, W, -H], [W, -H, W, H], [W, H, -W, H], [-W, H, -W, -H],
    [-W, -H, 0, .12], [0, .12, W, -H],
    [-W, H, -.3, -.1], [W, H, .3, -.1],
  ];
  const lengths = edges.map(([a, b, c, d]) => Math.hypot(c - a, d - b));
  const perimeter = lengths.reduce((sum, length) => sum + length, 0);
  const spread = size => (Math.random() + Math.random() + Math.random() - 1.5) * size;
  const mix = (a, b, t) => a + (b - a) * t;

  const particles = Array.from({ length: count }, (_, i) => {
    let x, y;
    if (i < count * .74) {
      let at = Math.random() * perimeter, edge = 0;
      while (edge < edges.length - 1 && at > lengths[edge]) at -= lengths[edge++];
      const [a, b, c, d] = edges[edge], t = at / lengths[edge];
      x = mix(a, c, t) + spread(.022);
      y = mix(b, d, t) + spread(.022);
    } else {
      x = (Math.random() * 2 - 1) * W;
      y = (Math.random() * 2 - 1) * H;
    }
    const radius = .08 + Math.random() ** .7 * 1.6;
    const angle = (i % 3) * Math.PI * 2 / 3 + radius * 2.7 + spread(.42);
    const tint = Math.max(0, Math.min(1, (x + 1) / 2 + spread(.2)));
    const edge = i < count * .74;
    return {
      x, y, z: spread(.07), radius, angle, lift: spread(.12), delay: Math.random() * .38,
      phase: Math.random() * 6.3, size: edge ? .8 + Math.random() * 1.1 : .5 + Math.random() * .6,
      alpha: edge ? .5 + Math.random() * .5 : .12 + Math.random() * .25,
      color: `rgb(${mix(146, 188, tint) | 0},${mix(236, 170, tint) | 0},255)`,
    };
  });

  let width = 0, height = 0, ratio = 1, frame = 0, visible = true;
  let start = performance.now(), mode = 'gather';
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  const smooth = t => { t = Math.max(0, Math.min(1, t)); return t * t * t * (t * (t * 6 - 15) + 10); };

  function draw(now) {
    const time = now / 1000;
    const progress = (now - start) / (mode === 'gather' ? 3000 : 4400);
    pointer.x += (pointer.tx - pointer.x) * .05;
    pointer.y += (pointer.ty - pointer.y) * .05;
    const still = motion.matches;
    const yaw = still ? -.28 : -.22 + Math.sin(time * .45) * .16 + pointer.x * .4;
    const pitch = still ? .12 : .1 + Math.sin(time * .6) * .06 + pointer.y * .25;
    const cosY = Math.cos(yaw), sinY = Math.sin(yaw), cosX = Math.cos(pitch), sinX = Math.sin(pitch);
    const scale = Math.min(width * .33, height * .42);

    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.globalCompositeOperation = 'lighter';
    for (const p of particles) {
      let formed = 1;
      if (!still) {
        if (mode === 'gather') formed = smooth((progress - p.delay) / .62);
        else formed = 1 - smooth((progress - p.delay * .4) / .3) + smooth((progress - .45 - p.delay * .5) / .35);
      }
      const angle = p.angle + time * .3 / (.4 + p.radius);
      const gx = Math.cos(angle) * p.radius, gz = Math.sin(angle) * p.radius;
      const gy = p.lift + gz * .42;
      const drift = still ? 0 : Math.sin(time * 1.2 + p.phase) * .008;
      const x = mix(gx, p.x, formed) + drift;
      const y = mix(gy, p.y, formed) + drift;
      const z = mix(gz, p.z, formed);
      const rx = x * cosY + z * sinY;
      const rz = z * cosY - x * sinY;
      const ry = y * cosX - rz * sinX;
      const depth = 4 / (4 + y * sinX + rz * cosX);
      const twinkle = still ? 1 : .8 + .2 * Math.sin(time * 2 + p.phase);
      const size = p.size * depth * 1.15;
      context.globalAlpha = Math.min(1, p.alpha * twinkle * depth);
      context.fillStyle = p.color;
      context.fillRect(width / 2 + rx * scale * depth, height / 2 + ry * scale * depth, size, size);
    }
    context.globalAlpha = 1;
  }
  function loop(now) {
    draw(now);
    frame = requestAnimationFrame(loop);
  }
  function refresh() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!width || !height) return;
    if (motion.matches) draw(performance.now());
    else if (visible && !document.hidden) frame = requestAnimationFrame(loop);
  }

  new ResizeObserver(() => {
    ratio = Math.min(devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    refresh();
  }).observe(canvas);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; refresh(); }).observe(canvas);
  document.addEventListener('visibilitychange', refresh);
  motion.addEventListener('change', refresh);
  window.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch') return;
    pointer.tx = event.clientX / innerWidth * 2 - 1;
    pointer.ty = event.clientY / innerHeight * 2 - 1;
  }, { passive: true });

  launch = () => {
    const now = performance.now();
    // Let the current flight finish before starting another one.
    if (motion.matches || now - start < (mode === 'gather' ? 3000 : 4400)) return;
    mode = 'flight';
    start = now;
  };
}
