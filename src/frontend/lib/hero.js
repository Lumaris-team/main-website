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
  if (motion.matches || section.querySelector("canvas")) return;
  const canvas = document.createElement("canvas");
  canvas.className = "hero-tiles";
  canvas.setAttribute("aria-hidden", "true");
  const gl = canvas.getContext("webgl", { antialias: false, depth: false, powerPreference: "low-power" });
  if (!gl) return;

  const program = gl.createProgram();
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
  gl.bindAttribLocation(program, 0, "at");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const uniform = Object.fromEntries(["size", "pointer", "ratio", "time"].map((name) => [name, gl.getUniformLocation(program, name)]));

  section.classList.add("has-hero-tiles");
  section.prepend(canvas);
  let width = 0, height = 0, frame = 0, visible = true, time = 0, last = 0, lost = false;
  const pointer = [-999, -999];

  function draw(now) {
    // After a pause, continue where the animation stopped.
    time += Math.min(.05, last ? (now - last) / 1000 : 0);
    last = now;
    gl.uniform1f(uniform.time, time);
    gl.uniform2f(uniform.pointer, pointer[0], pointer[1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    frame = requestAnimationFrame(draw);
  }
  function refresh() {
    cancelAnimationFrame(frame);
    last = 0;
    canvas.hidden = lost || motion.matches;
    if (width && visible && !document.hidden && !canvas.hidden) frame = requestAnimationFrame(draw);
  }

  new ResizeObserver(() => {
    const ratio = Math.min(devicePixelRatio || 1, 1.5);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uniform.size, width, height);
    gl.uniform1f(uniform.ratio, ratio);
    refresh();
  }).observe(canvas);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; refresh(); }).observe(canvas);
  document.addEventListener("visibilitychange", refresh);
  motion.addEventListener("change", refresh);
  canvas.addEventListener("webglcontextlost", () => { lost = true; refresh(); });
  section.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return;
    const box = canvas.getBoundingClientRect();
    pointer[0] = event.clientX - box.left;
    pointer[1] = box.bottom - event.clientY;
  }, { passive: true });
  section.addEventListener("pointerleave", () => { pointer[0] = pointer[1] = -999; });
}
