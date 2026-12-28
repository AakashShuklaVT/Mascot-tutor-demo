// THE EARS AND THE BRAIN: both AI models run here, in the background, so the animation stays smooth.
import { pipeline, env, TextStreamer, InterruptableStoppingCriteria } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';

env.allowLocalModels = false;
const EARS = 'onnx-community/whisper-base.en';        // speech to text, about 77 MB
const BRAIN = 'onnx-community/Qwen3.5-0.8B-Text-ONNX'; // tutor AI, about 470 MB
let ears, brain;
const stopper = new InterruptableStoppingCriteria();

function progress(kind) {
  const files = {};
  return (p) => {
    if (p.status !== 'progress' || !p.total) return;
    files[p.file] = p;
    const all = Object.values(files), sum = (k) => all.reduce((s, f) => s + f[k], 0);
    postMessage({ type: 'progress', kind, value: sum('loaded') / sum('total') });
  };
}

const jobs = {
  async loadEars() {
    ears = await pipeline('automatic-speech-recognition', EARS, { device: 'wasm', dtype: 'q8', progress_callback: progress('ears') });
    await ears(new Float32Array(16000)); // warm up, so the first real question is quick
  },
  async loadBrain({ warmUp }) {
    const gpu = await navigator.gpu?.requestAdapter();
    if (!gpu) throw new Error('This browser has no WebGPU, which the AI brain needs. Try Chrome or Edge.');
    const dtype = gpu.features.has('shader-f16') ? 'q4f16' : 'q4';
    brain = await pipeline('text-generation', BRAIN, { device: 'webgpu', dtype, progress_callback: progress('brain') });
    await brain(warmUp, { max_new_tokens: 4, tokenizer_encode_kwargs: { enable_thinking: false } }); // the first run is slow
  },
  async listen({ audio }) {
    const { text } = await ears(audio);
    return text.replace(/\[.*?\]|\(.*?\)/g, '').trim();
  },
  async think({ messages, id }) {
    if (id !== newestQuestion) return ''; // a newer question has replaced this one
    stopper.reset();
    const streamer = new TextStreamer(brain.tokenizer, {
      skip_prompt: true, skip_special_tokens: true,
      callback_function: (text) => postMessage({ type: 'token', id, text }),
    });
    const out = await brain(messages, {
      max_new_tokens: 90, do_sample: true, temperature: 0.6, top_p: 0.9, repetition_penalty: 1.1,
      streamer, stopping_criteria: stopper, tokenizer_encode_kwargs: { enable_thinking: false },
    });
    return out[0].generated_text.at(-1).content;
  },
};

// One job at a time: an old answer must fully stop before the next one starts.
let queue = Promise.resolve(), newestQuestion = 0;
onmessage = ({ data }) => {
  if (data.job === 'stop') { newestQuestion = 0; return stopper.interrupt(); }
  if (data.job === 'think') newestQuestion = data.id;
  queue = queue.then(async () => {
    try { postMessage({ type: 'done', id: data.id, result: await jobs[data.job](data) }); }
    catch (e) { postMessage({ type: 'failed', id: data.id, error: e?.message || String(e) }); }
  });
};
