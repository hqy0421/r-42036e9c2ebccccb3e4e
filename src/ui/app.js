import { createEditor, makeMask, pointList } from "../edit/session.js";
import { demoImage, openImage } from "../media/images.js";
import { exportDevice, exportSeamPair, saveCalibration } from "../output/download.js";
import { demoProject, EDGE_NAMES, readCalibration } from "../project/project.js";
import { seamGeometry } from "../geometry/seam.js";
import { devicePixels, paint, wallPixels } from "../render/pixels.js";
import { Diagnostic } from "./diagnostic.js";
import { PatternLab } from "./patterns.js";
import { RevisionDesk } from "./revisions.js";
import { CommissionDesk } from "./commission.js";
import { TargetDesk } from "./targets.js";
import { SequenceDesk } from "./sequence.js";

const byId = (id) => document.getElementById(id);
const wall = byId("wall");
const guides = byId("guides");
const context = guides.getContext("2d");
const tones = ["#c5b5ff", "#6de5c1", "#f3ad8c", "#f0db85", "#9bc8ff", "#f8abd2"];
const sampleName = "Orbits · exhibition sample";

const editor = createEditor(demoProject());
let source = demoImage();
let sourceName = sampleName;
let sourceRequest = 0;
let calibrationRequest = 0;
let deviceId = editor.project.devices[0].id;
let maskId = null;
let pointIndex = 0;
let pointer = null;
let renderFrame = 0;
let seamId = null;
let seamArmed = null;
let seamPointIndex = 0;

const clampNumber = (value, min, max) => Math.min(max, Math.max(min, value));
const clampWallPoint = (point, wall) => ({
  x: clampNumber(point.x, 0, wall.width),
  y: clampNumber(point.y, 0, wall.height),
});

function seamRecords(project = editor.project) {
  return Array.isArray(project.seams) ? project.seams : [];
}

function selectedSeam(project = editor.project) {
  return seamRecords(project).find((seam) => seam.id === seamId) ?? null;
}

function deviceTone(deviceIdValue) {
  const index = editor.project.devices.findIndex((device) => device.id === deviceIdValue);
  return tones[(index < 0 ? 0 : index) % tones.length];
}

function selected(project = editor.project) {
  return project.devices.find((device) => device.id === deviceId);
}

function notify(message = "", error = false) {
  const element = byId("message");
  element.textContent = message;
  element.dataset.error = error;
}

function drawShape(points, color, fill, handles, active) {
  context.beginPath();
  points.forEach(({ x, y }, index) => index ? context.lineTo(x, y) : context.moveTo(x, y));
  context.closePath();
  if (fill) {
    context.fillStyle = fill;
    context.fill();
  }
  context.strokeStyle = color;
  context.lineWidth = handles ? 1.7 : 1.05;
  context.stroke();
  if (!handles) return;
  points.forEach(({ x, y }, index) => {
    context.beginPath();
    context.arc(x, y, index === active ? 5.4 : 3.6, 0, 2 * Math.PI);
    context.fillStyle = color;
    context.fill();
    context.strokeStyle = "#111118";
    context.lineWidth = 1.4;
    context.stroke();
  });
}

function paintGuides() {
  const { width, height } = editor.project.wall;
  if (guides.width !== width) guides.width = width;
  if (guides.height !== height) guides.height = height;
  context.clearRect(0, 0, width, height);
  if (!byId("show-guides").checked) return;
  editor.project.devices.forEach((device, index) => {
    const active = deviceId === device.id;
    const tone = tones[index];
    if (!active && byId("view").value === "solo") return;
    context.setLineDash(device.enabled ? [] : [4, 3]);
    drawShape(device.quad, tone, null, active && !maskId, pointIndex);
    for (const mask of device.masks) {
      drawShape(mask.points, "#ffaeae", "#ba667b51", active && maskId === mask.id, pointIndex);
    }
    context.setLineDash([]);
  });
  paintSeams();
}

const SEAM_COLOR = "#ffcf5c";

function drawSeamLabel(text, x, y, color) {
  context.font = "600 11px system-ui, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.lineWidth = 3;
  context.strokeStyle = "rgba(10,10,16,0.88)";
  context.strokeText(text, x, y);
  context.fillStyle = color;
  context.fillText(text, x, y);
}

function paintSeams() {
  const { width, height } = editor.project.wall;
  for (const seam of seamRecords()) {
    const geometry = seamGeometry(seam);
    if (!geometry) continue;
    const active = seam.id === seamId;
    const armed = seamArmed === seam.id;
    const extension = Math.hypot(width, height) + 24;
    const bandStart = { x: seam.from.x - geometry.ux * extension, y: seam.from.y - geometry.uy * extension };
    const bandEnd = { x: seam.to.x + geometry.ux * extension, y: seam.to.y + geometry.uy * extension };

    // Transition band (a thick stroke along the infinite directed line).
    // Only a positive width paints the band; width 0 is the hard cut.
    if (seam.width > 0) {
      context.lineCap = "butt";
      context.beginPath();
      context.moveTo(bandStart.x, bandStart.y);
      context.lineTo(bandEnd.x, bandEnd.y);
      context.lineWidth = seam.width;
      context.strokeStyle = active || armed ? "rgba(255,207,92,0.19)" : "rgba(255,207,92,0.09)";
      context.stroke();
    }

    // Band boundaries make the configured width legible.
    if (seam.width > 0) {
      context.setLineDash([5, 5]);
      context.lineWidth = 1;
      context.strokeStyle = active || armed ? "rgba(255,207,92,0.55)" : "rgba(255,207,92,0.26)";
      for (const side of [-1, 1]) {
        const offsetX = geometry.nx * seam.width / 2 * side;
        const offsetY = geometry.ny * seam.width / 2 * side;
        context.beginPath();
        context.moveTo(bandStart.x + offsetX, bandStart.y + offsetY);
        context.lineTo(bandEnd.x + offsetX, bandEnd.y + offsetY);
        context.stroke();
      }
      context.setLineDash([]);
    }

    // Directed centre line.
    context.beginPath();
    context.moveTo(seam.from.x, seam.from.y);
    context.lineTo(seam.to.x, seam.to.y);
    context.setLineDash(active || armed ? [] : [7, 5]);
    context.lineWidth = active || armed ? 2.1 : 1.5;
    context.strokeStyle = SEAM_COLOR;
    context.stroke();
    context.setLineDash([]);

    // Arrow head at the `to` endpoint marks the direction.
    const arrowSize = active || armed ? 12 : 10;
    const tip = seam.to;
    const arrowBase = { x: tip.x - geometry.ux * arrowSize, y: tip.y - geometry.uy * arrowSize };
    context.beginPath();
    context.moveTo(tip.x, tip.y);
    context.lineTo(arrowBase.x + geometry.nx * arrowSize * 0.62, arrowBase.y + geometry.ny * arrowSize * 0.62);
    context.lineTo(arrowBase.x - geometry.nx * arrowSize * 0.62, arrowBase.y - geometry.ny * arrowSize * 0.62);
    context.closePath();
    context.fillStyle = SEAM_COLOR;
    context.fill();

    // Device names on their owning sides (a = +normal side, b = -normal side).
    const midpoint = { x: (seam.from.x + seam.to.x) / 2, y: (seam.from.y + seam.to.y) / 2 };
    const labelOffset = seam.width / 2 + 16;
    const sideA = { x: midpoint.x + geometry.nx * labelOffset, y: midpoint.y + geometry.ny * labelOffset };
    const sideB = { x: midpoint.x - geometry.nx * labelOffset, y: midpoint.y - geometry.ny * labelOffset };
    const nameOf = (id) => editor.project.devices.find((device) => device.id === id)?.name ?? id;
    if (sideA.x > 30 && sideA.x < width - 30 && sideA.y > 12 && sideA.y < height - 12) {
      drawSeamLabel(nameOf(seam.a), sideA.x, sideA.y, deviceTone(seam.a));
    }
    if (sideB.x > 30 && sideB.x < width - 30 && sideB.y > 12 && sideB.y < height - 12) {
      drawSeamLabel(nameOf(seam.b), sideB.x, sideB.y, deviceTone(seam.b));
    }

    if (!active) continue;
    for (const [point, radius] of [[seam.from, 4.6], [seam.to, 5.4]]) {
      context.beginPath();
      context.arc(point.x, point.y, radius, 0, 2 * Math.PI);
      context.fillStyle = SEAM_COLOR;
      context.fill();
      context.strokeStyle = "#111118";
      context.lineWidth = 1.4;
      context.stroke();
    }
    // Midpoint handle translates the whole line.
    context.beginPath();
    context.arc(midpoint.x, midpoint.y, 4, 0, 2 * Math.PI);
    context.fillStyle = "#1d1d26";
    context.fill();
    context.strokeStyle = SEAM_COLOR;
    context.lineWidth = 1.6;
    context.stroke();
  }
}

function schedulePaint() {
  if (renderFrame) return;
  renderFrame = requestAnimationFrame(() => {
    renderFrame = 0;
    const project = editor.project;
    const device = selected();
    paint(wall, wallPixels(project, source, byId("view").value === "solo" ? deviceId : null));
    paint(byId("device"), devicePixels(project, source, device));
    paintGuides();
  });
}

function options(element, entries, value) {
  element.replaceChildren(...entries.map(([key, name]) => new Option(name, key)));
  element.value = value;
}

function refresh() {
  const project = editor.project;
  if (!selected()) deviceId = project.devices[0].id;
  const device = selected();
  if (!device.masks.some((mask) => mask.id === maskId)) maskId = null;
  const geometry = pointList(project, deviceId, maskId);
  if (pointIndex >= geometry.length) pointIndex = 0;
  byId("projectors").replaceChildren(...project.devices.map((item, index) => {
    const button = document.createElement("button");
    const dot = document.createElement("span");
    dot.className = "dot";
    dot.style.background = tones[index];
    button.setAttribute("aria-pressed", item.id === deviceId);
    button.append(dot, item.name + (item.enabled ? "" : " (disabled)"));
    button.addEventListener("click", () => {
      abortDrag();
      deviceId = item.id;
      maskId = null;
      pointIndex = 0;
      refresh();
      byId("projectors").children[index].focus();
    });
    return button;
  }));
  byId("wall-size").textContent = project.wall.width + " × " + project.wall.height + " px";
  byId("device-size").textContent = device.width + " × " + device.height + " px";
  byId("source-name").textContent = sourceName;
  byId("source-size").textContent = source.width + " × " + source.height + " px";
  byId("device-name").value = device.name;
  byId("device-width").value = device.width;
  byId("device-height").value = device.height;
  byId("device-enabled").checked = device.enabled;
  for (const edge of EDGE_NAMES) byId(edge).value = +((device.fade[edge] * 100).toFixed(8));
  options(byId("shape"), [["", "Projector corners"], ...device.masks.map((mask) => [mask.id, mask.id])], maskId ?? "");
  options(byId("point"), geometry.map((_, index) => [String(index), maskId ? "Vertex " + (index + 1) :
    ["Top left", "Top right", "Bottom right", "Bottom left"][index]]), String(pointIndex));
  byId("point-x").max = project.wall.width;
  byId("point-y").max = project.wall.height;
  byId("point-x").value = +geometry[pointIndex].x.toFixed(3);
  byId("point-y").value = +geometry[pointIndex].y.toFixed(3);
  byId("undo").disabled = !editor.canUndo;
  byId("redo").disabled = !editor.canRedo;
  byId("add-device").disabled = project.devices.length >= 6;
  byId("remove-device").disabled = project.devices.length <= 1;
  byId("add-mask").disabled = device.masks.length >= 16;
  byId("remove-mask").disabled = !maskId;
  refreshSeamPanel();
  schedulePaint();
}

function change(update) {
  abortDrag();
  try {
    editor.change(update);
    notify();
    refresh();
    return true;
  } catch (error) {
    notify(error.message, true);
    refresh();
    return false;
  }
}

function refreshSeamPanel() {
  const project = editor.project;
  if (seamId && !seamRecords(project).some((seam) => seam.id === seamId)) {
    seamId = null;
    seamArmed = null;
    seamPointIndex = 0;
  }
  const records = seamRecords(project);
  const nameOf = (id) => project.devices.find((device) => device.id === id)?.name ?? id;
  byId("seams").replaceChildren(...records.map((seam, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "seam-row";
    button.setAttribute("aria-pressed", seam.id === seamId);
    const title = document.createElement("strong");
    title.textContent = seam.name?.trim() || "Seam " + (index + 1);
    const meta = document.createElement("span");
    meta.textContent = nameOf(seam.a) + " ↔ " + nameOf(seam.b)
      + " · " + (Number.isFinite(seam.width) ? seam.width : 0) + " px band";
    button.append(title, meta);
    button.addEventListener("click", () => {
      abortDrag();
      seamId = seam.id;
      seamArmed = null;
      seamPointIndex = 0;
      refresh();
    });
    return button;
  }));

  const paired = new Set(records.flatMap((seam) => [seam.a, seam.b]));
  const freeDevices = project.devices.filter((device) => !paired.has(device.id));
  const addButton = byId("add-seam");
  addButton.disabled = project.devices.length < 2 || freeDevices.length < 2 || records.length >= 8;
  addButton.title = addButton.disabled
    ? "A seam needs two projectors that are not already paired."
    : "Add a directed slanted seam between two projectors.";

  const seam = selectedSeam();
  byId("seam-editor").hidden = !seam;
  if (!seam) return;

  const deviceEntries = project.devices.map((device) =>
    [device.id, device.name + (device.enabled ? "" : " (disabled)")]);
  options(byId("seam-a"), deviceEntries, seam.a);
  options(byId("seam-b"), deviceEntries, seam.b);
  const widthInput = byId("seam-width");
  widthInput.max = String(Math.max(project.wall.width, project.wall.height));
  if (document.activeElement !== widthInput) widthInput.value = String(seam.width);
  options(byId("seam-point"), [["0", "Start · arrow tail"], ["1", "End · arrow head"]],
    String(seamPointIndex));
  const endpoint = seamPointIndex === 0 ? seam.from : seam.to;
  const xInput = byId("seam-x");
  const yInput = byId("seam-y");
  if (document.activeElement !== xInput) xInput.value = String(+endpoint.x.toFixed(3));
  if (document.activeElement !== yInput) yInput.value = String(+endpoint.y.toFixed(3));
  const drawButton = byId("seam-draw");
  drawButton.textContent = seamArmed === seam.id ? "Drag on the wall now…" : "Draw line on wall";
  drawButton.setAttribute("aria-pressed", String(seamArmed === seam.id));
}

function addSeam() {
  const project = editor.project;
  const paired = new Set(seamRecords(project).flatMap((seam) => [seam.a, seam.b]));
  const pair = project.devices.filter((device) => !paired.has(device.id));
  if (pair.length < 2) {
    notify("A seam needs two projectors that are not already paired.", true);
    return;
  }
  const [a, b] = pair;
  const centerOf = (device) => device.quad.reduce((sum, point) => ({
    x: sum.x + point.x / 4, y: sum.y + point.y / 4,
  }), { x: 0, y: 0 });
  const centerA = centerOf(a);
  const centerB = centerOf(b);
  const midpoint = { x: (centerA.x + centerB.x) / 2, y: (centerA.y + centerB.y) / 2 };
  const span = Math.min(project.wall.width, project.wall.height);
  const id = "seam-" + crypto.randomUUID().slice(0, 12);
  const seam = {
    id,
    name: "Seam " + (seamRecords(project).length + 1),
    a: a.id,
    b: b.id,
    width: Math.round(clampNumber(span * 0.06, 8, 60) * 10) / 10,
    from: clampWallPoint({ x: midpoint.x - span * 0.1, y: midpoint.y - span * 0.3 }, project.wall),
    to: clampWallPoint({ x: midpoint.x + span * 0.1, y: midpoint.y + span * 0.3 }, project.wall),
  };
  if (!change((candidate) => {
    if (!Array.isArray(candidate.seams)) candidate.seams = [];
    candidate.seams.push(seam);
  })) return;
  seamId = id;
  seamArmed = id;
  seamPointIndex = 0;
  refresh();
  notify("Seam added. Drag on the wall along the slanted beam to set its direction.");
}

function pointerPoint(event) {
  const bounds = guides.getBoundingClientRect();
  return {
    x: (event.clientX - bounds.left) * guides.width / bounds.width,
    y: (event.clientY - bounds.top) * guides.height / bounds.height,
  };
}

function abortDrag(repaint = true) {
  if (!pointer) return;
  const { id } = pointer;
  pointer = null;
  editor.cancel();
  if (guides.hasPointerCapture(id)) guides.releasePointerCapture(id);
  if (repaint) refresh();
}

function cssDistance(a, b, rect) {
  return Math.hypot((a.x - b.x) * rect.width / guides.width,
    (a.y - b.y) * rect.height / guides.height);
}

function pointSegmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? clampNumber(((px - ax) * dx + (py - ay) * dy) / lengthSquared, 0, 1) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// Hit test for the selected seam's endpoint handles and its body (whole-line
// drag). Distances are measured in CSS pixels so the touch threshold stays
// constant while the canvas is scaled.
function seamPointerHit(seam, point, rect) {
  const scaleX = rect.width / guides.width;
  const scaleY = rect.height / guides.height;
  const fromDistance = Math.hypot((point.x - seam.from.x) * scaleX, (point.y - seam.from.y) * scaleY);
  const toDistance = Math.hypot((point.x - seam.to.x) * scaleX, (point.y - seam.to.y) * scaleY);
  if (Math.min(fromDistance, toDistance) <= 14) {
    return { kind: fromDistance <= toDistance ? "from" : "to" };
  }
  const bodyDistance = pointSegmentDistance(
    point.x * scaleX, point.y * scaleY,
    seam.from.x * scaleX, seam.from.y * scaleY,
    seam.to.x * scaleX, seam.to.y * scaleY);
  if (bodyDistance <= 9) return { kind: "body" };
  return null;
}

guides.addEventListener("pointerdown", (event) => {
  if (pointer || event.button !== 0 || !byId("show-guides").checked) return;
  const start = pointerPoint(event);
  const rect = guides.getBoundingClientRect();

  // Armed "Draw line on wall" gesture replaces the seam endpoints.
  if (seamArmed && seamArmed === seamId && selectedSeam()) {
    editor.begin();
    pointer = { kind: "seam-draw", id: event.pointerId, start, moved: false, seamId };
    guides.setPointerCapture(event.pointerId);
    notify("Drawing the seam along the beam… release to place it.");
    return;
  }

  // Seam handles take priority over projector corners while a seam is selected.
  const seam = selectedSeam();
  if (seam) {
    const hit = seamPointerHit(seam, start, rect);
    if (hit) {
      editor.begin();
      pointer = {
        kind: "seam-" + hit.kind,
        id: event.pointerId,
        start,
        moved: false,
        seamId: seam.id,
        handle: hit.kind === "body" ? "body" : hit.kind,
        origin: { from: { ...seam.from }, to: { ...seam.to } },
      };
      guides.setPointerCapture(event.pointerId);
      notify();
      refresh();
      return;
    }
  }

  const points = pointList(editor.project, deviceId, maskId);
  const distances = points.map((point) => cssDistance(start, point, rect));
  const nearest = Math.min(...distances);
  if (nearest > 14) return;
  pointIndex = distances.indexOf(nearest);
  editor.begin();
  pointer = { kind: "point", id: event.pointerId, start, origin: points[pointIndex], moved: false };
  guides.setPointerCapture(event.pointerId);
  notify();
  refresh();
});

function proposePointer(event) {
  const p = pointerPoint(event);
  const { start } = pointer;
  const dx = p.x - start.x;
  const dy = p.y - start.y;
  if (!pointer.moved && dx === 0 && dy === 0) return;
  pointer.moved = true;
  let error;
  if (pointer.kind === "seam-draw") {
    error = editor.propose((project) => {
      const seam = seamRecords(project).find((item) => item.id === pointer.seamId);
      if (!seam) throw new Error("The seam no longer exists.");
      seam.from = clampWallPoint(start, project.wall);
      seam.to = clampWallPoint(p, project.wall);
    });
  } else if (pointer.kind === "seam-from" || pointer.kind === "seam-to") {
    error = editor.propose((project) => {
      const seam = seamRecords(project).find((item) => item.id === pointer.seamId);
      seam[pointer.handle] = { x: pointer.origin[pointer.handle].x + dx, y: pointer.origin[pointer.handle].y + dy };
    });
  } else if (pointer.kind === "seam-body") {
    error = editor.propose((project) => {
      const seam = seamRecords(project).find((item) => item.id === pointer.seamId);
      seam.from = { x: pointer.origin.from.x + dx, y: pointer.origin.from.y + dy };
      seam.to = { x: pointer.origin.to.x + dx, y: pointer.origin.to.y + dy };
    });
  } else {
    error = editor.propose((project) => {
      pointList(project, deviceId, maskId)[pointIndex] = { x: pointer.origin.x + dx, y: pointer.origin.y + dy };
    });
  }
  notify(error?.message, Boolean(error));
  schedulePaint();
}

guides.addEventListener("pointermove", (event) => {
  if (pointer?.id === event.pointerId) proposePointer(event);
});
guides.addEventListener("pointerup", (event) => {
  if (pointer?.id !== event.pointerId) return;
  proposePointer(event);
  const kind = pointer.kind;
  pointer = null;
  if (kind === "seam-draw") seamArmed = null;
  try {
    editor.commit();
  } catch (error) {
    notify(error.message, true);
  }
  refresh();
});
for (const name of ["pointercancel", "lostpointercapture"]) {
  guides.addEventListener(name, (event) => {
    if (pointer?.id === event.pointerId) abortDrag();
  });
}
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && pointer) {
    abortDrag();
    notify("Move canceled.");
  }
});

for (const [id, key] of [["device-name", "name"], ["device-width", "width"], ["device-height", "height"],
  ["device-enabled", "enabled"]]) {
  byId(id).addEventListener("change", (event) => {
    const { value, valueAsNumber, checked } = event.target;
    change((project) => {
      selected(project)[key] = key === "name" ? value.trim() : key === "enabled" ? checked : valueAsNumber;
    });
  });
}
for (const edge of EDGE_NAMES) {
  byId(edge).addEventListener("change", (event) => {
    const percent = event.target.valueAsNumber;
    change((project) => { selected(project).fade[edge] = percent / 100; });
  });
}
for (const axis of ["x", "y"]) {
  byId("point-" + axis).addEventListener("change", (event) => {
    const value = event.target.valueAsNumber;
    change((project) => { pointList(project, deviceId, maskId)[pointIndex][axis] = value; });
  });
}
byId("shape").addEventListener("change", (event) => {
  const value = event.target.value;
  abortDrag();
  maskId = value || null;
  pointIndex = 0;
  refresh();
});
byId("point").addEventListener("change", (event) => {
  const index = Number(event.target.value);
  abortDrag();
  pointIndex = index;
  refresh();
});
byId("add-mask").addEventListener("click", () => {
  let newId;
  if (change((project) => { newId = makeMask(project, deviceId); })) {
    maskId = newId;
    pointIndex = 0;
    refresh();
  }
});
byId("remove-mask").addEventListener("click", () => {
  change((project) => {
    const device = selected(project);
    device.masks = device.masks.filter((mask) => mask.id !== maskId);
  });
});
byId("add-device").addEventListener("click", () => {
  const id = "projector-" + crypto.randomUUID().slice(0, 12);
  if (change((project) => {
    const { width, height } = project.wall;
    project.devices.push({
      id, name: "Projector " + (project.devices.length + 1), width: 480, height: 270, enabled: true,
      quad: [[0.22, 0.22], [0.78, 0.22], [0.78, 0.78], [0.22, 0.78]].map(([x, y]) =>
        ({ x: x * width, y: y * height })),
      fade: { left: 0, right: 0, top: 0, bottom: 0 }, masks: [],
    });
  })) {
    deviceId = id;
    maskId = null;
    pointIndex = 0;
    refresh();
  }
});
byId("remove-device").addEventListener("click", () => {
  const removedId = deviceId;
  const ok = change((project) => {
    project.devices = project.devices.filter((device) => device.id !== removedId);
    if (Array.isArray(project.seams)) {
      project.seams = project.seams.filter((seam) => seam.a !== removedId && seam.b !== removedId);
    }
  });
  if (ok && seamId && !selectedSeam()) {
    seamId = null;
    seamArmed = null;
    seamPointIndex = 0;
    refresh();
  }
});

byId("add-seam").addEventListener("click", addSeam);
byId("seam-a").addEventListener("change", (event) => {
  const value = event.target.value;
  change((project) => { selectedSeam(project).a = value; });
});
byId("seam-b").addEventListener("change", (event) => {
  const value = event.target.value;
  change((project) => { selectedSeam(project).b = value; });
});
byId("seam-width").addEventListener("change", (event) => {
  const value = event.target.valueAsNumber;
  change((project) => { selectedSeam(project).width = value; });
});
byId("seam-point").addEventListener("change", (event) => {
  seamPointIndex = Number(event.target.value);
  refreshSeamPanel();
  schedulePaint();
});
for (const axis of ["x", "y"]) {
  byId("seam-" + axis).addEventListener("change", (event) => {
    const value = event.target.valueAsNumber;
    change((project) => {
      const seam = selectedSeam(project);
      const endpoint = seamPointIndex === 0 ? seam.from : seam.to;
      endpoint[axis] = value;
    });
  });
}
byId("seam-draw").addEventListener("click", () => {
  if (!selectedSeam()) return;
  abortDrag();
  seamArmed = seamId;
  refreshSeamPanel();
  notify("Drag on the wall from the seam tail to its head along the slanted beam.");
});
byId("seam-reverse").addEventListener("click", () => {
  change((project) => {
    const seam = selectedSeam(project);
    [seam.from, seam.to] = [seam.to, seam.from];
  });
});
byId("seam-delete").addEventListener("click", () => {
  const removedId = seamId;
  if (!change((project) => {
    project.seams = seamRecords(project).filter((seam) => seam.id !== removedId);
  })) return;
  seamId = null;
  seamArmed = null;
  seamPointIndex = 0;
  refresh();
  notify("Seam removed; the pair returns to the original edge blends.");
});
byId("export-pair").addEventListener("click", async () => {
  const seam = selectedSeam();
  if (!seam) return;
  abortDrag();
  const button = byId("export-pair");
  button.disabled = true;
  try {
    await exportSeamPair(editor.project, source, seam);
    notify("Both seam-corrected projector PNGs downloaded.");
  } catch (error) {
    notify(error.message, true);
  } finally {
    button.disabled = false;
  }
});

for (const action of ["undo", "redo"]) {
  byId(action).addEventListener("click", () => { editor[action](); notify(); refresh(); });
}
byId("show-guides").addEventListener("change", () => { abortDrag(); paintGuides(); });
byId("view").addEventListener("change", schedulePaint);

byId("demo-image").addEventListener("click", () => {
  sourceRequest++;
  source = demoImage();
  sourceName = sampleName;
  notify();
  refresh();
});
byId("image").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  const request = ++sourceRequest;
  try {
    const result = await openImage(file);
    if (request !== sourceRequest) return;
    source = result;
    sourceName = file.name;
    notify();
    refresh();
  } catch (error) {
    if (request === sourceRequest) notify(error.message, true);
  }
});

byId("open").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  const request = ++calibrationRequest;
  try {
    if (file.size > 512 * 1024) throw new Error("Calibration file exceeds 512 KiB.");
    const next = readCalibration(await file.text());
    if (request !== calibrationRequest) return;
    abortDrag();
    editor.replace(next);
    deviceId = editor.project.devices[0].id;
    maskId = null;
    pointIndex = 0;
    seamId = null;
    seamArmed = null;
    seamPointIndex = 0;
    notify("Calibration opened.");
    refresh();
  } catch (error) {
    if (request === calibrationRequest) notify(error.message, true);
  }
});
byId("save").addEventListener("click", () => {
  abortDrag();
  saveCalibration(editor.project);
  notify("Calibration downloaded.");
});
byId("export").addEventListener("click", async () => {
  abortDrag();
  const device = selected();
  const button = byId("export");
  button.disabled = true;
  try {
    await exportDevice(editor.project, source, device);
    notify(device.name + " PNG downloaded.");
  } catch (error) {
    notify(error.message, true);
  } finally {
    button.disabled = false;
  }
});

const toolbox = byId("production-tool");
byId("coverage-check").addEventListener("click", () => {
  abortDrag();
  new Diagnostic(toolbox, editor.project, source);
  toolbox.showModal();
});
byId("compare-calibration").addEventListener("click", () => {
  abortDrag();
  new RevisionDesk(toolbox, editor.project, source);
  toolbox.showModal();
});
byId("test-pattern").addEventListener("click", () => {
  abortDrag();
  new PatternLab(toolbox, editor.project, (data, name) => {
    sourceRequest++;
    source = data;
    sourceName = name;
    refresh();
    notify("Using generated test pattern.");
  });
  toolbox.showModal();
});
byId("installation-check").addEventListener("click", () => {
  abortDrag();
  new CommissionDesk(toolbox, editor.project);
  toolbox.showModal();
});
byId("wall-targets").addEventListener("click", () => {
  abortDrag();
  new TargetDesk(toolbox, editor.project);
  toolbox.showModal();
});
byId("rehearsal").addEventListener("click", () => {
  abortDrag();
  new SequenceDesk(toolbox, editor.project, source);
  toolbox.showModal();
});

refresh();
