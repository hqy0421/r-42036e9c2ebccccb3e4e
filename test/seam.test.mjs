import assert from "node:assert/strict";
import { test } from "node:test";

import {
  compileSeams,
  parseSeam,
  seamAShare,
  seamBandCoordinate,
  seamGeometry,
  seamSignedDistance,
  smoothstep01,
} from "../src/geometry/seam.js";
import { applySeamRouting } from "../src/render/seam.js";
import { createEditor } from "../src/edit/session.js";
import { demoProject, readCalibration, validate, writeCalibration } from "../src/project/project.js";
import { cueImage } from "../src/output/sequence.js";
import { devicePixels, wallPixels } from "../src/render/pixels.js";
import { serve } from "../server.mjs";

const points = (pairs) => pairs.map(([x, y]) => ({ x, y }));
const white = { width: 1, height: 1, data: new Uint8ClampedArray([255, 255, 255, 255]) };
const pixel = (raster, x, y) => Array.from(
  raster.data.subarray((y * raster.width + x) * 4, (y * raster.width + x + 1) * 4));
const near = (actual, expected, tolerance = 1) => assert.ok(Math.abs(actual - expected) <= tolerance,
  actual + " differs from " + expected);

// Wall 8 x 4. Pair A covers x 1..6, B covers x 2..7; their overlap is the
// seam band neighbourhood. The directed seam runs down the line x = 4.
function seamFixture({ fadeBLeft = 0, maskA = null, quadA = [[1, 0], [6, 0], [6, 4], [1, 4]],
  quadB = [[2, 0], [7, 0], [7, 4], [2, 4]], seamWidth = 2 } = {}) {
  const project = {
    version: 1,
    wall: { width: 8, height: 4 },
    devices: [
      {
        id: "a", name: "Side A projector", width: 1, height: 1, enabled: true,
        quad: points(quadA), fade: { left: 0, right: 0, top: 0, bottom: 0 },
        masks: maskA ? [{ id: "stand", points: points(maskA) }] : [],
      },
      {
        id: "b", name: "Side B projector", width: 1, height: 1, enabled: true,
        quad: points(quadB), fade: { left: fadeBLeft, right: 0, top: 0, bottom: 0 }, masks: [],
      },
    ],
    seams: [{ id: "seam-1", name: "Beam seam", a: "a", b: "b", width: seamWidth,
      from: { x: 4, y: 0 }, to: { x: 4, y: 4 } }],
  };
  return validate(project);
}

test("directed seam geometry gives the signed side and a smooth complementary ramp", () => {
  const horizontal = { from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, width: 4 };
  const geometry = seamGeometry(horizontal);
  assert.equal(geometry.ux, 1);
  assert.equal(geometry.uy, 0);
  assert.ok(geometry.nx === 0, "the normal of a horizontal arrow has zero x");
  assert.equal(geometry.ny, 1);
  // q equals y for a left-to-right arrow: +normal points down in wall coords.
  assert.equal(seamSignedDistance(horizontal, 5, 1), 1);
  assert.equal(seamSignedDistance(horizontal, 5, -1), -1);

  assert.equal(seamAShare(horizontal, 5, 0), 0.5);
  assert.equal(seamAShare(horizontal, 5, 2), 1);
  assert.equal(seamAShare(horizontal, 5, -2), 0);
  assert.ok(Math.abs(seamAShare(horizontal, 5, 1) - 0.84375) < 1e-12);
  assert.ok(Math.abs(seamAShare(horizontal, 5, -1) - 0.15625) < 1e-12);
  assert.equal(smoothstep01(0.25), 0.15625);
  assert.deepEqual(seamBandCoordinate(horizontal, 5, 0), { q: 0, t: 0.5, shareA: 0.5 });

  // A down-right diagonal puts (0,1) on the +normal side and (1,0) on the - side.
  const diagonal = { from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, width: 1 };
  assert.ok(seamSignedDistance(diagonal, 0, 1) > 0);
  assert.ok(seamSignedDistance(diagonal, 1, 0) < 0);
  assert.equal(seamGeometry({ from: { x: 1, y: 1 }, to: { x: 1, y: 1 } }), null);
  // Zero width is a hard directed cut.
  const hard = { ...horizontal, width: 0 };
  assert.equal(seamAShare(hard, 5, 0.1), 1);
  assert.equal(seamAShare(hard, 5, -0.1), 0);
});

test("routing writes complementary shares only where both pair devices cover", () => {
  const seam = { id: "s", a: "a", b: "b", width: 4, from: { x: 0, y: 0 }, to: { x: 10, y: 0 } };
  const both = new Map([["a", { cover: true }], ["b", { cover: true }]]);
  const effective = new Map([["a", 1], ["b", 1]]);
  applySeamRouting([seam], 1, 1, both, effective);
  assert.ok(Math.abs(effective.get("a") - 0.84375) < 1e-12);
  assert.ok(Math.abs(effective.get("b") - 0.15625) < 1e-12);

  const oneMissing = new Map([["a", { cover: true }], ["b", { cover: false }]]);
  const fallback = new Map([["a", 0.7], ["b", 0.3]]);
  applySeamRouting([seam], 1, 1, oneMissing, fallback);
  assert.equal(fallback.get("a"), 0.7);
  assert.equal(fallback.get("b"), 0.3);
});

test("device PNGs of a seam pair bake the same smooth seam on their own sides", () => {
  const project = seamFixture();
  const rasterA = devicePixels(project, white, project.devices[0]);
  const rasterB = devicePixels(project, white, project.devices[1]);
  assert.deepEqual([rasterA.width, rasterA.height], [1, 1]);
  // A's single pixel is its quad centre (3.5, 2): q = 0.5, shareA = smooth(.75).
  const expectedA = Math.round(255 * seamAShare(project.seams[0], 3.5, 2));
  near(pixel(rasterA, 0, 0)[0], expectedA, 0);
  assert.equal(pixel(rasterA, 0, 0)[3], 255);
  // B's centre is (4.5, 2): q = -0.5, so B receives the complementary share.
  const expectedB = Math.round(255 * (1 - seamAShare(project.seams[0], 4.5, 2)));
  near(pixel(rasterB, 0, 0)[0], expectedB, 0);
  assert.ok(expectedA > 200 && expectedB > 200, "both centres sit inside their owned band halves");
});

test("combined wall keeps unit total across the seam and stays black outside coverage", () => {
  const project = seamFixture();
  const wall = wallPixels(project, white);
  // Seam centre column (x = 3.5 is a wall pixel centre at col 3): 50/50 split, total 1.
  assert.deepEqual(pixel(wall, 3, 2), [255, 255, 255, 255]);
  // Inside the band but off-centre the complementary shares still sum to one.
  assert.deepEqual(pixel(wall, 4, 2), [255, 255, 255, 255]);
  // Wall edges outside both quads remain opaque black.
  assert.deepEqual(pixel(wall, 0, 2), [0, 0, 0, 255]);
  assert.deepEqual(pixel(wall, 7, 2), [0, 0, 0, 255]);
});

test("an occluded partner leaves the other projector on its original edge fade", () => {
  // A's quad centre (3.5, 2) is inside the stand mask; B has a 50% left fade,
  // so at (3.5, 2.5) its original weight is u/0.5 = 0.6.
  const project = seamFixture({ fadeBLeft: 0.5, maskA: [[3, 1], [4, 1], [4, 3], [3, 3]] });
  const wall = wallPixels(project, white);
  assert.deepEqual(pixel(wall, 3, 2), [153, 153, 153, 255]);

  // A's own native raster is black under its mask.
  const rasterA = devicePixels(project, white, project.devices[0]);
  assert.deepEqual(pixel(rasterA, 0, 0), [0, 0, 0, 255]);

  // At B's centre the mask does not reach, both cover, and the seam overrides
  // B's straight left fade with the seam share (0.84375).
  const rasterB = devicePixels(project, white, project.devices[1]);
  near(pixel(rasterB, 0, 0)[0], Math.round(255 * 0.84375), 0);
});

test("a partner outside the quad falls back to the original fade in the PNG", () => {
  // A's right edge is x = 3.4, so B's centre (4.5, 2) is outside A's quad.
  const project = seamFixture({
    fadeBLeft: 0.5,
    quadA: [[1, 0], [3.4, 0], [3.4, 4], [1, 4]],
  });
  const rasterB = devicePixels(project, white, project.devices[1]);
  // B's own centre has u = 0.5 against a 0.5 left fade -> original weight 1.
  assert.deepEqual(pixel(rasterB, 0, 0), [255, 255, 255, 255]);
});

test("a third projector outside the pair renders exactly as before", () => {
  const project = seamFixture();
  project.devices.push({
    id: "c", name: "Third projector", width: 1, height: 1, enabled: true,
    quad: points([[7, 0], [8, 0], [8, 4], [7, 4]]),
    fade: { left: 0, right: 0, top: 0, bottom: 0 }, masks: [],
  });
  validate(project);
  const withSeam = devicePixels(project, white, project.devices[2]);
  const withoutSeam = structuredClone(project);
  delete withoutSeam.seams;
  const noSeam = devicePixels(withoutSeam, white, withoutSeam.devices[2]);
  assert.deepEqual(withSeam.data, noSeam.data);
  assert.deepEqual(pixel(withSeam, 0, 0), [255, 255, 255, 255]);
  // The combined wall still adds the third device's contribution.
  const wall = wallPixels(project, { width: 1, height: 1, data: new Uint8ClampedArray([100, 100, 100, 128]) });
  // Col 7 centre (7.5, 2) is lit only by C (A ends at 6, B at 7): total 1.
  near(pixel(wall, 7, 2)[0], Math.round(100 * 128 / 255), 0);
});

test("rehearsal wall and native cues funnel through the same seam pipeline", () => {
  const project = seamFixture();
  const wallCue = cueImage(project, white, { mode: "wall" });
  assert.deepEqual(wallCue.data, wallPixels(project, white).data);
  const nativeA = cueImage(project, white, { mode: "native", device: "a" });
  assert.deepEqual(nativeA.data, devicePixels(project, white, project.devices[0]).data);
  const soloA = cueImage(project, white, { mode: "solo", device: "a" });
  assert.deepEqual(soloA.data, wallPixels(project, white, "a").data);
});

test("seams validate, round-trip through calibration JSON and support undo", () => {
  const project = seamFixture();
  const text = writeCalibration(project);
  assert.deepEqual(readCalibration(text), project);

  const demo = demoProject();
  demo.seams = [{ id: "beam-seam", name: "Beam junction", a: "west", b: "east", width: 30,
    from: { x: 252, y: 12 }, to: { x: 470, y: 404 } }];
  assert.doesNotThrow(() => validate(demo));
  assert.deepEqual(readCalibration(writeCalibration(demo)), demo);

  const editor = createEditor(demoProject());
  editor.change((candidate) => {
    candidate.seams = [{ id: "s1", name: "Pair seam", a: "west", b: "east", width: 24,
      from: { x: 100, y: 50 }, to: { x: 620, y: 380 } }];
  });
  assert.equal(editor.project.seams.length, 1);
  editor.undo();
  assert.equal(editor.project.seams, undefined);
  editor.redo();
  assert.equal(editor.project.seams[0].width, 24);
});

test("invalid seam documents are rejected with specific messages", () => {
  const base = () => seamFixture();
  const bad = (mutate, pattern) => {
    const project = base();
    mutate(project);
    assert.throws(() => validate(project), pattern);
  };
  bad((p) => { p.seams[0].a = "missing"; }, /two different projectors|missing/);
  bad((p) => { p.seams[0].b = p.seams[0].a; }, /two different projectors/);
  bad((p) => { p.seams[0].from = { x: -1, y: 2 }; }, /inside the wall/);
  bad((p) => { p.seams[0].to = { x: 4, y: 4 }; p.seams[0].from = { x: 4, y: 4 }; }, /direction/);
  bad((p) => { p.seams[0].width = 999; }, /transition width/);
  bad((p) => { p.seams[0].id = "bad id!"; }, /identity/);
  bad((p) => {
    p.seams.push({ id: "seam-2", a: "a", b: "b", width: 1, from: { x: 0, y: 0 }, to: { x: 1, y: 1 } });
  }, /only one slanted seam/);
  bad((p) => {
    p.seams[0].id = "seam-1";
    p.seams.push({ id: "seam-1", a: "b", b: "a", width: 1, from: { x: 0, y: 0 }, to: { x: 1, y: 1 } });
  }, /identity/);
});

test("parseSeam accepts friendly aliases and compileSeams drops conflicting rows", () => {
  const wall = { width: 100, height: 60 };
  const ids = new Set(["west", "east"]);
  const alias = parseSeam({
    id: "alt", label: "Alt seam", deviceA: "west", deviceB: "east",
    start: { x: 10, y: 5 }, end: { x: 90, y: 55 }, bandWidth: 12,
  }, wall, ids);
  assert.deepEqual(alias, {
    id: "alt", name: "Alt seam", a: "west", b: "east", width: 12,
    from: { x: 10, y: 5 }, to: { x: 90, y: 55 },
  });
  const compiled = compileSeams({
    wall,
    devices: [{ id: "west" }, { id: "east" }, { id: "third" }],
    seams: [
      { id: "ok", a: "west", b: "east", width: 10, from: { x: 0, y: 0 }, to: { x: 10, y: 10 } },
      { id: "conflict", a: "west", b: "third", width: 10, from: { x: 0, y: 0 }, to: { x: 10, y: 10 } },
      { id: "bad", a: "east", b: "third", width: 10, from: { x: 999, y: 0 }, to: { x: 10, y: 10 } },
    ],
  });
  assert.equal(compiled.length, 1);
  assert.equal(compiled[0].id, "ok");
});

test("the server serves the seam modules and the new inspector controls", async () => {
  const server = await serve(0);
  const port = server.address().port;
  try {
    const page = await (await fetch("http://127.0.0.1:" + port + "/")).text();
    assert.match(page, /id="add-seam"/);
    assert.match(page, /id="seam-width"/);
    assert.match(page, /id="export-pair"/);
    for (const path of ["/src/geometry/seam.js", "/src/render/seam.js", "/src/ui/app.js"]) {
      const response = await fetch("http://127.0.0.1:" + port + path);
      assert.equal(response.status, 200, path);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
