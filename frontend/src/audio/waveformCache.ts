import { apiClient } from '../api/client';

const audioBufferCache = new Map<string, AudioBuffer>();
const inflightLoads = new Map<string, Promise<AudioBuffer>>();
const peakCache = new Map<string, Float32Array>();

let sharedDecodeCtx: AudioContext | null = null;

function getDecodeContext(): AudioContext {
  if (!sharedDecodeCtx) {
    sharedDecodeCtx = new AudioContext({ sampleRate: 44100 });
  }
  return sharedDecodeCtx;
}

export async function loadAudioBuffer(assetId: string): Promise<AudioBuffer> {
  const cached = audioBufferCache.get(assetId);
  if (cached) return cached;

  const inflight = inflightLoads.get(assetId);
  if (inflight) return inflight;

  const promise = (async () => {
    const arrayBuf = await apiClient.fetchMediaArrayBuffer(assetId);
    const ctx = getDecodeContext();
    const audioBuf = await ctx.decodeAudioData(arrayBuf);
    audioBufferCache.set(assetId, audioBuf);
    inflightLoads.delete(assetId);
    return audioBuf;
  })();

  inflightLoads.set(assetId, promise);
  return promise;
}

/**
 * Returns downsampled peak amplitudes (0..1) for the whole asset at ~100 peaks/sec.
 */
export async function getAssetPeaks(assetId: string, peaksPerSecond = 100): Promise<Float32Array> {
  const key = `${assetId}_${peaksPerSecond}`;
  const cached = peakCache.get(key);
  if (cached) return cached;

  const buf = await loadAudioBuffer(assetId);
  const totalPeaks = Math.max(1, Math.ceil(buf.duration * peaksPerSecond));
  const peaks = new Float32Array(totalPeaks);
  const ch0 = buf.getChannelData(0);
  const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
  const samplesPerPeak = Math.max(1, Math.floor(ch0.length / totalPeaks));

  for (let i = 0; i < totalPeaks; i++) {
    const start = i * samplesPerPeak;
    const end = Math.min(ch0.length, start + samplesPerPeak);
    let maxAmp = 0;
    const step = Math.max(1, Math.floor((end - start) / 64));
    for (let s = start; s < end; s += step) {
      const v0 = Math.abs(ch0[s]);
      const v1 = ch1 ? Math.abs(ch1[s]) : 0;
      const v = v0 > v1 ? v0 : v1;
      if (v > maxAmp) maxAmp = v;
    }
    peaks[i] = maxAmp;
  }

  peakCache.set(key, peaks);
  return peaks;
}
