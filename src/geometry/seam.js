// Directed slanted-seam geometry.
//
// A seam is an oriented straight line on the wall, stored as two wall-space
// points `from` (arrow tail) and `to` (arrow head) plus a total transition
// width `width` measured in wall pixels perpendicular to the line.
//
// The signed distance `q` is positive on the side reached by the unit normal
// n = (-uy, ux), i.e. the left side of the directed from -> to arrow in the
// standard cross-product convention. Seam member `a` owns the +n side and
// member `b` owns the -n side. The band spans q in [-width/2, +width/2], so
// `seamAShare` ramps 0 -> 1 across it with smoothstep.

const ID_PATTERN = /^[a-zA-Z0-9_-]{1,40}$/;
const GEOMETRY_EPSILON = 1e-9;

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function finitePoint(value) {
  return value && Number.isFinite(value.x) && Number.isFinite(value.y)
    ? { x: value.x, y: value.y }
    : null;
}

function identifier(value) {
  return typeof value === "string" && ID_PATTERN.test(value) ? value : null;
}

// Compiled line data, or null when the endpoints coincide / are invalid.
export function seamGeometry(seam) {
  const from = finitePoint(seam?.from);
  const to = finitePoint(seam?.to);
  if (!from || !to) return null;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (!(length > GEOMETRY_EPSILON)) return null;
  const ux = dx / length;
  const uy = dy / length;
  return { dx, dy, length, ux, uy, nx: -uy, ny: ux };
}

// Signed perpendicular distance of a wall point to the directed line.
// Positive on the `a` side (the +normal side).
export function seamSignedDistance(seam, x, y) {
  const geometry = seamGeometry(seam);
  if (!geometry) return 0;
  return (geometry.dx * (y - seam.from.y) - geometry.dy * (x - seam.from.x)) / geometry.length;
}

export function smoothstep01(value) {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

// Hand-off share for seam device `a` at a wall point:
//   0 at/beyond the `b` edge of the band, 1 at/beyond the `a` edge,
//   0.5 at the seam centre with a smoothstep curve inside the band.
// A zero width is treated as a hard directed cut.
export function seamAShare(seam, x, y) {
  const width = Number.isFinite(seam?.width) && seam.width > 0 ? seam.width : 0;
  const q = seamSignedDistance(seam, x, y);
  if (width === 0) return q >= 0 ? 1 : 0;
  return smoothstep01(q / width + 0.5);
}

// One-shot band coordinate for diagnostics/tests.
export function seamBandCoordinate(seam, x, y) {
  const width = Number.isFinite(seam?.width) && seam.width > 0 ? seam.width : 0;
  const q = seamSignedDistance(seam, x, y);
  const t = width === 0 ? (q >= 0 ? 1 : 0) : clamp(q / width + 0.5, 0, 1);
  return { q, t, shareA: smoothstep01(t) };
}

function pickEndpoint(raw, keys) {
  for (const key of keys) {
    const point = finitePoint(raw[key]);
    if (point) return point;
  }
  return null;
}

function pickDeviceId(raw, keys, deviceIds) {
  for (const key of keys) {
    const id = identifier(raw[key]);
    if (id && deviceIds.has(id)) return id;
  }
  return null;
}

// Accepts the canonical ExhibitBeam seam shape plus a few obvious aliases so
// calibration documents and small fixtures stay readable. Returns a canonical
// seam or throws with a validation message.
export function parseSeam(raw, wall, deviceIds = new Set()) {
  if (!raw || typeof raw !== "object") throw new Error("Invalid slanted seam.");
  const id = identifier(raw.id ?? raw.seamId);
  if (!id) throw new Error("Invalid seam identity.");
  const name = (typeof raw.name === "string" && raw.name.trim() ? raw.name.trim()
    : typeof raw.label === "string" && raw.label.trim() ? raw.label.trim() : "Seam").slice(0, 60);

  let from = pickEndpoint(raw, ["from", "start", "p1", "tail"]);
  let to = pickEndpoint(raw, ["to", "end", "p2", "head"]);
  const line = raw.line ?? raw.segment ?? raw.axis;
  if ((!from || !to) && line) {
    if (Array.isArray(line) && line.length === 2) {
      from ??= finitePoint(line[0]);
      to ??= finitePoint(line[1]);
    } else if (line && typeof line === "object") {
      from ??= pickEndpoint(line, ["from", "start", "p1"]);
      to ??= pickEndpoint(line, ["to", "end", "p2"]);
    }
  }
  // Some schemas use a/b for the two endpoint points instead of device ids.
  if ((!from || !to) && finitePoint(raw.a) && finitePoint(raw.b)) {
    from ??= finitePoint(raw.a);
    to ??= finitePoint(raw.b);
  }
  if (!from || !to) throw new Error("A seam needs two endpoints on the wall.");
  for (const point of [from, to]) {
    if (!(point.x >= 0 && point.x <= wall.width && point.y >= 0 && point.y <= wall.height)) {
      throw new Error("Seam endpoints must stay inside the wall.");
    }
  }
  if (Math.hypot(to.x - from.x, to.y - from.y) <= GEOMETRY_EPSILON) {
    throw new Error("A seam needs a direction; its endpoints must differ.");
  }

  let a = pickDeviceId(raw, ["a"], deviceIds);
  let b = pickDeviceId(raw, ["b"], deviceIds);
  a ??= pickDeviceId(raw, ["deviceA", "left", "firstDevice", "projectorA"], deviceIds);
  b ??= pickDeviceId(raw, ["deviceB", "right", "secondDevice", "projectorB"], deviceIds);
  for (const key of ["pair", "projectors", "devices", "deviceIds"]) {
    const list = raw[key];
    if (Array.isArray(list) && list.length === 2) {
      const first = typeof list[0] === "string" ? list[0] : list[0]?.id;
      const second = typeof list[1] === "string" ? list[1] : list[1]?.id;
      if (!a && identifier(first) && deviceIds.has(first)) a = first;
      if (!b && identifier(second) && deviceIds.has(second)) b = second;
    }
  }
  if (!a || !b || a === b || !deviceIds.has(a) || !deviceIds.has(b)) {
    throw new Error("A seam must pair two different projectors that exist in the calibration.");
  }

  const widthValue = raw.width ?? raw.transitionWidth ?? raw.bandWidth ?? raw.band
    ?? raw.blendWidth ?? raw.feather ?? raw.transition ?? raw.widthPx;
  const width = typeof widthValue === "number" && Number.isFinite(widthValue) ? widthValue : Number.NaN;
  const maxWidth = Math.max(wall.width, wall.height);
  if (!(width >= 0) || width > maxWidth) {
    throw new Error("Seam transition width must be between 0 and " + maxWidth + " wall pixels.");
  }

  return {
    id, name, a, b, width,
    from: { x: from.x, y: from.y },
    to: { x: to.x, y: to.y },
  };
}

// Compile the project's seams for rendering. Malformed or conflicting seams
// are skipped here; calibration validation reports them when editing/saving.
export function compileSeams(project) {
  if (!project || !Array.isArray(project.seams)) return [];
  const deviceIds = new Set((project.devices ?? []).map((device) => device?.id));
  const wall = project.wall ?? { width: 0, height: 0 };
  const seenIds = new Set();
  const pairedDevices = new Set();
  const compiled = [];
  for (const raw of project.seams) {
    try {
      const seam = parseSeam(raw, wall, deviceIds);
      if (seenIds.has(seam.id) || pairedDevices.has(seam.a) || pairedDevices.has(seam.b)) continue;
      seenIds.add(seam.id);
      pairedDevices.add(seam.a);
      pairedDevices.add(seam.b);
      compiled.push(seam);
    } catch {
      // Rendering continues with the original edge blends for this pair.
    }
  }
  return compiled;
}

export function createSeamId(existing) {
  let number = (existing?.length ?? 0) + 1;
  const ids = new Set((existing ?? []).map((seam) => seam.id));
  let id = "seam-" + number;
  while (ids.has(id)) {
    number += 1;
    id = "seam-" + number;
  }
  return id;
}
