/* Offline Dice – Schnee, liegenbleibender Schnee und Schneebälle. */
(() => {
  'use strict';

  /* ---------- Einstellungen (hier kannst du alles anpassen) ---------- */
  const SMALL = window.matchMedia('(max-width: 700px)').matches;
  const CALM = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const MAX_FLAKES = CALM ? 40 : SMALL ? 90 : 180; // fallende Flocken
  const GROUND_LIMIT = SMALL ? 24 : 42;            // max. Höhe Schnee unten (px)
  const BOX_LIMIT = 13;                            // max. Höhe Schnee auf den Kästen (px)
  const BALL_LIMIT = SMALL ? 26 : 36;              // max. Radius eines Schneeballs (px)
  const SPLAT_LIMIT = 14;                          // max. Schneeflecken auf dem Bildschirm
  const SPLAT_SECONDS = 12;                        // danach ist ein Fleck weggeschmolzen
  const LEDGES = '.side-box, .wrapper, .last20-rolls';
  const STEP = 6;                                  // Breite eines Schneestreifens (px)

  // Beim ersten Besuch auf das Weihnachts-Theme stellen (danach gilt die eigene Wahl).
  try {
    if (!localStorage.getItem('odWinterApplied') || !localStorage.getItem('offlineDiceLastTheme')) {
      localStorage.setItem('offlineDiceLastTheme', 'christmas');
      localStorage.setItem('odWinterApplied', '1');
    }
  } catch (_) {}

  const canvas = document.createElement('canvas');
  canvas.id = 'od-snow';
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  let W = 0, H = 0;
  const flakes = [], crumbs = [], splats = [], thrown = [];
  let ground = new Float32Array(1);
  const ledgeSnow = new WeakMap();
  let ledges = [];
  let ball = null;
  let enabled = true;
  let raf = 0, last = 0;

  try { enabled = localStorage.getItem('odSnow') !== 'off'; } catch (_) {}

  const rnd = (a, b) => a + Math.random() * (b - a);

  // Weiche Flocke einmal vorzeichnen (spart Leistung)
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 32;
  const sg = sprite.getContext('2d');
  const grad = sg.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(.5, 'rgba(240,249,255,.85)');
  grad.addColorStop(1, 'rgba(220,240,255,0)');
  sg.fillStyle = grad;
  sg.fillRect(0, 0, 32, 32);

  function newFlake(anywhere) {
    const r = rnd(1.4, 4.2);
    return { x: rnd(0, W), y: anywhere ? rnd(-H, H) : rnd(-60, -8), r,
             vy: 18 + r * 14 + rnd(-6, 10), phase: rnd(0, 6.28), sway: rnd(8, 28) };
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const next = new Float32Array(Math.ceil(W / STEP) + 1);
    for (let i = 0; i < next.length; i++) next[i] = ground[i] || 0;
    ground = next;
    while (flakes.length < MAX_FLAKES) flakes.push(newFlake(true));
  }

  /* ---------- liegender Schnee ---------- */
  function measureLedges() {
    ledges = [];
    document.querySelectorAll(LEDGES).forEach(el => {
      // ausgeblendete Kästen (z. B. während des Würfelns) bekommen keinen Schnee
      if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return;
      const r = el.getBoundingClientRect();
      if (r.width < 40 || r.height < 20 || r.bottom < 0 || r.top > H) return;
      const n = Math.ceil(r.width / STEP) + 1;
      let heights = ledgeSnow.get(el);
      if (!heights || heights.length !== n) {
        heights = new Float32Array(n);
        ledgeSnow.set(el, heights);
      }
      ledges.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, heights });
    });
  }

  // Schnee an Stelle i ablegen – nie höher als das Limit
  function deposit(heights, i, amount, limit) {
    for (let d = -2; d <= 2; d++) {
      const j = i + d;
      if (j < 0 || j >= heights.length) continue;
      const edge = Math.min(1, (Math.min(j, heights.length - 1 - j) + 1) / 4); // runde Kanten
      const max = limit * edge * (0.78 + 0.22 * Math.sin(j * 0.7));             // leicht wellig
      if (heights[j] < max) heights[j] = Math.min(max, heights[j] + amount * (1 - Math.abs(d) * 0.3));
    }
  }

  function drawPile(heights, left, baseY, width) {
    ctx.beginPath();
    ctx.moveTo(left, baseY + 1);
    for (let i = 0; i < heights.length; i++) {
      ctx.lineTo(left + Math.min(i * STEP, width), baseY - heights[i]);
    }
    ctx.lineTo(left + width, baseY + 1);
    ctx.closePath();
    ctx.fill();
  }

  function drawIcicles(l) {
    const y = l.bottom - 1;
    if (y < 0 || y > H) return;
    ctx.fillStyle = 'rgba(205,235,255,.8)';
    for (let x = l.left + 26, k = 0; x < l.right - 26; x += 17, k++) {
      const len = 5 + ((k * 37) % 13);
      ctx.beginPath();
      ctx.moveTo(x - 4, y);
      ctx.lineTo(x + 4, y);
      ctx.lineTo(x, y + len);
      ctx.fill();
    }
  }

  /* ---------- Schneebälle ---------- */
  function drawBall(x, y, r, spin) {
    const g = ctx.createRadialGradient(x - r * .35, y - r * .4, r * .1, x, y, r);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(.65, '#e3f1ff');
    g.addColorStop(1, '#a9c9ea');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 6.2832);
    ctx.fill();
    ctx.fillStyle = 'rgba(150,185,225,.5)'; // Dellen, damit man die Drehung sieht
    for (let k = 0; k < 4; k++) {
      const a = spin + k * 1.7;
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * r * .5, y + Math.sin(a) * r * .5, r * .09, 0, 6.2832);
      ctx.fill();
    }
  }

  function burst(x, y, r) {
    const blobs = [{ dx: 0, dy: 0, r: r * .75 }];
    for (let i = 0; i < 16; i++) {
      const a = rnd(0, 6.28), d = rnd(r * .4, r * 1.6);
      blobs.push({ dx: Math.cos(a) * d, dy: Math.sin(a) * d, r: rnd(r * .12, r * .42) });
    }
    splats.push({ x, y, blobs, age: 0 });
    while (splats.length > SPLAT_LIMIT) splats.shift();
    for (let i = 0; i < 18; i++) {
      crumbs.push({ x, y, r: rnd(1.5, 4), vx: rnd(-220, 220), vy: rnd(-260, 80), life: rnd(.5, 1.1) });
    }
    while (crumbs.length > 150) crumbs.shift();
  }

  const BLOCKED = 'button, a, input, select, textarea, label, option, [role="button"], [role="dialog"], ' +
    '#od-intro, #od-profile-dashboard, #antiBanBox, #miniCounter, #od-social-links, ' +
    '[class*="od-chat"], [class*="popup"], [class*="overlay"], [class*="modal"]';

  function canStart(target) {
    return enabled && !(target instanceof Element && target.closest(BLOCKED));
  }

  function startBall(x, y) {
    ball = { x, y, r: 6, spin: 0, trail: [{ x, y, t: performance.now() }] };
    document.body.classList.add('od-snowballing');
  }

  function moveBall(x, y) {
    if (!ball) return;
    const dist = Math.hypot(x - ball.x, y - ball.y);
    ball.x = x;
    ball.y = y;
    ball.spin += dist / Math.max(8, ball.r);
    ball.r = Math.min(BALL_LIMIT, ball.r + dist * .012); // Rollen macht ihn größer
    ball.trail.push({ x, y, t: performance.now() });
    if (ball.trail.length > 8) ball.trail.shift();
  }

  function release() {
    if (!ball) return;
    const now = performance.now();
    const recent = ball.trail.filter(p => now - p.t < 120);
    let vx = 0, vy = 0;
    if (recent.length > 1) {
      const a = recent[0], b = recent[recent.length - 1];
      const dt = Math.max(.016, (b.t - a.t) / 1000);
      vx = (b.x - a.x) / dt;
      vy = (b.y - a.y) / dt;
    }
    const speed = Math.hypot(vx, vy);
    const k = speed > 2400 ? 2400 / speed : 1;
    thrown.push({ x: ball.x, y: ball.y, r: ball.r, vx: vx * k, vy: vy * k, spin: ball.spin,
                  age: 0, flight: speed > 250 ? rnd(.35, .65) : 9 });
    if (thrown.length > 8) thrown.shift();
    ball = null;
    document.body.classList.remove('od-snowballing');
  }

  // Schnee unter dem Ball aufsammeln
  function scoop(heights, left, baseY) {
    if (!ball || Math.abs(ball.y - baseY) > ball.r + 16) return;
    const from = Math.max(0, Math.floor((ball.x - ball.r - left) / STEP));
    const to = Math.min(heights.length - 1, Math.ceil((ball.x + ball.r - left) / STEP));
    for (let i = from; i <= to; i++) {
      const take = Math.min(heights[i], 1.2);
      heights[i] -= take;
      ball.r = Math.min(BALL_LIMIT, ball.r + take * .09);
    }
  }

  // Maus
  window.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch' || e.button !== 0 || !canStart(e.target)) return;
    if (e.clientX >= document.documentElement.clientWidth) return; // Scrollleiste
    e.preventDefault();
    startBall(e.clientX, e.clientY);
  });
  window.addEventListener('pointermove', e => { if (e.pointerType !== 'touch') moveBall(e.clientX, e.clientY); });
  window.addEventListener('pointerup', e => { if (e.pointerType !== 'touch') release(); });
  window.addEventListener('blur', release);

  // Handy: Finger kurz gedrückt halten, dann ziehen und loslassen (normales Scrollen bleibt)
  let holdTimer = 0, holdAt = null;
  const cancelHold = () => { clearTimeout(holdTimer); holdAt = null; };
  window.addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || !canStart(e.target)) return cancelHold();
    const t = e.touches[0];
    holdAt = { x: t.clientX, y: t.clientY };
    holdTimer = setTimeout(() => { if (holdAt) startBall(holdAt.x, holdAt.y); }, 280);
  }, { passive: true });
  window.addEventListener('touchmove', e => {
    const t = e.touches[0];
    if (ball) { e.preventDefault(); moveBall(t.clientX, t.clientY); }
    else if (holdAt && Math.hypot(t.clientX - holdAt.x, t.clientY - holdAt.y) > 10) cancelHold();
  }, { passive: false });
  window.addEventListener('touchend', () => { cancelHold(); release(); });
  window.addEventListener('touchcancel', () => { cancelHold(); release(); });
  window.addEventListener('contextmenu', e => { if (ball || holdAt) e.preventDefault(); });

  /* ---------- Animation ---------- */
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(.05, (now - last) / 1000 || .016);
    last = now;
    ctx.clearRect(0, 0, W, H);
    measureLedges();

    // Flocken
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      const oldY = f.y;
      f.phase += dt;
      f.y += f.vy * dt;
      f.x += Math.sin(f.phase) * f.sway * dt;
      let landed = false;
      for (const l of ledges) {
        if (f.x < l.left || f.x > l.right) continue;
        const col = Math.round((f.x - l.left) / STEP);
        const surface = l.top - (l.heights[col] || 0);
        // nur ein Teil bleibt liegen, der Rest fällt vorbei
        if (oldY <= surface && f.y >= surface && Math.random() < .5) {
          deposit(l.heights, col, f.r * .55, BOX_LIMIT);
          landed = true;
          break;
        }
      }
      const gCol = Math.max(0, Math.min(ground.length - 1, Math.round(f.x / STEP)));
      if (!landed && f.y >= H - ground[gCol]) {
        deposit(ground, gCol, f.r * .75, GROUND_LIMIT);
        landed = true;
      }
      if (landed || f.x < -30 || f.x > W + 30) { flakes[i] = newFlake(false); continue; }
      ctx.drawImage(sprite, f.x - f.r, f.y - f.r, f.r * 2, f.r * 2);
    }

    // Eiszapfen und Schneehauben
    for (const l of ledges) drawIcicles(l);
    ctx.fillStyle = '#f2f9ff';
    for (const l of ledges) {
      scoop(l.heights, l.left, l.top);
      drawPile(l.heights, l.left, l.top + 2, l.right - l.left);
    }
    scoop(ground, 0, H);
    ctx.fillStyle = '#eaf5ff';
    drawPile(ground, 0, H, W);

    // Schneeflecken (schmelzen weg)
    for (let i = splats.length - 1; i >= 0; i--) {
      const s = splats[i];
      s.age += dt;
      if (s.age >= SPLAT_SECONDS) { splats.splice(i, 1); continue; }
      ctx.globalAlpha = .92 * Math.min(1, (SPLAT_SECONDS - s.age) / 4);
      ctx.fillStyle = '#f4faff';
      const slide = s.age * 2.5;
      ctx.beginPath();
      for (const b of s.blobs) {
        ctx.moveTo(s.x + b.dx + b.r, s.y + b.dy + slide);
        ctx.arc(s.x + b.dx, s.y + b.dy + slide, b.r, 0, 6.2832);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // geworfene Bälle: fliegen in die Schwungrichtung und klatschen auf
    for (let i = thrown.length - 1; i >= 0; i--) {
      const b = thrown[i];
      b.age += dt;
      b.vy += 1100 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.spin += b.vx * dt / 30;
      const hitSide = b.x < b.r || b.x > W - b.r;
      const hitGround = b.y > H - b.r;
      if (hitSide || hitGround || b.age > b.flight) {
        burst(Math.max(4, Math.min(W - 4, b.x)), Math.max(4, Math.min(H - 4, b.y)), b.r);
        thrown.splice(i, 1);
        continue;
      }
      const scale = 1 - Math.min(.35, b.age * .5); // fliegt "in den Bildschirm"
      drawBall(b.x, b.y, b.r * scale, b.spin);
    }

    // Krümel
    ctx.fillStyle = '#ffffff';
    for (let i = crumbs.length - 1; i >= 0; i--) {
      const c = crumbs[i];
      c.life -= dt;
      if (c.life <= 0) { crumbs.splice(i, 1); continue; }
      c.vy += 700 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      ctx.beginPath();
      ctx.arc(c.x, c.y, c.r, 0, 6.2832);
      ctx.fill();
    }

    // Ball in der Hand (wächst beim Halten)
    if (ball) {
      ball.r = Math.min(BALL_LIMIT, ball.r + 11 * dt);
      drawBall(ball.x, ball.y, ball.r, ball.spin);
    }
  }

  function setEnabled(on) {
    enabled = on;
    try { localStorage.setItem('odSnow', on ? 'on' : 'off'); } catch (_) {}
    cancelAnimationFrame(raf);
    canvas.style.display = on ? '' : 'none';
    if (on) { last = performance.now(); raf = requestAnimationFrame(frame); }
    else release();
  }

  function mount() {
    document.body.appendChild(canvas);
    const toggle = document.createElement('button');
    toggle.id = 'od-snow-toggle';
    toggle.type = 'button';
    const label = () => {
      toggle.textContent = enabled ? '❄️ Snow: ON' : '❄️ Snow: OFF';
      toggle.setAttribute('aria-pressed', String(enabled));
    };
    toggle.addEventListener('click', () => { setEnabled(!enabled); label(); });
    label();
    document.body.appendChild(toggle);
    resize();
    window.addEventListener('resize', resize);
    setEnabled(enabled);
  }

  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount, { once: true });
})();
