import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js';
import { GLTFLoader } from 'https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/loaders/GLTFLoader.js';
import { fitScale, maxPointRadius } from '../galaxy-fit.mjs';

// Embedded in the re-auth overlay iframe: the sign-in module must stay alone.
if (window.self !== window.top) {
  document.body.classList.add('is-embedded');
} else {
  initScene();
}

function initScene() {
  const canvas = document.getElementById('signin-scene');
  if (!canvas) return;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 100);
  camera.position.set(0, 0, 8.8);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;

  scene.add(new THREE.AmbientLight(0x4a48c2, 1.5));
  const keyLight = new THREE.PointLight(0x6fd4f2, 15, 10); keyLight.position.set(3, 2, 4); scene.add(keyLight);
  const violetLight = new THREE.PointLight(0x7c4dff, 17, 8); violetLight.position.set(-3, -2, 2); scene.add(violetLight);

  const loader = new GLTFLoader();
  let galaxy = null;
  let galaxyRadius = 0, portrait = false, mobileScale = Infinity;
  let spinX = 0, spinY = 0, spinZ = 0;
  let visible = false, frame = 0, last = 0, slowFrames = 0, quality = 1;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  loader.load('/assets/models/homepage.glb', (gltf) => {
    galaxy = gltf.scene;
    galaxy.traverse((child) => {
      if (!child.isPoints) return;
      child.material = new THREE.PointsMaterial({ size: 0.058, vertexColors: true, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true });
    });
    scene.add(galaxy);
    galaxyRadius = maxPointRadius(galaxy);
    galaxy.scale.setScalar(0.32);
    resize();
    wake();
  });

  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas.parentElement;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(4000000 * quality / (w * h))));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    portrait = matchMedia('(max-width:760px), (max-aspect-ratio:4/5)').matches;
    mobileScale = galaxyRadius && portrait ? fitScale(camera, galaxyRadius) : Infinity;
    if (galaxy) {
      galaxy.position.x = portrait ? 0 : 1.7;
      if (portrait) galaxy.scale.setScalar(Math.min(0.32, mobileScale));
    }
  }
  window.addEventListener('resize', resize);
  resize();

  function wake() {
    if (!frame && visible && !document.hidden) frame = requestAnimationFrame(animate);
  }

  function animate(time = 0) {
    frame = 0;
    if (!visible || document.hidden) return;
    const elapsed = last ? time - last : 0;
    last = time;
    if (!reduced.matches && elapsed > 22) {
      slowFrames++;
      if (slowFrames >= 8) {
        slowFrames = 0;
        if (quality > .5) {
          quality = Math.max(.5, quality * .8);
          resize();
        }
      }
    } else {
      slowFrames = 0;
    }
    if (galaxy) {
      spinX += 0.00055;
      spinY += 0.00085;
      spinZ += 0.00028;
      galaxy.rotation.x = spinX + Math.sin(time * 0.00045) * 0.08;
      galaxy.rotation.y = spinY;
      galaxy.rotation.z = spinZ + Math.sin(time * 0.00035) * 0.035;
      galaxy.position.y = Math.sin(time * 0.0008) * 0.1;
      galaxy.position.x = portrait ? 0 : 1.7 + Math.sin(time * 0.0005) * 0.12;
      const targetScale = 0.32 + Math.sin(time * 0.0006) * 0.015;
      galaxy.scale.setScalar(portrait ? Math.min(targetScale, mobileScale) : targetScale);
    }
    renderer.render(scene, camera);
    if (!reduced.matches) wake();
  }
  reduced.addEventListener('change', wake);
  document.addEventListener('visibilitychange', wake);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) {
      last = 0;
      wake();
    }
  }).observe(canvas);
}
