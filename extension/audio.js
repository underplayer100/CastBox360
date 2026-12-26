// groups the sound in packets of 480 samples (10 ms)
registerProcessor('castbox-audio', class extends AudioWorkletProcessor {
  constructor() { super(); this.l = new Float32Array(480); this.r = new Float32Array(480); this.n = 0; }
  process([input]) {
    const a = input[0], b = input[1] || a;
    if (!a) return true;
    for (let i = 0; i < a.length; i++) {
      this.l[this.n] = a[i]; this.r[this.n++] = b[i];
      if (this.n === 480) { this.port.postMessage([this.l, this.r]); this.n = 0; }
    }
    return true;
  }
});
