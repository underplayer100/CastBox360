// groups the sound in packets of 960 samples (20 ms)
registerProcessor('castbox-audio', class extends AudioWorkletProcessor {
  constructor() { super(); this.l = new Float32Array(960); this.r = new Float32Array(960); this.n = 0; }
  process([input]) {
    const a = input[0], b = input[1] || a;
    if (!a) return true;
    for (let i = 0; i < a.length; i++) {
      this.l[this.n] = a[i]; this.r[this.n++] = b[i];
      if (this.n === 960) { this.port.postMessage([this.l, this.r]); this.n = 0; }
    }
    return true;
  }
});
