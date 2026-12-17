// Iconos propios de Tlachialoni, dibujados a mano en una cuadrícula de 24x24.
// Trazo redondeado de 1.8 px que hereda el color del texto (currentColor).
// Las formas marcadas con class="f" llevan además un relleno suave, al estilo
// translúcido de la interfaz.
const P = {
  chat: '<path class="f" d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4A2.5 2.5 0 0 1 4 13.5z"/><path d="M8 8.8h8M8 12h5"/>',
  flag: '<path d="M5.5 21V3.8"/><path class="f" d="M5.5 4.5c3-1.8 5.5 1.6 8.5 0s4.2-.9 5 -.5v9c-1.3-.5-2.7 0-5 1.1s-5.5 1.3-8.5-.1"/>',
  tools: '<rect class="f" x="3" y="8" width="18" height="12" rx="2.2"/><path d="M8.5 8V6.2A2.2 2.2 0 0 1 10.7 4h2.6a2.2 2.2 0 0 1 2.2 2.2V8M3 13.2h18M10 13.2v2.3h4v-2.3"/>',
  team: '<circle class="f" cx="9" cy="8" r="3.3"/><path d="M3 19.5c.6-3.2 3-5 6-5s5.4 1.8 6 5"/><circle cx="16.8" cy="9" r="2.6"/><path d="M15.8 14.3c2.6-.3 4.7 1.2 5.4 4.2"/>',
  settings: '<path d="M4 7h9.5M18.5 7H20M4 17h3.5M12.5 17H20"/><circle class="f" cx="16" cy="7" r="2.4"/><circle class="f" cx="10" cy="17" r="2.4"/>',
  clip: '<path d="M19.5 11.3l-7.6 7.6a4.9 4.9 0 0 1-7-7l8-8a3.3 3.3 0 0 1 4.6 4.7l-7.9 7.9a1.7 1.7 0 0 1-2.4-2.4l7.2-7.2"/>',
  trash: '<path d="M4 7h16M9.3 7V4.8h5.4V7"/><path class="f" d="M6.3 7l1 13h9.4l1-13z"/><path d="M10 11v5.5M14 11v5.5"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  left: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
  right: '<path d="M9.5 5.5L16 12l-6.5 6.5"/>',
  up: '<path d="M5.5 14.5L12 8l6.5 6.5"/>',
  go: '<path d="M4 12h15M13.5 6.5L19 12l-5.5 5.5"/>',
  folder: '<path class="f" d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2.2h7.5A2.5 2.5 0 0 1 21 9.7v7.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/><path d="M3 10.5h18"/>',
  share: '<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M5 13.5v5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5v-5"/>',
  download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14"/>',
  search: '<circle class="f" cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>',
  bolt: '<path class="f" d="M13 3L5 13.5h6L10 21l8-10.5h-6z"/>',
  sparkle: '<path class="f" d="M11 3c.6 4.2 2.8 6.4 7 7-4.2.6-6.4 2.8-7 7-.6-4.2-2.8-6.4-7-7 4.2-.6 6.4-2.8 7-7z"/><path d="M18.5 15c.2 1.5 1 2.3 2.5 2.5-1.5.2-2.3 1-2.5 2.5-.2-1.5-1-2.3-2.5-2.5 1.5-.2 2.3-1 2.5-2.5z"/>',
  bulb: '<path class="f" d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/><path d="M9.5 18.5h5M10.5 21h3"/>',
  lock: '<rect class="f" x="5" y="10.5" width="14" height="10" rx="2.2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5M12 14.5v2.5"/>',
  box: '<path class="f" d="M12 3l8 4v10l-8 4-8-4V7z"/><path d="M4 7l8 4 8-4M12 11v10M8 5l8 4"/>',
  puzzle: '<path class="f" d="M5 7.5h3.6a2.2 2.2 0 1 1 4.3 0H16.5V11a2.2 2.2 0 1 1 0 4.3v4.2H5v-4a2.2 2.2 0 1 0 0-4.3z"/>',
  globe: '<circle class="f" cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.2 3.6 8.5s-1.2 6.2-3.6 8.5C9.6 18.2 8.4 15.3 8.4 12S9.6 5.8 12 3.5z"/>',
  data: '<ellipse class="f" cx="12" cy="6" rx="7" ry="2.8"/><path d="M5 6v12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6M5 12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2"/>',
  shield: '<path class="f" d="M12 3l7.5 3v5.5c0 4.6-3.1 8.2-7.5 9.5-4.4-1.3-7.5-4.9-7.5-9.5V6z"/><path d="M8.8 12l2.3 2.3 4.2-4.5"/>',
  note: '<path class="f" d="M6 3.5h8.5L19 8v11.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z"/><path d="M14 3.5v5h5M8.5 12.5h7M8.5 16h5"/>',
  calendar: '<rect class="f" x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  warning: '<path class="f" d="M12 4l9 15.5H3z"/><path d="M12 10v4.3M12 17.1v.2"/>',
  info: '<circle class="f" cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.2"/>',
  star: '<path class="s" d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  target: '<circle class="f" cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle class="s" cx="12" cy="12" r="1.2"/>',
  pause: '<rect class="f" x="6.5" y="5" width="3.6" height="14" rx="1.2"/><rect class="f" x="13.9" y="5" width="3.6" height="14" rx="1.2"/>',
  copy: '<rect class="f" x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/>',
  edit: '<path class="f" d="M4 20l1-4.5L15.5 5a2.1 2.1 0 0 1 3 3L8 18.5z"/><path d="M13.5 7l3 3"/>',
  logout: '<path d="M14 4h4.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H14M10 8l-4 4 4 4M6 12h10"/>',
  hash: '<path d="M9.5 4L8 20M16 4l-1.5 16M4.5 9h15.5M4 15h15.5"/>',
  key: '<circle class="f" cx="8" cy="15" r="4"/><path d="M11 12l8.5-8.5M16 7l2.5 2.5M13.8 9.2l2 2"/>',
  refresh: '<path d="M19.5 9A8 8 0 0 0 5 7.5M4.5 15a8 8 0 0 0 14.5 1.5M19.5 3.5V9H14M4.5 20.5V15H10"/>',
  userplus: '<circle class="f" cx="10" cy="8" r="3.5"/><path d="M3.5 20c.6-3.6 3.2-5.6 6.5-5.6 1.5 0 2.9.4 4 1.2M18 13.5v6M15 16.5h6"/>',
  eye: '<path class="f" d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  upload: '<path d="M12 20V9M7.5 13.5L12 9l4.5 4.5M5 4.5h14"/>',
  wave: '<path d="M3 12h2l2-5 3 10 3-14 3 13 2-4h3"/>',
  hex: '<path class="f" d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><path d="M9.5 10l-2 2 2 2M14.5 10l2 2-2 2"/>',
  mic: '<rect class="f" x="9" y="3" width="6" height="11.5" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6"/>',
  play: '<path class="s" d="M8.5 5.8c0-.9 1-1.5 1.8-1l8.3 5.4c.7.5.7 1.5 0 2l-8.3 5.4c-.8.5-1.8 0-1.8-1z"/>',
  pausef: '<rect class="s" x="6.5" y="5" width="3.8" height="14" rx="1.3"/><rect class="s" x="13.7" y="5" width="3.8" height="14" rx="1.3"/>',
  thumb: '<path class="f" d="M7.5 10.5l3.6-6.2c.4-.7 1.3-.9 2-.5 1 .6 1.4 1.8 1 2.9l-.9 2.8h4.6a2 2 0 0 1 2 2.4l-1.3 6.3a2 2 0 0 1-2 1.6H7.5z"/><rect x="3" y="10.5" width="4.5" height="9.8" rx="1.3"/>',
  question: '<circle class="f" cx="12" cy="12" r="8.5"/><path d="M9.5 9.5a2.6 2.6 0 0 1 5 .9c0 1.7-2.5 2.2-2.5 3.8M12 17.1v.2"/>',
  reply: '<path d="M9.5 6.5L4 12l5.5 5.5"/><path d="M4.5 12H14a6 6 0 0 1 6 6v.5"/>',
  smile: '<circle class="f" cx="12" cy="12" r="8.5"/><path d="M8.3 14a4.3 4.3 0 0 0 7.4 0M9 9.5v.2M15 9.5v.2"/>',
  sun: '<circle class="f" cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path class="f" d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/><path d="M16.5 3.5v3M15 5h3"/>',
  clock: '<circle class="f" cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  // Marca de Tlachialoni: el disco con orificio para mirar, sobre su mango, con destellos.
  mark: '<circle class="f" cx="12" cy="9.5" r="6.3"/><circle cx="12" cy="9.5" r="2.1"/><path d="M12 15.8v5.7M9.6 21.5h4.8M12 1.2v1.1M3.4 9.5H2.3M21.7 9.5h-1.1M5.9 3.4l.8.8M18.1 3.4l-.8.8"/>',
  image: '<rect class="f" x="3.5" y="4.5" width="17" height="15" rx="2.2"/><circle cx="9" cy="9.5" r="1.7"/><path d="M4 17.5l5-5 3.5 3.5 2.5-2.5 5 5"/>',
};

const NS = 'http://www.w3.org/2000/svg';

// icon('flag') -> <svg class="ic ic-flag">. Extra classes: icon('flag', 'big').
export function icon(name, cls = '') {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `ic ic-${name}${cls ? ' ' + cls : ''}`);
  svg.innerHTML = P[name] || P.info;
  return svg;
}

