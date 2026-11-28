import { initHomeView } from './ui/home-view.js';
import { initLobbyView } from './ui/lobby-view.js';
import { initGameView } from './ui/game-view.js';

const page = document.body?.dataset?.page;

if (page === 'home') {
  initHomeView();
} else if (page === 'lobby') {
  initLobbyView();
} else if (page === 'game') {
  initGameView();
}
