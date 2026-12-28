const PALETTES = {
  aurora: ["#4dc9ff", "#a16cff", "#62ffd3"], ocean: ["#197bff", "#35e9ef", "#5ca8ff"],
  rose: ["#ff4d99", "#ff9bbf", "#ad5fff"], solar: ["#ff6c2e", "#ffcc4b", "#f75c92"],
  nebula: ["#784aff", "#ef64eb", "#5fc4ff"],
};
const rgb = (hex) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
export const paletteColors = (key) => PALETTES[key] || PALETTES.aurora;

const interpolate = (a, b, t) => a.map((value, i) => Math.round(value + (b[i] - value) * t));

export function createLumaGalaxy(canvas) {
  const context = canvas.getContext("2d", { alpha: true });
  let palette = "aurora", phase = "ready", frame = 0, width = 0, height = 0, ratio = 1, voiceLevel = 0;
  let motionTime = 0, lastStamp = 0;
  const bands = 27, steps = 192;
  const particles = [];
  for (let band = 0; band < bands; band++) {
    const across = (band + 0.5) / bands * 1.12 - 0.56;
    for (let step = 0; step < steps; step++) {
      const noise = Math.sin((band + 1) * 127.1 + (step + 1) * 311.7) * 43758.5453;
      particles.push({ u: step / steps * Math.PI * 2, v: across + (noise - Math.floor(noise) - 0.5) * 0.018,
        brightness: 0.46 + 0.54 * (noise - Math.floor(noise)) });
    }
  }
  let colorCache = [];
  function makeColors() {
    const colors = paletteColors(palette).map(rgb);
    colorCache = Array.from({ length: 64 }, (_, i) => {
      const t = i / 63 * 2;
      const color = t < 1 ? interpolate(colors[0], colors[1], t) : interpolate(colors[1], colors[2], t - 1);
      return `rgb(${color.join(",")})`;
    });
  }
  const resize = () => {
    const box = canvas.getBoundingClientRect(); ratio = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(1, box.width); height = Math.max(1, box.height);
    canvas.width = Math.max(1, Math.round(width * ratio)); canvas.height = Math.max(1, Math.round(height * ratio));
  };
  const observer = new ResizeObserver(resize); observer.observe(canvas); resize(); makeColors();
  const draw = (stamp) => {
    context.setTransform(ratio, 0, 0, ratio, 0, 0); context.clearRect(0, 0, width, height);
    context.globalCompositeOperation = "lighter";
    const speed = phase === "thinking" ? 1.55 : phase === "speaking" ? 0.92 : 0.34 + voiceLevel * 2.2;
    if (lastStamp) motionTime += Math.min(0.1, Math.max(0, stamp - lastStamp) * 0.001) * speed;
    lastStamp = stamp;
    const t = motionTime;
    const pulse = 1 + voiceLevel * 0.14 + Math.sin(t * 1.6) * 0.012;
    const scale = Math.min(width, height) * 0.405 * pulse;
    const tilt = Math.sin(t * 0.32) * 0.24 + voiceLevel * 0.16;
    for (const particle of particles) {
      const { u: baseU, v, brightness } = particle;
      const u = baseU + t * (0.055 + voiceLevel * 0.12);
      const radius = 1 + v * Math.cos(u / 2);
      const x = radius * Math.cos(u), y = radius * Math.sin(u), z = -v * Math.sin(u / 2);
      const xx = x * Math.cos(tilt) - z * Math.sin(tilt);
      const zz = x * Math.sin(tilt) + z * Math.cos(tilt);
      const depth = 1 / (1 + zz * 0.16);
      const px = width / 2 + xx * scale * depth;
      const py = height / 2 + y * scale * depth * 0.72;
      const colorIndex = Math.max(0, Math.min(63, Math.round(((baseU / (Math.PI * 2) + (v + .56) * .14 + t * .025) % 1) * 63)));
      const size = Math.max(0.65, (0.75 + brightness * 1.25 + voiceLevel * 0.9) * (0.82 + depth * 0.2));
      context.globalAlpha = Math.min(0.98, (0.30 + brightness * 0.64) * (0.72 + Math.max(0, zz) * .22));
      context.fillStyle = colorCache[colorIndex];
      context.beginPath(); context.arc(px, py, size * 0.5, 0, Math.PI * 2); context.fill();
    }
    context.globalAlpha = 1; context.globalCompositeOperation = "source-over";
    frame = requestAnimationFrame(draw);
  };
  frame = requestAnimationFrame(draw);
  return {
    setPalette(value) { palette = value; makeColors(); },
    setPhase(value) { phase = value; },
    setVoiceLevel(value) { voiceLevel = Math.max(0, Math.min(1, Number(value) || 0)); },
    stop() { cancelAnimationFrame(frame); observer.disconnect(); },
  };
}
