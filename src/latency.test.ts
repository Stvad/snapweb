import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LatencyTracker } from './latency.ts';

/** One reading per second of what the browser reports, in ms. Returns the latency used after each. */
function follow(...outputs: number[]): number[] {
    const tracker = new LatencyTracker();
    return outputs.map((output, second) => {
        tracker.add(5, output, second * 1000);
        return tracker.ms;
    });
}
const times = (n: number, value: number) => Array<number>(n).fill(value);

test('an output latency of 0 means not known yet', () => {
    assert.deepEqual(follow(0, 0, 200), [5, 5, 205]);
});

test('takes the first real value as it is, however small', () => {
    assert.deepEqual(follow(4), [9]);
});

test('follows other headphones within seconds', () => {
    assert.deepEqual(follow(...times(5, 20), ...times(3, 200)).slice(-1), [205]);
});

test('ignores fluctuations and a value that keeps flipping', () => {
    assert.ok(follow(...times(20, 0).map((_, i) => 20 + i % 8)).every(ms => ms === 25));
    const flipping = Array.from({ length: 60 }, (_, i) => Math.floor(i / 3) % 2 ? 60 : 40);
    assert.ok(follow(...flipping).every(ms => ms === 45));
});

test('follows a small change that lasts', () => {
    assert.equal(follow(...times(5, 40), ...times(20, 60)).at(-1), 65);
});
