import { SnapControl, type Snapcast } from '../snapcontrol';
import { SnapStream } from '../snapstream';
import silence from '../assets/10-seconds-of-silence.mp3';
import icon from './icon.png';
import { TIMING_STREAM, TITLE, channelsOf, chooseChannel, clampTiming, statusOf, type Status } from './logic';

const POLL_MS = 500;
const CONNECT_PATIENCE_MS = 5000;
/** The server answers every second. After this long without a word the connection is considered dead and is reopened. */
const STALL_MS = 8000;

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

/** One phone's connection to the silent disco. Only ever changes this phone, never anybody else's. */
export class Player {
    private readonly baseUrl = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
    private readonly control = new SnapControl();
    private readonly listeners = new Set<() => void>();
    /** Looped silence: a playing media element is what keeps the page alive on a locked phone. */
    private readonly keepAlive = new Audio();
    private stream: SnapStream | null = null;

    private wantsPlay = false;
    private connected = false;
    private connectionFailed = false;
    private openedAt = performance.now();
    private lastAudioAt = -Infinity;
    private reconnectedAt = 0;
    /** Channel to move to as soon as the server lets us; null = stay where the server has us. */
    private pendingChannel: string | null = null;
    private leavingGroup = false;
    private tick = false;
    private channelBeforeTick: string | null = null;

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

        this.control.onChange = () => this.onServerChange();
        this.control.onConnectionChanged = (_control, connected, error) => {
            this.connected = connected;
            if (connected)
                this.connectionFailed = false;
            else if (error)
                this.connectionFailed = true;
            this.leavingGroup = false;
            this.update();
        };
        this.control.connect(this.baseUrl);

        window.setInterval(() => this.poll(), POLL_MS);
        window.addEventListener('online', () => this.reconnectIfLost());
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible')
                this.reconnectIfLost();
        });
    }

    subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    };

    getState = () => this.state;

    toggle() {
        if (this.wantsPlay)
            this.pause();
        else
            this.play();
    }

    /** Has to be called from a tap: phones only allow sound that somebody asked for. */
    play() {
        if (this.wantsPlay)
            return;
        this.wantsPlay = true;
        this.lastAudioAt = -Infinity;
        this.reconnectedAt = performance.now();
        this.keepAlive.play().catch((error: DOMException) => {
            if (error.name === 'NotAllowedError')
                this.pause();
        });
        this.stream = new SnapStream(this.baseUrl);
        this.update();
    }

    pause() {
        if (!this.wantsPlay)
            return;
        this.wantsPlay = false;
        this.stream?.stop();
        this.stream = null;
        this.keepAlive.pause();
        this.update();
    }

    selectChannel(channel: string) {
        this.tick = false;
        this.pendingChannel = channel;
        this.moveToChannel();
        this.update();
    }

    unmute() {
        const group = this.myGroup();
        const client = this.myClient();
        if (!group || !client)
            return;
        this.control.setVolume(client.id, client.config.volume.percent || 100, false);
        if (group.muted && group.clients.length === 1)
            this.control.muteGroup(group.id, false);
        this.update();
    }

    /** Positive = play earlier. */
    shiftTiming(byMs: number) {
        this.setTiming((this.myClient()?.config.latency ?? 0) + byMs);
    }

    resetTiming() {
        this.setTiming(0);
    }

    private setTiming(ms: number) {
        const client = this.myClient();
        if (!client)
            return;
        this.control.setClientLatency(client.id, clampTiming(ms, this.stream?.headroomMs() ?? 0));
        this.update();
    }

    /** Swap the music for a tick that two people can line up by ear. */
    setTimingTick(on: boolean) {
        if (on === this.tick)
            return;
        const channel = this.state.channel;
        this.tick = on;
        this.pendingChannel = on ? null : channel;
        this.channelBeforeTick = channel;
        this.moveToChannel();
        this.update();
    }

    private myGroup(): Snapcast.Group | null {
        const id = SnapStream.getClientId();
        return this.control.server.groups.find(group => group.getClient(id)) ?? null;
    }

    private myClient(): Snapcast.Client | null {
        return this.control.server.getClient(SnapStream.getClientId());
    }

    private onServerChange() {
        this.moveToChannel();
        this.update();
    }

    private moveToChannel() {
        const group = this.myGroup();
        const { streams } = this.control.server;
        if (!this.connected || !group || streams.length === 0)
            return;

        const hasTick = streams.some(stream => stream.id === TIMING_STREAM);
        const target = this.tick && hasTick
            ? TIMING_STREAM
            : chooseChannel(channelsOf(streams), this.pendingChannel, group.stream_id);
        if (target === null)
            return;
        if (target === group.stream_id) {
            this.pendingChannel = null;
            return;
        }
        // The server switches whole groups. If the host grouped this phone with others, step out first.
        if (group.clients.length > 1) {
            if (!this.leavingGroup) {
                this.leavingGroup = true;
                const me = SnapStream.getClientId();
                this.control.setClients(group.id, group.clients.map(client => client.id).filter(id => id !== me));
            }
            return;
        }
        this.leavingGroup = false;
        this.pendingChannel = null;
        this.control.setStream(group.id, target);
    }

    private poll() {
        const now = performance.now();
        const stream = this.stream;
        if (stream?.stream?.chunk && stream.ctx.state === 'running')
            this.lastAudioAt = now;
        if (!this.connected && now - this.openedAt > CONNECT_PATIENCE_MS)
            this.connectionFailed = true;

        // A phone that hopped networks can sit on a dead socket for minutes without noticing.
        if (stream && now - Math.max(stream.lastMessageAt, this.reconnectedAt) > STALL_MS) {
            this.reconnectedAt = now;
            this.reconnect();
        }
        this.update();
    }

    private audioFlowing(): boolean {
        return this.wantsPlay && performance.now() - this.lastAudioAt < 1500;
    }

    private channelIdle(): boolean {
        const group = this.myGroup();
        const stream = group && this.control.server.getStream(group.stream_id);
        return stream?.status === 'idle';
    }

    private reconnectIfLost() {
        this.openedAt = performance.now();
        if (!this.connected)
            this.reconnectControl();
    }

    private reconnect() {
        this.reconnectControl();
        this.stream?.streamsocket.close(); // reopens by itself
    }

    private reconnectControl() {
        // connect() leaves a socket that is still trying to connect behind
        if (this.control.connection) {
            this.control.connection.onopen = null;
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
        return {
            status: statusOf({
                wantsPlay: this.wantsPlay,
                connected: this.connected,
                connectionFailed: this.connectionFailed,
                audioFlowing: this.audioFlowing(),
                channelIdle: this.channelIdle(),
            }),
            wantsPlay: this.wantsPlay,
            channels,
            channel: chooseChannel(
                channels, this.pendingChannel ?? (this.tick ? this.channelBeforeTick : null), group?.stream_id ?? null),
            muted: Boolean(client && group
                && (client.config.volume.muted || client.config.volume.percent === 0 || group.muted)),
            timing: client && headroom !== null ? {
                ms,
                canGoEarlier: clampTiming(ms + 1, headroom) > ms,
                canGoLater: clampTiming(ms - 1, headroom) < ms,
            } : null,
            timingTick: streams.some(stream => stream.id === TIMING_STREAM) ? this.tick : null,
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
        navigator.mediaSession.playbackState = this.wantsPlay ? 'playing' : 'paused';
        navigator.mediaSession.metadata = new MediaMetadata({
            title: TITLE,
            artist: this.state.channels.length > 1 ? this.state.channel ?? '' : '',
            artwork: [{ src: icon, sizes: '512x512', type: 'image/png' }],
        });
    }
}
