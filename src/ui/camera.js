// Appareil photo : flux vidéo, photo en pleine finesse, flash, grossissement, et reprise quand iOS coupe l'image.
const bad = (code, e) => Object.assign(new Error((e && e.message) || code), { code });

export class Camera {
  constructor(video) {
    this.video = video; this.turn = 0; this.light = false; this.zoom = 1; this.frames = !('ImageCapture' in window); this.last = 0;
    this.mini = document.createElement('canvas'); this.g = this.mini.getContext('2d', { willReadFrequently: true });
  }
  get on() { return !!(this.track && this.track.readyState === 'live'); }

  async start() {
    const md = navigator.mediaDevices; if (!md || !md.getUserMedia) throw bad('sans-camera');
    this.stop(); const turn = ++this.turn;
    // Avec de vraies photos, un flux léger en 4:3 suffit ; sinon c'est l'image de la vidéo qu'on garde, la plus fine possible.
    const size = { ...(this.frames ? { width: { ideal: 3840 }, height: { ideal: 2160 } } : { width: { ideal: 1920 }, height: { ideal: 1440 } }), resizeMode: { ideal: 'none' } }; let st;
    try { st = await md.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, ...size } }); } catch (e) { throw bad(/NotAllowed|Security|Permission/.test(e.name) ? 'refus' : /NotFound|Overconstrained|DevicesNotFound/.test(e.name) ? 'sans-camera' : 'occupee', e); }
    if (turn !== this.turn) { for (const t of st.getTracks()) t.stop(); return false; }
    this.stream = st; [this.track] = st.getVideoTracks(); let caps = {}; try { caps = this.track.getCapabilities ? this.track.getCapabilities() : {}; } catch { /* sans réglages */ }
    // Taille de photo à demander : iOS passe alors l'appareil en pleine définition le temps de la prise, la vidéo reste légère.
    const fits = (w, h) => caps.width && caps.height && caps.width.max >= w && caps.height.max >= h; this.size = [[4032, 3024], [3264, 2448], [3840, 2160], [2592, 1944]].find(([w, h]) => fits(w, h)) || null;
    this.canLight = !!caps.torch; this.canZoom = !!(caps.zoom && caps.zoom.max >= 2 && caps.zoom.min <= 1);
    this.shutter = null; if (!this.frames) { try { this.shutter = new ImageCapture(this.track); } catch { this.frames = true; } }
    this.video.srcObject = st; try { await Promise.race([this.video.play(), new Promise((r) => setTimeout(r, 2500))]); } catch (e) { if (e.name !== 'AbortError') console.warn(e); } if (turn !== this.turn) return false;
    this.beat(turn); if (this.light) this.setLight(true); if (this.zoom !== 1) this.setZoom(this.zoom); return true;
  }
  stop() { this.turn++; if (this.stream) for (const t of this.stream.getTracks()) t.stop(); this.stream = this.track = this.shutter = null; if (this.video.srcObject) this.video.srcObject = null; }

  /** Note l'arrivée de chaque image : une vidéo figée se voit au temps écoulé. */
  beat(turn) {
    this.last = performance.now(); const v = this.video; if (!v.requestVideoFrameCallback) { v.ontimeupdate = () => { this.last = performance.now(); }; return; }
    const tick = () => { if (turn !== this.turn) return; this.last = performance.now(); v.requestVideoFrameCallback(tick); }; v.requestVideoFrameCallback(tick);
  }
  get idle() { return performance.now() - this.last; }

  async setLight(on) { this.light = on; try { await this.track.applyConstraints({ advanced: [{ torch: on, ...(this.zoom !== 1 && { zoom: this.zoom }) }] }); return true; } catch (e) { console.warn(e); this.light = false; return false; } }
  async setZoom(z) { this.zoom = z; try { await this.track.applyConstraints({ advanced: [{ zoom: z, ...(this.light && { torch: true }) }] }); return true; } catch (e) { console.warn(e); this.zoom = 1; return false; } }

  /** Image réduite du moment, en pixels RVBA. */
  small(max = 360) {
    const v = this.video, W = v.videoWidth, H = v.videoHeight; if (!W || v.readyState < 2) return null;
    const k = max / Math.max(W, H), w = Math.round(W * k), h = Math.round(H * k), c = this.mini; if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    this.g.imageSmoothingQuality = 'medium'; this.g.drawImage(v, 0, 0, w, h); const d = this.g.getImageData(0, 0, w, h).data;
    // Une image vivante a toujours un peu de grain qui bouge ; une vidéo figée, non.
    let sum = 0; for (let i = 0; i < d.length; i += 397) sum = (sum * 31 + d[i]) | 0; if (sum !== this.sum) { this.sum = sum; this.last = performance.now(); } return { data: d, w, h };
  }

  /** Image entière de la vidéo, en pixels : secours d'une photo ratée. */
  frame() {
    const v = this.video, c = document.createElement('canvas'), w = c.width = v.videoWidth, h = c.height = v.videoHeight; if (!w || v.readyState < 2) return null;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(v, 0, 0); const d = g.getImageData(0, 0, w, h).data; c.width = 0; return { data: d, w, h };
  }
  /** Vraie photo (Blob), ou null si iOS la refuse : l'image de la vidéo prend alors le relais. */
  async photo() {
    if (!this.shutter || this.frames) return null; const shutter = this.shutter, wait = (o) => new Promise((ok, no) => { const t = setTimeout(() => no(Object.assign(new Error('délai dépassé'), { slow: true })), 5000); shutter.takePhoto(o).then((x) => { clearTimeout(t); ok(x); }, (e) => { clearTimeout(t); no(e); }); });
    try {
      let b; try { b = await wait(this.size ? { imageWidth: this.size[0], imageHeight: this.size[1] } : undefined); } catch (e) { if (!this.size || !this.on || e.slow) throw e; this.size = null; b = await wait(undefined); }
      if (!b || b.size < 8000) throw new Error('photo vide'); this.last = performance.now(); return b;
    } catch (e) {
      if (!this.on) throw e; // appareil fermé entre-temps
      console.warn('photo', e); this.frames = true; this.last = performance.now();
      // À la plus haute définition possible pour les pages suivantes.
      this.track.applyConstraints({ width: { ideal: 3840 }, height: { ideal: 2160 }, advanced: [{ torch: this.light }] }).catch(() => {}); return null;
    }
  }
}
