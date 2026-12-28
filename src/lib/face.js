// The one place where the voice and the 3D avatar meet. The voice writes the current mouth
// sound here, and the avatar reads it on every frame. It is a plain object, not React state,
// because it changes many times a second and must not re-render the page.
export const face = {
  mouth: null,    // while the natural voice speaks: a function giving the exact mouth shape now
  viseme: 'sil',  // otherwise: one mouth sound, such as 'aa' or 'PP'
  mood: 'idle',   // idle | listening | thinking | talking | happy
  micLevel: 0,    // 0 to 1, how loudly the child is speaking
  waveUntil: 0,   // wave until this time
  busy: false,    // true while the AI brain works, which needs the graphics chip
  weights: {},    // blend shape values, for the "How it works" bars

  setViseme(name) { this.viseme = name; },
  setMood(name) { this.mood = name; },
  wave() { this.waveUntil = performance.now() + 2200; },
};
