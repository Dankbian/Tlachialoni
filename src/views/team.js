import { icon } from '../icons.js';
import { h, toast, modal, confirmBox, copy, formBox, fmtDate } from '../ui.js';
import { avatar } from '../app.js';
import * as D from '../directory.js';
import { randomPassword } from '../crypto.js';

const INITIAL = ['Madness14', 'Littlecracker', 'Krane', 'Jul', 'Cyberflamenca'];

// kind 'i' = enlace personal corto; 'join' = directorio completo.
export function inviteUrl(code, kind = 'i') {
  const base = location.protocol === 'file:' ? '' : location.origin + location.pathname;
  return (base || '(abre el index.html y pega:) ') + '#' + kind + '=' + code;
}

export function teamView(app) {
  const el = h('div.page');
  const busy = async (label, fn) => {
    const t = h('div.modal-bg', h('div.card', h('span.spinner'), ' ', label));
    document.body.append(t);
    try { return await fn(); } catch (e) { toast(e.message, 'err', 6000); } finally { t.remove(); }
  };
  const personalUrl = async (u) => inviteUrl(await D.personalInvite(app.dir, u));
  const message = (u, link, p) => `Tlachialoni · ${app.dir.teamName}\nEnlace: ${link}\nUsuario: ${u}\nContraseña: ${p}`;
  const showCreds = async (list, title = 'Credenciales') => {
    const links = await Promise.all(list.map(([u]) => personalUrl(u)));
    const text = list.map(([u, p], i) => message(u, links[i], p)).join('\n\n');
    return modal(title, h('div.col',
      h('div.warn', 'Pásale a cada quien SU mensaje por privado (no en un grupo). Trae su enlace personal, que solo sirve con su usuario y contraseña.'),
      h('table', h('tbody', list.map(([u, p], i) => h('tr', h('td', h('b', u)), h('td.mono', p), h('td', h('button.sm', { onclick: () => copy(message(u, links[i], p), 'Mensaje para ' + u + ' copiado') }, icon('copy'), 'Copiar mensaje')))))),
      list.length > 1 ? h('button', { onclick: () => copy(text, 'Copiado') }, icon('copy'), 'Copiar todos') : null), [{ label: 'Listo', primary: true }]);
  };
  const refreshInvite = async () => { app._invite = app.dir.partial ? null : await D.inviteCode(app.dir); };

  const draw = async () => {
    await refreshInvite();
    const online = app.net.onlineUsers();
    const st = app.store.state;
    const members = Object.entries(app.dir.members).filter(([, m]) => !m.removed);
    const stats = {}; for (const f of st.flags.values()) if (!f.deleted) stats[f.a] = (stats[f.a] || 0) + 1;
    const working = {}; for (const c of st.chals.values()) if (!c.deleted) for (const u of Object.keys(c.working || {})) (working[u] ||= []).push(c.name);
    const missing = INITIAL.filter((u) => !app.dir.members[D.normUser(u)] || app.dir.members[D.normUser(u)].removed);
    let vault = {};
    if (app.dir.partial) {
      el.replaceChildren(h('div.pagehead', h('h2', icon('team'), app.dir.teamName)),
        h('div.card.col', h('h3', icon('link'), 'Esperando el directorio del equipo'),
          h('p.mut', 'Entraste con un enlace personal, que solo trae tu cuenta. La lista completa del equipo (y, si eres admin, el panel de administración) llega en cuanto se conecte cualquier compañero. No tienes que hacer nada.')));
      return;
    }
    if (app.isAdmin) vault = await D.readVault(app.dir, app.session).catch(() => ({}));

    el.replaceChildren(
      h('div.pagehead', h('h2', icon('team'), app.dir.teamName), h('span.pill', `${members.length} miembros`), h('span.grow'),
        app.isAdmin ? h('button.primary', { onclick: addOne }, icon('userplus'), 'Agregar miembro') : null),
      h('div.grid', members.map(([u, m]) => h('div.card',
        h('div.row', avatar(u, 40), h('div.grow', h('b', { style: { color: m.color } }, m.name), m.role === 'admin' ? h('span.pill.gold', { style: { marginLeft: '6px' } }, 'admin') : null,
          h('div', h('span.dot' + (u === app.me || online.has(u) ? '.on' : '')), h('small.mut', u === app.me ? ' tú' : online.has(u) ? ' en línea' : ' desconectado')))),
        h('div.row', { style: { marginTop: '10px', gap: '18px' } }, h('div', h('div.stat', stats[u] || 0), h('small.mut', 'flags'))),
        working[u] ? h('small.mut.working', icon('puzzle'), ' ', working[u].join(', ')) : null,
        app.isAdmin && u !== app.me ? h('div.row', { style: { marginTop: '10px' } },
          h('button.sm', { onclick: () => showCreds([[m.name, vault[u] || '(desconocida)']], 'Credenciales de ' + m.name) }, icon('eye'), 'Ver contraseña'),
          h('button.sm', { title: 'Copia solo el enlace personal (sin contraseña). Sirve para reenviarlo tras rotar la clave.', onclick: async () => copy(await personalUrl(u), 'Enlace de ' + m.name + ' copiado') }, icon('link'), 'Enlace'),
          h('button.sm', { onclick: () => resetPw(u) }, icon('key'), 'Nueva contraseña'),
          h('button.sm.danger', { onclick: () => remove(u) }, icon('trash'), 'Eliminar')) : null))),

      h('div.card.col', { style: { marginTop: '16px' } }, h('h3', icon('link'), 'Enlaces de invitación'),
        h('p.mut', 'Cada miembro tiene su propio enlace corto: solo trae su cuenta, cifrada con su contraseña, y sin usuario+contraseña no sirve de nada. Al entrar, recibe el resto del equipo de cualquier compañero conectado. ',
          app.isAdmin ? 'Lo obtienes con "Copiar mensaje" (al crear la cuenta o en "Ver contraseña") o con el botón "Enlace" de cada miembro.' : 'Lo genera el admin.'),
        app.isAdmin ? h('div.row', h('button', { title: 'Para entrar desde otro dispositivo tuyo', onclick: async () => copy(await personalUrl(app.me), 'Tu enlace copiado') }, icon('copy'), 'Copiar mi enlace personal')) : null,
        h('details.full', h('summary', 'Enlace completo del directorio (avanzado)'),
          h('p.mut', 'Trae el directorio entero firmado (todas las cuentas cifradas, versión ', app.dir.version, ', clave del equipo #', app.dir.epoch, '). Es mucho más largo; úsalo solo si alguien necesita entrar y no hay ningún compañero conectado que le pase el directorio.'),
          h('div.row', h('input.mono', { readOnly: true, value: inviteUrl(app._invite, 'join'), onclick: (e) => e.target.select() }), h('button', { onclick: () => copy(inviteUrl(app._invite, 'join'), 'Enlace completo copiado') }, icon('copy'), 'Copiar'))),
        location.protocol === 'file:' ? h('div.warn', 'Estás abriendo la app como archivo local. Para que el enlace funcione directo, publica el index.html (p. ej. GitHub Pages). Mientras, tus compañeros pueden usar "Pegar enlace de invitación" con el código.') : null),

      app.isAdmin ? h('div.card.col', { style: { marginTop: '16px' } }, h('h3', icon('shield'), 'Panel de admin'),
        missing.length ? h('div.row', h('span.grow', `Faltan cuentas del equipo inicial: ${missing.join(', ')}`), h('button.primary', { onclick: () => createInitial(missing) }, 'Crear esas cuentas')) : h('small.mut', 'Todas las cuentas iniciales existen.'),
        h('div.row', h('button', { onclick: () => resetPw(app.me) }, 'Cambiar MI contraseña'), h('button', { onclick: rotate }, 'Rotar clave del equipo')),
        h('small.mut', 'Cómo funciona: tú creas las cuentas y las contraseñas; nadie puede registrarse solo. Al eliminar a alguien, la clave del equipo se rota y esa persona ya no puede conectarse. Los cambios llegan a los demás por P2P. Si alguien estaba desconectado cuando rotaste la clave, mándale su enlace nuevo con el botón "Enlace".')) : 
      h('div.card', { style: { marginTop: '16px' } }, h('small.mut', 'El admin del equipo es ', h('b', app.name(app.dir.admin)), '. Si necesitas cambiar tu contraseña o agregar a alguien, pídeselo.')));
  };

  const addOne = async () => {
    const v = await formBox('Agregar miembro', [{ name: 'user', label: 'Usuario' }, { name: 'pass', label: 'Contraseña (déjala vacía para generar una segura)' }], 'Crear');
    if (!v) return;
    const pass = v.pass || randomPassword();
    await busy('Creando cuenta…', async () => {
      await app.applyAdminDir(await D.addMember(app.dir, app.session, { username: v.user, password: pass }));
      await refreshInvite(); draw(); showCreds([[v.user.trim(), pass]], 'Cuenta creada');
    });
  };
  const createInitial = async (list) => {
    await busy('Creando cuentas…', async () => {
      const creds = [];
      let dir = app.dir;
      for (const u of list) { const p = randomPassword(); dir = await D.addMember(dir, app.session, { username: u, password: p }); creds.push([u, p]); }
      await app.applyAdminDir(dir); await refreshInvite(); draw(); showCreds(creds, 'Cuentas creadas');
    });
  };
  const resetPw = async (u) => {
    const self = u === app.me;
    const v = await formBox(self ? 'Cambiar mi contraseña' : 'Nueva contraseña para ' + app.name(u), [{ name: 'pass', label: self ? 'Nueva contraseña (mín. 10)' : 'Contraseña (vacía = generar)', type: self ? 'password' : 'text' }], 'Cambiar');
    if (!v) return;
    if (self && v.pass.length < 10) return toast('Mínimo 10 caracteres', 'err');
    const pass = v.pass || randomPassword();
    await busy('Actualizando…', async () => {
      await app.applyAdminDir(await D.resetPassword(app.dir, app.session, u, pass));
      draw(); if (!self) showCreds([[app.name(u), pass]], 'Contraseña nueva'); else toast('Contraseña cambiada', 'ok');
    });
  };
  const remove = async (u) => {
    if (!(await confirmBox(`¿Eliminar a ${app.name(u)} del equipo? Se rotará la clave del equipo y ya no podrá conectarse. (Lo que ya descargó sigue en su compu.)`, 'Eliminar'))) return;
    await busy('Rotando clave del equipo…', async () => {
      await app.applyAdminDir(await D.removeMember(app.dir, app.session, u), true);
      draw(); toast('Miembro eliminado. Si alguien estaba desconectado, mándale el enlace de invitación nuevo.', 'ok', 8000);
    });
  };
  const rotate = async () => {
    if (!(await confirmBox('Rotar la clave del equipo genera una nueva clave de sala. Los conectados se actualizan solos; los desconectados necesitarán el enlace nuevo. ¿Continuar?', 'Rotar', false))) return;
    await busy('Rotando…', async () => { await app.applyAdminDir(await D.rotateKey(app.dir, app.session), true); draw(); toast('Clave rotada', 'ok'); });
  };

  return { el, mount: draw, update: (k) => { if (k !== 'presence' && !el.querySelector('input:focus')) draw(); } };
}
