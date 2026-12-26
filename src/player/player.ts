import { SnapControl, type Snapcast } from '../snapcontrol';
import { SnapStream } from '../snapstream';
import silence from '../assets/10-seconds-of-silence.mp3';
import icon from './icon.png';
import { TIMING_STREAM, TITLE, channelsOf, chooseChannel, clampTiming, nextStep, statusOf, type Status } from './logic';

const POLL_MS = 500;
const CONNECT_PATIENCE_MS = 5000;
const PING_MS = 3000;
/** Both connections hear from the server at least every few seconds. After this long without a word they're dead. */
const SILENCE_MS = 10000;
/** How long the server may take to act on a request in the audio connection. */
const EFFECT_MS = 2500;
/** Never make the same request more often than this: two pages of one phone could otherwise argue at full speed. */
const REPEAT_MS = 1000;
/** Keep at a pick for a moment after it worked, in case another phone leaving the same group undoes it. */
const SETTLE_MS = 3000;

export interface PlayerState {
    status: Status;
    wantsPlay: boolean;
    channels: string[];
    channel: string | null;
    /** Muted or at volume 0 on the server, so no sound however loud the phone is. */
    muted: boolean;
    /** null until the server knows this phone, which happens on the first play. */
    timing: { ms: number; canGoEarlier: boolean; canGoLater: boolean } | null;
    /** null when the server has no timing tick to offer. */
    timingTick: boolean | null;
}

/**
 * One phone's connection to the silent disco. Only ever changes this phone, never anybody else's.
 *
 * It doesn't react to where the server has this phone: the host, or the same page in another tab, may have put it there.
 * It acts on what the guest asked for (`wanted`, `unmuting`), and holds on to that until the server has done it.
 */
export class Player {
    private readonly baseUrl = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
    private readonly control = new SnapControl();
    private readonly listeners = new Set<() => void>();
    /** Looped silence: a playing media element is what keeps the page alive on a locked phone. */
    private readonly keepAlive = new Audio();
    /** Exists as long as the guest wants to hear something. */
    private stream: SnapStream | null = null;

    private connected = false;
    private connectionFailed = false;
    private connectingSince = performance.now();
    private lastAudioAt = -Infinity;
    private lastPollAt = performance.now();
    private lastPingAt = 0;
    /** Timers stop while a phone sleeps. Silence from the server only counts from here. */
    private awakeSince = performance.now();

    private wanted: string | null = null;
    private wantedAt = 0;
    private unmuting = false;
    /** The channel to go back to after the timing tick; set while the guest has it on. */
    private channelBeforeTick: string | null = null;
    /** Playing starts, or the server may be a different one: check that this phone is on a channel that exists. */
    private checkChannel = false;
    private lastRequestId = -1;
    private readonly requestedAt = { leave: -Infinity, change: -Infinity };
    private effectExpectedSince: number | null = null;

    private state: PlayerState;

    constructor() {
        this.state = this.computeState();

        // iOS: treat this as music, so it plays on when the phone is locked or on silent.
        const nav = navigator as Navigator & { audioSession?: { type: string } };
        if (nav.audioSession)
            nav.audioSession.type = 'playback';

        this.keepAlive.src = silence;
        this.keepAlive.loop = true;
        // The phone pauses the element by itself when headphones are unplugged or a call comes in. Follow it, so the
        // music doesn't carry on through the loudspeaker. The events arrive late: check that they're still true.
        this.keepAlive.onpause = () => { if (this.keepAlive.paused) this.pause(); };
        this.keepAlive.onplay = () => { if (!this.keepAlive.paused) this.play(); };

        const session = navigator.mediaSession;
        session?.setActionHandler('play', () => this.play());
        session?.setActionHandler('pause', () => this.pause());

        this.control.onChange = () => {
            this.pursueWishes();
            this.update();
        };
        this.control.onConnectionChanged = (_control, connected, error) => {
            this.connected = connected;
            if (connected) {
                this.connectionFailed = false;
                this.checkChannel = true;
            } else if (error)
                this.connectionFailed = true;
            this.update();
        };
        this.control.connect(this.baseUrl);

        window.setInterval(() => this.poll(), POLL_MS);
        window.addEventListener('online', () => this.lookAfterReturn());
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible')
                this.lookAfterReturn();
        });
    }

    subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    };

    getState = () => this.state;

    /** Has to be called from a tap: phones only allow sound that somebody asked for. */
    toggle() {
        // Tapping while the phone holds the sound back (after a call) can only mean "go on"
        const heldBack = this.stream !== null && !this.audioIsRunning();
        const start = this.stream === null || heldBack;
        this.pause();
        if (start)
            this.play();
    }

    play() {
        if (this.stream)
            return;
        this.lastAudioAt = -Infinity;
        this.effectExpectedSince = null;
        this.checkChannel = true;
        this.startKeepAlive();
        this.stream = new SnapStream(this.baseUrl);
        this.pursueWishes();
        this.update();
    }

    pause() {
        if (!this.stream)
            return;
        this.stream.stop();
        this.stream = null;
        this.keepAlive.pause();
        this.update();
    }

    selectChannel(channel: string) {
        this.channelBeforeTick = null;
        this.want(channel);
    }

    unmute() {
        const client = this.myClient();
        if (!this.connected || !client)
            return;
        this.control.setVolume(client.id, client.config.volume.percent || 100, false);
        this.unmuting = this.myGroup()?.muted ?? false;
        this.pursueWishes();
        this.update();
    }

    /** Positive = play earlier. */
    shiftTiming(byMs: number) {
        this.setTiming((this.myClient()?.config.latency ?? 0) + byMs);
    }

    resetTiming() {
        this.setTiming(0);
    }

    /** Swap the music for a tick that two people can line up by ear. */
    setTimingTick(on: boolean) {
        if (on === this.state.timingTick || this.state.timingTick === null)
            return;
        const channel = this.state.channel;
        this.channelBeforeTick = on ? channel : null;
        this.want(on ? TIMING_STREAM : channel);
    }

    private setTiming(ms: number) {
        const client = this.myClient();
        const clamped = clampTiming(ms, this.stream?.headroomMs() ?? 0);
        if (!this.connected || !client || clamped === client.config.latency)
            return;
        this.control.setClientLatency(client.id, clamped);
        this.expectEffect();
        this.update();
    }

    private want(stream: string | null) {
        this.wanted = stream;
        this.wantedAt = performance.now();
        this.pursueWishes();
        this.update();
    }

    private myGroup(): Snapcast.Group | null {
        const id = SnapStream.getClientId();
        return this.control.server.groups.find(group => group.getClient(id)) ?? null;
    }

    private myClient(): Snapcast.Client | null {
        return this.control.server.getClient(SnapStream.getClientId());
    }

    private pursueWishes() {
        const { streams } = this.control.server;
        const group = this.myGroup();
        const now = performance.now();
        // One request at a time. Until it's answered, what we know about the group may be out of date.
        if (!this.connected || !group || streams.length === 0 || this.control.last_reply_id < this.lastRequestId)
            return;

        const channels = channelsOf(streams);
        const exists = (id: string | null) => streams.some(stream => stream.id === id);
        if (this.checkChannel && this.stream) {
            this.checkChannel = false;
            const onOurTick = this.channelBeforeTick !== null && group.stream_id === TIMING_STREAM;
            if (this.wanted === null && !channels.includes(group.stream_id) && !onOurTick)
                this.wanted = channels[0] ?? null;
        }
        if (this.wanted !== null && !exists(this.wanted))
            this.wanted = null;

        const step = nextStep(
            { stream: this.wanted, unmute: this.unmuting },
            { stream: group.stream_id, shared: group.clients.length > 1 });
        if (step === null) {
            if (now - this.wantedAt > SETTLE_MS)
                this.wanted = null;
            return;
        }

        const kind = step === 'leave group' ? 'leave' : 'change';
        if (now - this.requestedAt[kind] < REPEAT_MS)
            return;
        this.requestedAt[kind] = now;
        if (step === 'leave group') {
            this.unmuting ||= group.muted;
            const me = SnapStream.getClientId();
            this.control.setClients(group.id, group.clients.map(client => client.id).filter(id => id !== me));
        } else if (step === 'switch') {
            this.control.setStream(group.id, this.wanted!);
            this.expectEffect();
        } else {
            this.unmuting = false;
            this.control.muteGroup(group.id, false);
        }
        this.lastRequestId = this.control.msg_id;
    }

    /**
     * A phone that changed networks can have an old audio connection that the server still believes in, and applies our
     * requests to. So see that they arrive in the current one.
     */
    private expectEffect() {
        if (this.stream)
            this.effectExpectedSince = performance.now();
    }

    private poll() {
        const now = performance.now();
        if (now - this.lastPollAt > 3 * POLL_MS + 1000)
            this.awakeSince = now;
        this.lastPollAt = now;

        if (this.connected && now - Math.max(this.control.last_message_at, this.lastPingAt) > PING_MS) {
            this.lastPingAt = now;
            this.control.ping();
        }
        if (this.connected && this.silentFor(this.control.last_message_at) > SILENCE_MS)
            this.reconnectControl();
        if (!this.connected && now - this.connectingSince > CONNECT_PATIENCE_MS)
            this.connectionFailed = true;

        if (this.stream)
            this.pollStream(this.stream, now);
        this.pursueWishes();
        this.update();
    }

    private pollStream(stream: SnapStream, now: number) {
        if (stream.stream?.chunk && this.audioIsRunning())
            this.lastAudioAt = now;
        if (!this.audioIsRunning())
            stream.resume(); // after a call, or another app that took over the sound
        if (this.keepAlive.error && this.connected)
            this.startKeepAlive();

        const noEffect = this.effectExpectedSince !== null && stream.lastConfigAt < this.effectExpectedSince
            && now - this.effectExpectedSince > EFFECT_MS;
        if (noEffect || this.silentFor(stream.lastMessageAt) > SILENCE_MS) {
            stream.lastMessageAt = now;
            stream.reconnect();
        }
        if (noEffect || stream.lastConfigAt >= (this.effectExpectedSince ?? Infinity))
            this.effectExpectedSince = null;
    }

    private silentFor(lastMessageAt: number): number {
        return performance.now() - Math.max(lastMessageAt, this.awakeSince);
    }

    private startKeepAlive() {
        // After failing to load once, an element refuses to play until it's told to load again
        if (this.keepAlive.error)
            this.keepAlive.load();
        this.keepAlive.play().catch((error: DOMException) => {
            if (error.name === 'NotAllowedError')
                this.pause();
        });
    }

    private audioIsRunning(): boolean {
        return this.stream?.ctx.state === 'running';
    }

    private audioFlowing(): boolean {
        return performance.now() - this.lastAudioAt < 1500;
    }

    private channelIdle(): boolean {
        const group = this.myGroup();
        const stream = group && this.control.server.getStream(group.stream_id);
        return stream?.status === 'idle';
    }

    /** The phone was asleep or on another network. Its connections may be dead without knowing it. */
    private lookAfterReturn() {
        if (!this.connected || performance.now() - this.control.last_message_at > SILENCE_MS)
            this.reconnectControl();
    }

    private reconnectControl() {
        this.connectingSince = performance.now();
        // connect() leaves a socket that is still trying to connect behind
        if (this.control.connection) {
            this.control.connection.onopen = null;
            this.control.connection.onmessage = null;
            this.control.connection.onclose = null;
            this.control.connection.close();
        }
        this.control.connect(this.baseUrl);
    }

    private computeState(): PlayerState {
        const group = this.myGroup();
        const client = this.myClient();
        const { streams } = this.control.server;
        const channels = channelsOf(streams);
        const headroom = this.stream?.serverSettings ? this.stream.headroomMs() : null;
        const ms = client?.config.latency ?? 0;
        const stream = this.wanted ?? group?.stream_id ?? null;
        return {
            status: statusOf({
                wantsPlay: this.stream !== null,
                connected: this.connected,
                connectionFailed: this.connectionFailed,
                audioFlowing: this.audioFlowing(),
                channelIdle: this.channelIdle(),
            }),
            wantsPlay: this.stream !== null,
            channels,
            channel: chooseChannel(channels, stream, this.channelBeforeTick),
            muted: Boolean(client && group
                && (client.config.volume.muted || client.config.volume.percent === 0 || group.muted)),
            timing: client && headroom !== null ? {
                ms,
                canGoEarlier: clampTiming(ms + 1, headroom) > ms,
                canGoLater: clampTiming(ms - 1, headroom) < ms,
            } : null,
            timingTick: streams.some(s => s.id === TIMING_STREAM) ? stream === TIMING_STREAM : null,
        };
    }

    private update() {
        const next = this.computeState();
        if (JSON.stringify(next) === JSON.stringify(this.state))
            return;
        this.state = next;
        this.updateLockScreen();
        this.listeners.forEach(listener => listener());
    }

    private updateLockScreen() {
        if (!navigator.mediaSession)
            return;
        navigator.mediaSession.playbackState = this.stream ? 'playing' : 'paused';
        navigator.mediaSession.metadata = new MediaMetadata({
            title: TITLE,
            artist: this.state.channels.length > 1 ? this.state.channel ?? '' : '',
            artwork: [{ src: icon, sizes: '512x512', type: 'image/png' }],
        });
    }
}
