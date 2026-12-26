/** Pure decisions behind the player, kept free of the DOM and sockets so they can be tested directly. */

export const TITLE = 'Westie Pirates Silent Disco';

/** Name of the snapserver source with the timing tick. A tool, not a channel, so guests never see it listed. */
export const TIMING_STREAM = 'Calibration';

export const TIMING_STEP_MS = 10;

/** snapstream.ts schedules 3 buffers of 80 ms ahead; the rest covers the network and decoding. */
const PLAYBACK_LEAD_MS = 300;
const MAX_DELAY_MS = 500;

export interface StreamInfo {
    id: string;
    status: string;
}

export function channelsOf(streams: StreamInfo[]): string[] {
    return streams.map(stream => stream.id).filter(id => id !== TIMING_STREAM);
}

/** The channel a phone should be on: the guest's pick, else where the server has it, else the first one. */
export function chooseChannel(channels: string[], picked: string | null, current: string | null): string | null {
    for (const candidate of [picked, current])
        if (candidate !== null && channels.includes(candidate))
            return candidate;
    return channels[0] ?? null;
}

export type Status =
    | 'connecting'  // page just opened, server not reached yet
    | 'lost'        // server can't be reached (any more)
    | 'ready'       // reached, waiting for the guest to press play
    | 'starting'    // play pressed, no sound yet
    | 'silent'      // everything works, but the DJ isn't sending anything
    | 'playing';

export interface Conditions {
    wantsPlay: boolean;
    connected: boolean;
    /** False only for the first moments after the page opened. */
    connectionFailed: boolean;
    audioFlowing: boolean;
    channelIdle: boolean;
}

export function statusOf(c: Conditions): Status {
    // Sound wins: a dropped control connection doesn't matter to somebody who still hears music.
    if (c.wantsPlay && c.audioFlowing)
        return c.channelIdle ? 'silent' : 'playing';
    if (!c.connected)
        return c.connectionFailed ? 'lost' : 'connecting';
    if (!c.wantsPlay)
        return 'ready';
    return c.channelIdle ? 'silent' : 'starting';
}

/**
 * Positive timing = this phone plays earlier. That eats into the server's buffer, so how far it can go depends on
 * the buffer; past that point the audio needed hasn't arrived yet and the sound cuts out.
 */
export function clampTiming(ms: number, serverBufferMs: number): number {
    const earliest = Math.max(0, serverBufferMs - PLAYBACK_LEAD_MS);
    return Math.min(earliest, Math.max(-MAX_DELAY_MS, ms));
}

export function describeTiming(ms: number): string {
    if (ms === 0)
        return 'Not adjusted';
    return `${Math.abs(ms)} ms ${ms > 0 ? 'earlier' : 'later'}`;
}
