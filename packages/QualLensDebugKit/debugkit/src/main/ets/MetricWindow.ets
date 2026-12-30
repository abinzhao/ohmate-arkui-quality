import { PerformanceSample } from './Performance';
import { sizeText } from './PanelLogic';

export interface MetricPoint {
  timestamp: number;
  value: number;
  drawGap: boolean;
}

export class MetricWindow {
  start: number = 0;
  end: number = 0;
  hasSamples: boolean = false;
  count: number = 0;
  lastValidAt: number = -1;
  current: number = -1;
  average: number = -1;
  peak: number = -1;
  segments: MetricPoint[][] = [];
}

function sampleValue(sample: PerformanceSample, metric: string): number {
  switch (metric) {
    case 'cpu': return sample.cpuPercent;
    case 'pss': return sample.pssBytes;
    case 'heap': return sample.heapBytes;
    case 'native': return sample.nativeHeapAllocatedBytes;
    case 'gfx': return sample.graphicsBytes;
    case 'vss': return sample.vssBytes;
    case 'fps': return sample.fps;
    default: return -1;
  }
}

export function metricText(metric: string, value: number): string {
  if (!Number.isFinite(value) || value < 0) { return '—'; }
  if (metric === 'cpu') { return value.toFixed(1) + '%'; }
  if (metric === 'fps') { return value.toFixed(1); }
  return sizeText(value);
}

export function projectMetric(samples: PerformanceSample[], metric: string, seconds: number): MetricWindow {
  const result = new MetricWindow();
  if (!samples.length) { return result; }
  result.hasSamples = true;
  result.end = samples[samples.length - 1].timestamp;
  result.start = result.end - seconds * 1000;
  let sum: number = 0;
  let segment: MetricPoint[] | undefined = undefined;
  for (let index = 0; index < samples.length; index++) {
    const sample = samples[index];
    if (sample.timestamp < result.start || sample.timestamp > result.end) { continue; }
    const value: number = sampleValue(sample, metric);
    if (!Number.isFinite(value) || value < 0) {
      segment = undefined;
      continue;
    }
    if (!segment) {
      segment = [];
      result.segments.push(segment);
    }
    segment.push({ timestamp: sample.timestamp, value: value, drawGap: sample.maxFrameGapMs > 50 });
    result.count++;
    sum += value;
    result.peak = Math.max(result.peak, value);
    result.lastValidAt = sample.timestamp;
    if (index === samples.length - 1) { result.current = value; }
  }
  if (result.count) { result.average = sum / result.count; }
  return result;
}
