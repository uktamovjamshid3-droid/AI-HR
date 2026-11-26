let outputContext: AudioContext | null = null;
export function unlockAudio() {
  outputContext ??= new AudioContext();
  return outputContext.resume();
}
export async function playAudio(
  data: string,
  signal: AbortSignal,
  onLevel: (level: number) => void,
) {
  if (signal.aborted) return;
  await unlockAudio();
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const audio = await outputContext!.decodeAudioData(bytes.buffer);
  if (signal.aborted) return;
  const source = outputContext!.createBufferSource();
  source.buffer = audio;
  const analyser = outputContext!.createAnalyser();
  analyser.fftSize = 128;
  source.connect(analyser);
  analyser.connect(outputContext!.destination);
  const levels = new Uint8Array(analyser.fftSize);
  let frame = 0;
  const sample = () => {
    analyser.getByteTimeDomainData(levels);
    const rms = Math.sqrt(
      levels.reduce((sum, n) => sum + ((n - 128) / 128) ** 2, 0) /
        levels.length,
    );
    onLevel(rms);
    frame = requestAnimationFrame(sample);
  };
  await new Promise<void>((resolve) => {
    const stop = () => {
      try {
        source.stop();
      } catch {
        /* ended */
      }
    };
    signal.addEventListener("abort", stop, { once: true });
    source.onended = () => {
      signal.removeEventListener("abort", stop);
      cancelAnimationFrame(frame);
      source.disconnect();
      analyser.disconnect();
      onLevel(0);
      resolve();
    };
    source.start();
    sample();
  });
}

export class Microphone {
  private stream?: MediaStream;
  private context?: AudioContext;
  private node?: AudioWorkletNode;
  private disposed = false;
  async open(onFrame: (pcm: ArrayBuffer, level: number) => void) {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
    if (this.disposed) {
      this.stop();
      return;
    }
    this.context = new AudioContext();
    await this.context.resume();
    await this.context.audioWorklet.addModule("/audio-worklet.js");
    if (this.disposed) {
      this.stop();
      return;
    }
    const input = this.context.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.context, "kontur-recorder");
    const silent = this.context.createGain();
    silent.gain.value = 0;
    input.connect(this.node);
    this.node.connect(silent);
    silent.connect(this.context.destination);
    this.node.port.onmessage = (event) => {
      if (!this.disposed) onFrame(event.data.pcm, event.data.level);
    };
  }
  stop() {
    this.disposed = true;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.node?.disconnect();
    if (this.context?.state !== "closed") void this.context?.close();
  }
}
export function speakDemo(
  text: string,
  onStart: () => void,
  onEnd: () => void,
): () => void {
  if (!("speechSynthesis" in window)) {
    onEnd();
    return () => {};
  }
  const voice = speechSynthesis
    .getVoices()
    .find((v) => v.localService && v.lang.startsWith("ru"));
  if (!voice) {
    onEnd();
    return () => {};
  }
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "ru-RU";
  utterance.voice = voice;
  utterance.onstart = onStart;
  utterance.onend = onEnd;
  utterance.onerror = onEnd;
  speechSynthesis.speak(utterance);
  return () => speechSynthesis.cancel();
}
