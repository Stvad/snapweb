import { test } from 'node:test';
import assert from 'node:assert/strict';
import { channelsOf, chooseChannel, clampTiming, describeTiming, nextStep, statusOf, type Conditions } from './logic.ts';

test('the timing tick is not offered as a channel', () => {
    assert.deepEqual(
        channelsOf([{ id: 'Music' }, { id: 'Calibration' }]),
        ['Music']);
});

test('the guest’s pick wins over where the server has the phone', () => {
    assert.equal(chooseChannel(['Red', 'Blue'], 'Blue', 'Red'), 'Blue');
});

test('without a pick the phone stays where it is', () => {
    assert.equal(chooseChannel(['Red', 'Blue'], null, 'Blue'), 'Blue');
});

test('a phone left on the timing tick or on a channel from a past event goes to the first channel', () => {
    assert.equal(chooseChannel(['Red', 'Blue'], null, 'Calibration'), 'Red');
    assert.equal(chooseChannel(['Red', 'Blue'], 'SilentDisco', 'SilentDisco'), 'Red');
});

test('no channels at all', () => {
    assert.equal(chooseChannel([], 'Red', 'Red'), null);
});

const idle: Conditions = {
    wantsPlay: false, connected: true, connectionFailed: false, audioFlowing: false, channelIdle: false,
};

test('status follows the guest from opening the page to hearing music', () => {
    assert.equal(statusOf({ ...idle, connected: false }), 'connecting');
    assert.equal(statusOf(idle), 'ready');
    assert.equal(statusOf({ ...idle, wantsPlay: true }), 'starting');
    assert.equal(statusOf({ ...idle, wantsPlay: true, audioFlowing: true }), 'playing');
});

test('losing the server is reported, unless the music is still audible', () => {
    const lost = { ...idle, connected: false, connectionFailed: true };
    assert.equal(statusOf(lost), 'lost');
    assert.equal(statusOf({ ...lost, wantsPlay: true }), 'lost');
    assert.equal(statusOf({ ...lost, wantsPlay: true, audioFlowing: true }), 'playing');
});

test('silence from the DJ is not presented as a fault of the phone', () => {
    assert.equal(statusOf({ ...idle, wantsPlay: true, channelIdle: true }), 'silent');
    assert.equal(statusOf({ ...idle, wantsPlay: true, channelIdle: true, audioFlowing: true }), 'silent');
});

test('timing can’t be moved earlier than the server’s buffer allows', () => {
    assert.equal(clampTiming(500, 100), 100);
    assert.equal(clampTiming(500, 700), 500);
    assert.equal(clampTiming(50, -100), 0);
    assert.equal(clampTiming(-900, 100), -500);
    assert.equal(clampTiming(500, 444.67), 440);
});

test('timing in words', () => {
    assert.equal(describeTiming(0), 'Not adjusted');
    assert.equal(describeTiming(20), '20 ms earlier');
    assert.equal(describeTiming(-30), '30 ms later');
});

const group = { stream: 'Red', shared: false };
const nothing = { stream: null, unmute: false };

test('never moves without having been asked to, whatever the server did with this phone', () => {
    assert.equal(nextStep(nothing, group), null);
    assert.equal(nextStep(nothing, { stream: 'Calibration', shared: true }), null);
});

test('moves only itself: leaves a shared group before switching or unmuting', () => {
    assert.equal(nextStep({ ...nothing, stream: 'Blue' }, group), 'switch');
    assert.equal(nextStep({ ...nothing, stream: 'Blue' }, { ...group, shared: true }), 'leave group');
    assert.equal(nextStep({ ...nothing, unmute: true }, group), 'unmute');
    assert.equal(nextStep({ ...nothing, unmute: true }, { ...group, shared: true }), 'leave group');
});

test('is done once the server has it there', () => {
    assert.equal(nextStep({ ...nothing, stream: 'Red' }, { ...group, shared: true }), null);
});
