// Steps through a video one picture at a time and records the face in each one.
import { GnmTracker, openxrWeightsToRecord } from 'gnm-tracker/core';
import { readVideo, eachPicture } from './mp4.js';

const status = document.getElementById('status'), view = document.getElementById('view'), pen = view.getContext('2d', { willReadFrequently: true });
const trackers = {};
const say = (text) => { status.textContent = text; };

const getTracker = (mode) => trackers[mode] ??= GnmTracker.create({
  mode, assetsBaseUrl: '/tracker-models/', // only models are downloaded; the video stays here
  temporalSmoothness: 0, // smoothing would hide quick lip closures
  onProgress: (p) => say(`${mode}: ${p.message} ${Math.round(p.percent)}%`),
});

async function measure(file, mode, height = 960) {
  const tracker = await getTracker(mode), video = await readVideo(`/recordings/${file}`), frames = [];
  tracker.reset();
  const sideways = Math.abs(video.turn) === 90, scale = height / (sideways ? video.width : video.height);
  view.height = height; view.width = Math.round((sideways ? video.height : video.width) * scale);
  const began = performance.now();
  await eachPicture(video, async (picture, time) => {
    pen.setTransform(1, 0, 0, 1, view.width / 2, view.height / 2);
    pen.rotate(video.turn * Math.PI / 180); pen.scale(scale, scale);
    pen.drawImage(picture, -video.width / 2, -video.height / 2);
    const f = await tracker.predict(view);
    frames.push({
      t: +time.toFixed(1), ok: f.valid, sigma: +f.medianSigma.toFixed(4),
      head: [...f.headRotVec].map((v) => +v.toFixed(4)),
      w: Object.fromEntries(Object.entries(openxrWeightsToRecord(f.openxrWeights)).map(([k, v]) => [k, +v.toFixed(3)])),
      p: [...f.landmarks2d].map((v) => +v.toFixed(2)),
    });
    if (frames.length % 20 === 0) say(`${file} ${mode}: ${frames.length} pictures`);
  });
  const msPerFrame = (performance.now() - began) / frames.length;
  const { audioShift, videoShift } = video;
  const result = { file, mode, width: view.width, height, audioShift, videoShift, backend: tracker.backendLabel, msPerFrame, frames };
  await fetch(`/api/save?name=${file.replace('.mp4', '')}-${mode}.json`, { method: 'POST', body: JSON.stringify(result) });
  say(`Saved ${file} (${mode})`);
  return { clip: file.slice(13, 22), mode, backend: result.backend, frames: frames.length, tracked: frames.filter((f) => f.ok).length, ms: Math.round(msPerFrame), audioShift, videoShift };
}
Object.assign(window, { measure, getTracker, GnmTracker });
