/*
 * Fledge shared 3D engine (Three.js r160 UMD global, loaded from CDN with defer).
 *
 * Each 3D page sets <body data-scene="home|parents|kids|lessons"> and includes:
 *   <script defer src="https://unpkg.com/three@0.160.0/build/three.min.js"></script>
 *   <script defer src="assets/engine.js"></script>
 * The engine self-boots on DOMContentLoaded.
 *
 * Hard rules honored here:
 * - prefers-reduced-motion is checked BEFORE any THREE call. Reduced motion
 *   means no WebGL at all; the CSS .scene-fallback gradient stays visible.
 * - renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
 * - Fewer meshes under 700px viewports (LITE mode)
 * - Exactly ONE requestAnimationFrame loop per page
 * - Scroll and pointer listeners are { passive: true }; motion is lerp-smoothed
 * - Canvas is purely decorative: no content lives in WebGL
 */
window.FledgeEngine = (function () {
  'use strict';

  var PAL = {
    light: {
      fern: 0x7cbe8d, pine: 0x2f6249, mist: 0xddefe0, card: 0xffffff,
      screen: 0xeef6ef, ink: 0x1e2924, grey: 0xa7b5aa,
      money: 0xc99e3a, independence: 0x4e9a68, safety: 0x4e7fc9,
      home: 0xbe7048, people: 0x8a6fc8, coin: 0xe2bd55
    },
    dark: {
      fern: 0x8fce9f, pine: 0x3b7a5a, mist: 0x2c493a, card: 0x2a3d31,
      screen: 0x22352a, ink: 0xe9f2eb, grey: 0x55685b,
      money: 0xe0b45e, independence: 0x79c48f, safety: 0x7ba7e3,
      home: 0xd08f6f, people: 0xa793d9, coin: 0xecd07a
    }
  };

  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function ease(t) { t = clamp01(t); return t * t * (3 - 2 * t); }
  function lerp(a, b, t) { return a + (b - a) * t; }

  /* ------------------------------------------------------------ helpers */

  function std(color, opts) {
    var m = new THREE.MeshStandardMaterial({
      color: color, roughness: 0.55, metalness: 0.08
    });
    if (opts) {
      if (opts.transparent) { m.transparent = true; m.opacity = opts.opacity != null ? opts.opacity : 1; }
      if (opts.roughness != null) m.roughness = opts.roughness;
      if (opts.metalness != null) m.metalness = opts.metalness;
      if (opts.flat) m.flatShading = true;
    }
    return m;
  }

  function basic(color, opacity) {
    return new THREE.MeshBasicMaterial({
      color: color, transparent: true, opacity: opacity != null ? opacity : 1
    });
  }

  function box(w, h, d, mat) {
    return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  }

  /* Stylized phone: rounded-feel body box + bright screen plane + notch. */
  function makePhone(C, scale) {
    var g = new THREE.Group();
    var body = box(3.1, 6.3, 0.34, std(C.pine, { roughness: 0.4, metalness: 0.2 }));
    g.add(body);
    var screen = new THREE.Mesh(new THREE.PlaneGeometry(2.72, 5.86), basic(C.screen, 1));
    screen.position.z = 0.18;
    g.add(screen);
    var notch = box(0.92, 0.15, 0.06, std(C.pine, { roughness: 0.4 }));
    notch.position.set(0, 2.72, 0.19);
    g.add(notch);
    if (scale) g.scale.setScalar(scale);
    return g;
  }

  /* Simple "lesson card": white panel, colored header bar, text-line strips,
     and a round check chip. Pure geometry, no textures needed. */
  function makeLessonCard(C, accent) {
    var g = new THREE.Group();
    var base = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 3.05), basic(C.card, 0.97));
    g.add(base);
    var bar = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 0.62), basic(accent, 1));
    bar.position.set(0, 1.21, 0.01);
    g.add(bar);
    var lines = [0.55, 0.15, -0.25];
    for (var i = 0; i < lines.length; i++) {
      var ln = new THREE.Mesh(
        new THREE.PlaneGeometry(1.7 - i * 0.35, 0.14),
        basic(C.grey, 0.85)
      );
      ln.position.set(-0.3 + i * 0.17, lines[i], 0.01);
      g.add(ln);
    }
    var chip = new THREE.Mesh(new THREE.CircleGeometry(0.3, 28), basic(accent, 1));
    chip.position.set(0, -0.95, 0.01);
    g.add(chip);
    g.traverse(function (o) {
      if (o.material) {
        o.material.transparent = true;
        o.material.userData.base = o.material.opacity;
      }
    });
    return g;
  }

  function shieldGeometry(depth) {
    var s = new THREE.Shape();
    s.moveTo(0, 1.35);
    s.bezierCurveTo(0.55, 1.18, 1.0, 1.05, 1.15, 0.95);
    s.lineTo(1.15, -0.1);
    s.bezierCurveTo(1.15, -0.78, 0.6, -1.22, 0, -1.48);
    s.bezierCurveTo(-0.6, -1.22, -1.15, -0.78, -1.15, -0.1);
    s.lineTo(-1.15, 0.95);
    s.bezierCurveTo(-1.0, 1.05, -0.55, 1.18, 0, 1.35);
    return new THREE.ExtrudeGeometry(s, {
      depth: depth || 0.16, bevelEnabled: true,
      bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 2
    });
  }

  /* Soft ambient motes floating in the background. */
  function makeMotes(scene, C, count, spread) {
    var motes = [];
    var geo = new THREE.SphereGeometry(0.09, 10, 10);
    for (var i = 0; i < count; i++) {
      var m = new THREE.Mesh(geo, basic(i % 3 === 0 ? C.fern : C.mist, 0.5));
      m.position.set(
        (Math.random() - 0.5) * spread,
        (Math.random() - 0.5) * spread * 0.7,
        -2 - Math.random() * 5
      );
      m.userData = { ph: Math.random() * Math.PI * 2, sp: 0.3 + Math.random() * 0.5 };
      scene.add(m);
      motes.push(m);
    }
    return motes;
  }

  function driftMotes(motes, t) {
    for (var i = 0; i < motes.length; i++) {
      var m = motes[i];
      m.position.y += Math.sin(t * m.userData.sp + m.userData.ph) * 0.0022;
      m.position.x += Math.cos(t * m.userData.sp * 0.7 + m.userData.ph) * 0.0014;
    }
  }

  /* ============================================================ HOME =====
     Phone covered in app-block cubes. A lesson card floats in on scroll,
     then blocks "unlock", scattering and fading away. */
  function buildHome(scene, camera, ctx) {
    var C = ctx.C, LITE = ctx.LITE;
    var accents = [C.fern, C.money, C.safety, C.home, C.people, C.pine];

    var phone = makePhone(C);
    phone.position.x = LITE ? 0 : 1.35;
    scene.add(phone);

    var cols = 4, rows = LITE ? 4 : 5;
    var blocks = [];
    var n = cols * rows;
    var geo = new THREE.BoxGeometry(0.5, 0.5, 0.18);
    for (var i = 0; i < n; i++) {
      var cx = i % cols, cy = Math.floor(i / cols);
      var mat = std(accents[i % accents.length], { transparent: true, roughness: 0.45 });
      var b = new THREE.Mesh(geo, mat);
      var hx = -0.95 + cx * 0.63;
      var hy = 2.05 - cy * 0.72;
      b.position.set(hx, hy, 0.32);
      b.userData = {
        hx: hx, hy: hy,
        sx: hx * 2.6 + (Math.random() - 0.5) * 2.5,
        sy: hy * 1.8 + 1.2 + Math.random() * 2.2,
        sz: 1.6 + Math.random() * 2.6,
        rs: (Math.random() - 0.5) * 2.4,
        ti: 0.3 + 0.48 * (((i * 7) % n) / n)
      };
      phone.add(b);
      blocks.push(b);
    }

    var card = makeLessonCard(C, C.fern);
    card.position.set(-7, -2, 2.6);
    card.rotation.z = -0.22;
    scene.add(card);
    var cardHome = LITE ? { x: 0, y: -0.5, z: 2.3 } : { x: -1.6, y: 0.15, z: 1.9 };

    var motes = makeMotes(scene, C, LITE ? 8 : 18, 12);

    return function (s) {
      var p = s.p, t = s.t;

      phone.rotation.y = -0.14 + p * 0.5 + s.mx * 0.05;
      phone.rotation.x = 0.04 + s.my * 0.04;
      phone.position.y = Math.sin(t * 0.8) * 0.07 - p * 0.4;

      var ct = ease((p - 0.06) / 0.28);
      card.position.x = lerp(-7, cardHome.x, ct);
      card.position.y = lerp(-2, cardHome.y, ct) + Math.sin(t * 0.9) * 0.08;
      card.position.z = lerp(2.6, cardHome.z, ct);
      card.rotation.z = lerp(-0.22, 0.05, ct);
      card.rotation.y = s.mx * 0.08;
      card.traverse(function (o) {
        if (o.material) {
          var base = o.material.userData.base != null ? o.material.userData.base : 1;
          o.material.opacity = base * clamp01(ct * 1.4);
        }
      });

      for (var i = 0; i < blocks.length; i++) {
        var b = blocks[i], u = b.userData;
        var si = ease((p - u.ti) / 0.24);
        b.position.x = lerp(u.hx, u.sx, si) + si * Math.sin(t * 0.7 + i) * 0.16;
        b.position.y = lerp(u.hy, u.sy, si) + si * Math.cos(t * 0.55 + i) * 0.16;
        b.position.z = lerp(0.32, u.sz, si);
        b.rotation.x = si * t * u.rs * 0.6;
        b.rotation.y = si * t * u.rs;
        b.material.opacity = 1 - si * 0.92;
        var sc = 1 - si * 0.35;
        b.scale.setScalar(sc);
      }

      driftMotes(motes, t);

      camera.position.x = s.mx * 0.5;
      camera.position.y = -p * 0.7 + s.my * -0.3;
      camera.position.z = 9.2 - p * 1.5;
      camera.lookAt(phone.position.x * 0.55, -p * 0.5, 0);
    };
  }

  /* ========================================================= PARENTS =====
     Control-panel diorama: four toggles flip on through scroll, each one
     animating a colored shield onto a mini phone. Last stage adds a
     "lock now" ring around the phone. */
  function buildParents(scene, camera, ctx) {
    var C = ctx.C, LITE = ctx.LITE;
    var stages = [C.fern, C.safety, C.money, C.pine];

    var phone = makePhone(C, LITE ? 0.62 : 0.78);
    phone.position.x = LITE ? 0.75 : 1.5;
    scene.add(phone);

    var toggles = [];
    var tx = LITE ? -1.15 : -2.1;
    var ty0 = LITE ? 1.65 : 1.95;
    var tstep = LITE ? -1.05 : -1.3;
    for (var i = 0; i < 4; i++) {
      var g = new THREE.Group();
      var track = box(1.5, 0.62, 0.3, std(C.grey, { roughness: 0.5 }));
      g.add(track);
      var knob = new THREE.Mesh(new THREE.SphereGeometry(0.27, 20, 20), std(0xf4f8f4, { roughness: 0.3 }));
      knob.position.set(-0.38, 0, 0.22);
      g.add(knob);
      g.position.set(tx, ty0 + i * tstep, 1.2);
      if (LITE) g.scale.setScalar(0.8);
      scene.add(g);
      toggles.push({
        group: g, knob: knob, track: track,
        off: new THREE.Color(C.grey), on: new THREE.Color(stages[i])
      });
    }

    var shields = [];
    var sGeo = shieldGeometry(0.14);
    for (var j = 0; j < 4; j++) {
      var sm = new THREE.Mesh(sGeo, std(stages[j], { transparent: true, opacity: 0.92, roughness: 0.35 }));
      sm.position.set(phone.position.x, 0.15 - j * 0.05, 1.0 + j * 0.22);
      sm.scale.setScalar(0.001);
      sm.userData = { base: (LITE ? 0.52 : 0.68) * (1 - j * 0.1) };
      scene.add(sm);
      shields.push(sm);
    }

    var ring = new THREE.Mesh(
      new THREE.TorusGeometry(LITE ? 2.1 : 2.7, 0.05, 12, 64),
      basic(C.pine, 0)
    );
    ring.position.copy(phone.position);
    scene.add(ring);

    var motes = makeMotes(scene, C, LITE ? 6 : 14, 11);

    return function (s) {
      var p = s.p, t = s.t;

      for (var i = 0; i < 4; i++) {
        var si = ease(p * 4.55 - i * 1.02);
        var tg = toggles[i];
        tg.knob.position.x = lerp(-0.38, 0.38, si);
        tg.track.material.color.copy(tg.off).lerp(tg.on, si);
        tg.knob.scale.setScalar(1 + Math.sin(si * Math.PI) * 0.22);
        tg.group.position.y = (LITE ? 1.65 : 1.95) + i * (LITE ? -1.05 : -1.3) + Math.sin(t * 0.7 + i) * 0.05;
        tg.group.rotation.y = s.mx * 0.1;

        var sh = shields[i];
        var pop = si * (1 + 0.14 * Math.sin(si * Math.PI));
        sh.scale.setScalar(Math.max(0.001, pop * sh.userData.base));
        sh.material.opacity = si * 0.92;
        sh.rotation.y = Math.sin(t * 0.5 + i * 1.4) * 0.12;
      }

      var ringT = ease(p * 4.55 - 3 * 1.02);
      ring.material.opacity = ringT * 0.75;
      ring.scale.setScalar(0.6 + ringT * 0.4);
      ring.rotation.x = Math.PI / 2 + Math.sin(t * 0.6) * 0.18;
      ring.rotation.z = t * 0.4;

      phone.rotation.y = -0.1 + p * 0.32 + s.mx * 0.05;
      phone.position.y = Math.sin(t * 0.75) * 0.06;

      driftMotes(motes, t);

      camera.position.x = -0.6 + p * 1.4 + s.mx * 0.4;
      camera.position.y = 0.2 - p * 0.5 + s.my * -0.25;
      camera.position.z = 9.4 - p * 1.2;
      camera.lookAt(0.3, 0, 0.4);
    };
  }

  /* ============================================================ KIDS =====
     Coins-as-minutes rain into app buckets, pouring faster as you scroll,
     while a badge constellation fades in and links up above. */
  function buildKids(scene, camera, ctx) {
    var C = ctx.C, LITE = ctx.LITE;
    var bucketColors = [C.fern, C.safety, C.people];
    var bxs = LITE ? [-1.7, 0, 1.7] : [-2.5, 0, 2.5];
    var buckets = [];

    for (var i = 0; i < 3; i++) {
      var g = new THREE.Group();
      var wall = new THREE.Mesh(
        new THREE.CylinderGeometry(0.95, 0.72, 1.15, 26, 1, true),
        new THREE.MeshStandardMaterial({
          color: bucketColors[i], roughness: 0.5, metalness: 0.05,
          side: THREE.DoubleSide, transparent: true, opacity: 0.94
        })
      );
      g.add(wall);
      var bottom = new THREE.Mesh(new THREE.CircleGeometry(0.72, 26), std(bucketColors[i], { roughness: 0.6 }));
      bottom.rotation.x = -Math.PI / 2;
      bottom.position.y = -0.57;
      g.add(bottom);
      var tile = box(0.5, 0.5, 0.1, std(C.card, { roughness: 0.35 }));
      tile.position.set(0, 0.05, 0.95);
      g.add(tile);
      g.position.set(bxs[i], -2.1, 0);
      if (LITE) g.scale.setScalar(0.82);
      scene.add(g);
      buckets.push(g);
    }

    var coins = [];
    var coinGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.08, 22);
    var nCoins = LITE ? 10 : 22;
    for (var c = 0; c < nCoins; c++) {
      var coin = new THREE.Mesh(coinGeo, std(C.coin, { transparent: true, roughness: 0.3, metalness: 0.45 }));
      coin.userData = {
        b: c % 3,
        ph: Math.random(),
        sp: 0.55 + Math.random() * 0.6,
        jx: (Math.random() - 0.5) * 0.7,
        rz: Math.random() * Math.PI
      };
      scene.add(coin);
      coins.push(coin);
    }

    var pts = LITE
      ? [[0.3, 2.6], [1.1, 2.1], [-0.6, 2.2], [0.6, 3.1], [-1.2, 2.9], [1.6, 2.8]]
      : [[2.4, 2.5], [3.2, 2.0], [1.6, 1.9], [2.8, 3.1], [1.0, 2.8], [3.8, 2.8], [1.9, 3.4], [3.3, 1.3]];
    var badgeColors = [C.money, C.independence, C.safety, C.home, C.people, C.fern, C.coin, C.pine];
    var badges = [];
    var bGeo = new THREE.OctahedronGeometry(0.17);
    for (var k = 0; k < pts.length; k++) {
      var bm = new THREE.Mesh(bGeo, std(badgeColors[k % badgeColors.length], { transparent: true, flat: true, roughness: 0.3 }));
      bm.position.set(pts[k][0], pts[k][1], -0.6);
      scene.add(bm);
      badges.push(bm);
    }
    var linePos = [];
    for (var l = 0; l < pts.length - 1; l++) {
      linePos.push(pts[l][0], pts[l][1], -0.6, pts[l + 1][0], pts[l + 1][1], -0.6);
    }
    var lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
    var lineMat = new THREE.LineBasicMaterial({ color: C.fern, transparent: true, opacity: 0 });
    scene.add(new THREE.LineSegments(lineGeo, lineMat));

    var motes = makeMotes(scene, C, LITE ? 6 : 14, 12);

    return function (s) {
      var p = s.p, t = s.t;

      for (var i = 0; i < coins.length; i++) {
        var coin = coins[i], u = coin.userData;
        var f = (t * u.sp * 0.14 + u.ph + p * 1.7) % 1;
        var fall = f * f;
        var bx = bxs[u.b];
        coin.position.x = bx + u.jx * (1 - fall) + Math.sin(t * 1.2 + i) * 0.05;
        coin.position.y = lerp(3.6, -1.85, fall);
        coin.position.z = 0.15;
        coin.rotation.x = Math.PI / 2 + f * 5 + u.rz;
        coin.rotation.z = f * 3;
        coin.material.opacity = f > 0.86 ? (1 - f) / 0.14 : 1;
        coin.scale.setScalar(f > 0.86 ? lerp(1, 0.5, (f - 0.86) / 0.14) : 1);
      }

      for (var j = 0; j < buckets.length; j++) {
        buckets[j].position.y = -2.1 + Math.sin(t * 0.8 + j * 1.1) * 0.05;
        buckets[j].rotation.y = s.mx * 0.15;
      }

      var con = ease((p - 0.42) / 0.34);
      lineMat.opacity = con * 0.55;
      for (var k = 0; k < badges.length; k++) {
        var pop = ease((p - 0.42 - k * 0.028) / 0.2);
        badges[k].scale.setScalar(Math.max(0.001, pop * (1 + 0.12 * Math.sin(t * 1.4 + k))));
        badges[k].material.opacity = pop;
        badges[k].rotation.y = t * 0.7 + k;
      }

      driftMotes(motes, t);

      camera.position.x = s.mx * 0.5 + (LITE ? 0 : p * 0.7);
      camera.position.y = 0.6 - p * 0.9 + s.my * -0.25;
      camera.position.z = 9.6 - p * 1.4;
      camera.lookAt(LITE ? 0 : p * 0.5, 0.3 - p * 0.4, 0);
    };
  }

  /* ========================================================= LESSONS =====
     A carousel of five lesson cards, one per track color, cycling as you
     scroll, ringed by drifting track-colored dots. */
  function buildLessons(scene, camera, ctx) {
    var C = ctx.C, LITE = ctx.LITE;
    var trackColors = [C.money, C.independence, C.safety, C.home, C.people];

    var carousel = new THREE.Group();
    carousel.position.y = 0.1;
    scene.add(carousel);

    var R = LITE ? 2.7 : 3.4;
    var cards = [];
    for (var i = 0; i < 5; i++) {
      var card = makeLessonCard(C, trackColors[i]);
      var a = i * (Math.PI * 2 / 5);
      card.position.set(Math.sin(a) * R, 0, Math.cos(a) * R);
      card.rotation.y = a;
      card.userData = { a: a };
      if (LITE) card.scale.setScalar(0.8);
      carousel.add(card);
      cards.push(card);
    }

    var dots = [];
    var dGeo = new THREE.SphereGeometry(0.08, 10, 10);
    var nDots = LITE ? 14 : 34;
    for (var d = 0; d < nDots; d++) {
      var dm = new THREE.Mesh(dGeo, basic(trackColors[d % 5], 0.7));
      var da = (d / nDots) * Math.PI * 2;
      var dr = R + 1.3 + (d % 3) * 0.4;
      dm.position.set(Math.sin(da) * dr, -1.4 + (d % 5) * 0.7, Math.cos(da) * dr);
      dm.userData = { da: da, dr: dr, dy: dm.position.y };
      scene.add(dm);
      dots.push(dm);
    }

    return function (s) {
      var p = s.p, t = s.t;

      carousel.rotation.y = -p * (Math.PI * 2 * 4 / 5) + Math.sin(t * 0.3) * 0.03 + s.mx * 0.08;

      for (var i = 0; i < cards.length; i++) {
        var card = cards[i];
        var facing = Math.cos(card.userData.a + carousel.rotation.y);
        var sc = (LITE ? 0.8 : 1) * (1 + 0.12 * Math.max(0, facing));
        card.scale.setScalar(sc);
        card.position.y = Math.sin(t * 0.8 + i * 1.3) * 0.09;
      }

      for (var d = 0; d < dots.length; d++) {
        var dm = dots[d], u = dm.userData;
        var da = u.da + t * 0.06;
        dm.position.x = Math.sin(da) * u.dr;
        dm.position.z = Math.cos(da) * u.dr;
        dm.position.y = u.dy + Math.sin(t * 0.7 + d) * 0.12;
      }

      camera.position.x = s.mx * 0.6;
      camera.position.y = 0.3 + s.my * -0.3;
      camera.position.z = (LITE ? 7.6 : 8.4) - p * 0.6;
      camera.lookAt(0, 0, 0);
    };
  }

  var BUILDERS = {
    home: buildHome,
    parents: buildParents,
    kids: buildKids,
    lessons: buildLessons
  };

  /* ============================================================ boot ==== */

  function boot(page) {
    /* Reduced motion: bail before touching THREE at all. The static CSS
       gradient (.scene-fallback) remains as the whole scene. */
    var reduced = false;
    try { reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
    if (reduced) return;

    if (typeof THREE === 'undefined') return; /* CDN unavailable: fallback stays */

    var container = document.getElementById('canvas-container');
    if (!container || !BUILDERS[page]) return;

    var dark = false;
    try { dark = window.matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) {}
    var C = dark ? PAL.dark : PAL.light;
    var LITE = window.innerWidth < 700;

    var renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch (e) { return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    container.appendChild(renderer.domElement);
    container.classList.add('webgl-on');

    var scene = new THREE.Scene();
    var camera = new THREE.PerspectiveCamera(
      52, window.innerWidth / window.innerHeight, 0.1, 100
    );
    camera.position.set(0, 0, 9.2);

    scene.add(new THREE.AmbientLight(0xffffff, dark ? 0.75 : 0.85));
    var key = new THREE.DirectionalLight(0xffffff, dark ? 0.9 : 1.1);
    key.position.set(4, 7, 8);
    scene.add(key);
    var fill = new THREE.PointLight(C.fern, dark ? 1.6 : 1.1, 40);
    fill.position.set(-6, -2, 5);
    scene.add(fill);

    var update = BUILDERS[page](scene, camera, { C: C, LITE: LITE, dark: dark });

    var targetScroll = 0, p = 0;
    var mx = 0, my = 0, smx = 0, smy = 0;

    function frac() {
      var doc = document.documentElement;
      var max = doc.scrollHeight - window.innerHeight;
      return max > 0 ? (window.scrollY || window.pageYOffset || 0) / max : 0;
    }
    targetScroll = frac();
    p = targetScroll;

    window.addEventListener('scroll', function () {
      targetScroll = frac();
    }, { passive: true });

    window.addEventListener('pointermove', function (e) {
      mx = (e.clientX / window.innerWidth) * 2 - 1;
      my = (e.clientY / window.innerHeight) * 2 - 1;
    }, { passive: true });

    window.addEventListener('resize', function () {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    }, { passive: true });

    var clock = new THREE.Clock();

    /* The single rAF loop for the page. */
    function frame() {
      var t = clock.getElapsedTime();
      p += (targetScroll - p) * 0.07;
      smx += (mx - smx) * 0.05;
      smy += (my - smy) * 0.05;
      update({ t: t, p: p, mx: smx, my: smy });
      renderer.render(scene, camera);
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  /* Self-boot from <body data-scene="...">. engine.js is deferred, so the
     DOM exists; guard readyState anyway. */
  function autoboot() {
    var s = document.body ? document.body.getAttribute('data-scene') : null;
    if (s) boot(s);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoboot);
  } else {
    autoboot();
  }

  return { boot: boot };
})();
