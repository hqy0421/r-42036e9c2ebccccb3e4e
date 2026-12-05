import { writeCalibration } from "../project/project.js";
import { devicePixels, paint } from "../render/pixels.js";

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function saveCalibration(project) {
  download(new Blob([writeCalibration(project)], { type: "application/json" }), "exhibitbeam-calibration.json");
}

export async function exportDevice(project, source, device) {
  const canvas = document.createElement("canvas");
  paint(canvas, devicePixels(project, source, device));
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error("The browser could not encode the device PNG."));
    }, "image/png");
  });
  download(blob, device.id + "-corrected.png");
}

// Export both devices of a seam pair. Each raster is baked by the same seam
// resolver as the combined preview and rehearsal, so the two PNGs meet along
// exactly the drawn slanted seam. Both blobs are encoded before any download
// is triggered to keep the pair in one user gesture.
export async function exportSeamPair(project, source, seam) {
  const members = [seam.a, seam.b].map((id) => {
    const device = project.devices.find((candidate) => candidate.id === id);
    if (!device) throw new Error("The seam references a projector that no longer exists.");
    return device;
  });
  const files = [];
  for (const device of members) {
    const canvas = document.createElement("canvas");
    paint(canvas, devicePixels(project, source, device));
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error("The browser could not encode the device PNG."));
      }, "image/png");
    });
    files.push({ blob, name: device.id + "-seam.png" });
  }
  for (const file of files) download(file.blob, file.name);
}
