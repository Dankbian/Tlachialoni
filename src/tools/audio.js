// Espectrograma (mensajes ocultos en audio) y forma de onda.
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ar = re[i + j], ai = im[i + j], br = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci, bi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
        re[i + j] = ar + br; im[i + j] = ai + bi; re[i + j + len / 2] = ar - br; im[i + j + len / 2] = ai - bi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}
// Mapa de color tipo "inferno"
const STOPS = [[0, 0, 4], [40, 11, 84], [101, 21, 110], [159, 42, 99], [212, 72, 66], [245, 125, 21], [250, 193, 39], [252, 255, 164]];
function cmap(t) { t = Math.max(0, Math.min(1, t)) * (STOPS.length - 1); const i = Math.floor(t), f = t - i; const a = STOPS[i], b = STOPS[Math.min(i + 1, STOPS.length - 1)]; return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]; }

export async function decodeAudio(bytes) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  try { return await ctx.decodeAudioData(bytes.slice().buffer); } finally { ctx.close(); }
}

export function spectrogram(buf, canvas, { size = 2048, channel = 0, maxFreq = 0, log = false, floor = -100 } = {}) {
  const data = channel === 'mix' && buf.numberOfChannels > 1
    ? (() => { const a = buf.getChannelData(0), b = buf.getChannelData(1); const m = new Float32Array(a.length); for (let i = 0; i < a.length; i++) m[i] = (a[i] + b[i]) / 2; return m; })()
    : buf.getChannelData(Math.min(+channel || 0, buf.numberOfChannels - 1));
  const maxCols = 2400;
  const hop = Math.max(size / 8, Math.ceil((data.length - size) / maxCols));
  const cols = Math.max(1, Math.floor((data.length - size) / hop));
  const nyq = buf.sampleRate / 2; const fMax = maxFreq > 0 ? Math.min(maxFreq, nyq) : nyq;
  const bins = Math.floor((size / 2) * (fMax / nyq));
  const H = Math.min(bins, 1000);
  canvas.width = cols; canvas.height = H;
  const ctx = canvas.getContext('2d'); const img = ctx.createImageData(cols, H);
  const win = new Float32Array(size); for (let i = 0; i < size; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
  const re = new Float32Array(size), im = new Float32Array(size);
  const mags = new Float32Array(cols * bins); let peak = -Infinity;
  for (let c = 0; c < cols; c++) {
    const o = c * hop;
    for (let i = 0; i < size; i++) { re[i] = (data[o + i] || 0) * win[i]; im[i] = 0; }
    fft(re, im);
    for (let k = 0; k < bins; k++) { const v = 20 * Math.log10(Math.hypot(re[k], im[k]) + 1e-9); mags[c * bins + k] = v; if (v > peak) peak = v; }
  }
  for (let y = 0; y < H; y++) {
    const frac = 1 - y / (H - 1 || 1);
    const k = log ? Math.min(bins - 1, Math.floor(Math.pow(bins, frac) - 1)) : Math.min(bins - 1, Math.floor(frac * (bins - 1)));
    for (let c = 0; c < cols; c++) {
      const v = (mags[c * bins + Math.max(0, k)] - peak - floor) / -floor;
      const [r, g, b] = cmap(v); const p = (y * cols + c) * 4;
      img.data[p] = r; img.data[p + 1] = g; img.data[p + 2] = b; img.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return { cols, H, fMax, duration: buf.duration };
}

export function waveform(buf, canvas) {
  const d = buf.getChannelData(0); const W = canvas.width = 1600, H = canvas.height = 140;
  const ctx = canvas.getContext('2d'); ctx.fillStyle = '#1f1f1f'; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#f0a818'; ctx.beginPath();
  const step = Math.max(1, Math.floor(d.length / W));
  for (let x = 0; x < W; x++) { let mn = 1, mx = -1; for (let i = x * step; i < (x + 1) * step && i < d.length; i++) { if (d[i] < mn) mn = d[i]; if (d[i] > mx) mx = d[i]; } ctx.moveTo(x, (1 - mx) * H / 2); ctx.lineTo(x, (1 - mn) * H / 2); }
  ctx.stroke();
}
