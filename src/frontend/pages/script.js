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
import('./landscape.js').then(({landscape}) => landscape(document.querySelector('#sky')));

if (document.querySelector('#demo')) {
  const views = document.querySelectorAll('[data-view]');
  function selectView(id) {
    for (const button of views) {
      const selected = id === button.dataset.view;
      button.setAttribute('aria-pressed', String(selected));
      document.getElementById(button.dataset.view).hidden = !selected;
    }
  }
  for (const button of views) button.onclick = () => selectView(button.dataset.view);
  document.querySelector('[data-open]').onclick = () => {
    selectView('cards');
    document.querySelector('#flash').focus();
  };
  document.querySelector('.tasks').onchange = () => {
    const n = document.querySelectorAll('.tasks :checked').length;
    document.querySelector('#completed').textContent = n + ' sur 3 terminé' + (n > 1 ? 's' : '');
  };
  const deck = [
    ['Quel pigment capte la lumière ?', 'La chlorophylle.'],
    ['Où a lieu la photosynthèse ?', 'Dans les chloroplastes.'],
    ['Que fabrique la plante à partir d’eau et de CO₂ ?', 'Du glucose, grâce à l’énergie lumineuse.'],
  ];
  let index = 0;
  let back = false;
  const flash = document.querySelector('#flash');
  function showCard() {
    document.querySelector('#cardIndex').textContent = 'SVT · Carte ' + (index + 1) + ' / ' + deck.length;
    const hint = document.createElement('small');
    hint.textContent = back ? 'Revoir la question' : 'Afficher la réponse';
    flash.replaceChildren(deck[index][Number(back)], hint);
  }
  flash.onclick = () => { back = !back; showCard(); };
  document.querySelector('#next').onclick = () => {
    back = false;
    index = (index + 1) % deck.length;
    showCard();
  };
  showCard();
  const answers = document.querySelectorAll('#answers button');
  answers.forEach((answer,i) => {
    answer.onclick = () => {
      answers.forEach(button => delete button.dataset.right);
      answer.dataset.right = String(i === 1);
      document.querySelector('#verdict').textContent = i === 1
        ? 'Bravo ! La photosynthèse libère du dioxygène (O₂).'
        : 'Essayez encore. Ce gaz nous permet de respirer.';
    };
  });
  const grade = document.querySelector('#grade');
  grade.oninput = () => {
    const n = grade.valueAsNumber;
    document.querySelector('#score').textContent = n.toLocaleString('fr-FR') + ' / 20';
    document.querySelector('#mean').textContent = ((30+n)/3).toLocaleString('fr-FR',{maximumFractionDigits:2}) + ' / 20';
  };
  grade.oninput();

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
  update();
}
