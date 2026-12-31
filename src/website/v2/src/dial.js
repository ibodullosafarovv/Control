/* The logo as a timer.
 *
 * Opening, ms after the page is ready
 *     0  the words, alone
 *   700  noise pops in beside them, 45 ms apart
 *  2900  the dot leans back (anticipation), then rolls round the C to 25
 *  2900-5100  the world dims with it, each card is swept off as the dot passes its minute
 *  5400  the timer runs for real
 * Touch it at any point and it is yours.
 */
import * as T from 'three';

const AT = { noise: 700, lean: 2900, roll: 3150, run: 5400 };
const ROLL = { to: 25, time: 1950 };
const $ = s => document.querySelector(s), all = s => [...document.querySelectorAll(s)];
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const rad = d => d * Math.PI / 180, clamp = (v, a, b) => Math.min(b, Math.max(a, v)), mix = (a, b, t) => a + (b - a) * t;
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

/* ---------- where a minute sits on the C: 0 at its lower end, 60 at its upper end, -10 in the opening ---------- */
const phi = m => rad(45 - 4.5 * m);
const spot = (m, r = 1) => [r * Math.sin(phi(m)), -r * Math.cos(phi(m))];

/* ---------- scene ---------- */
const canvas = $('#stage');
const gl = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
gl.toneMapping = T.NeutralToneMapping; gl.shadowMap.enabled = true; gl.shadowMap.type = T.VSMShadowMap;
const scene = new T.Scene(), cam = new T.PerspectiveCamera(26, 1, .1, 60);

{ // a small photo studio, only for the reflections
  const room = new T.Scene(); room.background = new T.Color(0x20242c);
  const box = (w, h, x, y, z, power) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(power, power, power), side: T.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); room.add(m); };
  box(7, 3, -3, 6, 4, 9); box(1.2, 8, 7, 1, 3, 6); box(8, 1, 0, -6, 4, 1.6); box(2, 2, -7, -1, 2, 2.2);
  const pm = new T.PMREMGenerator(gl); scene.environment = pm.fromScene(room, .03).texture; pm.dispose();
}
const key = new T.DirectionalLight(0xffffff, 2.1); key.position.set(-2.4, 3.6, 5); key.castShadow = true;
key.shadow.mapSize.set(2048, 2048); key.shadow.radius = 11; key.shadow.blurSamples = 20; key.shadow.bias = -.0004;
Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 26 });

const rig = new T.Group(); scene.add(rig); rig.add(key, key.target);
const wall = new T.Mesh(new T.PlaneGeometry(9, 9), new T.ShadowMaterial({ opacity: .3 })); wall.position.z = -.3; wall.receiveShadow = true; rig.add(wall);

/* the C: a rounded bar with a groove for the dot, turned on a lathe, with two half-lathed round ends */
function profile(half) {
  const w = .215, back = -.17, top = .13, r = .05, g = .158, gz = .105, p = [];
  const arc = (cx, cy, rr, a, b, n) => { for (let i = 0; i <= n; i++) { const t = rad(mix(a, b, i / n)); p.push([cx + rr * Math.cos(t), cy + rr * Math.sin(t)]); } };
  const rim = Math.sqrt(g * g - (top - .018 - gz) ** 2);
  if (half) p.push([0, back]);
  else { arc(-(w - r), back + r, r, 180, 270, 6); }
  arc(w - r, back + r, r, 270, 360, 6);
  arc(w - .022, top - .022, .022, 0, 90, 5);
  const e = Math.asin((top - .018 - gz) / g) * 180 / Math.PI;
  p.push([rim + .006, top]);
  if (half) arc(0, gz, g, e, -90, 14);
  else { arc(0, gz, g, e, -180 - e, 28); p.push([-(rim + .006), top]); arc(-(w - .022), top - .022, .022, 90, 180, 5); p.push([-w, back + r]); }
  return p;
}
const lathe = (pts, seg, a, len) => new T.LatheGeometry(pts.map(([x, y]) => new T.Vector2(x, y)), seg, a, len).rotateX(Math.PI / 2);
function merge(list) {
  const pos = [], nor = [], idx = []; let base = 0;
  for (const g of list) { pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array); idx.push(...[...g.index.array].map(i => i + base)); base += g.attributes.position.count; }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3)); g.setIndex(idx); return g;
}
const cap = a => { const g = lathe(profile(true), 28, 0, Math.PI); g.rotateZ(a > rad(90) ? a + Math.PI : a); g.translate(Math.sin(a), -Math.cos(a), 0); return g; };
const barGeo = merge([lathe(profile(false).map(([x, y]) => [x + 1, y]), 150, rad(135), rad(270)), cap(rad(45)), cap(rad(135))]);
const barMat = new T.MeshPhysicalMaterial({ color: 0x14161c, roughness: .36, clearcoat: .7, clearcoatRoughness: .2, side: T.DoubleSide });
const bar = new T.Mesh(barGeo, barMat); bar.castShadow = bar.receiveShadow = true; rig.add(bar);

/* an arc with round ends whose length can change every frame */
class Arc {
  constructor(tube, z, mat, seg = 90, side = 12) {
    this.tube = tube; this.z = z; this.seg = seg; this.side = side; this.cap = 7;
    this.rings = seg + 1 + this.cap * 2; const n = this.rings * (side + 1), g = new T.BufferGeometry(), idx = [];
    this.p = new Float32Array(n * 3); this.n = new Float32Array(n * 3);
    g.setAttribute('position', new T.BufferAttribute(this.p, 3)); g.setAttribute('normal', new T.BufferAttribute(this.n, 3));
    for (let i = 0; i < this.rings - 1; i++) for (let j = 0; j < side; j++) { const a = i * (side + 1) + j, b = a + side + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
    g.setIndex(idx); this.mesh = new T.Mesh(g, mat); this.mesh.frustumCulled = false; this.last = '';
  }
  set(m0, m1) { // minutes
    const id = m0.toFixed(3) + m1.toFixed(3); if (id === this.last) return; this.last = id;
    this.mesh.visible = m1 - m0 > .02; if (!this.mesh.visible) return;
    const { tube, cap, rings, side, seg } = this, s0 = -phi(m0), s1 = -phi(m1); let k = 0;
    for (let i = 0; i < rings; i++) {
      let s, rho, tan = 0;
      if (i < cap) { const t = i / cap * Math.PI / 2; s = s0 - tube * Math.cos(t); rho = Math.sin(t); tan = -Math.cos(t); }
      else if (i >= rings - cap) { const t = (rings - 1 - i) / cap * Math.PI / 2; s = s1 + tube * Math.cos(t); rho = Math.sin(t); tan = Math.cos(t); }
      else { s = mix(s0, s1, (i - cap) / seg); rho = 1; }
      const a = -s, rx = Math.sin(a), ry = -Math.cos(a), tx = -Math.cos(a), ty = -Math.sin(a);
      for (let j = 0; j <= side; j++) {
        const q = j / side * Math.PI * 2, c = Math.cos(q) * rho, d = Math.sin(q) * rho;
        this.p[k] = rx * (1 + tube * c); this.p[k + 1] = ry * (1 + tube * c); this.p[k + 2] = this.z + tube * d;
        this.n[k] = rx * c + tx * tan; this.n[k + 1] = ry * c + ty * tan; this.n[k + 2] = d; k += 3;
      }
    }
    this.mesh.geometry.attributes.position.needsUpdate = this.mesh.geometry.attributes.normal.needsUpdate = true;
  }
}

const HOT = new T.Color('#ff5a1f');
const glowMat = new T.MeshBasicMaterial({ color: new T.Color('#ff4a12'), toneMapped: false });
const glow = new Arc(.05, -.012, glowMat, 130, 10); rig.add(glow.mesh);
const dotMat = new T.MeshPhysicalMaterial({ color: '#ff4a10', roughness: .28, clearcoat: 1, clearcoatRoughness: .12, emissive: HOT, emissiveIntensity: .1 });
const dot = new T.Mesh(new T.SphereGeometry(.15, 48, 32), dotMat); dot.castShadow = true; rig.add(dot);
const lamp = new T.PointLight('#ff6a2a', 0, 3.2, 1.6); rig.add(lamp);
const halo = new T.Sprite(new T.SpriteMaterial({ transparent: true, depthWrite: false, blending: T.AdditiveBlending, map: (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64); for (let i = 0; i <= 10; i++) g.addColorStop(i / 10, `rgba(255,96,34,${(.55 * (1 - i / 10) ** 3).toFixed(4)})`); x.fillStyle = g; x.fillRect(0, 0, 128, 128); return new T.CanvasTexture(c); })() }));
halo.scale.setScalar(1.5); rig.add(halo);

/* one tick a minute */
const ticks = new T.InstancedMesh(new T.BoxGeometry(.012, 1, .01), new T.MeshBasicMaterial({ transparent: true }), 61); rig.add(ticks);
{ const o = new T.Object3D(); for (let m = 0; m <= 60; m++) { const long = m % 5 === 0; const [x, y] = spot(m, 1.335 + (long ? .012 : 0)); o.position.set(x, y, -.05); o.rotation.z = phi(m); o.scale.set(long ? 1.7 : 1, long ? .085 : .05, 1); o.updateMatrix(); ticks.setMatrixAt(m, o.matrix); ticks.setColorAt(m, new T.Color(0)); } }

/* the day laid into the groove: 07:00 at the lower end, 23:00 at the upper end */
const hour = h => (h - 7) / 16 * 60;
const DAY = [
  { a: 8, b: 14, c: '#2f6bff', t: 'School', n: '8:00', o: 0 },
  { a: 18, b: 20, c: '#ff5a1f', t: 'Essay', n: '18:00', o: 1.2, up: 1, task: 1 },
  { a: 15, b: 17, c: '#ffd52e', t: 'Football', n: '15:00', o: .35, up: 1, side: -.9 },
  { a: 17, b: 18, c: '#ff4f9a', t: 'Dinner', n: '17:00', o: .65, up: 1 },
];
for (const d of DAY) { d.arc = new Arc(.128, .1, new T.MeshPhysicalMaterial({ color: d.c, roughness: .35, clearcoat: .8, clearcoatRoughness: .2 }), 60, 16); d.arc.mesh.castShadow = true; rig.add(d.arc.mesh); }


/* ---------- the noise ---------- */
const pic = '<svg viewBox="0 0 236 132" aria-hidden="true"><rect width="236" height="132" fill="#7b4dff"/><circle cx="172" cy="38" r="20" fill="#ffd52e"/><path d="M0 132V96l52-34 44 30 38-52 102 74v18z" fill="#24107a"/><path d="M0 132v-14l70-20 60 22 106-16v28z" fill="#ff4f9a"/><circle cx="118" cy="66" r="25" fill="#fff"/><path d="M111 54l20 12-20 12z" fill="#0c0e14"/></svg>';
const heart = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 21S3 15.3 3 8.9C3 5.900 5.300 4 7.800 4 9.600 4 11.100 5 12 6.500 12.900 5 14.400 4 16.200 4 18.700 4 21 5.900 21 8.900 21 15.300 12 21 12 21z"/></svg>';
const chat = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M4 3h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-8l-6 4v-4H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/></svg>';
/* x, y from the middle of the dial, in dial widths on a wide screen and half-screens on a phone (second), turn, minute at which it goes, layer */
const NOISE = [
  ['bub', '<small>Group chat</small>DID YOU SEE THAT', -.60, -.52, -.44, -.40, -5, 9, 'f'],
  ['vid', pic + '<div>Next video in 5</div>', .58, -.58, .66, -.33, 6, 17, 'f'],
  ['app grn', chat + '<em data-n="47">47</em>', -.74, .06, -.84, -.17, -9, 5, 'f'],
  ['app pink', heart + '<em data-n="128">128</em>', .78, .06, .86, -.10, 8, 12, 'f'],
  ['sale yel', 'Ends tonight<b>70% off</b>', -.50, .62, -.66, .22, 7, 20, 'f'],
  ['', '<small>Now</small>Someone you may know just posted', .42, .70, .40, .345, -4, 14, 'f'],
];
const cards = NOISE.map(([cls, html, x, y, px, py, r, gone, layer], i) => {
  const el = document.createElement('div'); el.className = 'card ' + cls + (layer.includes('far') ? ' far' : ''); el.innerHTML = html;
  $(layer[0] === 'f' ? '.noise.front' : '.noise.back').append(el);
  const c = { el, x, y, px, py, r, gone, i, out: 0, v: 0, pop: 0, pv: 0, shake: 0, seed: i * 1.7, w: 0, h: 0 }; return c;
});

/* ---------- state ---------- */
let mid = 0, midX = 0, ref0 = 1, spread = 0, min = -10, vel = 0, goal = -10, held = false, touched = false, running = false, left = 0, prev = performance.now(), W = 0, H = 0, tall = false, born = 0, stage = 0, dim = 0, hush = 0;
const job = $('.job'), dialEl = $('.dial'), range = $('#minutes'), tagBox = $('.tags');
const tag = (html, cls = '') => { const e = document.createElement('div'); e.className = 'tag ' + cls; e.innerHTML = html; tagBox.append(e); return e; };
for (const d of DAY) d.el = tag(`<b>${d.n}</b>${d.t}`);
const firstName = 'Essay';
/* the homework: typed on one line, then Plan my day drops it into the gap. Pressing the button does it again. */
const LINE = 'Essay 2h', line = $('.plan .line'), ask = $('.plan button'); let planAt = Infinity;
ask.addEventListener('click', () => { if (dayAt === Infinity) return; const now = performance.now(); dayAt = Math.min(dayAt, now - 9999); planAt = now + 420; });
/* the week panel: the pane lies under the C, its words over it */
const weekEl = $('#week'), pane = $('.wk-pane'), card = $('.wk'), wk = { to: -10, m: -10, v: 0, in: false };
addEventListener('day', e => { wk.to = e.detail || -10; });
const nums = [0, 15, 30, 45, 60].map(m => ({ m, el: tag(String(m), 'tick c') }));
{ const under = document.createElement('div'); under.className = 'tags under'; tagBox.before(under); for (const n of nums) under.append(n.el); }

/* poses the C moves through as you scroll: centre (half-screens), size, tilt */
const POSES = {
  wide: [
    { x: .46, y: 0, d: .46, rx: 0, ry: 0, rz: 0 },
    { x: .50, y: -.04, d: .56, rx: -50, ry: 0, rz: -14 },
    { x: 0, y: 0, d: .3, rx: 0, ry: 0, rz: 0 },
    { x: 0, y: 0, d: .3, rx: 0, ry: 0, rz: 0 },
  ],
  tall: [
    { x: 0, y: -.04, d: .70, rx: 0, ry: 0, rz: 0 },
    { x: .04, y: -.26, d: .70, rx: -44, ry: 0, rz: -10 },
    { x: 0, y: 0, d: .3, rx: 0, ry: 0, rz: 0 },
    { x: 0, y: 0, d: .3, rx: 0, ry: 0, rz: 0 },
  ],
};
/* the ground for each part, as lightness, chroma, hue, so the colours in between stay bright: sky, the planner's green, the stats violet, sky again */
const lab = (L, C, h) => [L, C * Math.cos(rad(h)), C * Math.sin(rad(h))];
const GROUND = [[.85, .085, 236], [.90, .085, 158], [.83, .075, 300], [.88, .07, 236]], NIGHT = lab(.165, .022, 262);

const world = $('.world'), hero = $('.hero');
function size() {
  W = world.offsetWidth; H = world.offsetHeight; { const k = $('.mark'); k.style.fontSize = '100px'; k.style.fontSize = 100 * k.parentElement.querySelector('.last').offsetWidth / k.offsetWidth + 'px'; } // the large viewport, so a phone's address bar can't make it jump
  tall = W < 760 || W / H < 1;
  gl.setPixelRatio(Math.min(devicePixelRatio, tall ? 2 : 2)); gl.setSize(W, H, false); canvas.style.height = H + 'px';
  cam.aspect = W / H; cam.updateProjectionMatrix();
  const p = POSES[tall ? 'tall' : 'wide'][0], y0 = hero.getBoundingClientRect().top, box = (e, say) => { const b = e.getBoundingClientRect(); return { l: b.left - 16, r: b.right + 16, t: b.top - y0 - 16, b: b.bottom - y0 + 16, say }; };
  const head = box($('h1')), say = box($('.say'), true), cy = tall ? (head.b + say.t) / 2 : hero.offsetHeight * .5;
  p.d = tall ? Math.min(.64, (say.t - head.b + 20) / (1.26 * W)) : Math.min(.46, .31 * W / H);
  if (!tall) { POSES.wide[1].d = Math.min(.56, .38 * W / H); }
  const d0 = p.d * (tall ? W : H) * 1.2; ref0 = d0; midX = W / 2 * (1 + p.x);
  dialEl.style.setProperty('--d', d0 + 'px'); dialEl.style.left = midX + 'px';
  dialEl.style.top = cy + 'px'; p.y = 1 - 2 * cy / H; mid = cy;
  const flat = W > H && H < 520;
  { // the panel, and the C in the middle of it
    const vh = hero.offsetHeight, e = parseFloat(getComputedStyle($('.last').parentElement).paddingLeft), copy = $('#week .copy1'), under = tall ? copy.offsetTop + copy.offsetHeight + 24 : 0;
    const w = tall ? Math.min(W - e * 2, 560) : Math.min(W * .42, (vh - 130) * .92, 720), h = tall ? Math.min(w * 1.12, vh - under - 18) : Math.min(w * 1.1, vh - 110), x = tall ? (W - w) / 2 : W - e - w, y = tall ? under : (vh - h) / 2 + 24, top = h < 330 ? 40 : 62, foot = h < 330 ? 66 : 104, d = Math.min(w * .6, (h - top - foot) * .84);
    for (const el of [pane, card]) { el.style.left = x + 'px'; el.style.top = y + 'px'; el.style.width = w + 'px'; el.style.height = h + 'px'; } card.classList.toggle('small', h < 330);
    const cy1 = y + top + (h - top - foot) / 2; card.style.setProperty('--c', d + 'px'); card.style.setProperty('--y', cy1 - y + 'px'); Object.assign(POSES[tall ? 'tall' : 'wide'][2], { x: (x + w / 2 - W / 2) / (W / 2), y: 1 - 2 * cy1 / H, d: d / (tall ? W : H) });
  }
  spread = tall ? Math.min(H / 2, ((say.t - head.b) / 2 - 22) / .4) : 0;
  for (const c of cards) { // no card may touch the words
    c.w = c.el.offsetWidth; c.h = c.el.offsetHeight; c.dx = c.dy = 0; c.off = tall ? c.px === null : c.x === null || flat; if (tall || c.off) continue;
    const l = midX + c.x * d0 - c.w / 2, r = l + c.w, edge = Math.max(head.r, say.r) + 8; c.dx = l < edge ? edge - l : Math.min(0, W - 20 - r); c.dy = Math.max(0, 84 - (mid + c.y * d0 - c.h / 2)) + Math.min(0, H - 20 - (mid + c.y * d0 + c.h / 2));
  }
  const short = tall && H / W < 2; POSES.tall[1].y = short ? -.36 : -.26; POSES.tall[1].d = short ? .60 : .70;
}
const DIST = 9, unit = () => H / (2 * Math.tan(rad(13)) * DIST); // pixels in one scene unit at the dial

/* ---------- turning it ----------
 * Take the dot, or press anywhere on the ring. It stops dead at 0 and at 60, clicks onto every 5 minutes, and letting go
 * anywhere starts the timer. Start and Stop in the middle do the same without dragging. */
const btn = $('.dial .go');
const place0 = e => { const b = dialEl.getBoundingClientRect(), x = e.clientX - b.left - b.width / 2, y = e.clientY - b.top - b.height / 2; let a = (45 - Math.atan2(x, y) * 180 / Math.PI) / 4.5; if (a < -10) a += 80; return { a, r: Math.hypot(x, y) / (b.width / 2 / 1.2) * 1.215 }; };
const onRing = e => { const { r } = place0(e); return r > .66 && r < 1.42; };
function follow(e) {
  const { a } = place0(e); let m = clamp(a, 0, 60); // the opening of the C belongs to whichever end is nearer
  if (a > 60 && goal < 30) m = 0; if (Math.abs(m - Math.max(0, goal)) > 32) return; // never jumps across the opening
  const n = Math.round(m / 5) * 5; goal = mix(m, n, .6);
}
function start(m) { touched = true; held = false; goal = m; left = m * 60; running = true; sync(); }
function stop() { touched = true; held = false; running = false; goal = -10; sync(); }
function sync() { range.value = Math.max(0, Math.round(goal)); range.setAttribute('aria-valuetext', running ? range.value + ' minutes' : 'off'); }
function drop() { if (!held) return; held = false; dialEl.classList.remove('held'); const m = Math.round(goal / 5) * 5; m < 5 ? stop() : start(m); }
dialEl.addEventListener('pointerdown', e => {
  if (e.button || e.target === btn || !onRing(e)) return; e.preventDefault();
  touched = held = true; running = false; dialEl.classList.add('held'); { const { a } = place0(e); goal = a >= 0 && a <= 60 ? a : clamp(goal, 0, 60); } follow(e);
});
addEventListener('pointermove', e => { if (held) { if (e.pointerType === 'mouse' && !e.buttons) drop(); else follow(e); } else if (e.pointerType === 'mouse' && dialEl.contains(e.target)) dialEl.classList.toggle('near', onRing(e)); });
for (const n of ['pointerup', 'pointercancel', 'blur']) addEventListener(n, drop);
dialEl.addEventListener('touchstart', e => { if (e.target !== btn && onRing(e.touches[0])) e.preventDefault(); }, { passive: false });
btn.addEventListener('click', () => running ? stop() : start(25));
range.addEventListener('input', () => { const m = +range.value; m ? start(m) : stop(); });

/* ---------- each frame ---------- */
const v3 = new T.Vector3(), tint = new T.Color();
let auto = null, dayAt = Infinity, shown = -1; for (const d of DAY) d.q = d.v = 0; const clockEl = $('.time');
function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - prev) / 1000, 0, .034); prev = now; const age = now - born;

  // the opening
  if (!touched && !still && stage < .3) {
    if (age > AT.lean && age < AT.roll) goal = -11.4;
    else if (age >= AT.roll && age < AT.roll + ROLL.time) { const t = (age - AT.roll) / ROLL.time, e = t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2; goal = mix(-11.4, ROLL.to, e); }
    else if (age >= AT.run && !auto) { auto = true; start(ROLL.to); touched = false; }
  }
  if (running && !held) { left = Math.max(0, left - dt); goal = left / 60; if (!left) { running = false; goal = -10; } }

  // critically damped, so a grab mid-roll carries on from where it is
  const k = held ? 900 : 220, c = 2 * Math.sqrt(k); for (let i = 0; i < 2; i++) { vel += (k * (goal - min) - c * vel) * dt / 2; min += vel * dt / 2; }

  // which part of the page
  const s = parts(); stage += (s - stage) * (still ? 1 : 1 - Math.exp(-dt * 9)); if (Math.abs(s - stage) < .0004) stage = s;
  if (covered()) return;
  const i0 = clamp(Math.floor(stage), 0, 2), t = smooth(stage - i0), P = POSES[tall ? 'tall' : 'wide'];
  const endPose = slotPose(), A = i0 === 3 ? endPose : P[i0], B = i0 === 2 ? endPose : P[i0 + 1], pose = {}; for (const key of ['x', 'y', 'd', 'rx', 'ry', 'rz']) pose[key] = mix(A[key], B[key], t);
  // the C and its panel leave with the words; once they are gone it waits as the first letter
  const lift = Math.max(0, hero.offsetHeight - weekEl.getBoundingClientRect().bottom); if (lift >= H) Object.assign(pose, endPose); else pose.y += 2 * lift / H;
  const ref = tall ? W : H, u = unit(), scale = pose.d * ref / 2.43 / u;
  rig.scale.setScalar(scale); rig.position.set(pose.x * W / 2 / u, pose.y * H / 2 / u, 0); rig.rotation.set(rad(pose.rx), rad(pose.ry), rad(pose.rz));
  cam.position.set(0, 0, DIST); cam.lookAt(0, 0, 0);

  const open = 1 - smooth(stage * 1.6), day = smooth(1 - Math.abs(stage - 1) * 1.7), week = smooth(1 - Math.abs(stage - 2) * 1.55), end = smooth((stage - 2.35) / .65);
  dim = clamp(min / 22, 0, 1); hush = dim * open;

  // ground and ink
  const day0 = lab(...[0, 1, 2].map(n => mix(GROUND[i0][n], GROUND[i0 + 1][n], t))), g = day0.map((v, n) => mix(v, NIGHT[n], hush));
  document.documentElement.style.setProperty('--bg', `oklab(${g.map(v => v.toFixed(4)).join(' ')})`);
  document.body.classList.toggle('dark', g[0] < .5);
  scene.environmentIntensity = mix(1, .16, hush); key.intensity = mix(2.1, .12, hush); wall.material.opacity = mix(.3, .5, hush) * (1 - week);
  lamp.intensity = mix(0, 1.5, hush); dotMat.emissiveIntensity = mix(.12, .85, hush); halo.material.opacity = hush;

  // the dot, and its light in the groove
  for (let n = 0; n < 2; n++) { wk.v += (90 * (wk.to - wk.m) - 17 * wk.v) * dt / 2; wk.m += wk.v * dt / 2; } if (still) wk.m = wk.to; if (!wk.in && stage > 1.85) { wk.in = true; dispatchEvent(new Event('weekin')); }
  const atHome = 1 - smooth((min + 10) / 8), m = mix(mix(min, 0, day), wk.m, week), mEnd = mix(m, -10, end);
  const [x, y] = spot(mEnd); dot.position.set(x, y, .1); dot.scale.setScalar(mix(1, 1.16, Math.max(atHome * open, end)) * (1 - day * .999)); dot.rotation.z = phi(mEnd) * 6;
  lamp.position.set(x, y, .17); halo.position.set(x, y, .12); glow.set(0, Math.max(0, mEnd) * (1 - day));
  for (let n = 0; n <= 60; n++) { tint.set(document.body.classList.contains('dark') ? (n <= min ? '#ffffff' : '#3b4356') : (n <= (week > .5 ? wk.m : min) ? '#0c0e14' : week > .5 ? '#b9b2cc' : '#3d6f9e')); ticks.setColorAt(n, tint); }
  ticks.instanceColor.needsUpdate = true; ticks.material.opacity = Math.max(open, clamp(week * 4 - 3, 0, 1)); ticks.visible = ticks.material.opacity > .01;

  // the day: once the C lies down, the blocks drop into it one after another, the essay last
  const flat1 = stage > .66 && stage < 1.36; if (!flat1) dayAt = planAt = Infinity; else if (dayAt === Infinity) { dayAt = now; planAt = now + 3300; }
  { const words = LINE.slice(0, still ? LINE.length : clamp(Math.floor((now - dayAt - 2000) / 85), 0, LINE.length)); if (line.textContent !== words) line.textContent = words; ask.classList.toggle('down', !still && now > planAt - 260 && now < planAt - 80); }
  for (const d of DAY) {
    const want = still ? (flat1 ? 1 : 0) : (d.task ? now > planAt : now - dayAt > 1100 + d.o * 900) ? 1 : 0; d.v += ((want ? 95 : 160) * (want - d.q) - (want ? 13 : 26) * d.v) * dt; d.q += d.v * dt; if (still) d.q = want;
    const q = d.q, a = hour(d.a), b = hour(d.b); d.arc.set(a + 1.75, mix(a + 1.8, Math.max(b - 1.75, a + 1.9), clamp(q, 0, 1))); d.arc.mesh.visible = q > .02; d.arc.mesh.position.z = Math.max(0, 1 - q) * 1.5;
    place(d.el, spot((a + b) / 2, d.up ? 1.3 : 1.44), d.up ? .4 : 0, clamp((q - .6) / .35, 0, 1) * day, d.side);
  }
  { // the panel comes up from below as the C turns to face you
    const o = clamp((week - .45) / .45, 0, 1), y = (1 - o) * 60 * Math.sign(2.0001 - stage); pane.style.opacity = card.style.opacity = o.toFixed(3); pane.style.transform = card.style.transform = still ? `translateY(${-lift}px)` : `translateY(${(y - lift).toFixed(1)}px)`; pane.style.visibility = card.style.visibility = o < .02 ? 'hidden' : 'visible';
  }
  for (const n of nums) place(n.el, spot(n.m, 1.5), 0, open * .7);
  gl.render(scene, cam);

  // clock
  // set in steps of five, then counting down; the digits roll, see ui/clock.jsx
  const secs = running ? Math.ceil(left) : Math.max(0, Math.round(min / 5) * 5) * 60; if (secs !== shown) { shown = secs; const m = Math.floor(secs / 60), r = secs % 60; clockEl.dataset.clock = `${m}:${r}`; dispatchEvent(new CustomEvent('clock', { detail: [m, r] })); }
  const word = held ? 'Let go to start' : running || min > .5 ? firstName : 'Drag the dot'; if (job.textContent !== word) job.textContent = word;
  const lab1 = running || (min > .5 && !held) ? 'Stop' : 'Start'; if (btn.textContent !== lab1) btn.textContent = lab1; btn.style.opacity = held ? 0 : 1;
  for (const c of copies) c.e.style.opacity = clamp(tall ? 2.6 - Math.abs(stage - c.at) * 8 : 1.7 - Math.abs(stage - c.at) * 3.4, 0, 1).toFixed(3);
  dialEl.style.opacity = $('h1').style.opacity = $('.say').style.opacity = clamp(1 - stage * 3.2, 0, 1); dialEl.style.visibility = stage > .3 ? 'hidden' : 'visible';

  // the noise: swept straight outwards as the dot passes its minute, back in when you turn it down again
  for (const c of cards) {
    const want = min > c.gone || stage > .12 ? 1 : 0; c.v += (90 * (want - c.out) - 15 * c.v) * dt; c.out += c.v * dt;
    const show = age > AT.noise + 120 + c.i * 45 ? 1 : 0; c.pv += (260 * (show - c.pop) - 20 * c.pv) * dt; c.pop += c.pv * dt; if (still) { c.out = want; c.pop = 1; }
    const bx = tall ? c.px * W / 2 : c.x * ref0 + c.dx, by = tall ? c.py * spread : c.y * ref0 + c.dy, len = Math.hypot(bx, by) || 1, far = Math.max(W, H) * .95;
    c.shake *= Math.exp(-dt * 7);
    const X = midX + bx + bx / len * far * c.out, Y = mid + by + by / len * far * c.out;
    const R = c.r + c.out * c.r * 5 + Math.sin(now / 28) * 3 * c.shake;
    c.el.style.transform = `translate3d(${(X - c.w / 2).toFixed(1)}px,${(Y - c.h / 2).toFixed(1)}px,0) rotate(${R.toFixed(2)}deg) scale(${(Math.max(.001, c.pop) * (1 + .07 * c.shake)).toFixed(3)})`;
    c.el.style.visibility = c.out > .98 || c.pop < .02 || c.off ? 'hidden' : 'visible';
  }
  if (!still && now > nextPing && stage < .12) { nextPing = now + 2600 + Math.random() * 1600; const live = cards.filter(c => c.out < .1 && !c.off); if (live.length) { const c = live[Math.floor(Math.random() * live.length)]; c.shake = 1; const n = c.el.querySelector('[data-n]'); if (n) n.textContent = n.dataset.n = +n.dataset.n + 1 + Math.floor(Math.random() * 3); } }
}
let nextPing = 0;

/* a label that follows a point on the C */
function place(el, [x, y], z, o, lean) {
  if (o < .01) { if (el.style.opacity !== '0') el.style.opacity = 0; return; }
  v3.set(x, y, z).applyMatrix4(rig.matrixWorld).project(cam); const X = (v3.x + 1) / 2 * W, Y = (1 - v3.y) / 2 * H;
  const mid = el.classList.contains("c"), side = lean ?? (mid || z > .1 ? -.5 : x < -.2 ? -1 : 0), up = (mid || z > .1) && !el.classList.contains("tick") ? -100 : -50;
  el.style.opacity = o.toFixed(3); el.style.transform = `translate(${X.toFixed(1)}px,${Y.toFixed(1)}px) translate(${side * 100}%,${up}%)`;
}
/* how far down the page, as 0..3 */
const secs = all('[data-stage]'), copies = all('.copy').map(e => ({ e: e.firstElementChild, at: +e.dataset.stage }));
function parts() { const y = scrollY + H * .5; let v = 0; for (let i = 1; i < secs.length; i++) { const top = secs[i].offsetTop, end = i === secs.length - 1, a = end ? top - H * .5 : top - H * .45, z = end ? top : top + H * .5; v += clamp((y - a) / (z - a), 0, 1); } return v; }
const covers = all('.cover'), covered = () => covers.some(c => { const r = c.getBoundingClientRect(); return r.top <= 0 && r.bottom >= H; });
/* the last pose: the C waits where the first letter will be, and the rest of the word rises to it */
const slot = $('.slot');
function slotPose() { const b = slot.getBoundingClientRect(), d = b.height * 1.03, rest = Math.max(0, document.documentElement.scrollHeight - innerHeight - scrollY); return { x: (b.left + b.width / 2 - W / 2) / (W / 2) + d * .02 / W, y: -(b.top - rest + b.height / 2 - H / 2) / (H / 2), d: d / (tall ? W : H), rx: 0, ry: 0, rz: 0 }; }

new ResizeObserver(size).observe(world);
document.fonts.ready.then(() => { size(); born = prev = performance.now(); if (still) { goal = min = 25; left = 1500; range.value = 25; } requestAnimationFrame(frame); });
window.__dial = { get min() { return min; }, get stage() { return stage; }, get week() { return wk.m; }, cards };
