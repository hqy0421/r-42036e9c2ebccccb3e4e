import { contains, homography, inverse, map } from "../geometry/plane.js";
import { compileSeams } from "../geometry/seam.js";
import { applySeamRouting, seamDeviceWeight } from "./seam.js";

export function prepare(device) {
  const toWall = homography(device.quad);
  return {
    toWall, toDevice: inverse(toWall), device,
    masks: device.masks.map(({ points }) => ({
      points,
      left: Math.min(...points.map((point) => point.x)),
      right: Math.max(...points.map((point) => point.x)),
      top: Math.min(...points.map((point) => point.y)),
      bottom: Math.max(...points.map((point) => point.y)),
    })),
  };
}

export function masked(layer, x, y) {
  return layer.masks.some((mask) => x >= mask.left && x <= mask.right
    && y >= mask.top && y <= mask.bottom && contains(mask.points, x, y));
}

// Geometric visibility: enabled, mapped inside the device rectangle and not
// covered by an occlusion. This is the "can the projector see this point"
// condition used to decide whether a seam hand-off may take over.
export function covers(layer, u, v, x, y) {
  return layer.device.enabled === true
    && u >= 0 && u <= 1 && v >= 0 && v <= 1
    && !masked(layer, x, y);
}

export function weight(layer, u, v, x, y) {
  if (!covers(layer, u, v, x, y)) return 0;
  const { left, right, top, bottom } = layer.device.fade;
  return Math.min(1, left ? u / left : 1, right ? (1 - u) / right : 1,
    top ? v / top : 1, bottom ? (1 - v) / bottom : 1);
}

function sample(out, offset, source, wall, x, y, amount) {
  if (amount > 0 && x >= 0 && x <= wall.width && y >= 0 && y <= wall.height) {
    const sx = Math.min(source.width - 1, Math.floor(x / wall.width * source.width));
    const sy = Math.min(source.height - 1, Math.floor(y / wall.height * source.height));
    const at = (sy * source.width + sx) * 4;
    const factor = amount * source.data[at + 3] / 255;
    for (let channel = 0; channel < 3; channel++) {
      out[offset + channel] = source.data[at + channel] * factor;
    }
  }
  out[offset + 3] = 255;
}

// Combined wall raster. When `deviceId` is given the raster is the single
// selected projector on the wall (solo view / solo cue); seam routing is a
// pair-combined operation and is therefore left to the original edge fades in
// that path. The combined path applies the same compiled seams as the device
// PNG export below.
export function wallPixels(project, source, deviceId = null) {
  const { width, height } = project.wall;
  const data = new Uint8ClampedArray(width * height * 4);

  if (deviceId !== null) {
    const layers = project.devices
      .filter((device) => device.enabled && device.id === deviceId)
      .map(prepare);
    for (let row = 0; row < height; row++) {
      const y = row + 0.5;
      for (let col = 0; col < width; col++) {
        const x = col + 0.5;
        let total = 0;
        for (const layer of layers) {
          const { x: u, y: v } = map(layer.toDevice, x, y);
          total += weight(layer, u, v, x, y);
        }
        sample(data, (row * width + col) * 4, source, project.wall, x, y, total);
      }
    }
    return { width, height, data };
  }

  const layers = project.devices.map(prepare);
  const seams = compileSeams(project);
  const enabledIds = new Set(project.devices.filter((device) => device.enabled).map((device) => device.id));

  for (let row = 0; row < height; row++) {
    const y = row + 0.5;
    for (let col = 0; col < width; col++) {
      const x = col + 0.5;
      const evaluations = new Map();
      for (const layer of layers) {
        const { x: u, y: v } = map(layer.toDevice, x, y);
        evaluations.set(layer.device.id, {
          u, v,
          weight: weight(layer, u, v, x, y),
          cover: covers(layer, u, v, x, y),
        });
      }
      const effective = new Map();
      for (const id of enabledIds) effective.set(id, evaluations.get(id).weight);
      applySeamRouting(seams, x, y, evaluations, effective);
      let total = 0;
      for (const value of effective.values()) total += value;
      sample(data, (row * width + col) * 4, source, project.wall, x, y, total);
    }
  }
  return { width, height, data };
}

// Native rectangular device raster. When the device belongs to a seam pair,
// the seam hand-off is baked into this PNG using the very same seam geometry
// and resolver as the combined wall preview and rehearsal. Where the seam
// partner cannot see the mapped wall point (occluded or outside its quad),
// this device keeps its original straight-edge fade weight.
export function devicePixels(project, source, device) {
  const { width, height } = device;
  const layer = prepare(device);
  const seam = (Array.isArray(project.seams) ? compileSeams(project) : [])
    .find((candidate) => candidate.a === device.id || candidate.b === device.id) ?? null;
  let partnerLayer = null;
  if (seam) {
    const partnerId = seam.a === device.id ? seam.b : seam.a;
    const partnerDevice = project.devices.find((candidate) => candidate.id === partnerId);
    if (partnerDevice) partnerLayer = prepare(partnerDevice);
  }
  const data = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    const v = (row + 0.5) / height;
    for (let col = 0; col < width; col++) {
      const u = (col + 0.5) / width;
      const { x, y } = map(layer.toWall, u, v);
      const original = weight(layer, u, v, x, y);
      let amount = original;
      if (seam && partnerLayer) {
        const selfCover = covers(layer, u, v, x, y);
        const partnerUV = map(partnerLayer.toDevice, x, y);
        const partnerCover = covers(partnerLayer, partnerUV.x, partnerUV.y, x, y);
        amount = seamDeviceWeight(seam, device.id, x, y, selfCover, partnerCover, original);
      }
      sample(data, (row * width + col) * 4, source, project.wall, x, y, amount);
    }
  }
  return { width, height, data };
}

export function paint(canvas, { width, height, data }) {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  canvas.getContext("2d").putImageData(new ImageData(data, width, height), 0, 0);
}
