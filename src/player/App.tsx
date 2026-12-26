import { useRef, useSyncExternalStore, type CSSProperties } from 'react';
import type { Player, PlayerState } from './player';
import './player.css';
import { TIMING_STEP_MS, TITLE, describeTiming, type Status } from './logic';

const MESSAGES: Record<Status, { title: string; hint?: string }> = {
    connecting: { title: 'Connecting…' },
    ready: { title: 'Tap to listen' },
    starting: { title: 'Starting…' },
    playing: { title: 'You’re in' },
    silent: { title: 'Waiting for the DJ', hint: 'You’re connected. The music will start by itself.' },
    lost: {
        title: 'Can’t reach the music',
        hint: 'Check that you’re still on the silent disco WiFi. It has no internet, so your phone may have left it: '
            + 'choose to stay connected, or turn off mobile data.',
    },
};

const COLORS = ['#3ddc84', '#4da3ff', '#ff6b6b', '#ffc145'];
const NAMED_COLORS: Record<string, string> = {
    green: '#3ddc84', blue: '#4da3ff', red: '#ff6b6b', yellow: '#ffd84d', orange: '#ff9f45', pink: '#ff7ac8', purple: '#b48cff',
};

function colorOf(channels: string[], channel: string | null): string {
    const index = channel === null ? 0 : Math.max(0, channels.indexOf(channel));
    return NAMED_COLORS[channel?.toLowerCase() ?? ''] ?? COLORS[index % COLORS.length];
}

export function App({ player }: { player: Player }) {
    const state = useSyncExternalStore(player.subscribe, player.getState);
    const settings = useRef<HTMLDialogElement>(null);
    const { title, hint } = MESSAGES[state.status];

    return (
        <main data-status={state.status} style={{ '--accent': colorOf(state.channels, state.channel) } as CSSProperties}>
            <header>
                <h1>{TITLE}</h1>
                <button className="icon-button" aria-label="Settings" onClick={() => settings.current?.showModal()}>
                    <SettingsIcon />
                </button>
            </header>

            <section className="stage">
                <button className="play" aria-label={state.wantsPlay ? 'Pause' : 'Play'} onClick={() => player.toggle()}>
                    {state.wantsPlay ? <PauseIcon /> : <PlayIcon />}
                </button>
                <div className="below">
                    <div className="message" role="status">
                        <p className="title">{title}</p>
                        {hint && <p className="hint">{hint}</p>}
                    </div>
                    {state.status === 'ready' &&
                        <details className="headphones">
                            <summary>Wired headphones work best</summary>
                            <p>
                                Bluetooth adds an unpredictable delay, so you may hear the beat later than the people around you.
                                If Bluetooth is what you have, press play and then adjust the timing at the top right.
                            </p>
                        </details>}
                    {state.muted && state.wantsPlay &&
                        <button className="pill" onClick={() => player.unmute()}>Your sound is off. Turn it on</button>}
                </div>
            </section>

            {state.channels.length > 1 && <Channels player={player} state={state} />}

            <dialog
                ref={settings}
                aria-labelledby="settings-title"
                onClose={() => player.setTimingTick(false)}
                onClick={event => { if (event.target === settings.current) settings.current?.close(); }}
            >
                <Settings player={player} state={state} onDone={() => settings.current?.close()} />
            </dialog>
        </main>
    );
}

function Channels({ player, state }: { player: Player; state: PlayerState }) {
    return (
        <fieldset className="channels">
            <legend>Channel</legend>
            {state.channels.map(channel => (
                <label key={channel} style={{ '--accent': colorOf(state.channels, channel) } as CSSProperties}>
                    <input
                        type="radio" name="channel" value={channel}
                        checked={channel === state.channel}
                        onChange={() => player.selectChannel(channel)}
                    />
                    <span>{channel}</span>
                </label>
            ))}
        </fieldset>
    );
}

function Settings({ player, state, onDone }: { player: Player; state: PlayerState; onDone: () => void }) {
    const { timing, timingTick } = state;
    return (
        <div className="sheet">
            <header>
                <h2 id="settings-title">Timing</h2>
                <button className="text-button" onClick={onDone}>Done</button>
            </header>
            <p>
                Is your music out of step with the people around you? Shift it here.
                Bluetooth headphones often run late.
            </p>
            {timing === null
                ? <p className="note">Press play first, then come back here.</p>
                : <>
                    <div className="steps">
                        <button disabled={!timing.canGoEarlier} onClick={() => player.shiftTiming(TIMING_STEP_MS)}>
                            Mine is late
                        </button>
                        <button disabled={!timing.canGoLater} onClick={() => player.shiftTiming(-TIMING_STEP_MS)}>
                            Mine is early
                        </button>
                    </div>
                    <div className="timing-value">
                        <output>{describeTiming(timing.ms)}</output>
                        {timing.ms !== 0 &&
                            <button className="text-button" onClick={() => player.resetTiming()}>Reset</button>}
                    </div>
                    {!timing.canGoEarlier && <p className="note">That’s as early as it goes.</p>}
                    {timingTick !== null &&
                        <label className="switch">
                            <span>
                                Play a tick instead of music
                                <small>Do this with a friend, and adjust until your ticks land together.</small>
                            </span>
                            <input
                                type="checkbox" role="switch" checked={timingTick}
                                onChange={event => player.setTimingTick(event.target.checked)}
                            />
                        </label>}
                </>}
            {/* A new tab, so the music keeps playing in this one */}
            <a className="more" href="#all" target="_blank" rel="noreferrer">All phones and server settings</a>
        </div>
    );
}

const PlayIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.2v13.6a1 1 0 0 0 1.5.86l11-6.8a1 1 0 0 0 0-1.72l-11-6.8A1 1 0 0 0 8 5.2Z" /></svg>;
const PauseIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5h2.6a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1Zm7.4 0H17a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-2.6a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1Z" /></svg>;
const SettingsIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 7h9m5 0h2M4 17h2m5 0h9" /><circle cx="15.5" cy="7" r="2.5" /><circle cx="8.5" cy="17" r="2.5" /></svg>;
