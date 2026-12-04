import type { TimelineProject } from '../types/timeline';
import { loadAudioBuffer } from './waveformCache';

interface ScheduledNode {
  source: AudioBufferSourceNode;
  gainNode: GainNode;
}

function buildQSinCurve(fadeIn: boolean, steps = 32): Float32Array {
  const curve = new Float32Array(steps);
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    // Quarter-sine equal-power curve
    curve[i] = fadeIn ? Math.sin(t * (Math.PI / 2)) : Math.cos(t * (Math.PI / 2));
  }
  return curve;
}

function mergeIntervals(intervals: Array<[number, number]>): Array<[number, number]> {
  if (!intervals.length) return [];
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const [s, e] = sorted[i];
    const prev = merged[merged.length - 1];
    if (s <= prev[1] + 0.1) {
      prev[1] = Math.max(prev[1], e);
    } else {
      merged.push([s, e]);
    }
  }
  return merged;
}

class StudioAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private activeNodes: ScheduledNode[] = [];
  private rafId: number | null = null;
  private playStartCtxTime = 0;
  private playStartTimelineMs = 0;
  private timelineEndMs = 0;
  private onTickCallback: ((ms: number) => void) | null = null;
  private onEndedCallback: (() => void) | null = null;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ sampleRate: 44100 });
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.95;
      this.masterGain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  public stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    for (const node of this.activeNodes) {
      try {
        node.source.stop();
        node.source.disconnect();
        node.gainNode.disconnect();
      } catch {
        // ignore already stopped
      }
    }
    this.activeNodes = [];
  }

  public async play(
    project: TimelineProject,
    fromMs: number,
    onTick: (ms: number) => void,
    onEnded: () => void
  ): Promise<void> {
    this.stop();
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    this.onTickCallback = onTick;
    this.onEndedCallback = onEnded;

    const trackMap = new Map(project.tracks.map((t) => [t.lane, t]));
    const anySolo = project.tracks.some((t) => t.solo);

    const activeClips = project.clips.filter((clip) => {
      if (clip.trim_end_ms <= clip.trim_start_ms) return false;
      const track = trackMap.get(clip.lane);
      if (track) {
        if (anySolo && !track.solo) return false;
        if (!anySolo && track.muted) return false;
      }
      return true;
    });

    if (activeClips.length === 0) {
      onEnded();
      return;
    }

    // Preload all needed AudioBuffers before scheduling so timing is locked
    const uniqueAssetIds = Array.from(new Set(activeClips.map((c) => c.asset_id)));
    const buffers = new Map<string, AudioBuffer>();
    await Promise.all(
      uniqueAssetIds.map(async (id) => {
        const buf = await loadAudioBuffer(id);
        buffers.set(id, buf);
      })
    );

    const now = ctx.currentTime + 0.05;
    this.playStartCtxTime = now;
    this.playStartTimelineMs = fromMs;
    const fromSec = fromMs / 1000;

    // Create music bus & dialogue bus for auto-ducking
    const musicBus = ctx.createGain();
    musicBus.gain.setValueAtTime(1.0, now);
    musicBus.connect(this.masterGain!);

    const dialogueBus = ctx.createGain();
    dialogueBus.gain.setValueAtTime(1.0, now);
    dialogueBus.connect(this.masterGain!);

    const dialogueIntervals: Array<[number, number]> = [];
    let maxEndMs = 0;

    for (const clip of activeClips) {
      const buf = buffers.get(clip.asset_id);
      if (!buf) continue;

      const clipDurMs = clip.trim_end_ms - clip.trim_start_ms;
      const clipEndMs = clip.start_time_ms + clipDurMs;
      maxEndMs = Math.max(maxEndMs, clipEndMs);

      const track = trackMap.get(clip.lane);
      const isDialogue = track?.role === 'dialogue';
      if (isDialogue) {
        dialogueIntervals.push([clip.start_time_ms / 1000, clipEndMs / 1000]);
      }

      if (clipEndMs <= fromMs) continue;

      const clipStartSec = clip.start_time_ms / 1000;
      const clipDurSec = clipDurMs / 1000;
      const trimStartSec = clip.trim_start_ms / 1000;

      const skipSec = Math.max(0, fromSec - clipStartSec);
      const whenToStart = now + Math.max(0, clipStartSec - fromSec);
      const offsetInBuf = trimStartSec + skipSec;
      const playDuration = Math.max(0.01, clipDurSec - skipSec);

      const source = ctx.createBufferSource();
      source.buffer = buf;

      const clipGain = ctx.createGain();
      const baseGain = Math.max(0, clip.gain * (track?.gain ?? 1.0));
      clipGain.gain.setValueAtTime(baseGain, whenToStart);

      // Schedule fade-in
      if (clip.fade_in_ms > 0) {
        const fadeInSec = Math.min(clipDurSec, clip.fade_in_ms / 1000);
        if (skipSec < fadeInSec) {
          const remainingFadeIn = fadeInSec - skipSec;
          const startRatio = skipSec / fadeInSec;
          if (clip.fade_curve === 'qsin') {
            const curve = buildQSinCurve(true).map((v) => v * baseGain);
            const startIdx = Math.floor(startRatio * (curve.length - 1));
            clipGain.gain.setValueCurveAtTime(
              curve.slice(startIdx),
              whenToStart,
              remainingFadeIn
            );
          } else {
            clipGain.gain.setValueAtTime(baseGain * startRatio, whenToStart);
            clipGain.gain.linearRampToValueAtTime(baseGain, whenToStart + remainingFadeIn);
          }
        }
      }

      // Schedule fade-out
      if (clip.fade_out_ms > 0) {
        const fadeOutSec = Math.min(clipDurSec, clip.fade_out_ms / 1000);
        const fadeOutRelStart = clipDurSec - fadeOutSec;
        if (clipDurSec > skipSec) {
          if (skipSec >= fadeOutRelStart) {
            const remainingFadeOut = clipDurSec - skipSec;
            const startRatio = 1 - (skipSec - fadeOutRelStart) / fadeOutSec;
            if (clip.fade_curve === 'qsin') {
              const curve = buildQSinCurve(false).map((v) => v * baseGain);
              const startIdx = Math.floor((1 - startRatio) * (curve.length - 1));
              clipGain.gain.setValueCurveAtTime(
                curve.slice(startIdx),
                whenToStart,
                remainingFadeOut
              );
            } else {
              clipGain.gain.setValueAtTime(baseGain * startRatio, whenToStart);
              clipGain.gain.linearRampToValueAtTime(0.0001, whenToStart + remainingFadeOut);
            }
          } else {
            const fadeOutWhen = now + (clipStartSec + fadeOutRelStart - fromSec);
            if (clip.fade_curve === 'qsin') {
              const curve = buildQSinCurve(false).map((v) => v * baseGain);
              clipGain.gain.setValueCurveAtTime(curve, fadeOutWhen, fadeOutSec);
            } else {
              clipGain.gain.setValueAtTime(baseGain, fadeOutWhen);
              clipGain.gain.linearRampToValueAtTime(0.0001, fadeOutWhen + fadeOutSec);
            }
          }
        }
      }

      source.connect(clipGain);
      clipGain.connect(isDialogue ? dialogueBus : musicBus);

      source.start(whenToStart, offsetInBuf, playDuration);
      this.activeNodes.push({ source, gainNode: clipGain });
    }

    // Schedule auto-ducking on musicBus (-10 dB = ~0.3162 with 400ms ramp)
    if (project.auto_duck_dialogues && dialogueIntervals.length > 0) {
      const merged = mergeIntervals(dialogueIntervals);
      const duckGain = 0.3162;
      for (const [s, e] of merged) {
        const inStart = Math.max(0, s - 0.2);
        const inEnd = s + 0.2;
        const outStart = e;
        const outEnd = e + 0.4;

        if (outEnd <= fromSec) continue;

        if (inStart >= fromSec) {
          musicBus.gain.setValueAtTime(1.0, now + (inStart - fromSec));
          musicBus.gain.linearRampToValueAtTime(duckGain, now + (inEnd - fromSec));
        } else if (fromSec < outStart) {
          musicBus.gain.setValueAtTime(duckGain, now);
        }

        if (outStart >= fromSec) {
          musicBus.gain.setValueAtTime(duckGain, now + (outStart - fromSec));
          musicBus.gain.linearRampToValueAtTime(1.0, now + (outEnd - fromSec));
        } else if (fromSec < outEnd) {
          const frac = (fromSec - outStart) / 0.4;
          musicBus.gain.setValueAtTime(duckGain + (1.0 - duckGain) * frac, now);
          musicBus.gain.linearRampToValueAtTime(1.0, now + (outEnd - fromSec));
        }
      }
    }

    this.timelineEndMs = maxEndMs;
    const tick = () => {
      if (!this.ctx) return;
      const elapsedMs = (this.ctx.currentTime - this.playStartCtxTime) * 1000;
      const currentMs = Math.max(0, this.playStartTimelineMs + elapsedMs);
      if (currentMs >= this.timelineEndMs) {
        this.onTickCallback?.(this.timelineEndMs);
        this.stop();
        this.onEndedCallback?.();
        return;
      }
      this.onTickCallback?.(currentMs);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }
}

export const audioEngine = new StudioAudioEngine();
