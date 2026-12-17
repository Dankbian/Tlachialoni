import { icon } from '../icons.js';
import { h, toast, confirmBox, copy, pickFile, modal } from '../ui.js';
import { parseTurn, testTurn, runDiagnostics } from '../netcheck.js';
import { kvSet } from '../db.js';
import { wipeAll } from '../db.js';
import { DEFAULT_FLAG_RE, download } from '../tools/common.js';

export function settingsView(app, params) {
  const el = h('div.page');
  const netBox = h('div');
  const drawNet = () => {
    const peers = [...app.net.peers.entries()];
    const relays = app.net.relayInfo();
    netBox.replaceChildren(
      h('table.kv', h('tbody',
        h('tr', h('td', 'Estado'), h('td', app.net.status)),
        h('tr', h('td', 'Sala'), h('td', `${app.dir.teamId}-e${app.session.epoch}`)),
        h('tr', h('td', 'Conexiones directas'), h('td', peers.length ? peers.map(([id, p]) => `${app.name(p.user)} (${id.slice(0, 6)})`).join(', ') : 'ninguna')),
        h('tr', h('td', 'Relays de señalización'), h('td', relays.length ? `${relays.filter((r) => r.open).length}/${relays.length} abiertos` : '—')),
        app.net.lastError ? h('tr', h('td', 'Último error'), h('td', app.net.lastError)) : null,
        h('tr', h('td', 'Operaciones guardadas'), h('td', String(app.store.ops.size))))),
      h('div.row', h('button.sm', { onclick: async () => { await app.restartNet(); toast('Reconectando…'); } }, icon('refresh'), 'Reconectar'),
        h('button.sm.primary', { onclick: () => runDiagnostics(app) }, icon('bolt'), 'Diagnosticar conexión')));
  };
  const flagRe = h('input.mono', { value: app.settings.flagRe || '', placeholder: DEFAULT_FLAG_RE });
  const turnBox = h('div.col');
  const drawTurn = () => {
    const mine = app.settings.turn?.urls ? app.settings.turn : null, team = app.teamTurn();
    const eff = app.effectiveTurn();
    turnBox.replaceChildren(
      h('div.turnstate' + (eff ? '.on' : ''), icon(eff ? 'check' : 'info'), h('div',
        eff ? [h('b', mine ? 'Usando tu TURN propio' : 'Usando el TURN del equipo'), h('div.mono.small', eff.urls)] : [h('b', 'Sin TURN'), h('div.small', 'Funciona en la mayoría de redes. Si alguien no logra conectarse (datos móviles, redes escolares o de oficina), configura uno.')])),
      h('div.row',
        h('button.sm.primary', { onclick: () => turnWizard(app).then(drawTurn) }, icon('sparkle'), eff ? 'Cambiar TURN' : 'Configurar TURN'),
        mine ? h('button.sm', { onclick: async () => { await app.saveSettings({ turn: null }); await app.restartNet(); drawTurn(); toast(team ? 'Ahora usas el TURN del equipo' : 'TURN quitado', 'ok'); } }, icon('close'), 'Quitar el mío') : null,
        team && app.dir.members[app.me]?.role === 'admin' ? h('button.sm.danger', { onclick: async () => { if (await confirmBox('¿Quitar el TURN compartido con todo el equipo?')) { await app.store.create('cfg.set', { id: 'team', f: { turn: null } }); drawTurn(); } } }, icon('trash'), 'Quitar el del equipo') : null));
  };
  drawTurn();
  const themeSel = h('div.seg', [['auto', 'Automático', 'refresh'], ['day', 'Día', 'sun'], ['night', 'Noche', 'moon']].map(([k, l, ic]) =>
    h('button' + ((app.settings.theme || 'auto') === k ? '.act' : ''), { onclick: async (e) => { const btn = e.currentTarget; for (const x of btn.parentNode.children) x.classList.toggle('act', x === btn); await app.saveSettings({ theme: k }); } }, icon(ic), l)));
  const relays = h('textarea.mono', { rows: 2, value: app.settings.relays || '', placeholder: 'wss://relay1…  wss://relay2… (vacío = relays por defecto de Trystero)' });
  const notify = h('input', { type: 'checkbox', checked: !!app.settings.notify });

  const save = async () => {
    if (flagRe.value) { try { new RegExp(flagRe.value); } catch { return toast('Regex inválida', 'err'); } }
    const prevNet = JSON.stringify(app.settings.relays || '');
    await app.saveSettings({ flagRe: flagRe.value.trim(), relays: relays.value.trim(), notify: notify.checked });
    if (notify.checked && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
    if (prevNet !== JSON.stringify(app.settings.relays || '')) await app.restartNet();
    toast('Ajustes guardados', 'ok');
  };

  const exportBackup = () => {
    // El tipo 'tlachialoyan-backup' se conserva para que los respaldos viejos y nuevos sean compatibles.
    download(JSON.stringify({ kind: 'tlachialoyan-backup', v: 1, at: Date.now(), dir: app.dir, ops: app.store.exportOps() }), `tlachialoni_respaldo_${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
  };
  const importBackup = async () => {
    const f = await pickFile('.json,application/json'); if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (data.kind !== 'tlachialoyan-backup') throw new Error('No es un respaldo de Tlachialoni');
      if (data.dir) await app.receiveDir(data.dir); // solo se aplica si la firma y la versión son válidas
      const fresh = await app.store.receive(data.ops || []);
      toast(`Importadas ${fresh.length} operaciones nuevas (las firmas inválidas se descartan)`, 'ok', 5000);
    } catch (e) { toast('Error: ' + e.message, 'err'); }
  };

  el.append(
    h('div.pagehead', h('h2', icon('settings'), 'Ajustes')),
    h('div.grid', { style: { gridTemplateColumns: 'repeat(auto-fill,minmax(380px,1fr))' } },
      h('div.card.col', h('h3', icon('globe'), 'Red P2P'), netBox,
        h('small.mut', 'La app se conecta directo entre navegadores (WebRTC). Para encontrarse usa relays públicos de Nostr solo como "punto de encuentro" (los mensajes de señalización van cifrados con la clave del equipo). Los datos nunca pasan por un servidor.')),
      h('div.card.form', h('h3', icon('settings'), 'Preferencias'),
        h('label', h('span', 'Apariencia'), themeSel, h('small.mut', 'Automático sigue el modo claro u oscuro de tu sistema.')),
        h('label', h('span', 'Regex de flag por defecto'), flagRe, h('small.mut', 'Se usa si el CTF no define su propio formato.')),
        h('label.row', notify, h('span', 'Notificaciones del escritorio (menciones, ayuda, cierres de CTF)')),
        h('label', h('span', 'Relays Nostr personalizados'), relays),
        h('button.primary', { onclick: save }, 'Guardar')),
      h('div.card.col', h('h3', icon('link'), 'Servidor TURN (opcional)'),
        h('small.mut', 'Cuando dos compañeros no logran conexión directa, un TURN reenvía el tráfico (sigue cifrado de punta a punta). El asistente lo prueba antes de guardarlo.'),
        turnBox),
      h('div.card.col', h('h3', icon('data'), 'Datos'),
        h('small.mut', 'Cada miembro guarda una copia completa en su navegador. Haz respaldos de vez en cuando.'),
        h('div.row', h('button', { onclick: exportBackup }, icon('download'), 'Exportar respaldo'), h('button', { onclick: importBackup }, icon('upload'), 'Importar respaldo')),
        h('h3', { style: { marginTop: '10px' } }, icon('key'), 'Sesión'),
        h('div.row', h('span.grow', 'Conectado como ', h('b', app.name(app.me))), h('button', { onclick: () => app.logout() }, icon('logout'), 'Cerrar sesión')),
        h('button.danger', { onclick: async () => { if (await confirmBox('Esto borra TODO lo guardado en este navegador (mensajes, CTFs, archivos, sesión). Si nadie más tiene copia, se pierde. ¿Seguro?', 'Borrar todo')) { await app.net.stop(); await wipeAll(); localStorage.clear(); location.reload(); } } }, 'Borrar datos de este navegador'))));
  drawNet();
  return { el, update: (k) => { drawNet(); if (k === 'data') drawTurn(); } };
}

// Asistente TURN: pegar los datos del proveedor, probarlos y decidir si son solo míos o del equipo.
async function turnWizard(app) {
  const cur = app.effectiveTurn();
  const paste = h('textarea.mono', { rows: 6, placeholder: 'Pega aquí lo que te da el proveedor. Sirve:\n• el JSON de iceServers (Metered, Cloudflare, Twilio…)\n• o una URL turn:host:puerto y abajo usuario y credencial' });
  const user = h('input', { placeholder: 'usuario (si no viene en lo pegado)' });
  const cred = h('input', { type: 'password', placeholder: 'credencial' });
  if (cur) { paste.value = cur.urls; user.value = cur.username || ''; cred.value = cur.credential || ''; }
  const result = h('div.col');
  const isAdmin = app.dir.members[app.me]?.role === 'admin';
  let tested = null;
  const test = async () => {
    let t; try { t = parseTurn(paste.value, user.value, cred.value); } catch (e) { result.replaceChildren(h('div.err', e.message)); return null; }
    result.replaceChildren(h('div.row', h('span.spinner'), h('span', 'Probando ' + t.urls + ' …')));
    const r = await testTurn(t);
    result.replaceChildren(r.ok ? h('div.ok', h('b', 'Funciona. '), `El servidor entregó una ruta de reenvío en ${r.ms} ms (${r.addr}).`) : h('div.err', h('b', 'No respondió. '), r.why));
    tested = r.ok ? t : null;
    return tested;
  };
  const steps = h('ol.steps',
    h('li', 'Crea una cuenta gratis en un proveedor TURN (Metered Open Relay, Cloudflare Calls, ExpressTURN…).'),
    h('li', 'Copia el bloque de "iceServers" o la URL con usuario y credencial.'),
    h('li', 'Pégalo aquí y pulsa ', h('b', 'Probar'), '. Solo se guarda si funciona.'));
  const r = await modal('Configurar TURN', h('div.form', steps, paste, h('div.row', h('div.grow', user), h('div.grow', cred)), h('button', { onclick: test, type: 'button' }, icon('bolt'), 'Probar'), result,
    h('small.mut', isAdmin ? 'Si lo compartes con el equipo, viaja firmado en el registro y todos lo usan (salvo quien tenga uno propio). La credencial la ve cualquier miembro.' : 'Solo el admin puede compartirlo con todo el equipo; tú puedes usarlo para ti.')),
  [{ label: 'Cancelar', value: () => null },
    { label: 'Usar solo yo', value: async () => ((tested || (await test())) ? 'me' : undefined) },
    ...(isAdmin ? [{ label: 'Compartir con el equipo', primary: true, value: async () => ((tested || (await test())) ? 'team' : undefined) }] : [])]);
  if (!r || !tested) return;
  if (r === 'me') { await app.saveSettings({ turn: tested }); await app.restartNet(); toast('TURN guardado para este dispositivo', 'ok'); }
  if (r === 'team') { await app.store.create('cfg.set', { id: 'team', f: { turn: tested } }); toast('TURN compartido con el equipo', 'ok'); }
}
