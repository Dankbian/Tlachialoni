// Logo oficial del equipo (incrustado en el HTML al compilar).
import logoFull from './assets/logo700.webp';
import emblem from './assets/emblem256.webp';
import emblemSm from './assets/emblem96.webp';

export const LOGO_FULL = logoFull;
export const EMBLEM = emblem;
export const EMBLEM_SM = emblemSm;
export const logoImg = (cls = '') => `<img class="${cls}" src="${logoFull}" alt="Tlachialoyan CTF Team — Tlanextia in tlein tlatiuh">`;

// Logotipo de la plataforma (Tlachialoni) y su emblema solo, para espacios chicos.
import platLogo from './assets/tlachialoni-logo.webp';
import platEmblem from './assets/tlachialoni-emblema.webp';
export const PLAT_LOGO = platLogo;
export const PLAT_EMBLEM = platEmblem;
