import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const loader = new GLTFLoader();
const load = async name => (await loader.loadAsync('/assets/models/' + name + '.glb')).scene;

function particles(group, tube) {
  // A soft halo around a crisp core keeps individual stars distinct at any DPR.
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 64;
  const ctx = sprite.getContext('2d');
  const bloom = ctx.createRadialGradient(32,32,0,32,32,32);
  bloom.addColorStop(0, '#fff');
  bloom.addColorStop(.24, '#fffffff5');
  bloom.addColorStop(.46, '#ffffff58');
  bloom.addColorStop(1, '#ffffff00');
  ctx.fillStyle = bloom;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(sprite);
  group.traverse(object => {
    if (!object.isPoints) return;
    if (tube) {
      // Highlight spirals along the original tube without moving its vertices.
      const pos = object.geometry.attributes.position;
      const colors = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
      const cyan = new THREE.Color(0x5ff6ff);
      const violet = new THREE.Color(0x9474ff);
      for (let i = 0; i < pos.count; i++) {
        const angle = Math.atan2(pos.getZ(i), pos.getX(i));
        const y = pos.getY(i);
        const intensity = .26 + 2.3 * Math.pow((1 + Math.cos(3 * angle + 1.65 * y)) * .5, 6);
        const tint = violet.clone().lerp(cyan, (1 + Math.sin(angle + y * .48)) * .5);
        colors.setXYZ(i, tint.r * intensity, tint.g * intensity, tint.b * intensity);
      }
      object.geometry.setAttribute('color', colors);
    }
    object.material.dispose();
    object.material = new THREE.PointsMaterial({
      vertexColors: true, map: texture, size: tube ? .28 : .13, transparent: true, opacity: .94,
      blending: THREE.AdditiveBlending, depthWrite: false
    });
  });
}

async function emblem() {
  const logo = await load('3d');
  logo.traverse(mesh => {
    if (!mesh.isMesh) return;
    const source = mesh.material;
    mesh.material = new THREE.MeshBasicMaterial({
      map: source.map, color: source.map ? 0xffffff : source.color,
      transparent: source.transparent, side: THREE.DoubleSide, toneMapped: false
    });
    source.dispose();
  });
  const box = new THREE.Box3().setFromObject(logo);
  logo.position.sub(box.getCenter(new THREE.Vector3()));
  const pivot = new THREE.Group();
  pivot.add(logo);
  pivot.userData.width = box.getSize(new THREE.Vector3()).x;
  return pivot;
}

// Each track uses a native sticky frame. Progress is also the source of truth
// for the text, so reversing direction or dragging the scrollbar stays in sync.
export async function mount(canvas, track, badge) {
  const tube = canvas.id === 'long-tube-scene';
  const model = await load(tube ? 'long-tube' : 'homepage');
  particles(model, tube);
  const scene = new THREE.Scene();
  scene.add(model);
  if (tube) scene.fog = new THREE.Fog(0x071325, 12, 29);
  const camera = new THREE.PerspectiveCamera(tube ? 24 : 28, 1, .1, 100);
  camera.position.z = tube ? 18 : 8.8;
  const renderer = new THREE.WebGLRenderer({canvas, alpha: true, antialias: true});
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = tube ? 1.25 : 1.12;
  let visible = false, frame = 0, last = 0, time = 0, progress = track?.progress || 0;
  let aimX = 0, aimY = 0, x = 0, y = 0, size = 1, logo;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ratio = Math.min(1.75, devicePixelRatio);
    if (canvas.width !== Math.floor(rect.width * ratio) || canvas.height !== Math.floor(rect.height * ratio)) {
      renderer.setPixelRatio(ratio);
      renderer.setSize(rect.width, rect.height, false);
    }
    camera.aspect = rect.width / rect.height;
    const offset = badge && !matchMedia("(max-width:760px), (max-aspect-ratio:4/5), (max-height:365px)").matches ? Math.min(rect.width * .246, 400) : 0;
    camera.setViewOffset(rect.width, rect.height, -offset, 0, rect.width, rect.height);
    size = Math.min(1, camera.aspect * (offset ? .55 : 1));
    if (logo && badge) {
      const b = badge.getBoundingClientRect();
      logo.visible = b.width > 0 && !!offset;
      const unit = 2 * camera.position.z * Math.tan(camera.fov * Math.PI / 360) / rect.height;
      logo.scale.setScalar(unit * b.width / logo.userData.width);
      logo.position.set((b.left + b.width / 2 - rect.left - rect.width / 2 - offset) * unit,
        (rect.top + rect.height / 2 - b.top - b.height / 2) * unit, 0);
    }
    wake();
  }
  function wake() {
    if (!frame && visible && !document.hidden) frame = requestAnimationFrame(render);
  }
  function render(now) {
    frame = 0;
    if (!visible || document.hidden) return;
    const dt = Math.min(50, now - last);
    last = now;
    if (!reduced.matches) time += dt * .001;
    const smooth = reduced.matches ? 1 : 1 - Math.exp(-dt / 95);
    progress += ((track?.progress || 0) - progress) * smooth;
    x += (aimX - x) * smooth;
    y += (aimY - y) * smooth;
    const p = progress;
    if (tube) {
      const s = Math.min(1, camera.aspect * 1.4);
      model.scale.set(1.4 * s, 1.45, 1.4 * s);
      model.position.y = -11 + p * 22;
      model.rotation.order = 'ZXY';
      model.rotation.y = p * Math.PI * 8;
      model.rotation.z = -.16 + .18 * Math.sin(p * Math.PI * 2);
      model.position.x = -model.position.y * Math.tan(model.rotation.z);
    } else {
      model.scale.setScalar(.226 * size * (1 + .13 * Math.sin(Math.PI * p)));
      model.rotation.set(.29 + Math.sin(p * Math.PI * 2) * .53 + y * .21 + Math.sin(time * .28) * .10,
        time * .065 + x * .26 + p * Math.PI * 2.4, -.26 + p * 1.1 + .06 * Math.sin(time * .38));
      if (logo) logo.rotation.y = p * Math.PI * 4 + Math.sin(time * .7) * .24;
    }
    renderer.render(scene, camera);
    canvas.classList.add('rendered');
    if (!reduced.matches && (!tube || Math.abs(track.progress - p) > .00001)) wake();
  }
  const sizes = new ResizeObserver(resize);
  sizes.observe(canvas);
  if (badge) {
    sizes.observe(badge);
    emblem().then(obj => {
      logo = obj;
      scene.add(logo);
      resize();
      badge.classList.add('loaded');
    }).catch(() => {}); // The flat logo remains in the same position.
  }
  if (!tube) window.addEventListener('pointermove', e => {
    if (!visible || reduced.matches || e.pointerType !== 'mouse') return;
    aimX = e.clientX / innerWidth * 2 - 1;
    aimY = e.clientY / innerHeight * 2 - 1;
  });
  if (track) {
    track.wake = wake;
    track.reposition = resize;
  }
  reduced.addEventListener('change', wake);
  document.addEventListener('visibilitychange', wake);
  canvas.addEventListener('webglcontextlost', () => canvas.classList.remove('rendered'));
  canvas.addEventListener('webglcontextrestored', wake);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) {
      progress = track?.progress || 0;
      wake();
    }
  }).observe(canvas);
  resize();
}
