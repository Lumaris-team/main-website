const motion = matchMedia('(prefers-reduced-motion: reduce)');
const tracks = new Map();
const story = document.querySelector('.story');
if (story) {
  const viewport = story.querySelector('.story-viewport');
  const sections = [...story.querySelectorAll('[data-track]')];
  let total = 0;
  let stride = 1;
  let origin = 0;
  let pending = 0;
  let linear = false;
  let lastPosition;
  const navbar = document.querySelector('site-navbar');

  // Use one pinned viewport for both models. Native scroll (including touch,
  // PageDown and dragging the scrollbar) scrubs the same reversible timeline.
  const parts = sections.map(shell => {
    const slides = [...shell.querySelectorAll('.slide')];
    const buttons = [...shell.querySelectorAll('.segments button')];
    const advance = shell.querySelector('.advance');
    const start = total;
    total += slides.length;
    const state = {
      shell, slides, buttons, advance, start, end: total, index: -1,
      frame: shell.querySelector('.frame'), rail: shell.querySelector('.rail'), travel: 0,
      counter: shell.querySelector('.counter'), progress: 0, visible: false
    };
    tracks.set(shell.querySelector('canvas'), state);
    buttons.forEach((button, i) => button.onclick = () => move(start + i));
    advance.onclick = () => move(start + state.index + 1);
    shell.classList.add('interactive');
    return state;
  });
  const clamp = n => Math.max(0, Math.min(1, n));
  const ease = n => n * n * (3 - 2 * n);
  function paint() {
    pending = 0;
    if (linear) return;
    const position = Math.max(0, Math.min(total, (scrollY - origin) / stride));
    if (lastPosition === position) return;
    lastPosition = position;
    const step = Math.min(total - 1, Math.floor(position));
    const blend = motion.matches ? Number(step >= parts[1].start)
      : ease(clamp((position - parts[1].start + .32) / .64));
    for (const part of parts) {
      const { shell, slides, start, end } = part;
      const active = step >= start && step < end;
      const opacity = start === 0 ? 1 - blend : blend;
      if (opacity === 0 && !part.visible && part.index !== -1) continue;
      if (part.opacity !== opacity) {
        part.opacity = opacity;
        part.visible = opacity > 0;
        shell.style.opacity = opacity;
        shell.style.visibility = part.visible ? 'visible' : 'hidden';
      }
      if (part.active !== active) {
        part.active = active;
        shell.style.setProperty('--copy-opacity', active ? 1 : 0);
        shell.inert = !active;
      }
      const index = Math.max(0, Math.min(slides.length - 1, step - start));
      const progress = clamp((position - start) / slides.length);
      part.frame.style.setProperty('--progress', progress);
      part.progress = progress;
      part.wake?.();

      if (part.index !== index) {
        part.index = index;
        slides.forEach((slide, i) => {
          slide.inert = i !== index;
          slide.classList.toggle('current', i === index);
          part.buttons[i].setAttribute('aria-current', String(i === index));
        });
        part.counter.textContent = '0' + (index + 1) + ' / 0' + slides.length;
        part.advance.setAttribute('aria-label', index === slides.length - 1 ? 'Passer à la suite' : 'Étape suivante');
      }

      // Tie each exit and entrance to the scroll distance, not to timers.
      const local = position - start - index;
      const enter = index === 0 || motion.matches ? 1 : ease(clamp(local / .24));
      const exit = index === slides.length - 1 || motion.matches ? 0 : ease(clamp((local - .79) / .21));
      const slide = slides[index];
      slide.style.opacity = .5 + .5 * (enter - exit);
      slide.style.translate = '0 ' + (1 - enter - exit) * part.travel + 'px';
    }
  }
  function queue() {
    if (!pending) pending = requestAnimationFrame(paint);
  }
  function measure() {
    // Read geometry only on resize/font changes. Leave space for the whole
    // animation, including its first and last frames, on both tracks.
    const height = linear ? innerHeight : viewport.clientHeight;
    const top = Math.ceil(navbar.getBoundingClientRect().bottom) + 8;
    const stacked = getComputedStyle(story).getPropertyValue('--stack').trim() === '1';
    const boxes = parts.map(({slides, rail}) => {
      const tallest = Math.max(...slides.map(slide => slide.offsetHeight));
      const bottom = height - rail.offsetHeight - parseFloat(getComputedStyle(rail).bottom) - 8;
      const free = bottom - top - tallest;
      const travel = Math.max(0, Math.min(32, free * (stacked ? .09 : .3)));
      const center = stacked ? bottom - tallest / 2 - travel - Math.max(0, free * .09)
        : Math.max(top + tallest / 2 + travel, Math.min(height * .54, bottom - tallest / 2 - travel));
      return { free, travel, center, tallest, stage: center - tallest / 2 - top - travel };
    });
    const needsFlow = boxes.some(box => box.free < (stacked ? 80 : 0));
    if (linear !== needsFlow) {
      linear = needsFlow;
      story.classList.toggle('linear', linear);
      for (const part of parts) {
        part.index = -1;
        part.opacity = part.active = undefined;
        if (linear) {
          part.visible = true;
          part.shell.inert = false;
          part.slides.forEach(slide => { slide.inert = false; });
          part.wake?.();
        }
      }
    }
    if (linear) return;
    origin = story.getBoundingClientRect().top + scrollY;
    stride = Math.max(1, (story.offsetHeight - viewport.offsetHeight) / total);
    parts.forEach((part, i) => {
      const box = boxes[i];
      part.travel = box.travel;
      const style = part.shell.style;
      style.setProperty('--copy-center', box.center + 'px');
      style.setProperty('--copy-half', box.tallest / 2 + 'px');
      style.setProperty('--stage-top', top + 'px');
      style.setProperty('--stage-height', Math.max(0, box.stage) + 'px');
    });
    parts[0].reposition?.();
    lastPosition = undefined;
    queue();
  }
  function move(i) {
    const top = i >= total ? document.querySelector('#demo').offsetTop - 86
      : origin + (i === 0 ? 0 : i + .4) * stride;
    window.scrollTo({top, behavior: motion.matches ? 'instant' : 'smooth'});
  }
  function platformLink() {
    if (location.hash === '#platform' && !linear) move(parts[1].start);
  }

  story.style.setProperty('--steps', total);
  story.classList.add('pinned');
  const observer = new ResizeObserver(measure);
  observer.observe(viewport);
  observer.observe(navbar);
  // In flow mode the viewport follows content instead of the window.
  window.addEventListener('resize', () => { if (linear) measure(); });
  for (const part of parts) part.slides.forEach(slide => observer.observe(slide));
  measure();
  platformLink();
  window.addEventListener('hashchange', platformLink);
  window.addEventListener('scroll', queue, {passive:true});
  window.addEventListener('pageshow', measure);
  motion.addEventListener('change', () => { lastPosition = undefined; queue(); });
}
// WebGL is optional. Only load models when approaching their section.
const scenes = new IntersectionObserver(entries => {
  for (const {target, isIntersecting} of entries) {
    if (!isIntersecting) continue;
    scenes.unobserve(target);
    import('/assets/orbit/scene.js?v=orbit4').then(({ mount }) =>
      mount(target, tracks.get(target), target.closest('.frame')?.querySelector('.emblem'))
    ).catch(() => { /* Keep the pre-rendered model in place. */ });
  }
}, {rootMargin:'500px'});
document.querySelectorAll('.stage canvas, .art canvas').forEach(canvas => scenes.observe(canvas));

// The home and sign-in pages already mount their own 3D scene.
const heroCandidate = !story && !document.body.classList.contains('sign-in') && document.querySelector('main h1')?.closest('section');
const hero = heroCandidate?.classList.contains('signup-card') ? heroCandidate.parentElement : heroCandidate;
if (hero) import('/lib/hero.js').then(({ mountHero }) => mountHero(hero)).catch(() => { /* Decoration only. */ });

let showDemo, showGuide;
if (document.querySelector('#demo')) {
  const tour = document.querySelector('#demo');
  const groups = [...tour.querySelectorAll('.demo-groups a')];
  const menus = [...tour.querySelectorAll('.demo-views')];
  const views = [...tour.querySelectorAll('[data-caption]')];
  const enlarge = tour.querySelector('.enlarge');
  const frame = enlarge.querySelector('img');
  const source = enlarge.querySelector('source');
  const mobile = matchMedia(source.media);
  const modal = tour.querySelector('dialog');
  const viewer = modal.querySelector('.viewer');
  const zoom = modal.querySelector('.zoom');
  let active;
  function setZoom(on) {
    zoom.setAttribute('aria-pressed', String(on));
    zoom.textContent = on ? '−' : '+';
    viewer.classList.toggle('zoomed', on);
    viewer.scrollTo(0, 0);
  }
  function updateViewer() {
    enlarge.href = mobile.matches ? source.srcset : frame.src;
    if (!modal.open) return;
    const image = viewer.querySelector('img');
    image.src = enlarge.href;
    image.alt = frame.alt;
    modal.querySelector('span').textContent = frame.alt;
    setZoom(false);
  }
  function select(index) {
    active = (index + views.length) % views.length;
    const view = views[active];
    const menu = view.parentElement;
    const title = view.textContent;
    const path = '/assets/preview/' + view.hash.slice(6);
    groups.forEach((group, i) => {
      group.setAttribute('aria-current', String(menus[i] === menu));
      menus[i].hidden = menus[i] !== menu || menu.childElementCount === 1;
    });
    views.forEach(item => item.setAttribute('aria-current', String(item === view)));
    tour.querySelector('figcaption strong').textContent = title;
    tour.querySelector('figcaption span').textContent = view.dataset.caption;
    enlarge.setAttribute('aria-label', 'Agrandir la capture · ' + title);
    frame.alt = menu.getAttribute('aria-label') === title ? title : menu.getAttribute('aria-label') + ' · ' + title;
    source.height = view.hash === '#demo-tout' ? 4788 : 2532;
    source.srcset = path + '-mobile.png';
    frame.src = path + '-desktop.png';
    updateViewer();
  }
  showDemo = hash => {
    select(Math.max(0, views.findIndex(view => view.hash === hash)));
    return tour;
  };
  if (!location.hash.startsWith('#demo')) select(0);
  function openTab(index) {
    select(index);
    history.replaceState(null, '', views[active].hash);
  }
  for (const link of [...groups, ...views]) {
    link.onclick = event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      openTab(views.findIndex(view => view.hash === link.hash));
    };
  }
  tour.querySelectorAll('[data-step]').forEach(button => {
    button.onclick = () => openTab(active + Number(button.dataset.step));
  });
  enlarge.onclick = event => {
    if (!modal.showModal || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    modal.showModal();
    updateViewer();
  };
  mobile.addEventListener('change', updateViewer);
  modal.querySelector('.close').onclick = () => modal.close();
  zoom.onclick = () => setZoom(!viewer.classList.contains('zoomed'));
  viewer.querySelector('img').onclick = () => zoom.click();
  modal.addEventListener('close', () => enlarge.focus({preventScroll:true}));
  tour.addEventListener('keydown', event => {
    if (!['ArrowLeft','ArrowRight'].includes(event.key) || event.altKey || event.metaKey ||
        (modal.open && viewer.classList.contains('zoomed'))) return;
    event.preventDefault();
    openTab(active + (event.key === 'ArrowLeft' ? -1 : 1));
    if (event.target.closest('nav')) {
      const current = views[active];
      (current.parentElement.hidden ? tour.querySelector('.demo-groups [aria-current=true]') : current)
        .focus({preventScroll:true});
    }
  });
}

if (document.querySelector('#guide')) {
  const search = document.querySelector('#search');
  const filters = document.querySelectorAll('[data-filter]');
  const groups = document.querySelectorAll('#guide details');
  const detailDialog = document.querySelector('.guide-dialog');
  const detailTitle = detailDialog?.querySelector('.guide-dialog-head h3');
  const detailBody = detailDialog?.querySelector('.guide-dialog-body');
  let activeGroup = null;
  const normalize = s => s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
  let active = 'all';
  function openGroup(group) {
    if (!group || group.hidden) return;
    if (!detailDialog?.showModal || !detailTitle || !detailBody) {
      group.open = true;
      return;
    }
    activeGroup = group;
    detailTitle.textContent = group.querySelector('summary').textContent.trim();
    const list = group.querySelector('dl')?.cloneNode(true);
    list?.querySelectorAll('[hidden]').forEach(row => row.remove());
    detailBody.replaceChildren(...(list ? [list] : []));
    detailDialog.showModal();
    detailDialog.querySelector('.guide-dialog-close').focus({preventScroll:true});
  }
  for (const group of groups) {
    const summary = group.querySelector('summary');
    summary.setAttribute('aria-haspopup', 'dialog');
    summary.addEventListener('click', event => {
      if (!detailDialog?.showModal) return;
      event.preventDefault();
      openGroup(group);
    });
  }
  detailDialog?.querySelector('.guide-dialog-close')?.addEventListener('click', () => detailDialog.close());
  detailDialog?.addEventListener('click', event => {
    if (event.target === detailDialog) detailDialog.close();
  });
  detailDialog?.addEventListener('close', () => {
    if (!activeGroup?.hidden) activeGroup?.querySelector('summary')?.focus({preventScroll:true});
    activeGroup = null;
  });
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
      group.open = false;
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
  showGuide = hash => {
    search.value = '';
    const methods = hash === '#methodes';
    document.querySelector(methods ? '[data-filter=methods]' : '[data-filter=all]').click();
    const group = document.getElementById(methods ? 'fonctionnalites' : hash.slice(1));
    if (group?.matches('#guide details')) openGroup(group);
    return group;
  };
  update();
}

// Prepare the correct tab/filter before measuring an anchor, so a change in
// document height cannot trigger a second jump after smooth scrolling.
function destination() {
  const hash = location.hash;
  if (story && hash.startsWith('#demo')) {
    location.replace('/demo' + hash);
    return;
  }
  if (story && hash === '#fonctionnalites') {
    location.replace('/how-it-works#fonctionnalites');
    return;
  }
  if (showDemo && hash.startsWith('#demo')) return showDemo(hash);
  if (showGuide && hash) return showGuide(hash);
  return document.getElementById(hash.slice(1));
}

function goToSection(smooth, focus) {
  const target = destination();
  const behavior = smooth && !motion.matches ? 'smooth' : 'instant';
  if (!location.hash || location.hash === '#top') window.scrollTo({top:0, behavior});
  else if (target) target.scrollIntoView({behavior, block:'start'});
  if (focus && target) {
    if (!target.matches('a,button,input,[tabindex]')) target.tabIndex = -1;
    target.focus({preventScroll:true});
  }
}

document.addEventListener('click', event => {
  if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.composedPath().find(node => node instanceof HTMLAnchorElement);
  if (!link || link.target || link.hasAttribute('download')) return;
  if (link.origin !== location.origin || link.pathname !== location.pathname || link.search !== location.search) return;
  if (link.hash === '#platform') return;
  event.preventDefault();
  if (location.href !== link.href) history.pushState(null, '', link.href);
  goToSection(true, true);
});

// Initial links and browser history must land on the right content before
// the new page fades in. Leave restoration of unanchored history to the browser.
if (location.hash && location.hash !== '#platform') goToSection(false, false);
window.addEventListener('hashchange', () => {
  if (location.hash && location.hash !== '#platform') goToSection(false, false);
});

const navbar = document.querySelector('site-navbar');
const section = document.querySelector('#demo, #guide')?.closest('section');
if (section) {
  const sectionName = story || location.pathname === '/demo' ? 'demo' : 'guide';
  const pageName = story ? 'home' : location.pathname === '/demo' ? 'demo' : 'how-it-works';
  let start, end;
  function markSection() {
    const key = scrollY >= start && scrollY < end ? sectionName : pageName;
    if (navbar.getAttribute('current') !== key) navbar.setAttribute('current',key);
  }
  function measureSection() {
    const rect = section.getBoundingClientRect();
    start = rect.top + scrollY - Math.min(innerHeight * .42, 320);
    end = start + rect.height;
    markSection();
  }
  const bounds = new ResizeObserver(measureSection);
  bounds.observe(section);
  bounds.observe(document.body);
  if (story) bounds.observe(story);
  window.addEventListener('scroll', markSection, {passive:true});
  window.addEventListener('resize', measureSection);
  window.addEventListener('pageshow', measureSection);
  measureSection();
}
