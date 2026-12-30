const PALETTES = {
  aurora: ["#4dc9ff", "#a16cff", "#62ffd3"], ocean: ["#197bff", "#35e9ef", "#5ca8ff"],
  rose: ["#ff4d99", "#ff9bbf", "#ad5fff"], solar: ["#ff6c2e", "#ffcc4b", "#f75c92"],
  nebula: ["#784aff", "#ef64eb", "#5fc4ff"],
};
const rgb = (hex) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
export const paletteColors = (key) => PALETTES[key] || PALETTES.aurora;

const interpolate = (a, b, t) => a.map((value, i) => Math.round(value + (b[i] - value) * t));
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function smoothNoise(time, seed) {
  const segment = Math.floor(time), blend = time - segment;
  const ease = blend * blend * (3 - 2 * blend);
  const sample = (index) => {
    const raw = Math.sin((index + seed) * 127.1 + seed * 311.7) * 43758.5453;
    return (raw - Math.floor(raw)) * 2 - 1;
  };
  return sample(segment) + (sample(segment + 1) - sample(segment)) * ease;
}

function hash01(n) {
  const raw = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return raw - Math.floor(raw);
}

function mobiusPoint(u, v) {
  const radius = 1 + v * Math.cos(u / 2);
  return [radius * Math.cos(u), radius * Math.sin(u), -v * Math.sin(u / 2)];
}

function normalized(vector) {
  const length = Math.hypot(vector[0], vector[1], vector[2]) || 1;
  return vector.map(value => value / length);
}

export function createLumaGalaxy(canvas) {
  const context = canvas.getContext("2d", { alpha: true });
  let palette = "aurora", phase = "ready", frame = 0, width = 0, height = 0, ratio = 1, voiceLevel = 0, smoothedVoice = 0;
  let motionTime = 0, lastStamp = 0, thinkingBlend = 0, facingBlend = 0, rotationAngle = 0;
  let dragYaw = 0, dragPitch = 0, dragging = false;
  const particles = [];

  // Dense surface cloud. Leaving a tiny overlap with the rounded edge cloud
  // makes the boundary feel organic instead of cut with a hard outline.
  const bands = 27, steps = 576, halfWidth = 0.56;
  for (let band = 0; band < bands; band++) {
    const across = (band + 0.5) / bands * 1.12 - 0.56;
    for (let step = 0; step < steps; step++) {
      const noise = Math.sin((band + 1) * 127.1 + (step + 1) * 311.7) * 43758.5453;
      const random = noise - Math.floor(noise);
      const u = step / steps * Math.PI * 2;
      const point = mobiusPoint(u, across);
      // Même texture floue que les bords : chaque point est dispersé dans un
      // petit volume autour de la surface au lieu de rester sur le ruban plat.
      const spread = 0.016 + random * 0.038;
      particles.push({ u, v: across,
        x: point[0] + (hash01(band * 12.9 + step * 0.37 + 1) - 0.5) * spread * 2,
        y: point[1] + (hash01(band * 39.7 + step * 0.11 + 2) - 0.5) * spread * 2,
        z: point[2] + (hash01(band * 71.3 + step * 0.53 + 3) - 0.5) * spread * 2,
        brightness: 0.46 + 0.54 * random, edge: false });
    }
  }

  // The two visible halves are one Möbius boundary. Points wrapped around
  // each edge in its local width/normal plane give that boundary a soft,
  // cylindrical volume instead of a flat cut face.
  const edgeSteps = 480, edgeRing = 8;
  for (const side of [-1, 1]) {
    for (let step = 0; step < edgeSteps; step++) {
      const u = step / edgeSteps * Math.PI * 2;
      const v = side * halfWidth;
      const center = mobiusPoint(u, v);
      const before = mobiusPoint(u - 0.012, v);
      const after = mobiusPoint(u + 0.012, v);
      const tangent = normalized(after.map((value, axis) => value - before[axis]));
      const widthDirection = normalized([
        Math.cos(u / 2) * Math.cos(u),
        Math.cos(u / 2) * Math.sin(u),
        -Math.sin(u / 2),
      ]);
      const normal = normalized([
        tangent[1] * widthDirection[2] - tangent[2] * widthDirection[1],
        tangent[2] * widthDirection[0] - tangent[0] * widthDirection[2],
        tangent[0] * widthDirection[1] - tangent[1] * widthDirection[0],
      ]);
      for (let around = 0; around < edgeRing; around++) {
        const noise = Math.sin((side + 2) * 71.9 + (step + 1) * 19.19 + (around + 1) * 91.73) * 43758.5453;
        const random = noise - Math.floor(noise);
        const ca = Math.cos(around / edgeRing * Math.PI * 2 + (random - 0.5) * 0.28);
        const sa = Math.sin(around / edgeRing * Math.PI * 2 + (random - 0.5) * 0.28);
        const edgeRadius = 0.044 + random * 0.034;
        const point = center.map((value, axis) => value + edgeRadius * (ca * widthDirection[axis] + sa * normal[axis]));
        particles.push({
          u, v,
          x: point[0], y: point[1], z: point[2],
          edge: true,
          brightness: 0.38 + random * 0.62,
        });
      }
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
    const delta = lastStamp ? Math.min(0.1, Math.max(0, stamp - lastStamp) * 0.001) : 0;
    context.setTransform(ratio, 0, 0, ratio, 0, 0); context.clearRect(0, 0, width, height);
    context.globalCompositeOperation = "source-over";
    const targetVoice = clamp(voiceLevel, 0, 1);
    const smoothing = 1 - Math.exp(-delta * (targetVoice > smoothedVoice ? 3.8 : 2.2));
    smoothedVoice += (targetVoice - smoothedVoice) * smoothing;
    const activeVoice = smoothedVoice;
    const speed = phase === "thinking" ? 1.3 : phase === "speaking" ? 0.38 : 0.32 + activeVoice * 0.32;
    motionTime += delta * speed;
    thinkingBlend += ((phase === "thinking" ? 1 : 0) - thinkingBlend) * Math.min(1, delta * 2.7);
    facingBlend += ((phase === "speaking" ? 1 : 0) - facingBlend) * Math.min(1, delta * 4.2);
    if (phase === "speaking") rotationAngle *= Math.exp(-delta * 4.4);
    else if (!dragging) rotationAngle = (rotationAngle + delta * (phase === "thinking" ? 0.62 : 0.10 + activeVoice * 0.09)) % (Math.PI * 2);
    // Relâchement : les offsets du drag retombent doucement à zéro — le
    // modèle se remet droit, face, et la rotation lente reprend.
    if (!dragging) {
      dragYaw *= Math.exp(-delta * 3.4);
      dragPitch *= Math.exp(-delta * 3.4);
    }
    lastStamp = stamp;
    const t = motionTime;
    const exploratory = 1 - facingBlend;
    const yaw = (rotationAngle + Math.sin(t * 0.21) * 0.045 + smoothNoise(t * 0.78, 4.1) * 0.48 * thinkingBlend + activeVoice * 0.025) * exploratory + dragYaw;
    const pitch = (Math.sin(t * 0.17) * 0.032 + smoothNoise(t * 1.07, 8.7) * 0.28 * thinkingBlend + activeVoice * 0.018) * exploratory + dragPitch;
    const roll = (Math.sin(t * 0.13) * 0.025 + smoothNoise(t * 0.56, 13.2) * 0.22 * thinkingBlend) * exploratory;
    const driftX = smoothNoise(t * 1.18, 19.4) * 0.028 * thinkingBlend * exploratory;
    const driftY = smoothNoise(t * 0.91, 23.8) * 0.020 * thinkingBlend * exploratory;
    const pulse = 1 + activeVoice * 0.015 + Math.sin(t * 1.6) * 0.012;
    // ~7 % plus petit qu'avant : le bas de la galaxie ne doit jamais
    // approcher la zone du bouton vocal, même quand l'orbite est haute.
    const scale = Math.min(width / 4.0, height / 2.66) * pulse;
    // Modèle petit : plancher de point et alpha réduits pour que les
    // particules restent un nuage doux au lieu de pixels brillants isolés.
    const minDim = Math.min(width, height);
    const minDot = Math.max(0.4, Math.min(1.3, minDim * 0.004));
    const alphaScale = Math.max(0.6, Math.min(1, 0.6 + minDim * 0.0006));
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);

    for (const particle of particles) {
      const x = particle.x * cy + particle.z * sy;
      const z = -particle.x * sy + particle.z * cy;
      const y2 = particle.y * cp - z * sp;
      const z2 = particle.y * sp + z * cp;
      const rotatedX = x * cr - y2 * sr;
      const rotatedY = x * sr + y2 * cr;
      const rotatedZ = z2;
      const depth = 1 / (1 + rotatedZ * 0.16);
      const px = width / 2 + (driftX + rotatedX * pulse) * scale * depth;
      const py = height / 2 + (driftY + rotatedY * pulse * 0.70) * scale * depth;
      const colorIndex = Math.max(0, Math.min(63, Math.round(((particle.u / (Math.PI * 2) + (particle.v + 0.56) * 0.14 + t * 0.025) % 1) * 63)));
      // Une seule texture pour toute la galaxie : la formule des bords
      // (points plus grands, plus doux) s'applique aussi à la surface.
      const dotSize = (0.95 + particle.brightness * 1.25 + activeVoice * 0.12) * (0.82 + depth * 0.2);
      context.globalAlpha = Math.min(0.98, (0.29 + particle.brightness * 0.65) * (0.72 + Math.max(0, rotatedZ) * 0.22) * alphaScale);
      context.fillStyle = colorCache[colorIndex];
      // fillRect plutôt qu'arc() : à ~23k particules, le coût par point
      // devient le goulot — des points de ~1px sont visuellement identiques.
      const r = Math.max(minDot * 0.5, dotSize * 0.5);
      context.fillRect(px - r, py - r, r * 2, r * 2);
    }
    context.globalAlpha = 1; context.globalCompositeOperation = "source-over";
    frame = requestAnimationFrame(draw);
  };
  frame = requestAnimationFrame(draw);
  return {
    setPalette(value) { palette = value; makeColors(); },
    setPhase(value) { phase = value; },
    setVoiceLevel(value) { voiceLevel = clamp(Number(value) || 0, 0, 1); },
    // Drag direct : les offsets sont additifs et hors du facteur `exploratory`
    // pour rester visibles même quand Luma fait face (phase speaking). Le
    // mode « réflexion » (thinking) est géré par l'appelant — pas de drag.
    dragBy(dx, dy) {
      if (phase === "thinking") return;
      dragYaw -= dx * 0.0055;
      dragPitch = clamp(dragPitch + dy * 0.0055, -1.15, 1.15);
      dragging = true;
    },
    endDrag() { dragging = false; },
    stop() { cancelAnimationFrame(frame); observer.disconnect(); },
  };
}
