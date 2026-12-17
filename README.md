# Tlachialoni — plataforma P2P del Tlachialoyan CTF Team

*Tlachialoni* (náhuatl): "instrumento para mirar", el disco con un orificio para observar que porta Tezcatlipoca.
*Tlachialoyan* (náhuatl): "mirador, lugar desde donde se observa". Es el nombre del equipo.

Tlachialoni es la plataforma que usa el equipo para jugar CTFs: chat, registro de CTFs, retos y flags, y herramientas forenses. Todo es **peer-to-peer**: no hay servidor ni base de datos central, así que no cuesta nada.

## Qué incluye

**Espacio de trabajo**
- **Chat** con canal `#general` y un canal por cada CTF. Se pueden adjuntar archivos (se pasan P2P, hasta 64 MB), mandar **notas de voz** (hasta 5 minutos, unos 200 KB por minuto) y detecta flags automáticamente en los mensajes.
  - **Responder** a un mensaje (la cita lleva al original), **@menciones** con autocompletado (`@todos` avisa a todo el equipo; si te mencionan te llega aviso aunque estés en otra sección) y **reacciones** con iconos propios.
  - Se ve quién **está escribiendo** en el canal.
- **Mensajes directos** entre miembros, **cifrados de extremo a extremo**: texto, archivos, imágenes y notas de voz. Se abren desde el chat (sección "Mensajes directos") o haciendo clic en un compañero en la barra lateral.
- **CTFs**: nombre, URL, fechas, formato de flag (regex) y notas compartidas.
  - **Cuenta regresiva** en la barra lateral y en el encabezado del CTF, con avisos al empezar, a 1 hora y a 15 minutos del cierre (y notificación de escritorio si la activas).
- **Retos** por CTF, en **lista** o en **tablero** tipo kanban (Pendiente / En progreso / Resuelto / Descartado): arrastra una tarjeta a otra columna para cambiar su estado. Al resolverlo queda registrado quién y cuándo.
  - **Pedir ayuda**: marca el reto con una nota de en qué te atoraste. El equipo recibe un aviso, el reto se resalta en rojo y tu nombre aparece en la barra lateral hasta que lo apagues o se resuelva.
  - **Ya se probó**: lista de intentos por reto con su resultado (no funcionó / da una pista / funcionó), para que nadie repita lo mismo.
  - **Notas en tiempo real**: varios pueden escribir a la vez en las notas del reto y del CTF sin pisarse (CRDT con Yjs). Se ve quién está editando y quién más está viendo el reto.
- **Flags**: quién la encontró, cuándo, en qué reto. Botón para copiarlas todas.
- **Resumen del CTF**: retos y puntos, gráfica de puntos acumulados en el tiempo, avance por categoría, aporte de cada miembro y línea de tiempo.
- **Exportar writeup**: Markdown solo, o **ZIP** con el writeup (notas, lo que se probó, flags, discusiones de cada reto) más las imágenes y archivos compartidos en la carpeta `adjuntos/`.
- **Búsqueda global** (`Ctrl+K`): retos, CTFs, flags, notas, intentos y mensajes; Enter te lleva al lugar exacto.
- **Equipo**: quién está en línea, en qué reto anda o está viendo cada quien, y quién pide ayuda.
- **Modo noche** (Ajustes → Apariencia): automático según el sistema, día o noche.

**Herramientas** (corren dentro del navegador; los archivos no salen de tu compu a menos que los compartas)
| Herramienta | Equivale a |
|---|---|
| Resumen | `file`, hashes MD5/SHA, entropía, pistas automáticas |
| Metadatos | `exiftool` (EXIF, GPS, XMP, IPTC, ICC), chunks PNG con verificación de CRC, segmentos JPEG, comentarios GIF, info de PDF |
| Arreglar dimensiones PNG | fuerza bruta de ancho/alto con el CRC del IHDR |
| Binwalk / Carving | `binwalk` + extracción, datos después de IEND/EOI, listar y extraer ZIP |
| Strings | `strings` ASCII y UTF-16LE, filtro con regex |
| Hex | visor hex con búsqueda e ir a offset |
| Estego imagen | `stegsolve` (planos de bits, canales, mapa de color aleatorio) + `zsteg` (extracción LSB y escaneo automático). PNG y BMP se leen bit a bit **exactos** |
| Audio | espectrograma, forma de onda, LSB de muestras WAV |
| Decodificador | mini CyberChef: Base64/32/58, hex, binario, ROT, Atbash, XOR, Vigenère, Morse, Bacon, zlib/gzip, JWT, URL… encadenables, botón **Magia**, fuerza bruta César y XOR |
| Hashes | MD5/SHA/CRC32, identificador de hashes, crackeo con wordlist |

Lo que el navegador **no** puede hacer (usen sus terminales): steghide/stegseek (JPEG), volatility, Wireshark completo, hashcat/john con listas grandes, ejecutar binarios.

## Cuentas: solo el admin las crea

No hay registro público. El admin (Dankbian):
1. Abre la app y elige **Crear el equipo (solo admin, una vez)**.
2. En **Equipo → Panel de admin** presiona **Crear esas cuentas** (Madness14, Littlecracker, Krane, Jul, Cyberflamenca). Se generan contraseñas seguras.
3. A cada quien le manda **por privado** el mensaje que se copia con "Copiar mensaje": su **enlace personal** (unos 500 caracteres) + usuario + contraseña.

El enlace personal solo trae la cuenta de esa persona. Al entrar, recibe la lista completa del equipo de cualquier compañero conectado; mientras tanto ya puede chatear. Si nadie está en línea y lo necesita ya, en Equipo está el **enlace completo del directorio** (mucho más largo) como opción avanzada.

El admin también puede agregar gente, poner contraseñas nuevas, ver contraseñas y eliminar miembros. Al eliminar a alguien se **rota la clave del equipo** y esa persona ya no se puede conectar.

> **Importante:** la contraseña del admin no se puede recuperar (no hay servidor). Guárdala en un gestor de contraseñas y haz respaldos (Ajustes → Exportar respaldo).

## Cómo funciona lo P2P (y por qué sí es viable)

- Los navegadores se conectan **directo entre sí** con WebRTC (lo mismo que usan las videollamadas).
- Para *encontrarse* usan relays públicos y gratuitos de Nostr solo como punto de encuentro (librería [Trystero](https://github.com/dmotz/trystero)). Esos mensajes de señalización van **cifrados con la clave del equipo**; los relays no ven chats, flags ni archivos.
- Cada miembro guarda **una copia completa** de todo en su navegador (IndexedDB). Al conectarse, los navegadores comparan qué le falta a cada quien y se sincronizan.
- Cada operación (mensaje, flag, reto…) va **firmada** con la clave del autor, así nadie puede hacerse pasar por otro.

**Limitaciones reales:**
- Para recibir lo nuevo tiene que haber **al menos otro compañero en línea** al mismo tiempo. Si todos cierran la pestaña, nada se pierde, pero no se sincroniza hasta que dos coincidan. Truco: dejar una compu vieja o Raspberry Pi con la app abierta como "nodo siempre encendido".
- Algunas redes (datos móviles, redes universitarias con NAT estricto) bloquean conexiones directas. Para saber si es tu caso: **Ajustes → Diagnosticar conexión** revisa HTTPS, WebRTC, relays, si tu red permite conexión directa (STUN), el TURN y los compañeros, y dice qué hacer.
- Si hace falta un **TURN**, el asistente de **Ajustes → Servidor TURN** acepta lo que te da el proveedor (el JSON de `iceServers` o la URL con usuario y credencial), lo **prueba** y solo lo guarda si funciona. Puede quedar solo para ti o, si eres admin, **compartirse con todo el equipo** (viaja firmado; la credencial la ve cualquier miembro). Un TURN propio tiene prioridad sobre el del equipo.
- Si alguien estaba desconectado cuando el admin eliminó a un miembro (rotación de clave), necesita su **enlace personal nuevo** (botón "Enlace" en su tarjeta, en Equipo).

## Seguridad (resumen)

- El enlace personal trae solo la cuenta de esa persona: la clave del equipo y su clave de firma, cifradas con AES-GCM usando una clave derivada de **su** contraseña (PBKDF2-SHA256, 600 000 iteraciones), más una huella de la clave del admin. El directorio que llega después por P2P solo se acepta si lo firmó ese admin.
- Los archivos y notas de voz que llegan de otro compañero se comprueban contra su huella SHA-256 antes de guardarse.
- Los mensajes directos se cifran con AES-GCM usando una clave que solo comparten las dos personas: ECDH P-256 entre la clave de uno y la clave pública del otro (las del directorio firmado), pasada por HKDF. Los archivos privados llevan además su propia clave, que solo viaja dentro del mensaje cifrado. El resto del equipo guarda y reenvía esos mensajes (así llegan aunque el destinatario se conecte después) pero solo puede ver **quién le escribió a quién y cuándo**, no el contenido. Las reacciones están desactivadas en privado para no filtrar nada.
- Sin usuario + contraseña válidos no se puede descifrar la clave del equipo, y sin ella no se puede entrar a la sala P2P.
- Solo el admin puede cambiar el directorio (agregar/eliminar gente); los demás verifican su firma.
- Lo que un miembro eliminado ya había descargado sigue en su compu (eso no se puede revocar en ningún sistema).

## Publicarla gratis (GitHub Pages)

La app entera es un solo archivo: `docs/index.html`.

1. Crea un repositorio en GitHub y sube esta carpeta.
2. En el repo: **Settings → Pages → Build and deployment → Deploy from a branch → `main` / `/docs`**.
3. Abre `https://TU-USUARIO.github.io/TU-REPO/`. Esa es la dirección que se comparte en los enlaces de invitación.

También funciona abriendo `docs/index.html` directamente desde el disco, pero los enlaces de invitación funcionan mejor desde una URL https.

## Desarrollo

```bash
npm install
npm run build      # genera docs/index.html
npm run dev        # build sin minificar + servidor local en :4777
```

Para probar varios usuarios en el mismo navegador: `http://localhost:4777/?local=1&profile=ana` y `?local=1&profile=beto` en otra pestaña (usa BroadcastChannel en vez de WebRTC y una base de datos separada por perfil).

Estructura:
```
src/
  crypto.js      claves, cifrado y firmas (WebCrypto)
  directory.js   cuentas, invitaciones, rotación de clave
  store.js       registro de operaciones firmadas (CRDT simple)
  net.js         P2P con Trystero (WebRTC + Nostr)
  netcheck.js    diagnóstico de conexión y prueba de servidores TURN
  notes.js       notas en tiempo real (Yjs sobre el registro firmado)
  views/         chat, CTFs (lista, tablero, resumen), búsqueda, herramientas, equipo, ajustes
  tools/         metadatos, carving, estego, audio, decodificador
```
# Tlachialoni
# Tlachialoni
