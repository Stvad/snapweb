const WINDOW = 100;
/** Bigger than network jitter usually gets, smaller than anybody would accept as "in sync". */
const JUMP_MS = 50;
const CONFIRMATIONS = 3;

function median(values: number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
}

/**
 * The difference between the server's clock and ours, from one noisy measurement per second.
 *
 * Our clock is the audio clock, which stands still while the phone interrupts the audio (a call, headphones being
 * connected). A plain median needs most of its window, nearly a minute, to follow such a jump. So a few measurements in a
 * row that disagree with the median but agree with each other replace it.
 */
export class ClockOffset {
    value = 0;
    private samples: number[] = [];
    private outliers: number[] = [];

    reset() {
        this.value = 0;
        this.samples = [];
        this.outliers = [];
    }

    add(sample: number) {
        if (this.samples.length > 0 && Math.abs(sample - this.value) > JUMP_MS) {
            this.outliers.push(sample);
            if (this.outliers.length > CONFIRMATIONS)
                this.outliers.shift();
            const spread = Math.max(...this.outliers) - Math.min(...this.outliers);
            if (this.outliers.length < CONFIRMATIONS || spread > JUMP_MS)
                return;
            this.samples = this.outliers;
        } else {
            this.samples.push(sample);
            if (this.samples.length > WINDOW)
                this.samples.shift();
        }
        this.outliers = [];
        this.value = median(this.samples);
    }
}
