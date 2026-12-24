/* Offline Dice – Schnee. Ändert nichts am Design: alles wird auf einer durchsichtigen Ebene gezeichnet. */
(() => {
  'use strict';
  if (window.__odSnow) return;
  window.__odSnow = true;

  // Reste der ersten Version entfernen (erzwungenes Theme / Aus-Schalter)
  try {
    if (localStorage.getItem('odWinterApplied')) {
      if (localStorage.getItem('offlineDiceLastTheme') === 'christmas') localStorage.removeItem('offlineDiceLastTheme');
      localStorage.removeItem('odWinterApplied');
    }
    localStorage.removeItem('odSnow');
  } catch (_) {}

  /* ================= Einstellungen ================= */
  const SMALL = window.matchMedia('(max-width: 700px)').matches;
  const CALM = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const AMOUNT = CALM ? .35 : 1;              // Schneemenge in der Luft
  const GROUND_MAX = SMALL ? 26 : 46;         // Höchstgrenze Schnee unten (px)
  const BOX_MAX = SMALL ? 12 : 17;            // Höchstgrenze auf den Kästen
  const LOGO_MAX = SMALL ? 4 : 8;             // Höchstgrenze auf dem Logo
  const BALL_MAX = SMALL ? 30 : 44;           // größter Schneeball (Radius)
  const SPLAT_MAX = 9;                        // höchstens so viele Flecken gleichzeitig
  const SPLAT_LIFE = 11;                      // Sekunden bis ein Fleck weg ist
  const COL = 4;                              // Breite eines Schneestreifens

  const TAU = Math.PI * 2;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const canvas = document.createElement('canvas');
  canvas.id = 'od-snow';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:9000;margin:0;padding:0;border:0;background:none';
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dragStyle = document.createElement('style');
  dragStyle.textContent = 'body.od-snowballing,body.od-snowballing *{cursor:grabbing!important;-webkit-user-select:none!important;user-select:none!important}';

  let W = 0, H = 0, time = 0, last = 0, wind = 0, gust = 0, gustDir = 1, nextGust = 6, quality = 1, slow = 0;
  const flakes = [], chunks = [], puffs = [], splats = [], balls = [], sparkles = [];
  const pointer = { x: -999, y: -999, vx: 0, vy: 0, t: 0 };
  let ball = null;

  /* ================= vorgezeichnete Bilder ================= */
  function make(size, draw) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    draw(c.getContext('2d'), size / 2);
    return c;
  }
  function softDot(stops) {
    return make(64, (g, m) => {
      const gr = g.createRadialGradient(m, m, 0, m, m, m);
      stops.forEach(s => gr.addColorStop(s[0], s[1]));
      g.fillStyle = gr;
      g.fillRect(0, 0, 64, 64);
    });
  }
  const DOT = softDot([[0, 'rgba(255,255,255,1)'], [.45, 'rgba(244,250,255,.9)'], [1, 'rgba(215,235,255,0)']]);
  const PUFF = softDot([[0, 'rgba(255,255,255,.75)'], [.5, 'rgba(232,243,255,.35)'], [1, 'rgba(220,238,255,0)']]);
  const BOKEH = softDot([[0, 'rgba(255,255,255,.55)'], [.65, 'rgba(235,245,255,.4)'], [1, 'rgba(220,238,255,0)']]);

  // Echte sechseckige Schneekristalle
  const CRYSTALS = [0, 1, 2].map(kind => make(96, (g, m) => {
    g.translate(m, m);
    g.strokeStyle = '#ffffff';
    g.lineCap = 'round';
    g.shadowColor = 'rgba(160,210,255,.95)';
    g.shadowBlur = 6;
    for (let a = 0; a < 6; a++) {
      g.save();
      g.rotate(a * TAU / 6);
      g.lineWidth = 4;
      g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -40); g.stroke();
      g.lineWidth = 2.6;
      const branches = kind === 0 ? [[16, 13], [29, 9]] : kind === 1 ? [[24, 16]] : [[12, 8], [22, 11], [32, 7]];
      branches.forEach(([y, len]) => {
        g.beginPath();
        g.moveTo(-len * .75, -y - len * .65); g.lineTo(0, -y); g.lineTo(len * .75, -y - len * .65);
        g.stroke();
      });
      g.restore();
    }
  }));

  // Körnige Oberfläche für die Schneebälle
  const BALL_SKIN = make(160, (g, m) => {
    g.beginPath(); g.arc(m, m, m - 2, 0, TAU); g.clip();
    g.fillStyle = '#e9f3fd';
    g.fillRect(0, 0, 160, 160);
    for (let i = 0; i < 520; i++) {
      const light = Math.random() < .55;
      g.fillStyle = light ? `rgba(255,255,255,${rnd(.45, .95)})` : `rgba(128,165,212,${rnd(.08, .28)})`;
      g.beginPath();
      g.arc(rnd(0, 160), rnd(0, 160), rnd(1.5, light ? 9 : 6), 0, TAU);
      g.fill();
    }
  });
  const BALL_LIGHT = make(160, (g, m) => {
    const gr = g.createRadialGradient(m * .65, m * .55, m * .05, m, m, m - 2);
    gr.addColorStop(0, 'rgba(255,255,255,.75)');
    gr.addColorStop(.45, 'rgba(255,255,255,0)');
    gr.addColorStop(.8, 'rgba(90,135,195,.18)');
    gr.addColorStop(1, 'rgba(55,95,160,.55)');
    g.fillStyle = gr;
    g.beginPath(); g.arc(m, m, m - 2, 0, TAU); g.fill();
  });

  /* ================= leiser Ton für die Schneebälle ================= */
  let audio = null, noise = null, lastCrunch = 0;
  function sound(volume, frequency, seconds) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audio) {
        audio = new AC();
        noise = audio.createBuffer(1, audio.sampleRate * .5, audio.sampleRate);
        const d = noise.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (Math.random() < .2 ? 1 : .35);
      }
      if (audio.state === 'suspended') audio.resume().catch(() => {});
      if (audio.state !== 'running') return;
      const src = audio.createBufferSource(), filter = audio.createBiquadFilter(), gain = audio.createGain();
      const t = audio.currentTime;
      src.buffer = noise;
      filter.type = 'lowpass';
      filter.frequency.value = frequency;
      gain.gain.setValueAtTime(volume, t);
      gain.gain.exponentialRampToValueAtTime(.001, t + seconds);
      src.connect(filter); filter.connect(gain); gain.connect(audio.destination);
      src.start(t, rnd(0, .2), seconds);
    } catch (_) {}
  }

  /* ================= Flocken ================= */
  // Ebenen: 0 = weit weg, 1 = Mitte, 2 = Kristalle vorne, 3 = große unscharfe Flocken
  function newFlake(layer, anywhere) {
    const f = { layer, x: rnd(-40, W + 40), y: anywhere ? rnd(-20, H) : rnd(-90, -20), ox: 0, oy: 0,
                phase: rnd(0, TAU), freq: rnd(.6, 1.7), rot: rnd(0, TAU), spin: rnd(-1.1, 1.1) };
    if (layer === 0) Object.assign(f, { r: rnd(.8, 1.7), vy: rnd(18, 34), sway: rnd(5, 12), a: rnd(.45, .7), drift: .45 });
    if (layer === 1) Object.assign(f, { r: rnd(1.9, 3.6), vy: rnd(38, 68), sway: rnd(10, 24), a: rnd(.8, 1), drift: 1 });
    if (layer === 2) Object.assign(f, { r: rnd(5, 10.5), vy: rnd(48, 82), sway: rnd(18, 38), a: rnd(.75, .95), drift: 1.25, kind: Math.random() * 3 | 0 });
    if (layer === 3) Object.assign(f, { r: rnd(11, 24), vy: rnd(90, 140), sway: rnd(14, 30), a: rnd(.18, .34), drift: 1.9 });
    return f;
  }
  function fillSky() {
    flakes.length = 0;
    const k = clamp(W * H / (1440 * 900), .35, 1.5) * AMOUNT;
    [230, 190, 34, 8].forEach((n, layer) => {
      for (let i = 0; i < Math.round(n * k); i++) flakes.push(newFlake(layer, true));
    });
    // gemischt, damit beim Drosseln alle Ebenen gleichmäßig weniger werden
    for (let i = flakes.length - 1; i > 0; i--) {
      const j = Math.random() * (i + 1) | 0;
      [flakes[i], flakes[j]] = [flakes[j], flakes[i]];
    }
  }

  /* ================= liegender Schnee ================= */
  function newSurface(cols, limit) {
    const s = { n: cols, h: new Float32Array(cols), base: new Float32Array(cols), max: new Float32Array(cols),
                left: 0, top: 0, width: 0, limit };
    s.base.fill(NaN);
    return s;
  }
  // wellige Höchstgrenze, zu den Rändern hin flacher
  function shape(s) {
    const seed = rnd(0, 100);
    let from = -1;
    for (let i = 0; i <= s.n; i++) {
      const solid = i < s.n && !Number.isNaN(s.base[i]);
      if (solid && from < 0) from = i;
      if (!solid && from >= 0) {
        for (let j = from; j < i; j++) {
          const edge = clamp((Math.min(j - from, i - 1 - j) + 1) / 5, 0, 1);
          const wave = .78 + .14 * Math.sin((j + seed) * .19) + .08 * Math.sin((j + seed) * .53);
          s.max[j] = s.limit * wave * Math.sqrt(edge);
        }
        from = -1;
      }
    }
  }

  function boxSurface(el, rect, limit) {
    const s = newSurface(Math.ceil(rect.width / COL), limit);
    // Schnee folgt den runden Ecken des Kastens
    const radius = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, rect.width / 2, rect.height / 2);
    for (let i = 0; i < s.n; i++) {
      const x = (i + .5) * COL, d = Math.min(x, rect.width - x);
      s.base[i] = d < radius ? radius - Math.sqrt(Math.max(0, radius * radius - (radius - d) * (radius - d))) : 0;
    }
    shape(s);
    return s;
  }

  // Schnee bleibt auf den Buchstaben des Logos liegen: Oberkante aus dem Bild auslesen
  function logoSurface(img, rect) {
    const s = newSurface(Math.ceil(rect.width / COL), LOGO_MAX);
    try {
      const c = document.createElement('canvas');
      c.width = s.n;
      c.height = Math.max(1, Math.round(rect.height / 2));
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, c.width, c.height);
      const px = g.getImageData(0, 0, c.width, c.height).data;
      for (let x = 0; x < c.width; x++) {
        for (let y = 0; y < c.height; y++) {
          if (px[(y * c.width + x) * 4 + 3] > 150) { s.base[x] = y * rect.height / c.height + 2; break; }
        }
      }
    } catch (_) {}
    shape(s);
    return s;
  }

  const cache = new WeakMap();
  const ground = { s: null };
  let surfaces = [];

  function addSurface(el, limit, isLogo) {
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 20 || rect.bottom < 0 || rect.top > H) return;
    if (isLogo && (!el.complete || !el.naturalWidth)) return;
    const key = isLogo ? `${Math.round(rect.width)}x${Math.round(rect.height)}${el.currentSrc || el.src}` : `${Math.round(rect.width)}`;
    let entry = cache.get(el);
    if (!entry || entry.key !== key) {
      entry = { key, s: isLogo ? logoSurface(el, rect) : boxSurface(el, rect, limit) };
      cache.set(el, entry);
    }
    entry.s.left = rect.left;
    entry.s.top = rect.top;
    surfaces.push(entry.s);
  }

  function measure() {
    surfaces = [];
    document.querySelectorAll('.side-box, .wrapper, .last20-rolls, .od-event-card, .verify-wrapper, .card').forEach(el => addSurface(el, BOX_MAX));
    const logo = document.querySelector('.top-logo, .verify-logo');
    if (logo) addSurface(logo, LOGO_MAX, true);
    ground.s.top = H;
    surfaces.push(ground.s);
  }

  function deposit(s, col, amount) {
    let full = false;
    for (let d = -3; d <= 3; d++) {
      const j = col + d;
      if (j < 0 || j >= s.n || Number.isNaN(s.base[j])) continue;
      if (s.h[j] >= s.max[j] - .1) { if (!d) full = true; continue; }
      s.h[j] = Math.min(s.max[j], s.h[j] + amount * Math.exp(-d * d / 4));
    }
    return full;
  }

  // Schnee rutscht nach, damit weiche Hügel entstehen; ganz langsam taut er wieder
  function settle(s, dt) {
    for (let i = 0; i < s.n - 1; i++) {
      if (Number.isNaN(s.base[i]) || Number.isNaN(s.base[i + 1])) continue;
      const diff = s.h[i] - s.h[i + 1];
      if (Math.abs(diff) > 1.1) {
        const move = (Math.abs(diff) - 1.1) * .25 * Math.sign(diff);
        s.h[i] -= move;
        s.h[i + 1] += move;
      }
    }
    for (let i = 0; i < s.n; i++) if (s.h[i] > 0) s.h[i] = Math.max(0, s.h[i] - .045 * dt);
  }

  // Schnee wegnehmen (Maus, Schneeball). Gibt zurück, wie viel entfernt wurde.
  function dig(s, x, y, radius, strength) {
    const from = Math.max(0, Math.floor((x - radius - s.left) / COL));
    const to = Math.min(s.n - 1, Math.ceil((x + radius - s.left) / COL));
    let got = 0;
    for (let i = from; i <= to; i++) {
      if (s.h[i] <= .2) continue;
      const surfaceY = s.top + s.base[i] - s.h[i];
      if (y + radius < surfaceY || y - radius > s.top + s.base[i] + 6) continue;
      const take = Math.min(s.h[i], strength);
      s.h[i] -= take;
      got += take;
      if (chunks.length < 260 && Math.random() < take * .12) {
        chunk(s.left + i * COL, surfaceY, pointer.vx * .12 + rnd(-40, 40), rnd(-110, -20), rnd(1.2, 3));
      }
    }
    return got;
  }

  // Ist ein Kasten voll, rutscht ab und zu ein Klumpen herunter
  function avalanche(s, col) {
    const width = rnd(5, 14) | 0;
    for (let i = Math.max(0, col - width); i < Math.min(s.n, col + width); i++) {
      if (s.h[i] <= 1) continue;
      const take = s.h[i] * .65;
      s.h[i] -= take;
      if (i % 2 === 0) chunk(s.left + i * COL, s.top + s.base[i] - take, rnd(-18, 18), rnd(-20, 20), rnd(1.5, take * .35 + 1.5));
    }
    puff(s.left + col * COL, s.top, 14);
  }

  function chunk(x, y, vx, vy, r) {
    if (chunks.length < 300) chunks.push({ x, y, vx, vy, r, life: rnd(1.1, 2.4) });
  }
  function puff(x, y, r, vx, vy) {
    if (puffs.length < 90) puffs.push({ x, y, r, vx: vx || rnd(-20, 20), vy: vy || rnd(-20, 10), age: 0, life: rnd(.5, 1.1) });
  }

  function drawSurface(s) {
    let i = 0;
    while (i < s.n) {
      while (i < s.n && !(s.h[i] > .35)) i++;
      const from = i;
      let peak = 0, lowest = 0, highest = 1e9;
      while (i < s.n && s.h[i] > .35) {
        peak = Math.max(peak, s.h[i]);
        lowest = Math.max(lowest, s.base[i]);
        highest = Math.min(highest, s.base[i] - s.h[i]);
        i++;
      }
      if (i - from < 2) continue;
      const px = j => s.left + j * COL + COL / 2;
      const py = j => s.top + s.base[j] - s.h[j];

      ctx.beginPath();
      ctx.moveTo(px(from) - COL, s.top + s.base[from] + 1.5);
      ctx.lineTo(px(from), py(from));
      for (let j = from + 1; j < i - 1; j++) ctx.quadraticCurveTo(px(j), py(j), (px(j) + px(j + 1)) / 2, (py(j) + py(j + 1)) / 2);
      ctx.lineTo(px(i - 1), py(i - 1));
      ctx.lineTo(px(i - 1) + COL, s.top + s.base[i - 1] + 1.5);
      for (let j = i - 1; j >= from; j--) ctx.lineTo(px(j), s.top + s.base[j] + 2 + Math.min(2.5, s.h[j] * .18) * (1 + Math.sin(j * .9)));
      ctx.closePath();

      const gr = ctx.createLinearGradient(0, s.top + highest, 0, s.top + lowest + 4);
      gr.addColorStop(0, '#ffffff');
      gr.addColorStop(.55, '#eaf4ff');
      gr.addColorStop(1, '#b4cdee');
      ctx.fillStyle = gr;
      ctx.shadowColor = 'rgba(10,30,70,.35)';
      ctx.shadowBlur = peak > 3 ? 7 : 0;
      ctx.shadowOffsetY = peak > 3 ? 3 : 0;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = ctx.shadowOffsetY = 0;
    }
  }

  function drawSparkles() {
    if (sparkles.length < 46 && surfaces.length) {
      const s = Math.random() < .5 ? ground.s : surfaces[Math.random() * surfaces.length | 0];
      const i = Math.random() * s.n | 0;
      if (s.h[i] > 3) sparkles.push({ s, i, depth: rnd(.1, .8), age: 0, life: rnd(.5, 1.4) });
    }
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    for (let k = sparkles.length - 1; k >= 0; k--) {
      const p = sparkles[k];
      if (p.age >= p.life || !surfaces.includes(p.s) || !(p.s.h[p.i] > 2)) { sparkles.splice(k, 1); continue; }
      const glow = Math.sin(Math.PI * p.age / p.life);
      const x = p.s.left + p.i * COL, y = p.s.top + p.s.base[p.i] - p.s.h[p.i] * (1 - p.depth), r = 3.8 * glow;
      ctx.globalAlpha = glow;
      ctx.beginPath();
      ctx.moveTo(x - r, y); ctx.lineTo(x + r, y);
      ctx.moveTo(x, y - r); ctx.lineTo(x, y + r);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  /* ================= Schneebälle ================= */
  function drawBall(x, y, r, spin) {
    ctx.shadowColor = 'rgba(5,20,50,.45)';
    ctx.shadowBlur = r * .5;
    ctx.shadowOffsetY = r * .28;
    ctx.fillStyle = '#dcebfb';
    ctx.beginPath(); ctx.arc(x, y, r * .96, 0, TAU); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(spin);
    ctx.drawImage(BALL_SKIN, -r, -r, r * 2, r * 2);
    ctx.restore();
    ctx.drawImage(BALL_LIGHT, x - r, y - r, r * 2, r * 2);
  }

  // Ein Fleck wird einmal gezeichnet und rutscht dann langsam am "Bildschirm" herunter
  function splat(x, y, r) {
    const size = Math.ceil(r * 7);
    const image = make(size, (g, m) => {
      const blob = (bx, by, br, a) => {
        const gr = g.createRadialGradient(bx - br * .3, by - br * .35, 0, bx, by, br);
        gr.addColorStop(0, `rgba(255,255,255,${a})`);
        gr.addColorStop(.7, `rgba(232,243,255,${a * .93})`);
        gr.addColorStop(1, `rgba(190,215,245,${a * .25})`);
        g.fillStyle = gr;
        g.beginPath(); g.arc(bx, by, br, 0, TAU); g.fill();
      };
      for (let i = 0; i < 17; i++) {            // Spritzer nach außen
        const a = rnd(0, TAU), len = rnd(r * 1.2, r * 3);
        for (let t = .35; t <= 1; t += .11) {
          blob(m + Math.cos(a) * len * t + rnd(-2, 2), m + Math.sin(a) * len * t + rnd(-2, 2), r * .23 * (1.15 - t) + rnd(.5, 2), .85);
        }
      }
      for (let i = 0; i < 34; i++) {            // dicker Kern
        const a = rnd(0, TAU), d = Math.pow(Math.random(), .8) * r * 1.05;
        blob(m + Math.cos(a) * d, m + Math.sin(a) * d, rnd(r * .2, r * .55), .95);
      }
      for (let i = 0; i < 150; i++) {           // Körnchen
        const a = rnd(0, TAU), d = rnd(0, m * .96);
        blob(m + Math.cos(a) * d, m + Math.sin(a) * d, rnd(.6, 2.2), rnd(.35, .9));
      }
    });
    const drips = [0, 1, 2].map(() => ({ dx: rnd(-r * .8, r * .8), len: rnd(r * .6, r * 2.6), w: rnd(3, r * .22 + 3) }));
    splats.push({ x, y, r, image, drips, age: 0 });
    while (splats.length > SPLAT_MAX) splats.shift();
  }

  function burst(x, y, r, onScreen) {
    if (onScreen) splat(x, y, r);
    const force = onScreen ? 1 : 1.3;
    for (let i = 0; i < r * 1.3; i++) {
      const a = rnd(0, TAU), v = rnd(60, 380) * force;
      chunk(x, y, Math.cos(a) * v, Math.sin(a) * v - 110, rnd(1.2, r * .17 + 1.5));
    }
    for (let i = 0; i < 12; i++) puff(x + rnd(-r, r), y + rnd(-r, r), rnd(r * .5, r * 1.4), rnd(-90, 90), rnd(-90, 50));
    surfaces.forEach(s => dig(s, x, y, r * 1.4, 7));
    sound(.22, 1100, .26);
  }

  function startBall(x, y) {
    ball = { x, y, r: 7, spin: 0, full: false, trail: [{ x, y, t: performance.now() }] };
    document.body.classList.add('od-snowballing');
    sound(.07, 2600, .12);
  }
  function grow(amount) {
    ball.r = Math.min(BALL_MAX, ball.r + amount * (1 - ball.r / (BALL_MAX * 1.35)));
    if (!ball.full && ball.r >= BALL_MAX - 1.5) {
      ball.full = true;
      for (let i = 0; i < 8; i++) puff(ball.x + rnd(-30, 30), ball.y + rnd(-30, 30), 14);
    }
  }
  function moveBall(x, y) {
    const dist = Math.hypot(x - ball.x, y - ball.y);
    ball.x = x;
    ball.y = y;
    ball.spin += dist / Math.max(14, ball.r) * .7;
    grow(dist * .008);
    ball.trail.push({ x, y, t: performance.now() });
    if (ball.trail.length > 10) ball.trail.shift();
  }
  function release() {
    if (!ball) return;
    const now = performance.now();
    const recent = ball.trail.filter(p => now - p.t < 130);
    let vx = 0, vy = 0;
    if (recent.length > 1) {
      const a = recent[0], b = recent[recent.length - 1];
      const dt = Math.max(.02, (b.t - a.t) / 1000);
      vx = (b.x - a.x) / dt;
      vy = (b.y - a.y) / dt;
    }
    const speed = Math.hypot(vx, vy), k = speed > 2600 ? 2600 / speed : 1;
    const thrown = speed > 320;
    balls.push({ x: ball.x, y: ball.y, r: ball.r, vx: vx * k, vy: vy * k - (thrown ? 120 : 0), spin: ball.spin,
                 age: 0, thrown, flight: rnd(.4, .62) });
    if (balls.length > 8) balls.shift();
    ball = null;
    document.body.classList.remove('od-snowballing');
    if (thrown) sound(.05, 700, .18);
  }

  /* ================= Maus und Finger ================= */
  const BLOCKED = 'button, a, input, select, textarea, label, option, [role="button"], [role="dialog"], ' +
    '#od-intro, #od-profile-dashboard, #antiBanBox, #miniCounter, #od-social-links, ' +
    '[class*="od-chat"], [class*="popup"], [class*="overlay"], [class*="modal"]';
  const canStart = target => !(target instanceof Element && target.closest(BLOCKED));

  function track(x, y) {
    const now = performance.now(), dt = Math.max(.008, (now - pointer.t) / 1000);
    if (dt < .15) {
      pointer.vx = clamp((x - pointer.x) / dt, -2500, 2500);
      pointer.vy = clamp((y - pointer.y) / dt, -2500, 2500);
    }
    pointer.x = x; pointer.y = y; pointer.t = now;
    if (ball) moveBall(x, y);
  }

  window.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch' || e.button !== 0 || !canStart(e.target)) return;
    if (e.clientX >= document.documentElement.clientWidth) return; // Scrollleiste
    e.preventDefault();
    track(e.clientX, e.clientY);
    startBall(e.clientX, e.clientY);
  });
  window.addEventListener('pointermove', e => { if (e.pointerType !== 'touch') track(e.clientX, e.clientY); });
  window.addEventListener('pointerup', e => { if (e.pointerType !== 'touch') release(); });
  window.addEventListener('blur', release);

  // Handy: kurz gedrückt halten = Schneeball, normales Wischen scrollt weiter
  let holdTimer = 0, holdAt = null;
  const cancelHold = () => { clearTimeout(holdTimer); holdAt = null; };
  window.addEventListener('touchstart', e => {
    cancelHold();
    if (e.touches.length !== 1 || !canStart(e.target)) return;
    const t = e.touches[0];
    holdAt = { x: t.clientX, y: t.clientY };
    holdTimer = setTimeout(() => { if (holdAt) startBall(holdAt.x, holdAt.y); }, 260);
  }, { passive: true });
  window.addEventListener('touchmove', e => {
    const t = e.touches[0];
    if (ball) e.preventDefault();
    else if (holdAt && Math.hypot(t.clientX - holdAt.x, t.clientY - holdAt.y) > 10) cancelHold();
    track(t.clientX, t.clientY);
  }, { passive: false });
  const touchDone = () => { cancelHold(); release(); pointer.x = pointer.y = -999; };
  window.addEventListener('touchend', touchDone);
  window.addEventListener('touchcancel', touchDone);
  window.addEventListener('contextmenu', e => { if (ball || holdAt) e.preventDefault(); });

  /* ================= Animation ================= */
  function weather(dt) {
    nextGust -= dt;
    if (nextGust <= 0) {                       // ab und zu eine Windböe
      gust = 1;
      gustDir = Math.random() < .5 ? -1 : 1;
      nextGust = rnd(9, 18);
    }
    gust = Math.max(0, gust - dt / 3.2);
    const swell = Math.sin(Math.PI * gust);
    wind = 14 * Math.sin(time * .21) + 8 * Math.sin(time * .57 + 2) + gustDir * swell * (CALM ? 30 : 120);
    // Böen wirbeln Pulverschnee vom Boden auf
    if (!CALM && swell > .55 && Math.random() < dt * 26) {
      const s = ground.s, i = Math.random() * s.n | 0;
      if (s.h[i] > 5) puff(i * COL, H - s.h[i], rnd(8, 22), wind * rnd(1, 2.2), rnd(-55, -10));
    }
  }

  function drawFlakes(dt) {
    const focus = document.body.classList.contains('dice-focus-mode'); // Würfel nicht verdecken
    const active = Math.round(flakes.length * quality);
    const pushing = performance.now() - pointer.t < 120;
    for (let k = 0; k < active; k++) {
      const f = flakes[k];
      // Maus verwirbelt die Flocken
      if (pushing && !ball && f.layer > 0) {
        const dx = f.x - pointer.x, dy = f.y - pointer.y, d = dx * dx + dy * dy;
        if (d < 10000) {
          const p = (1 - Math.sqrt(d) / 100) * dt * 7;
          f.ox += (pointer.vx * .5 - dy * 3) * p;
          f.oy += (pointer.vy * .5 + dx * 3) * p;
        }
      }
      // beim Formen fliegen Flocken in den Ball
      if (ball && f.layer > 0 && f.layer < 3) {
        const dx = ball.x - f.x, dy = ball.y - f.y, d = Math.hypot(dx, dy);
        if (d < ball.r + 8) { grow(f.layer === 2 ? 1.6 : .7); flakes[k] = newFlake(f.layer, false); continue; }
        if (d < 170) { f.ox += dx / d * 900 * dt; f.oy += dy / d * 900 * dt; }
      }
      const damp = Math.exp(-2.6 * dt);
      f.ox *= damp; f.oy *= damp;
      const oldY = f.y;
      f.phase += f.freq * dt;
      f.rot += f.spin * dt;
      f.x += (Math.sin(f.phase) * f.sway + wind * f.drift + f.ox) * dt;
      f.y += (f.vy + f.oy) * dt;
      if (f.x < -50) f.x += W + 100; else if (f.x > W + 50) f.x -= W + 100;

      let landed = false;
      if (f.layer === 1 || f.layer === 2) {
        for (const s of surfaces) {
          const col = Math.floor((f.x - s.left) / COL);
          if (col < 0 || col >= s.n || Number.isNaN(s.base[col])) continue;
          const y = s.top + s.base[col] - s.h[col];
          const isGround = s === ground.s;
          if (f.y >= y && (isGround || (oldY < y && Math.random() < .6))) {
            const full = deposit(s, col, isGround ? f.r * .8 : f.r * .65);
            if (full && !isGround && s.limit === BOX_MAX && Math.random() < .006) avalanche(s, col);
            landed = true;
            break;
          }
        }
      }
      if (landed || f.y > H + 30 || f.y < -120) { flakes[k] = newFlake(f.layer, false); continue; }
      if (focus && f.layer >= 2) continue;

      ctx.globalAlpha = f.a;
      if (f.layer === 2) {
        ctx.save();
        ctx.translate(f.x, f.y);
        ctx.rotate(f.rot);
        ctx.scale(1, .55 + .45 * Math.abs(Math.cos(f.phase * .8))); // taumelt im Fall
        ctx.drawImage(CRYSTALS[f.kind], -f.r, -f.r, f.r * 2, f.r * 2);
        ctx.restore();
      } else {
        ctx.drawImage(f.layer === 3 ? BOKEH : DOT, f.x - f.r, f.y - f.r, f.r * 2, f.r * 2);
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawSplats(dt) {
    for (let i = splats.length - 1; i >= 0; i--) {
      const p = splats[i];
      p.age += dt;
      if (p.age >= SPLAT_LIFE) { splats.splice(i, 1); continue; }
      const slide = p.age * p.age * .45;
      const fade = clamp((SPLAT_LIFE - p.age) / 3.5, 0, 1);
      ctx.globalAlpha = .8 * fade;
      ctx.strokeStyle = '#e6f2ff';
      ctx.lineCap = 'round';
      const run = 1 - Math.exp(-p.age * .35);
      for (const d of p.drips) {
        const y = p.y + slide + p.r * .4;
        ctx.lineWidth = d.w;
        ctx.beginPath();
        ctx.moveTo(p.x + d.dx, y);
        ctx.lineTo(p.x + d.dx, y + d.len * run);
        ctx.stroke();
        ctx.drawImage(DOT, p.x + d.dx - d.w, y + d.len * run - d.w, d.w * 2, d.w * 2);
      }
      ctx.globalAlpha = .96 * fade;
      const squash = 1 + Math.max(0, .12 - p.age) * 2; // kurzer "Klatsch"
      const size = p.image.width * squash;
      ctx.drawImage(p.image, p.x - size / 2, p.y - size / 2 + slide, size, size);
    }
    ctx.globalAlpha = 1;
  }

  function moveBalls(dt) {
    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i];
      const oldY = b.y;
      b.age += dt;
      b.vy += 1150 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.spin += (b.vx * dt) / 40 + dt * 3;
      let hit = b.x < b.r * .5 || b.x > W - b.r * .5 || b.y > H - b.r * .6;
      if (!b.thrown && b.vy > 0) {             // fallen gelassen: zerplatzt auf dem nächsten Kasten
        for (const s of surfaces) {
          const col = Math.floor((b.x - s.left) / COL);
          if (col < 0 || col >= s.n || Number.isNaN(s.base[col])) continue;
          const y = s.top + s.base[col] - s.h[col] - b.r * .7;
          if (oldY < y && b.y >= y) { hit = true; break; }
        }
      }
      const glass = b.thrown && (hit || b.age > b.flight); // geworfen: klatscht immer sichtbar auf
      const scale = b.thrown ? 1 + .45 * Math.min(1, b.age / b.flight) : 1;
      if (hit || glass) {
        burst(clamp(b.x, 6, W - 6), clamp(b.y, 6, H - 6), b.r * scale * .9, glass);
        balls.splice(i, 1);
        continue;
      }
      if (b.thrown && Math.random() < dt * 40) puff(b.x, b.y, b.r * .5, rnd(-15, 15), rnd(-5, 25));
      drawBall(b.x, b.y, b.r * scale, b.spin);
    }
  }

  function drawParticles(dt) {
    for (let i = puffs.length - 1; i >= 0; i--) {
      const p = puffs[i];
      p.age += dt;
      if (p.age >= p.life) { puffs.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const t = p.age / p.life, r = p.r * (1 + t * 1.6);
      ctx.globalAlpha = 1 - t;
      ctx.drawImage(PUFF, p.x - r, p.y - r, r * 2, r * 2);
    }
    ctx.globalAlpha = 1;
    for (let i = chunks.length - 1; i >= 0; i--) {
      const c = chunks[i];
      c.life -= dt;
      c.vy += 820 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      const col = Math.floor(c.x / COL);
      if (c.vy > 0 && col >= 0 && col < ground.s.n && c.y >= H - ground.s.h[col]) {
        deposit(ground.s, col, c.r * .45);    // Brocken bleiben unten liegen
        chunks.splice(i, 1);
        continue;
      }
      if (c.life <= 0) { chunks.splice(i, 1); continue; }
      ctx.drawImage(DOT, c.x - c.r * 1.4, c.y - c.r * 1.4, c.r * 2.8, c.r * 2.8);
    }
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const raw = (now - last) / 1000 || .016;
    const dt = clamp(raw, 0, .05);
    last = now;
    time += dt;
    // auf langsamen Geräten automatisch etwas weniger Flocken (aus geht es nie)
    slow = clamp(slow + (raw > .028 && raw < .2 ? raw : -dt * .5), 0, 2);
    if (slow >= 2) { quality = Math.max(.45, quality - .12); slow = 0; }

    ctx.clearRect(0, 0, W, H);
    measure();
    weather(dt);

    if (performance.now() - pointer.t < 90 && !ball) {   // Maus fegt Schnee weg
      for (const s of surfaces) dig(s, pointer.x, pointer.y, 12, 26 * dt);
    }
    if (ball) {
      let got = 0;
      for (const s of surfaces) got += dig(s, ball.x, ball.y, ball.r, 70 * dt);
      if (got > 0) {
        grow(got * .05);
        ball.spin += dt * 2;
        if (now - lastCrunch > 110) { lastCrunch = now; sound(.05, 3200, .07); }
      }
      grow(9 * dt);
    }

    for (const s of surfaces) { settle(s, dt); drawSurface(s); }
    drawSparkles();
    for (const p of sparkles) p.age += dt;
    drawFlakes(dt);
    drawSplats(dt);
    moveBalls(dt);
    drawParticles(dt);
    if (ball) {
      const shake = ball.full ? rnd(-.7, .7) : 0;
      drawBall(ball.x + shake, ball.y + shake, ball.r, ball.spin);
    }
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, SMALL ? 1.5 : 2);
    const oldW = W;
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cols = Math.ceil(W / COL) + 1;
    if (!ground.s || ground.s.n !== cols) {
      const s = newSurface(cols, GROUND_MAX);
      s.base.fill(0);
      shape(s);
      s.max.fill(GROUND_MAX * .55, 0, 5);
      s.max.fill(GROUND_MAX * .55, cols - 5);
      for (let i = 0; i < cols; i++) s.h[i] = Math.min(s.max[i], (ground.s && ground.s.h[i]) || s.max[i] * .12);
      ground.s = s;
    }
    // Handy: die Adressleiste ändert nur die Höhe, dann die Flocken behalten
    if (W !== oldW) fillSky();
  }

  function mount() {
    document.head.appendChild(dragStyle);
    document.body.appendChild(canvas);
    resize();
    window.addEventListener('resize', resize);
    // Falls jemand die Ebene entfernt oder versteckt: wieder einsetzen
    setInterval(() => {
      if (!canvas.isConnected) document.body.appendChild(canvas);
      if (canvas.style.display === 'none') canvas.style.display = '';
    }, 2000);
    requestAnimationFrame(t => { last = t; requestAnimationFrame(frame); });
  }

  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount, { once: true });
})();
