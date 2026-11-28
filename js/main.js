import { initHomeView } from './ui/home-view.js';
import { initLobbyView } from './ui/lobby-view.js';
import { initGameView } from './ui/game-view.js';

if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
  const swUrl = new URL('../sw.js', import.meta.url);
  navigator.serviceWorker.register(swUrl.pathname, { scope: '/' }).catch(() => {
    // Ignore registration failures in restricted environments.
  });
}

const page = document.body?.dataset?.page;

if (page === 'home') {
  initHomeView();
} else if (page === 'lobby') {
  initLobbyView();
} else if (page === 'game') {
  initGameView();
}
