// Diagnóstico de conexión y prueba de servidores TURN, todo desde el navegador.
import { h, modal } from './ui.js';
import { icon } from './icons.js';

// Acepta el JSON de iceServers de un proveedor (objeto, lista o {iceServers:[…]}) o URLs sueltas.
export function parseTurn(text, user = '', cred = '') {
  text = String(text || '').trim();
  if (!text) throw new Error('Pega la configuración del proveedor o una URL turn:');
  let urls = [], username = user.trim(), credential = cred;
  if (/^[[{]/.test(text)) {
    let j; try { j = JSON.parse(text); } catch { throw new Error('El JSON pegado no es válido'); }
    const list = Array.isArray(j) ? j : j.iceServers ? j.iceServers : [j];
    for (const s of list) {
      const u = [].concat(s.urls || s.url || []);
      const turnish = u.filter((x) => /^turns?:/i.test(x));
      if (!turnish.length) continue;
      urls.push(...turnish);
      if (s.username && !username) username = s.username;
      if (s.credential && !credential) credential = s.credential;
    }
  } else {
    urls = text.split(/[\s,]+/).filter(Boolean);
  }
  urls = [...new Set(urls)];
  const bad = urls.find((u) => !/^turns?:[^\s]+$/i.test(u));
  if (bad) throw new Error(`"${bad}" no parece una URL TURN (debe empezar con turn: o turns:)`);
  if (!urls.length) throw new Error('No encontré ninguna URL turn: en lo que pegaste');
  if (!username || !credential) throw new Error('Falta el usuario o la credencial del TURN');
  return { urls: urls.join(', '), username, credential };
}

// Junta candidatos ICE con una configuración dada, hasta que termine o venza el tiempo.
async function gather(config, ms = 6000) {
  const pc = new RTCPeerConnection(config);
  const cands = []; const t0 = performance.now();
  pc.createDataChannel('x');
  const done = new Promise((res) => {
    pc.onicecandidate = (e) => { if (e.candidate?.candidate) cands.push({ c: e.candidate, ms: Math.round(performance.now() - t0) }); else if (!e.candidate) res(); };
    setTimeout(res, ms);
  });
  let errors = [];
  pc.onicecandidateerror = (e) => errors.push(`${e.errorCode || ''} ${e.errorText || ''}`.trim());
  await pc.setLocalDescription(await pc.createOffer());
  await done;
  pc.close();
  return { cands, errors };
}

export async function testTurn(t) {
  try {
    const { cands, errors } = await gather({ iceServers: [{ urls: t.urls.split(',').map((s) => s.trim()), username: t.username, credential: t.credential }], iceTransportPolicy: 'relay' }, 8000);
    const r = cands.find((x) => x.c.type === 'relay' || / typ relay /.test(x.c.candidate));
    if (r) return { ok: true, ms: r.ms, addr: r.c.address || r.c.candidate.split(' ')[4] };
    return { ok: false, why: errors.length ? 'El servidor rechazó la conexión: ' + [...new Set(errors)].join('; ') + '. Revisa usuario y credencial.' : 'No llegó ninguna ruta de reenvío en 8 s. Revisa la URL y el puerto, o que tu red no bloquee ese puerto (prueba turns: en el 443).' };
  } catch (e) { return { ok: false, why: e.message }; }
}

// Ventana de diagnóstico: revisa paso a paso y da consejos concretos.
export async function runDiagnostics(app) {
  const list = h('div.diag');
  const advice = h('div.col');
  const row = (label) => { const st = h('span.dstate.wait', h('span.spinner')); const detail = h('small.mut'); const r = h('div.drow', st, h('div.grow', h('b', label), h('div', detail))); list.append(r); return (ok, text) => { st.className = 'dstate ' + (ok === true ? 'd-ok' : ok === false ? 'd-bad' : 'd-warn'); st.replaceChildren(icon(ok === true ? 'check' : ok === false ? 'close' : 'warning')); detail.textContent = text; }; };
  modal('Diagnóstico de conexión', h('div.col', list, advice), [{ label: 'Cerrar', primary: true, value: () => true }]);
  const tips = [];

  const r1 = row('Contexto seguro (HTTPS o localhost)');
  r1(window.isSecureContext, window.isSecureContext ? location.origin : 'Abre la página por HTTPS: sin eso el navegador bloquea WebRTC y el cifrado.');
  if (!window.isSecureContext) tips.push('Usa la versión publicada con https:// (GitHub Pages lo da gratis).');

  const r2 = row('WebRTC disponible');
  const hasRtc = typeof RTCPeerConnection === 'function';
  r2(hasRtc, hasRtc ? 'El navegador soporta conexiones directas.' : 'Este navegador o una extensión bloquea WebRTC.');
  if (!hasRtc) tips.push('Desactiva extensiones que bloqueen WebRTC (algunas de privacidad lo hacen) o prueba otro navegador.');

  const local = app.netSettings().localMode;
  const r3 = row('Relays de señalización (Nostr)');
  if (local) r3(null, 'Modo ?local: solo se conectan pestañas de este navegador, no se usan relays.');
  else {
    const rel = app.net.relayInfo(); const open = rel.filter((r) => r.open).length;
    r3(open > 0 ? true : false, rel.length ? `${open} de ${rel.length} abiertos` : 'Aún no se abre ninguno');
    if (!open) tips.push('Ningún relay respondió: tu red podría bloquear WebSockets. Prueba con datos móviles o pon relays propios en Ajustes.');
  }

  const r4 = row('Dirección pública (STUN)');
  let natOk = false;
  if (hasRtc) {
    const { cands } = await gather({ iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] }, 5000);
    const srflx = cands.filter((x) => x.c.type === 'srflx' || / typ srflx /.test(x.c.candidate));
    const ports = new Set(srflx.map((x) => x.c.port));
    natOk = srflx.length > 0;
    if (!srflx.length) { r4(false, 'No se obtuvo dirección pública: la red bloquea UDP. Sin un TURN (idealmente turns: en el puerto 443) no podrás conectarte con gente de fuera.'); tips.push('Tu red bloquea UDP: configura un TURN con turns: en el puerto 443.'); }
    else if (ports.size > 1) { r4(null, `Hay dirección pública, pero el NAT cambia de puerto (${ports.size} distintos): puede fallar con otros NAT estrictos.`); tips.push('Tu NAT es estricto: si alguien no logra conectarse contigo, un TURN lo resuelve.'); }
    else r4(true, 'Tu red permite conexiones directas.');
  } else r4(false, 'Sin WebRTC no se puede probar.');

  const turn = app.effectiveTurn();
  const r5 = row('Servidor TURN');
  if (!turn) r5(null, natOk ? 'No configurado (normalmente no hace falta).' : 'No configurado y tu red lo necesitaría.');
  else { const t = await testTurn(turn); r5(t.ok, t.ok ? `Responde en ${t.ms} ms` : t.why); if (!t.ok) tips.push('El TURN configurado no responde: revísalo en Ajustes > Servidor TURN.'); }

  const r6 = row('Compañeros');
  const peers = app.net.peers.size, pend = app.net.pending?.size || 0;
  const online = app.net.onlineUsers();
  r6(peers ? true : null, peers ? `Conectado con ${[...online].map((u) => app.name(u)).join(', ')}` : pend ? `${pend} en espera de reconocerse (llega el directorio en segundos)` : 'Nadie más en línea en este momento.');
  if (!peers && !pend) tips.push('Si un compañero está en línea y no aparece, ambos abran este diagnóstico: el que tenga un problema en rojo es quien debe usar TURN.');

  advice.replaceChildren(tips.length ? h('div.warn', h('b', 'Qué hacer'), h('ul', tips.map((t) => h('li', t)))) : h('div.ok', 'Todo en orden.'));
}
