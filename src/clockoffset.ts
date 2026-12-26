const WINDOW = 60;
const BEST = 5;
/** The audio clock advances in steps of the device's hardware buffer, so measurements are off by up to about this. */
const RESOLUTION_MS = 30;

export function median(values: number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
}

interface Sample {
    offset: number;
    roundTrip: number;
}

/**
 * The difference between the server's clock and ours, from one measurement per second.
 *
 * A slow network makes a measurement wrong by half its round trip at most. So the quickest answers are the best ones, and
 * a measurement that is off by more than that can't be the network's doing: our clock has jumped. Ours is the audio
 * clock, which stands still while the phone interrupts the audio (a call, headphones being connected).
 */
export class ClockOffset {
    value = 0;
    private samples: Sample[] = [];
    private jumped: Sample[] = [];

    add(offset: number, roundTrip: number) {
        const sample = { offset, roundTrip };
        if (this.samples.length > 0 && Math.abs(offset - this.value) > roundTrip / 2 + RESOLUTION_MS) {
            this.jumped.push(sample);
            if (this.jumped.length < 2)
                return;
            this.samples = this.jumped;
        } else {
            this.samples.push(sample);
            if (this.samples.length > WINDOW)
                this.samples.shift();
        }
        this.jumped = [];
        const quickest = [...this.samples].sort((a, b) => a.roundTrip - b.roundTrip).slice(0, BEST);
        this.value = median(quickest.map(s => s.offset));
    }
}
