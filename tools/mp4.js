// Reads the pictures in a phone's .mp4 file, with each one's exact time in milliseconds.
export async function readVideo(url) {
  const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer()), b = new DataView(bytes.buffer);
  const tracks = []; let t, movieScale = 1000;
  const u32 = (p) => b.getUint32(p), text = (p) => String.fromCharCode(...bytes.subarray(p, p + 4));
  const list = (p, skip = 8, step = 4) => Array.from({ length: u32(p + skip - 4) }, (_, i) => u32(p + skip + i * step));
  const walk = (at, end) => {
    while (at + 8 <= end) {
      let size = u32(at), head = 8; const type = text(at + 4);
      if (size === 1) { size = Number(b.getBigUint64(at + 8)); head = 16; } else if (size === 0) size = end - at;
      const p = at + head;
      if (type === 'trak') tracks.push(t = { edits: [] });
      if (['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts'].includes(type)) walk(p, at + size);
      else if (type === 'mvhd') movieScale = u32(p + (bytes[p] ? 20 : 12));
      else if (type === 'tkhd') { const m = p + (bytes[p] ? 52 : 40); t.turn = Math.round(Math.atan2(b.getInt32(m + 4), b.getInt32(m)) * 180 / Math.PI); }
      else if (type === 'elst') { const long = bytes[p]; for (let i = 0, q = p + 8; i < u32(p + 4); i++, q += long ? 20 : 12) t.edits.push(long ? [Number(b.getBigUint64(q)), Number(b.getBigInt64(q + 8))] : [u32(q), b.getInt32(q + 4)]); }
      else if (type === 'mdhd') t.scale = u32(p + (bytes[p] ? 20 : 12));
      else if (type === 'hdlr') t.kind = text(p + 8);
      else if (type === 'stsd') {
        t.w = b.getUint16(p + 40); t.h = b.getUint16(p + 42);
        for (let q = p + 94; text(p + 12) === 'avc1' && q < p + 8 + u32(p + 8); q += u32(q)) if (text(q + 4) === 'avcC') t.avcC = bytes.slice(q + 8, q + u32(q));
      } else if (type === 'stts' || type === 'ctts') { t[type] = []; for (let i = 0; i < u32(p + 4); i++) for (let k = u32(p + 8 + i * 8); k--;) t[type].push(b.getInt32(p + 12 + i * 8)); }
      else if (type === 'stsz') t.sizes = u32(p + 4) ? Array(u32(p + 8)).fill(u32(p + 4)) : list(p, 12);
      else if (type === 'stco') t.chunks = list(p);
      else if (type === 'co64') t.chunks = Array.from({ length: u32(p + 4) }, (_, i) => Number(b.getBigUint64(p + 8 + i * 8)));
      else if (type === 'stsc') t.stsc = Array.from({ length: u32(p + 4) }, (_, i) => [u32(p + 8 + i * 12), u32(p + 12 + i * 12)]);
      else if (type === 'stss') t.keys = new Set(list(p));
      at += size;
    }
  };
  walk(0, bytes.length);
  // An "edit" shifts a track: a wait before it starts, or a bit cut from its beginning.
  const shift = (k) => { let wait = 0; for (const [length, from] of k.edits) { if (from === -1) wait += length / movieScale * 1000; else return wait - from / k.scale * 1000; } return wait; };
  const v = tracks.find((k) => k.kind === 'vide'), a = tracks.find((k) => k.kind === 'soun'), samples = [];
  let n = 0, clock = 0;
  v.chunks.forEach((start, c) => {
    const [, many] = v.stsc.findLast(([first]) => first <= c + 1);
    for (let i = 0; i < many && n < v.sizes.length; i++, n++) {
      samples.push({ data: bytes.subarray(start, start + v.sizes[n]), time: (clock + (v.ctts?.[n] ?? 0)) / v.scale * 1000 + shift(v), key: !v.keys || v.keys.has(n + 1) });
      start += v.sizes[n]; clock += v.stts[n];
    }
  });
  return { width: v.w, height: v.h, turn: v.turn, avcC: v.avcC, samples, audioShift: a ? shift(a) : 0, videoShift: shift(v) };
}

// Calls onPicture(picture, time) for every picture, in order, waiting for each to be dealt with.
export async function eachPicture(video, onPicture) {
  const ready = []; let failed = null;
  const decoder = new VideoDecoder({ output: (f) => ready.push(f), error: (e) => { failed = e; } });
  const hex = [...video.avcC.subarray(1, 4)].map((x) => x.toString(16).padStart(2, '0')).join('');
  decoder.configure({ codec: `avc1.${hex}`, description: video.avcC, codedWidth: video.width, codedHeight: video.height });
  let i = 0, finished = null, count = 0;
  while (count < video.samples.length) {
    if (failed) throw failed;
    while (i < video.samples.length && decoder.decodeQueueSize + ready.length < 6) {
      const s = video.samples[i++];
      decoder.decode(new EncodedVideoChunk({ type: s.key ? 'key' : 'delta', timestamp: Math.round(s.time * 1000), data: s.data }));
    }
    if (i === video.samples.length) finished ??= decoder.flush().then(() => true, (e) => { failed = e; });
    const picture = ready.shift();
    if (picture) { await onPicture(picture, picture.timestamp / 1000); picture.close(); count++; }
    else { if (finished && await finished && !ready.length) break; await new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = ok; c.port2.postMessage(0); }); }
  }
  decoder.close();
  return count;
}
