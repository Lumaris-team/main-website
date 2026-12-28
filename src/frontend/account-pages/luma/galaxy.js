const PALETTES = {
  aurora: ["#4dc9ff", "#a16cff", "#62ffd3"], ocean: ["#197bff", "#35e9ef", "#5ca8ff"],
  rose: ["#ff4d99", "#ff9bbf", "#ad5fff"], solar: ["#ff6c2e", "#ffcc4b", "#f75c92"],
  nebula: ["#784aff", "#ef64eb", "#5fc4ff"],
};
const rgb = (hex) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
export const paletteColors = (key) => PALETTES[key] || PALETTES.aurora;

export function createLumaGalaxy(canvas) {
  const context = canvas.getContext("2d", { alpha: true });
  let palette = "aurora", phase = "ready", frame = 0, width = 0, height = 0, ratio = 1;
  const resize = () => {
    const box = canvas.getBoundingClientRect(); ratio = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(1, box.width); height = Math.max(1, box.height);
    canvas.width = width * ratio; canvas.height = height * ratio;
  };
  const observer = new ResizeObserver(resize); observer.observe(canvas); resize();
  const draw = (stamp) => {
    context.setTransform(ratio, 0, 0, ratio, 0, 0); context.clearRect(0, 0, width, height);
    const colors = paletteColors(palette); const rgbColors = colors.map(rgb);
    const fast = phase === "thinking" ? 1.8 : phase === "speaking" ? 0.9 : 0.56;
    const t = stamp * 0.001 * fast; const scale = Math.min(width, height) * 0.34;
    const tilt = Math.sin(t * 0.32) * 0.22;
    for (let band = -12; band <= 12; band++) {
      const v = band / 24; context.beginPath();
      for (let step = 0; step <= 220; step++) {
        const u = step / 220 * Math.PI * 2 + t * 0.14;
        const r = 1 + v * Math.cos(u / 2);
        const x = r * Math.cos(u), y = r * Math.sin(u), z = v * Math.sin(u / 2);
        const xx = x * Math.cos(tilt) - z * Math.sin(tilt), zz = x * Math.sin(tilt) + z * Math.cos(tilt);
        const depth = 1 / (1 + zz * 0.12), px = width / 2 + xx * scale * depth, py = height / 2 + y * scale * depth * 0.72;
        if (step === 0) context.moveTo(px, py); else context.lineTo(px, py);
      }
      const gradient = context.createLinearGradient(0, 0, width, height);
      gradient.addColorStop(0, `rgba(${rgbColors[0].join(",")},${0.25 + (band + 12) / 36})`);
      gradient.addColorStop(.52, `rgba(${rgbColors[1].join(",")},.88)`);
      gradient.addColorStop(1, `rgba(${rgbColors[2].join(",")},${0.25 + (12 - band) / 36})`);
      context.strokeStyle = gradient; context.lineWidth = band === 0 ? Math.max(2, width * .009) : Math.max(.7, width * .0025);
      context.shadowBlur = band === 0 ? 14 : 2; context.shadowColor = colors[1]; context.stroke();
    }
    context.shadowBlur = 0;
    frame = requestAnimationFrame(draw);
  };
  frame = requestAnimationFrame(draw);
  return { setPalette(value) { palette = value; }, setPhase(value) { phase = value; }, stop() { cancelAnimationFrame(frame); observer.disconnect(); } };
}
