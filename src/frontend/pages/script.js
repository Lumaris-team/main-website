const menu = document.querySelector('#menu');
const links = document.querySelector('#links');
function showMenu(open) {
  links.classList.toggle('open', open);
  menu.setAttribute('aria-expanded', String(open));
}
menu.addEventListener('click', () => showMenu(!links.classList.contains('open')));
document.addEventListener('click', e => {
  if (!menu.contains(e.target)) showMenu(false);
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && links.classList.contains('open')) {
    showMenu(false);
    menu.focus();
  }
});

const motion = matchMedia('(prefers-reduced-motion: reduce)');
const tracks = new Map();
for (const shell of document.querySelectorAll('[data-track]')) {
  const slides = [...shell.querySelectorAll('.slide')];
  const buttons = [...shell.querySelectorAll('.segments button')];
  const advance = shell.querySelector('.advance');
  const counter = shell.querySelector('.counter');
  const badge = shell.querySelector('.emblem');
  const frame = shell.querySelector('.frame');
  const state = { progress: 0 };
  tracks.set(shell.querySelector('canvas'), state);
  let index = -1;
  let distance;
  function show() {
    const top = shell.getBoundingClientRect().top;
    state.progress = Math.max(0, Math.min(1, -top / distance));
    const next = Math.min(slides.length - 1, Math.floor(state.progress * slides.length));
    shell.style.setProperty('--progress', state.progress);
    state.wake?.();
    if (index === next) return;
    index = next;
    slides.forEach((slide, i) => {
      slide.inert = distance > 1 && i !== index;
      slide.classList.toggle('current', i === index);
      buttons[i].setAttribute('aria-current', String(i === index));
    });
    counter.textContent = '0' + (index + 1) + ' / 0' + slides.length;
    advance.setAttribute('aria-label', index === slides.length - 1 ? 'Passer à la suite' : 'Étape suivante');
  }
  function measure() {
    if (badge) {
      const tallest = Math.max(...slides.map(slide => slide.offsetHeight));
      frame.style.setProperty('--copy-half', tallest / 2 + 'px');
      state.reposition?.();
    }
    index = -1;
    distance = Math.max(1, shell.offsetHeight - frame.offsetHeight);
    show();
  }
  function move(i) {
    const dy = i === slides.length ? shell.offsetHeight - (shell.nextElementSibling.id === 'demo' ? 82 : 0)
      : distance * (i === 0 ? 0 : (i + .35) / slides.length);
    window.scrollBy({top: shell.getBoundingClientRect().top + dy, behavior: motion.matches ? 'instant' : 'smooth'});
  }
  buttons.forEach((b, i) => b.onclick = () => move(i));
  advance.onclick = () => move(index + 1);
  shell.style.setProperty('--count', slides.length);
  shell.classList.add('interactive');
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(frame);
  slides.forEach(slide => observer.observe(slide));
  window.addEventListener('scroll', show, {passive: true});
  window.addEventListener('pageshow', measure);
}

// WebGL is optional. Only load models when approaching their section.
const scenes = new IntersectionObserver(entries => {
  for (const {target, isIntersecting} of entries) {
    if (!isIntersecting) continue;
    scenes.unobserve(target);
    if (!window.WebGL2RenderingContext || !target.getContext('webgl2', {alpha:true, antialias:true})) continue;
    import('/assets/orbit/scene.js').then(({ mount }) =>
      mount(target, tracks.get(target), target.closest('.frame')?.querySelector('.emblem'))
    ).catch(() => { /* Keep the pre-rendered model in place. */ });
  }
}, {rootMargin:'500px'});
document.querySelectorAll('.stage canvas, .art canvas').forEach(canvas => scenes.observe(canvas));

if (document.querySelector('#demo')) {
  const tour = document.querySelector('#demo');
  const tabs = [...tour.querySelectorAll('nav a')];
  const shots = [...tour.querySelectorAll('figure')];
  const modal = tour.querySelector('dialog');
  const image = modal.querySelector('img');
  const [close, prev, next] = modal.querySelectorAll('button');
  let active;
  function select(index) {
    active = (index + shots.length) % shots.length;
    shots.forEach((item, i) => {
      item.hidden = i !== active;
      tabs[i].setAttribute('aria-current', String(i === active));
    });
    if (modal.open) {
      const current = shots[active].querySelector('img');
      const mobile = shots[active].querySelector('source');
      image.src = matchMedia(mobile.media).matches ? mobile.srcset : current.src;
      image.alt = current.alt;
      modal.querySelector('span').textContent = tabs[active].textContent;
    }
  }
  function deepLink() {
    if (location.hash === '#fonctionnalites') {
      location.replace('/how-it-works#fonctionnalites');
      return;
    }
    const match = tabs.findIndex(tab => tab.hash === location.hash);
    if (match >= 0 || location.hash === '#demo') {
      select(Math.max(0, match));
      tour.scrollIntoView();
    }
  }
  select(0);
  deepLink();
  window.addEventListener('hashchange', deepLink);
  function openTab(i) {
    select(i);
    history.replaceState(null, '', tabs[active].hash);
  }
  tabs.forEach((tab, i) => tab.onclick = event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    openTab(i);
  });
  for (const shot of shots) {
    shot.querySelector('a').onclick = event => {
      if (!modal.showModal || event.metaKey || event.ctrlKey) return;
      event.preventDefault();
      modal.showModal();
      select(active);
    };
  }
  close.onclick = () => modal.close();
  prev.onclick = () => openTab(active - 1);
  next.onclick = () => openTab(active + 1);
  modal.addEventListener('close', () => shots[active].querySelector('a').focus({preventScroll:true}));
  tour.addEventListener('keydown', e => {
    if (!['ArrowLeft','ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    openTab(active + (e.key === 'ArrowLeft' ? -1 : 1));
    if (!modal.open) tabs[active].focus();
  });
}

if (document.querySelector('#guide')) {
  const search = document.querySelector('#search');
  const filters = document.querySelectorAll('[data-filter]');
  const groups = document.querySelectorAll('#guide details');
  const normalize = s => s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
  let active = 'all';
  function update() {
    const query = normalize(search.value.trim());
    let count = 0;
    for (const group of groups) {
      const match = normalize(group.querySelector('summary').textContent).includes(query);
      const enabled = active === 'all' || group.dataset.group === active;
      let hits = 0;
      for (const row of group.querySelectorAll('dl div')) {
        row.hidden = !(match || normalize(row.textContent).includes(query));
        if (!row.hidden) hits++;
      }
      group.hidden = !enabled || !hits;
      group.open = !group.hidden && !!query;
      if (!group.hidden) count += hits;
    }
    document.querySelector('#results').textContent = !count ? 'Aucun résultat. Essayez un autre mot ou sélectionnez « Tout ».'
      : query || active !== 'all' ? count + ' résultat' + (count > 1 ? 's' : '') : '';
  }
  for (const button of filters) button.onclick = () => {
    active = button.dataset.filter;
    filters.forEach(b => b.setAttribute('aria-pressed', String(button === b)));
    update();
  };
  search.oninput = update;
  function openSection() {
    search.value = '';
    if (location.hash === '#methodes') {
      document.querySelector('[data-filter=methods]').click();
      document.querySelector('#fonctionnalites').scrollIntoView();
      return;
    }
    const group = document.getElementById(location.hash.slice(1));
    if (group?.matches('#guide details')) {
      document.querySelector('[data-filter=all]').click();
      group.open = true;
      group.scrollIntoView();
    } else {
      document.querySelector('[data-filter=all]').click();
      if (location.hash === '#fonctionnalites') document.querySelector('#fonctionnalites').scrollIntoView();
    }
  }
  document.querySelectorAll('a[href$="#fonctionnalites"]').forEach(link => {
    link.addEventListener('click', () => {
      if (location.hash === '#fonctionnalites') openSection();
    });
  });
  window.addEventListener('hashchange', openSection);
  openSection();
}
