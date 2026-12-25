import { StrictMode, type ReactNode } from 'react';
import ReactDOM from 'react-dom/client';

console.log(`Welcome to ${import.meta.env.VITE_APP_NAME} ${import.meta.env.VITE_APP_VERSION}`)

// Everybody gets the player. The original Snapweb, with every client and group, is at #all (snapserver has no query strings: it
// answers them with a 404). Each is loaded only when shown, so phones download just the player and the two stylesheets
// never meet.
async function view(): Promise<ReactNode> {
  if (window.location.hash === '#all') {
    const { default: SnapWeb } = await import('./components/SnapWeb');
    return <StrictMode><SnapWeb /></StrictMode>;
  }
  const [{ App }, { Player }] = await Promise.all([import('./player/App'), import('./player/player')]);
  return <App player={new Player()} />;
}

window.addEventListener('hashchange', () => window.location.reload());

const root = ReactDOM.createRoot(document.getElementById('root') as HTMLElement);
view().then(content => root.render(content));
