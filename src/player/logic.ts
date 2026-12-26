/** Pure decisions behind the player, kept free of the DOM and sockets so they can be tested directly. */

export const TITLE = 'Westie Pirates Silent Disco';

/** Name of the snapserver source with the timing tick. A tool, not a channel, so guests never see it listed. */
export const TIMING_STREAM = 'Calibration';

export const TIMING_STEP_MS = 10;

const MAX_DELAY_MS = 500;

export function channelsOf(streams: { id: string }[]): string[] {
    return streams.map(stream => stream.id).filter(id => id !== TIMING_STREAM);
}

/** The channel a phone should be on: the guest's pick, else where the server has it, else the first one. */
export function chooseChannel(channels: string[], picked: string | null, current: string | null): string | null {
    for (const candidate of [picked, current])
        if (candidate !== null && channels.includes(candidate))
            return candidate;
    return channels[0] ?? null;
}

export interface Wishes {
    /** The stream this phone should move to, or null to stay wherever the server has it. */
    stream: string | null;
    /** Undo the mute of its group. Has to be asked for even after leaving that group: the phone isn't told otherwise. */
    unmute: boolean;
}

export interface GroupInfo {
    stream: string;
    /** Other phones are in it too. The server only switches and mutes whole groups. */
    shared: boolean;
}

/** The next request to make, one at a time, to get from where the server has this phone to what the guest asked for. */
export function nextStep(wishes: Wishes, group: GroupInfo): 'leave group' | 'switch' | 'unmute' | null {
    const step = wishes.stream !== null && wishes.stream !== group.stream ? 'switch'
        : wishes.unmute ? 'unmute'
        : null;
    return step !== null && group.shared ? 'leave group' : step;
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
    /** Not connected, for longer than connecting normally takes. */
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

/** Positive timing = this phone plays earlier, which only works as far as the server's buffer leaves headroom. */
export function clampTiming(ms: number, headroomMs: number): number {
    const earliest = Math.max(0, Math.floor(headroomMs / TIMING_STEP_MS) * TIMING_STEP_MS);
    return Math.min(earliest, Math.max(-MAX_DELAY_MS, ms));
}

export function describeTiming(ms: number): string {
    if (ms === 0)
        return 'Not adjusted';
    return `${Math.abs(ms)} ms ${ms > 0 ? 'earlier' : 'later'}`;
}
