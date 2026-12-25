export function maxPointRadius(model) {
  const point = model.position.clone().set(0, 0, 0);
  let radius = 0;
  model.updateMatrixWorld(true);
  model.traverse(object => {
    if (!object.isPoints) return;
    const positions = object.geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      point.fromBufferAttribute(positions, i).applyMatrix4(object.matrixWorld);
      radius = Math.max(radius, point.length());
    }
  });
  return radius || 1;
}

export function fitScale(camera, radius, margin = .82) {
  const halfHeight = Math.abs(camera.position.z) * Math.tan(camera.fov * Math.PI / 360);
  return halfHeight * Math.min(1, camera.aspect) * margin / Math.max(radius, Number.EPSILON);
}