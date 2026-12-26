import { median } from './clockoffset.ts';

const NOISE_MS = 10;
/** Changing it is audible. From here on being out of sync is worse than that, so it's done right away... */
const LARGE_MS = 40;
/** ...while a smaller change first has to last. */
const LASTING_MS = 10000;

/** The delay between us and the ear, from what the browser reports every second. */
export class LatencyTracker {
    ms = 0;
    private samples: number[] = [];
    private differentSince: number | null = null;

    add(baseMs: number, outputMs: number, nowMs: number) {
        const sample = baseMs + outputMs;
        // The output latency is unknown (0) until audio has run for a moment
        if (outputMs === 0 || this.samples.length === 0) {
            if (this.samples.length === 0)
                this.ms = sample;
            if (outputMs !== 0)
                this.samples.push(sample);
            return;
        }
        this.samples.push(sample);
        if (this.samples.length > 5)
            this.samples.shift();
        const current = median(this.samples);
        const difference = Math.abs(current - this.ms);
        if (difference <= NOISE_MS) {
            this.differentSince = null;
            return;
        }
        this.differentSince ??= nowMs;
        if (difference > LARGE_MS || nowMs - this.differentSince >= LASTING_MS) {
            this.ms = current;
            this.differentSince = null;
        }
    }
}
