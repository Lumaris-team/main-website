import test from 'node:test';
import assert from 'node:assert/strict';
import { mountHero } from '../src/frontend/lib/hero.js';

test('WebGL resources are rebuilt after a context restore', () => {
  const saved = new Map();
  const names = ['document', 'matchMedia', 'ResizeObserver', 'IntersectionObserver', 'MutationObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'devicePixelRatio'];
  for (const name of names) saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));

  const counts = { programs: 0, buffers: 0 };
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, LINK_STATUS: 3, ARRAY_BUFFER: 4, STATIC_DRAW: 5, FLOAT: 6, TRIANGLES: 7,
    createProgram() { counts.programs++; return {}; },
    createShader() { return {}; }, shaderSource() {}, compileShader() {}, attachShader() {}, bindAttribLocation() {}, linkProgram() {},
    deleteShader() {}, deleteProgram() {}, getProgramParameter() { return true; },
    createBuffer() { counts.buffers++; return {}; }, useProgram() {}, bindBuffer() {}, bufferData() {}, enableVertexAttribArray() {},
    vertexAttribPointer() {}, getUniformLocation() { return {}; }, viewport() {}, uniform2f() {}, uniform1f() {}, drawArrays() {},
  };
  const listeners = new Map();
  const canvas = {
    className: '', hidden: false, width: 0, height: 0, clientWidth: 640, clientHeight: 320,
    setAttribute() {}, getContext() { return gl; },
    addEventListener(name, callback) { listeners.set(name, callback); },
  };
  const section = {
    classList: { add() {} }, querySelector() { return null; }, prepend(node) { this.canvas = node; }, addEventListener() {},
  };

  globalThis.document = { documentElement: { dataset: {} }, hidden: false, createElement() { return canvas; }, addEventListener() {} };
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
  globalThis.ResizeObserver = class { constructor(callback) { this.callback = callback; } observe() { this.callback(); } };
  globalThis.IntersectionObserver = class { constructor() {} observe() {} };
  globalThis.MutationObserver = class { constructor() {} observe() {} };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.devicePixelRatio = 1;

  try {
    mountHero(section);
    assert.equal(counts.programs, 1);
    assert.equal(counts.buffers, 1);

    let prevented = false;
    listeners.get('webglcontextlost')({ preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    listeners.get('webglcontextrestored')();

    assert.equal(counts.programs, 2);
    assert.equal(counts.buffers, 2);
  } finally {
    for (const name of names) {
      const descriptor = saved.get(name);
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
});
