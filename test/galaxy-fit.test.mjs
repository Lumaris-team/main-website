import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BufferGeometry, Float32BufferAttribute, Group, Points, PerspectiveCamera } from 'three';
import { fitScale, maxPointRadius } from '../src/frontend/pages/galaxy-fit.mjs';

test('galaxy radius includes transformed points', () => {
  const model = new Group();
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([-3, 4, 0, 0, 0, 2], 3));
  const points = new Points(geometry);
  points.position.x = 1;
  model.add(points);

  assert.equal(maxPointRadius(model), Math.sqrt(20));
});

test('mobile fit keeps a rotating galaxy within the narrowest camera dimension', () => {
  const camera = new PerspectiveCamera(28, 1, 0.1, 100);
  camera.position.z = 8.8;
  const radius = 11.7;

  for (const aspect of [0.39, 0.75, 1, 1.8]) {
    camera.aspect = aspect;
    const limit = fitScale(camera, radius);
    const halfHeight = camera.position.z * Math.tan(camera.fov * Math.PI / 360);
    const occupied = radius * limit / (halfHeight * Math.min(1, aspect));
    assert.ok(occupied <= 0.82 + Number.EPSILON);
  }
});