import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speakable } from '../src/frontend/lib/speech-text.js';

const said = (text) => speakable(text).replace(/\s+/g, ' ').replace(/ ([,.])/g, '$1').trim();

test('formulas are read in French', () => {
  assert.equal(said('$x^2 + 3x - 4 = 0$'), 'x au carré plus 3x moins 4 égale 0');
  assert.equal(said('\\(\\frac{1}{2}\\)'), '1 demi');
  assert.equal(said('$\\frac{a}{b}$'), 'a sur b');
  assert.equal(said('$\\sqrt{16} = 4$'), 'racine carrée de 16 égale 4');
  assert.equal(said("$f'(x) = 2x$"), 'f prime de x égale 2x');
  assert.equal(said('$90^\\circ$'), '90 degrés');
  assert.equal(said('$x \\leq 3$'), 'x inférieur ou égal à 3');
});

test('nested fractions keep both parts', () => {
  assert.equal(said('$\\frac{\\frac{1}{2}}{3}$'), '1 demi sur 3');
});

test('marks and units are read, dates and ordinary sentences are kept', () => {
  assert.equal(said('Tu as 15/20 en maths.'), 'Tu as 15 sur 20 en maths.');
  assert.equal(said('Contrôle le 12/03.'), 'Contrôle le 12/03.');
  assert.equal(said('50 km/h et 12 cm²'), '50 kilomètres par heure et 12 centimètres carrés');
  assert.equal(said('Est-ce que tu as 15 en maths ?'), 'Est-ce que tu as 15 en maths ?');
});
