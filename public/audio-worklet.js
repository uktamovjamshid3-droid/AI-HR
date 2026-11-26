class KonturRecorder extends AudioWorkletProcessor {
  constructor() { super(); this.pending = []; this.total = 0; this.readAt = 0; this.last = 0; }
  process(inputs) {
    const data = inputs[0]?.[0];
    if (!data) return true;
    // Непрерывная позиция ресемплера сохраняется между render quantum.
    const ratio = sampleRate / 16000;
    let energy = 0;
    for (const sample of data) energy += sample * sample;
    for (; this.readAt < data.length; this.readAt += ratio) {
      const i = Math.floor(this.readAt);
      const fraction = this.readAt - i;
      const sample = data[i] + ((data[i + 1] ?? data[i]) - data[i]) * fraction;
      this.pending.push(Math.max(-32768, Math.min(32767, sample < 0 ? sample * 32768 : sample * 32767)));
    }
    this.readAt -= data.length;
    this.total += data.length;
    if (this.pending.length >= 1600) {
      const pcm = new Int16Array(this.pending); this.pending = [];
      this.port.postMessage({ pcm: pcm.buffer, level: Math.sqrt(energy / data.length) }, [pcm.buffer]);
    }
    return true;
  }
}
registerProcessor('kontur-recorder', KonturRecorder);
