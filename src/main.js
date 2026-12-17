import { app } from './app.js';
import { h } from './ui.js';

window.addEventListener('error', (e) => console.error(e.error || e.message));
if (!window.isSecureContext || !crypto.subtle) {
  document.getElementById('app').replaceChildren(h('div.login', h('div.card', h('h3', 'Contexto no seguro'), h('p', 'Abre la app por https:// (p. ej. GitHub Pages) o como archivo local. La criptografía del navegador no funciona por http:// simple.'))));
} else {
  app.boot().catch((e) => { console.error(e); document.getElementById('app').textContent = 'Error al iniciar: ' + e.message; });
}
window.tl = app; // para depurar desde la consola
