// Opening of the public pages: a wave of tiles crosses the hero one after the
// other, then each tile shrinks into a star. Decoration only: without WebGL or
// with reduced motion, the page simply keeps its usual background.

const VERTEX = "attribute vec2 at; void main() { gl_Position = vec4(at, 0., 1.); }";
const FRAGMENT = `
precision mediump float;
uniform vec2 size, pointer;
uniform float ratio, time;

float random(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  const float cell = 34.;
  vec2 pixel = gl_FragCoord.xy / ratio;
  vec2 id = floor(pixel / cell);
  vec2 inside = abs(fract(pixel / cell) - .5);
  vec2 center = (id + .5) * cell;
  float seed = random(id);

  float away = distance(center, size * vec2(.84, .6)) / max(size.x, 600.);
  float age = time - away * 1.5 - seed * .45;
  float open = smoothstep(0., .5, age);
  float settle = smoothstep(.4, 1.5, age);
  float near = exp(-distance(center, pointer) / 90.);

  float star = .025 + seed * .035 + near * .05;
  float side = mix(.46 * open, star, settle);
  float shape = 1. - smoothstep(side - .03, side + .02, max(inside.x, inside.y));

  float twinkle = .65 + .35 * sin(time * (.5 + seed) + seed * 40.);
  float light = mix(.3, .5 * twinkle + near * .5, settle) * open;
  vec2 border = smoothstep(vec2(0.), vec2(90.), min(pixel, size - pixel));
  light *= exp(-away * 1.7) * border.x * border.y * shape;

  vec3 color = mix(vec3(.49, .9, 1.), vec3(.76, .67, 1.), clamp(pixel.x / size.x + seed * .3 - .15, 0., 1.));
  gl_FragColor = vec4(color * light, light);
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
}

/** Adds the animation behind `section`. Does nothing when it is not wanted. */
export function mountHero(section) {
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const isReduced = () => motion.matches || document.documentElement.dataset.lumarisReduceMotion === "true";
  if (isReduced() || section.querySelector("canvas")) return;
  const canvas = document.createElement("canvas");
  canvas.className = "hero-tiles";
  canvas.setAttribute("aria-hidden", "true");
  const gl = canvas.getContext("webgl", { antialias: false, depth: false, powerPreference: "low-power" });
  if (!gl) return;

  let resources = null;
  function createResources() {
    const program = gl.createProgram();
    if (!program) return false;
    const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.bindAttribLocation(program, 0, "at");
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return false;
    }
    const buffer = gl.createBuffer();
    if (!buffer) {
      gl.deleteProgram(program);
      return false;
    }
    const uniform = Object.fromEntries(["size", "pointer", "ratio", "time"].map((name) => [name, gl.getUniformLocation(program, name)]));
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    resources = { program, buffer, uniform };
    return true;
  }
  if (!createResources()) return;

  section.classList.add("has-hero-tiles");
  section.prepend(canvas);
  let width = 0, height = 0, ratio = 1, frame = 0, visible = true, time = 0, last = 0, lost = false;
  const pointer = [-999, -999];

  function resizeGL() {
    if (lost || !resources) return;
    gl.useProgram(resources.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, resources.buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(resources.uniform.size, width, height);
    gl.uniform1f(resources.uniform.ratio, ratio);
  }

  function draw(now) {
    if (lost || !resources) return;
    // After a pause, continue where the animation stopped.
    time += Math.min(.05, last ? (now - last) / 1000 : 0);
    last = now;
    gl.useProgram(resources.program);
    gl.uniform1f(resources.uniform.time, time);
    gl.uniform2f(resources.uniform.pointer, pointer[0], pointer[1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    frame = requestAnimationFrame(draw);
  }
  function refresh() {
    cancelAnimationFrame(frame);
    last = 0;
    canvas.hidden = lost || isReduced();
    if (width && visible && !document.hidden && !canvas.hidden) frame = requestAnimationFrame(draw);
  }

  new ResizeObserver(() => {
    ratio = Math.min(devicePixelRatio || 1, 1.5);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    resizeGL();
    refresh();
  }).observe(canvas);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; refresh(); }).observe(canvas);
  document.addEventListener("visibilitychange", refresh);
  motion.addEventListener("change", refresh);
  new MutationObserver(refresh).observe(document.documentElement, { attributes: true, attributeFilter: ["data-lumaris-reduce-motion"] });
  canvas.addEventListener("webglcontextlost", (event) => { event.preventDefault(); lost = true; refresh(); });
  canvas.addEventListener("webglcontextrestored", () => {
    lost = !createResources();
    if (!lost) resizeGL();
    refresh();
  });
  section.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return;
    const box = canvas.getBoundingClientRect();
    pointer[0] = event.clientX - box.left;
    pointer[1] = box.bottom - event.clientY;
  }, { passive: true });
  section.addEventListener("pointerleave", () => { pointer[0] = pointer[1] = -999; });
}
