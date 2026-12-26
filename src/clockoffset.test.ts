import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClockOffset } from './clockoffset.ts';

const OFFSET = 1000;

/** Measure like the real thing: a question takes `up` ms to the server, the answer `down` ms back. */
function ask(clock: ClockOffset, up: number, down: number, offset = OFFSET) {
    clock.add(offset + (up - down) / 2, up + down);
}

function steady(seconds = 60): ClockOffset {
    const clock = new ClockOffset();
    for (let i = 0; i < seconds; i++)
        ask(clock, 5, 5);
    return clock;
}

test('finds the offset', () => {
    assert.equal(steady().value, OFFSET);
    assert.equal(steady(1).value, OFFSET);
});

test('sorts by number, not by spelling', () => {
    const clock = new ClockOffset();
    for (const value of [9, 10, 8, 100, 11])
        clock.add(value, 200);
    assert.equal(clock.value, 10);
});

test('a few seconds of slow WiFi don’t move it, even when the delay is steady', () => {
    const clock = steady();
    for (let i = 0; i < 10; i++) {
        ask(clock, 5, 155);
        assert.equal(clock.value, OFFSET);
    }
});

test('prefers quick answers when power saving delays most of them', () => {
    const clock = new ClockOffset();
    for (let i = 0; i < 60; i++)
        ask(clock, 5, (i * 37) % 100);
    assert.ok(Math.abs(clock.value - OFFSET) < 10, `off by ${clock.value - OFFSET}`);
});

test('follows a jump of the clock at the second measurement', () => {
    const clock = steady();
    ask(clock, 5, 5, 5000);
    assert.equal(clock.value, OFFSET);
    ask(clock, 5, 5, 5000);
    assert.equal(clock.value, 5000);
});

test('one impossible measurement is not a jump', () => {
    const clock = steady();
    ask(clock, 5, 5, 5000);
    ask(clock, 5, 5);
    ask(clock, 5, 5, 5000);
    assert.equal(clock.value, OFFSET);
});

test('recovers when the first measurement was a bad one', () => {
    const clock = new ClockOffset();
    ask(clock, 5, 400);
    for (let i = 0; i < 2; i++)
        ask(clock, 5, 5);
    assert.equal(clock.value, OFFSET);
});
