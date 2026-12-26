import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClockOffset } from './clockoffset.ts';

function offsetAfter(...samples: number[]): number {
    const offset = new ClockOffset();
    samples.forEach(sample => offset.add(sample));
    return offset.value;
}

test('takes the median, by number and not by spelling', () => {
    assert.equal(offsetAfter(9, 10, 8), 9);
    assert.equal(offsetAfter(98, 101, 100, 99, 102), 100);
    assert.equal(offsetAfter(-9, -10, -8), -9);
});

test('single delayed answers don’t move it', () => {
    assert.equal(offsetAfter(1000, 1001, 999, 1400, 1000, 1300, 1000), 1000);
});

test('scattered bad answers in a row don’t move it either', () => {
    assert.equal(offsetAfter(1000, 1000, 1000, 1200, 1400, 1100), 1000);
});

test('follows a jump of the clock within three measurements', () => {
    const offset = new ClockOffset();
    for (let i = 0; i < 100; i++)
        offset.add(1000);
    offset.add(3000);
    offset.add(3004);
    assert.equal(offset.value, 1000);
    offset.add(2998);
    assert.equal(offset.value, 3000);
});

test('recovers when the very first measurement was the bad one', () => {
    assert.equal(offsetAfter(1500, 1000, 1001, 999), 1000);
});
