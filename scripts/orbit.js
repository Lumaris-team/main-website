import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { fitScale, maxPointRadius } from '../src/frontend/pages/galaxy-fit.mjs';

const loader = new GLTFLoader();
const load = async name => (await loader.loadAsync('/assets/models/' + name + '.glb')).scene;

function particles(group, tube, fade) {
  group.traverse(object => {
    if (!object.isPoints) return;
    if (tube) {
      // Highlight spirals along the original tube without moving its vertices.
      const pos = object.geometry.attributes.position;
      const colors = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
      const cyan = new THREE.Color(0x5ff6ff);
      const violet = new THREE.Color(0x9474ff);
      const color = new THREE.Color();
      for (let i = 0; i < pos.count; i++) {
        const angle = Math.atan2(pos.getZ(i), pos.getX(i));
        const y = pos.getY(i);
        const intensity = .26 + 2.3 * Math.pow((1 + Math.cos(3 * angle + 1.65 * y)) * .5, 6);
        const tint = color.copy(violet).lerp(cyan, (1 + Math.sin(angle + y * .48)) * .5);
        colors.setXYZ(i, tint.r * intensity, tint.g * intensity, tint.b * intensity);
      }
      object.geometry.setAttribute('color', colors);
    }
    object.material.dispose();
    object.material = new THREE.PointsMaterial({
      vertexColors: true, size: tube ? .145 : .061, transparent: true, opacity: .98,
      blending: THREE.AdditiveBlending, depthWrite: false
    });
    // A hard-edged disc instead of a blurred sprite. Only the galaxy
    // fades at the left of the desktop copy, leaving the 3D logo intact.
    object.material.onBeforeCompile = shader => {
      shader.uniforms.fadeWidth = fade;
      shader.fragmentShader = 'uniform float fadeWidth;\n' + shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `if (distance(gl_PointCoord, vec2(.5)) > .5) discard;
         if (fadeWidth > 0.) diffuseColor.a *= smoothstep(.40, .625, gl_FragCoord.x / fadeWidth);
         #include <opaque_fragment>`
      );
    };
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

// Some browsers disable WebGL. Project the same GLB vertices through the
// Three.js camera in 2D so scrolling still moves the model in those browsers.
function softwareRenderer(canvas, model, tube, fade) {
  const ctx = canvas.getContext('2d');
  const matrix = new THREE.Matrix4();
  const point = new THREE.Vector3();
  const batches = [];
  model.traverse(object => {
    if (!object.isPoints) return;
    const {position, color} = object.geometry.attributes;
    const tint = new THREE.Color();
    const palette = Array.from({length:position.count}, (_, i) =>
      '#' + tint.fromBufferAttribute(color, i).getHexString());
    batches.push({ object, position, palette });
  });
  return (camera, ratio) => {
    model.updateMatrixWorld();
    camera.updateMatrixWorld();
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 1;
    for (const {object, position, palette} of batches) {
      matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(object.matrixWorld);
      const px = Math.max(1, Math.round((tube ? 2 : 1.5) * ratio));
      for (let i = 0; i < position.count; i++) {
        point.fromBufferAttribute(position,i).applyMatrix4(matrix);
        if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1) continue;
        if (fade.value) {
          if (point.x < -.2) continue;
          ctx.globalAlpha = Math.min(1, (point.x + .2) / .45);
        }
        ctx.fillStyle = palette[i];
        ctx.fillRect(Math.round((point.x + 1) * w / 2), Math.round((1 - point.y) * h / 2), px, px);
      }
    }
  };
}

export async function mount(canvas, track, badge) {
  const tube = canvas.id === 'long-tube-scene';
  const model = await load(tube ? 'long-tube' : 'homepage');
  const fade = {value:0};
  particles(model, tube, fade);
  const scene = new THREE.Scene();
  scene.add(model);
  const modelRadius = tube ? 1 : maxPointRadius(model);
  if (tube) scene.fog = new THREE.Fog(0x071325, 14, 30);
  const camera = new THREE.PerspectiveCamera(tube ? 24 : 28, 1, .1, 100);
  camera.position.z = tube ? 18 : 8.8;
  const context = window.WebGL2RenderingContext && canvas.getContext('webgl2', {alpha:true, antialias:true});
  const renderer = context ? new THREE.WebGLRenderer({canvas, context, alpha:true, antialias:true}) : null;
  const project = renderer ? null : softwareRenderer(canvas, model, tube, fade);
  if (renderer) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = tube ? 1.35 : 1.12;
  }
  let ratio;
  let portrait;
  let mobileScale = Infinity;
  let quality = 1, slowFrames = 0;
  let visible = false, frame = 0, last = 0, time = 0, progress = track?.progress || 0;
  let aimX = 0, aimY = 0, x = 0, y = 0, size = 1, logo;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    // Keep native density on phones, bound fill cost on large Retina displays.
    ratio = Math.min(devicePixelRatio, 3, 8192 / Math.max(rect.width, rect.height),
      Math.sqrt(4000000 * quality / (rect.width * rect.height)));
    portrait = matchMedia('(max-width:760px), (max-aspect-ratio:4/5)').matches;
    const compact = matchMedia('(max-height:539px) and (min-width:471px)').matches;
    portrait = portrait && !compact;
    if (canvas.width !== Math.floor(rect.width * ratio) || canvas.height !== Math.floor(rect.height * ratio)) {
      if (renderer) {
        renderer.setDrawingBufferSize(rect.width, rect.height, ratio);
      } else {
        canvas.width = Math.floor(rect.width * ratio);
        canvas.height = Math.floor(rect.height * ratio);
      }
    }
    camera.aspect = rect.width / rect.height;
    const offset = badge && !portrait ? Math.min(rect.width * .26, 445) : 0;
    fade.value = offset ? canvas.width : 0;
    camera.setViewOffset(rect.width, rect.height, -offset, 0, rect.width, rect.height);
    mobileScale = !tube && portrait ? fitScale(camera, modelRadius, .82) : Infinity;
    size = Math.min(1, camera.aspect * (offset ? .64 : 1.16));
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
    if (!frame && visible && !document.hidden && (!track || track.visible)) frame = requestAnimationFrame(render);
  }
  function render(now) {
    frame = 0;
    if (!visible || document.hidden || (track && !track.visible)) return;
    const elapsed = last ? now - last : 0;
    const dt = Math.min(50, elapsed);
    last = now;
    if (!tube && renderer && !reduced.matches && elapsed > 22) {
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
    if (!reduced.matches) time += dt * .001;
    const smooth = reduced.matches ? 1 : 1 - Math.exp(-dt / 62);
    progress += ((track?.progress || 0) - progress) * smooth;
    x += (aimX - x) * smooth;
    y += (aimY - y) * smooth;
    const p = progress;
    if (tube) {
      const travel = p * (track?.slides?.length || 6);
      const s = Math.min(1, camera.aspect * 1.36);
      const radius = (2.03 + .3 * Math.sin(travel * Math.PI) + .75 * (1 - Math.min(1, travel * 2))) * s;
      model.scale.set(radius, 1.52, radius);
      model.position.y = -11.2 + p * 22.4;
      model.rotation.order = 'ZXY';
      model.rotation.y = p * Math.PI * 8;
      model.rotation.z = -.12 + .25 * Math.sin(p * Math.PI * 3);
      model.position.x = -model.position.y * Math.tan(model.rotation.z);
    } else {
      const travel = p * (track?.slides?.length || 4);
      const zoom = 1 + .105 * Math.sin(travel * Math.PI * 2) + .46 * Math.pow(p, 9);
      const targetScale = (badge ? (portrait ? .34 : .304) : .247) * size * zoom;
      model.scale.setScalar(portrait ? Math.min(targetScale, mobileScale) : targetScale);
      model.rotation.set(.38 + Math.sin(travel * 2.48) * .66 + y * .21 + Math.sin(time * .28) * .08,
        time * .065 + x * .26 + travel * Math.PI * .83, -.29 + p * 1.65 + .06 * Math.sin(time * .38));
      if (logo) logo.rotation.y = p * Math.PI * 4 + Math.sin(time * .7) * .24;
    }
    if (renderer) renderer.render(scene, camera);
    else project(camera, ratio);
    if (!canvas.classList.contains('rendered')) canvas.classList.add('rendered');
    if (!reduced.matches && ((!tube && renderer) || Math.abs((track?.progress || 0) - p) > .00001)) wake();
  }
  const sizes = new ResizeObserver(resize);
  sizes.observe(canvas);
  if (badge && renderer) {
    sizes.observe(badge);
    emblem().then(obj => {
      logo = obj;
      scene.add(logo);
      resize();
      badge.classList.add('loaded');
    }).catch(() => {}); // The flat logo remains in the same position.
  }
  if (!tube && renderer) window.addEventListener('pointermove', e => {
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
