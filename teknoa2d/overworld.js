/* EXiLED teknoa 2d — walking around Nova City. world.js builds the map; this
   draws it, moves the player a tile at a time, and hands a conversation to
   ui.js when they talk to someone with a scene.

   Art at 32px: tiles.js paints every tile at ART scale, art.js (MFArt)
   draws sprites from PNG sheets, trees.js draws trees. This file still
   carries the 16px legacy art as a fallback (drawTile) and handles the
   camera, lighting, weather, shadows, props, puddles, ambient particles,
   colour grade, vignette, and the textured void around indoor rooms.

   Keys: arrows / WASD move, Z / Enter / Space is A (talk, read), X / Shift
   held is B (run), tap direction to turn. Touch: the pad under the screen. */
(function () {
  var M = window.MFWorldMap, A = window.MFAvatar, L = window.MFLobby;
  if (!M) return;
  var TS = 16, VW = 20, VH = 12;                       /* tile size in game units, view in tiles */
  var ART = window.MFArt ? window.MFArt.ART : 1;        /* canvas pixels per game unit (art.js) */
  var T = M.T, D = M.DISTRICTS;
  D.forEach(function (d) { var i = new Image(); i.src = 'places/' + d.id + '.jpg'; });
  var world = null, ctx = null, canvas = null, tiles = {}, frame = 0;
  var api = null, s = null, active = false, raf = 0;
  var $ = function (id) { return document.getElementById(id); };

  /* ── palettes: night, neon, one mood per district ─────────── */
  var PAL = {
    worldwood: { ground: '#221d38', road: '#2f2a4a', line: '#4a4170', roof: '#3b2f6a', roof2: '#4c3d86', wall: '#1c1736', glow: ['#ff4fd8', '#7cf5ff', '#9f8cff', '#ffe97c'], tree: '#1f4a4a', leaf: '#3fd0b0', grass: '#1d3a34' },
    yucayeque: { ground: '#3a2a22', road: '#4e3a2c', line: '#6d543e', roof: '#c4473a', roof2: '#e8b13a', wall: '#2f6f5e', glow: ['#ffd36a', '#ff8a6b', '#7cffb2', '#ffe97c'], tree: '#1f5a2e', leaf: '#5fd06a', grass: '#2a4a26' },
    naturia:   { ground: '#14261f', road: '#2a3a2a', line: '#3e5a3e', roof: '#3a5a3a', roof2: '#5a7a4a', wall: '#24402c', glow: ['#7cf5ff', '#b28cff', '#7cffb2', '#7cf5ff'], tree: '#123a2a', leaf: '#3affc8', grass: '#173a2a' },
    haven:     { ground: '#4a5260', road: '#6a7282', line: '#d8dce8', roof: '#c8ccd8', roof2: '#e6e8f0', wall: '#8a92a6', glow: ['#bfe4ff', '#ffffff', '#9fd0ff', '#ffffff'], tree: '#2a5a3a', leaf: '#6ad08a', grass: '#3a6a4a' },
    majinryu:  { ground: '#2a1e22', road: '#46363a', line: '#7a4e4a', roof: '#7a2020', roof2: '#a83030', wall: '#2a2a30', glow: ['#ff6a3a', '#ffd36a', '#7cffb2', '#ff4f6a'], tree: '#2a3a2a', leaf: '#6aa060', grass: '#24302a' },
    redrum:    { ground: '#2a1014', road: '#4a2026', line: '#7a2e3a', roof: '#3a1218', roof2: '#4a1820', wall: '#1a080c', glow: ['#ff2a4a', '#ff4fd8', '#ff6a3a', '#ff2a4a'], tree: '#2a1a1a', leaf: '#6a2a2a', grass: '#2a1418' },
    vistadelsol: { ground: '#3a3a26', road: '#4a4630', line: '#6a6440', roof: '#4a6a3a', roof2: '#5a7a4a', wall: '#3a4a2a', glow: ['#ffd36a', '#7cffb2', '#ff8a6b', '#ffe97c'], tree: '#1f5a2e', leaf: '#7cd06a', grass: '#25452a' },
    none:      { ground: '#20283a', road: '#2a3248', line: '#3a4460', roof: '#2a3248', roof2: '#3a4460', wall: '#1a2030', glow: ['#9f8cff'], tree: '#1a3a30', leaf: '#3a8a6a', grass: '#1a3a2a' }
  };
  function pal(di) { return PAL[di >= 0 ? D[di].id : di === -2 ? 'vistadelsol' : 'none']; }

  function hash(a, b) {
    var h = (a * 374761393 + b * 668265263) | 0;
    h = (h ^ (h >>> 13)) * 1274126177 | 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  /* ── tile art, drawn once per (kind, district, variant) ───── */
  function tileCanvas(key, draw) {
    if (tiles[key]) return tiles[key];
    var c = document.createElement('canvas'); c.width = c.height = TS * ART;
    var g = c.getContext('2d'); draw(g); tiles[key] = c; return c;
  }
  function px(g, col, x, y, w, h) { g.fillStyle = col; g.fillRect(x, y, w || 1, h || 1); }
  /* a tile at the canvas's full resolution: the 32px street art (tiles.js)
     where there is some, else the old 16px art, doubled */
  var TILE_X = null;
  function paintTile(g, t, di, v, m, w, rv, dr) {
    if (!TILE_X) TILE_X = { T: T, D: D, pal: pal, OUT: OUT, upperOn: upperOn };
    if (ART > 1 && window.MFTiles && window.MFTiles.draw(g, t, di, v, m, w, rv, dr, TILE_X)) return;
    g.setTransform(ART, 0, 0, ART, 0, 0); drawTile(g, t, di, v, m, w, rv, dr);
  }

  /* the game boy rules: flat colours, a dark outline where things meet,
     patterns that repeat on a grid instead of noise, and every block drawn
     as one building. m says which sides matter for this tile (1 north,
     2 east, 4 south, 8 west): for roads and buildings, the sides that are
     more of the same; for water and bridges, the sides that are land or
     water. 16/32/64/128 (NE, SE, SW, NW) mark an inside corner: both
     sides next to it match but the diagonal doesn't, so the kerb, roof
     outline or grass edge has a notch to close. 256 is a building's
     upper storey (the row over its front, on a block three deep or more),
     512 a front with a storey above it. */
  var OUT = '#0b0d1a';
  /* at night the windows have lives of their own: every 25 nova minutes a
     few go on or off, after one most of the lit ones go dark, and some
     lit rooms are only a tv. 0 dark, 1 lit, 2 tv */
  function winState(x, y, i, up, v, c) {
    var baked = up ? upperOn(v, i) : !!((v >> (i + 2)) & 1 || (v & 3) === 1);
    var id = x * 4 + i * 2 + (up ? 1 : 0), h = hash(id, y * 31 + Math.floor(c.mins / 25) * 977), late = c.hour >= 1 && c.hour < 5;
    var on = baked;
    if (late ? baked && h < 0.5 : h < 0.12) on = !on;
    if (on && hash(id + 5, y + 11) < 0.1) return 2;
    return on ? 1 : 0;
  }
  function upperOn(v, i) { return !!((v >> (i * 2)) & 1) || (v & 7) === 3; }
  function drawTile(g, t, di, v, m, wave, rv, door) {
    var p = pal(di), i;
    var N = m & 1, E = m & 2, S = m & 4, Wd = m & 8;
    if (t === T.DEEP || t === T.SHALLOW) {
      var deep = t === T.DEEP, crest = deep ? '#1d4378' : '#2f69a0';
      px(g, deep ? '#0a1834' : '#123563', 0, 0, TS, TS);
      /* two crests, rocking with the tide over four frames (wave 0-3) */
      var o = [0, 1, 2, 1][wave], c1x = 1 + (v & 3) * 2, c1y = 3 + ((v >> 1) & 3), c2x = 8 - (v & 1) * 3, c2y = 9 + ((v >> 2) & 1) * 3;
      px(g, crest, c1x + o, c1y + 1, 3, 1); px(g, crest, c1x + 3 + o, c1y, 2, 1);
      if (v & 1 || v === 6) { px(g, crest, c2x - o, c2y + 1, 3, 1); px(g, crest, c2x + 3 - o, c2y, 2, 1); }
      /* a glint that comes and goes */
      if ((v + wave) % 4 === 0) px(g, deep ? '#3a6aa8' : '#7ab8e8', 3 + (v * 5) % 10, 2 + (v * 3) % 11, 1, 1);
      /* foam where it meets land: a line, brighter bits running along it,
         and a broken second row washing in and out */
      var foam = '#6fb4e0', froth = '#d8f0ff', wash = deep ? '#2a5a90' : '#4a8cc4';
      if (N) px(g, foam, 0, 0, TS, 1); if (S) px(g, foam, 0, 15, TS, 1);
      if (E) px(g, foam, 15, 0, 1, TS); if (Wd) px(g, foam, 0, 0, 1, TS);
      for (i = 0; i < TS; i++) {
        var hi = (i + wave * 2 + v) % 8 < 2, in2 = (i + wave) % 4 < 2 && wave !== 3;
        if (N) { if (hi) px(g, froth, i, 0); if (in2) px(g, wash, i, 1); }
        if (S) { if (hi) px(g, froth, TS - 1 - i, 15); if (in2) px(g, wash, i, 14); }
        if (E) { if (hi) px(g, froth, 15, i); if (in2) px(g, wash, 14, i); }
        if (Wd) { if (hi) px(g, froth, 0, TS - 1 - i); if (in2) px(g, wash, 1, i); }
      }
      return;
    }
    if (t === T.MAINLAND) {
      /* vistadelsol's bush: too thick to walk through, palms poking out */
      px(g, '#14301c', 0, 0, TS, TS);
      /* three to five round clumps, placed and sized by the variant, each
         outlined and lit from the top left; now and then a palm */
      var seed = v * 2654435761 >>> 0;
      function rnd() { seed = (seed * 1103515245 + 12345) >>> 0; return (seed >>> 8) / 16777216; }
      var clumps = 3 + Math.floor(rnd() * 3);
      for (var cI = 0; cI < clumps; cI++) {
        var cr = 2.5 + rnd() * 2, ccx = cr + 0.5 + rnd() * (TS - 2 * cr - 1), ccy = cr + 0.5 + rnd() * (TS - 2 * cr - 1);
        var leafC = cI % 2 ? '#1f5a2e' : '#2a6a34';
        for (var by2 = 0; by2 < TS; by2++) for (var bx2 = 0; bx2 < TS; bx2++) {
          var ddx = bx2 + 0.5 - ccx, ddy = by2 + 0.5 - ccy, dd = Math.sqrt(ddx * ddx + ddy * ddy);
          if (dd > cr + 0.6) continue;
          px(g, dd > cr - 0.4 ? OUT : ddx + ddy < -cr * 0.6 ? '#7cd06a' : ddx + ddy > cr * 0.5 ? '#174a26' : leafC, bx2, by2);
        }
      }
      if (v % 6 === 0) {
        /* a palm: a bent trunk and a star of fronds */
        px(g, '#5a3a22', 7, 8, 1, 6); px(g, '#5a3a22', 8, 6, 1, 3);
        [[-4, 0], [4, 0], [-3, -2], [3, -2], [-2, 2], [2, 2]].forEach(function (f) {
          for (var q = 1; q <= 3; q++) px(g, q === 3 ? '#2a6a34' : '#3a8a44', 8 + Math.round(f[0] * q / 3), 5 + Math.round(f[1] * q / 3), 1, 1);
        });
        px(g, '#7cd06a', 8, 5, 1, 1);
      }
      return;
    }
    if (t === T.SAND) {
      px(g, '#76664a', 0, 0, TS, TS);
      var sk = v & 7, sLt = '#8f7c5a', sDk = '#665840';
      if (sk === 2 || sk === 3 || sk === 6) {
        /* ripples the wind left */
        var ry = sk === 3 ? 4 : 2;
        [[2, ry], [8, ry + 5], [3, ry + 9]].forEach(function (r) { px(g, sDk, r[0], r[1] + 1, 2, 1); px(g, sDk, r[0] + 2, r[1], 3, 1); px(g, sDk, r[0] + 5, r[1] + 1, 2, 1); px(g, sLt, r[0] + 2, r[1] - 1, 3, 1); });
      } else {
        var dots = v & 1 ? [[3, 3], [11, 6], [6, 12]] : [[12, 2], [4, 9], [10, 13]];
        dots.forEach(function (d) { px(g, sLt, d[0], d[1], 2, 1); });
      }
      if (v === 4 || v === 20) { px(g, '#f2d6c8', 9, 9, 2, 1); px(g, '#d8a898', 9, 10, 3, 1); px(g, '#f4f6ff', 9, 9, 1, 1); }     /* a shell */
      if (v === 31) { px(g, OUT, 4, 7, 8, 3); px(g, '#8a6a48', 5, 8, 6, 1); px(g, '#5a3a22', 6, 8, 2, 1); }            /* driftwood */
      /* wet sand where the water reaches, its edge uneven */
      var wetC = '#5e523c';
      for (i = 0; i < TS; i++) {
        var dep = 2 + ((i + v) % 5 === 0 ? 1 : 0) + ((i + v * 3) % 7 === 0 ? -1 : 0);
        if (N) px(g, wetC, i, 0, 1, dep);
        if (S) px(g, wetC, i, TS - dep, 1, dep);
        if (Wd) px(g, wetC, 0, i, dep, 1);
        if (E) px(g, wetC, TS - dep, i, dep, 1);
      }
      return;
    }
    if (t === T.GROUND || t === T.STALL) {
      px(g, p.ground, 0, 0, TS, TS);
      var gDk = shade(p.ground, 0.8), gLt = shade(p.ground, 1.2), id = di >= 0 ? D[di].id : '';
      if (id && id !== 'naturia') {
        /* pavement: two rows of slabs, staggered, lit on the top edge */
        var sx = v & 1 ? 4 : 11;
        px(g, gDk, 0, 7, TS, 1); px(g, gDk, 0, 15, TS, 1);
        px(g, gDk, sx, 0, 1, 7); px(g, gDk, (sx + 7) % TS, 8, 1, 7);
        px(g, gLt, 0, 0, TS, 1); px(g, gLt, 0, 8, TS, 1);
        var gk = v % 8;
        if (gk === 2) { px(g, gDk, 2, 2, 2, 1); px(g, gDk, 4, 3, 1, 2); px(g, gDk, 5, 5, 2, 1); }        /* a cracked slab */
        else if (gk === 5) { px(g, p.leaf, sx - 1, 6, 1, 1); px(g, p.leaf, sx + 1, 6, 1, 1); px(g, p.leaf, sx, 5, 1, 2); }  /* a weed in the seam */
        else if (gk === 6) { px(g, p.glow[v % p.glow.length], 10, 11, 2, 1); px(g, gDk, 10, 12, 2, 1); }  /* litter catching the light */
      } else {
        /* naturia and the outskirts: packed dirt and pebbles */
        [[3, 4], [11, 2], [7, 11], [13, 13]].forEach(function (d, j) { if ((v >> j) & 1) { px(g, gDk, d[0], d[1] + 1, 2, 1); px(g, gLt, d[0], d[1], 2, 1); } });
      }
      if (t === T.STALL) {
        /* a market stall: striped awning, counter, a few things for sale */
        px(g, OUT, 0, 1, TS, 7);
        for (i = 0; i < 7; i++) px(g, i % 2 ? '#f4f6ff' : p.glow[v % p.glow.length], 1 + i * 2, 2, 2, 5);
        px(g, OUT, 1, 8, 14, 7); px(g, '#5a3c26', 2, 9, 12, 5); px(g, '#7a5638', 2, 9, 12, 1);
        px(g, p.glow[(v + 1) % p.glow.length], 3, 10, 2, 2); px(g, p.glow[(v + 2) % p.glow.length], 7, 10, 2, 2); px(g, '#ffe97c', 11, 10, 2, 2);
      }
      return;
    }
    if (t === T.ROAD) {
      var rDk = shade(p.road, 0.78), rLt = shade(p.road, 1.2), kLt = shade(p.line, 1.15), kDk = shade(p.line, 0.65), all4 = N && S && E && Wd;
      px(g, p.road, 0, 0, TS, TS);
      /* asphalt grain: a few fixed flecks per variant */
      for (i = 0; i < 6; i++) px(g, i % 2 ? rDk : rLt, (v * 7 + i * 13) % TS, (v * 11 + i * 5) % TS, 1, 1);
      var rk = v % 16;
      /* (16384: a stretch of wide road kept plain, or it's all manholes) */
      if (rk === 3 && all4 && !(m & 16384)) {
        /* a manhole cover */
        px(g, OUT, 5, 4, 6, 8); px(g, OUT, 4, 5, 8, 6); px(g, rDk, 5, 5, 6, 6);
        px(g, rLt, 6, 6, 4, 1); px(g, rLt, 6, 8, 4, 1); px(g, rLt, 6, 10, 4, 1);
      } else if (rk === 7 || rk === 12) {
        /* a crack */
        px(g, rDk, 3, 9, 3, 1); px(g, rDk, 6, 8, 2, 1); px(g, rDk, 8, 9, 1, 2); px(g, rDk, 9, 11, 3, 1);
      } else if ((rk === 5 || rk === 14) && all4 && !(m & 16384)) {
        /* a puddle with the neon in it */
        var pud = shade(p.road, 0.6), glint = p.glow[v % p.glow.length];
        px(g, pud, 4, 8, 8, 3); px(g, pud, 3, 9, 10, 1); px(g, glint, 6, 9, 3, 1); px(g, shade(glint, 0.6), 9, 9, 2, 1);
      }
      /* the wide roads: dashes between the lanes, zebra bars at a junction */
      var cLine = '#b8923a', zebra = '#b9b2a6';
      if (m & 1024) { px(g, cLine, 1, 0, 6, 1); px(g, cLine, 9, 0, 6, 1); }
      if (m & 2048) { px(g, cLine, 0, 1, 1, 6); px(g, cLine, 0, 9, 1, 6); }
      if (m & 4096) for (i = 1; i < TS; i += 4) px(g, zebra, 2, i, 12, 2);
      if (m & 8192) for (i = 1; i < TS; i += 4) px(g, zebra, i, 2, 2, 12);
      /* lane dashes down the middle of a single-lane street */
      if (!N && !S) { px(g, shade(p.line, 1.3), 1, 7, 5, 1); px(g, shade(p.line, 1.3), 9, 7, 5, 1); }
      else if (!E && !Wd) { px(g, shade(p.line, 1.3), 7, 1, 1, 5); px(g, shade(p.line, 1.3), 7, 9, 1, 5); }
      /* a raised kerb wherever the road stops: lit on top, shadowed below */
      if (!N) { px(g, kLt, 0, 0, TS, 1); px(g, p.line, 0, 1, TS, 1); px(g, rDk, 0, 2, TS, 1); }
      if (!S) { px(g, rDk, 0, 13, TS, 1); px(g, p.line, 0, 14, TS, 1); px(g, kDk, 0, 15, TS, 1); }
      if (!E) { px(g, rDk, 13, 0, 1, TS); px(g, p.line, 14, 0, 1, TS); px(g, kDk, 15, 0, 1, TS); }
      if (!Wd) { px(g, kLt, 0, 0, 1, TS); px(g, p.line, 1, 0, 1, TS); px(g, rDk, 2, 0, 1, TS); }
      /* inside corners: the two kerbs meeting here, joined up */
      if (m & 16) { px(g, rDk, 13, 0, 3, 3); px(g, p.line, 14, 0, 2, 2); px(g, kDk, 15, 0); }
      if (m & 32) { px(g, rDk, 13, 13, 3, 3); px(g, p.line, 14, 14, 2, 2); px(g, kDk, 15, 15); }
      if (m & 64) { px(g, rDk, 0, 13, 3, 3); px(g, p.line, 0, 14, 2, 2); px(g, kDk, 0, 15); }
      if (m & 128) { px(g, rDk, 0, 0, 3, 3); px(g, p.line, 0, 0, 2, 2); px(g, kLt, 0, 0); }
      return;
    }
    if (t === T.GRASS) {
      px(g, p.grass, 0, 0, TS, TS);
      /* a shadow line wherever the grass gives way */
      var gEdge = shade(p.grass, 0.65), gMid = shade(p.grass, 0.82);
      if (N) px(g, gEdge, 0, 0, TS, 1); if (S) px(g, gEdge, 0, 15, TS, 1);
      if (E) px(g, gEdge, 15, 0, 1, TS); if (Wd) px(g, gEdge, 0, 0, 1, TS);
      /* a second, broken row in a middle shade, so the edge isn't a ruled line */
      for (i = (v & 1) * 2; i < TS; i += 4) {
        if (N) px(g, gMid, i, 1, 2, 1); if (S) px(g, gMid, i, 14, 2, 1);
        if (E) px(g, gMid, 14, i, 1, 2); if (Wd) px(g, gMid, 1, i, 1, 2);
      }
      if (m & 16) px(g, gEdge, 15, 0); if (m & 32) px(g, gEdge, 15, 15);
      if (m & 64) px(g, gEdge, 0, 15); if (m & 128) px(g, gEdge, 0, 0);
      /* tufts: little ^^ pairs on a grid, the way the old games did it */
      (v & 1 ? [[2, 3], [10, 10]] : [[10, 2], [3, 10]]).forEach(function (c) {
        px(g, p.leaf, c[0], c[1] + 1); px(g, p.leaf, c[0] + 1, c[1]); px(g, p.leaf, c[0] + 2, c[1] + 1);
        px(g, p.leaf, c[0] + 3, c[1] + 1); px(g, p.leaf, c[0] + 4, c[1]); px(g, p.leaf, c[0] + 5, c[1] + 1);
      });
      return;
    }
    if (t === T.TREE) {
      /* just the ground: the tree itself is a sprite (treeCanvas), sorted
         in with the people so its canopy can hang over the tile above */
      px(g, p.grass, 0, 0, TS, TS);
      return;
    }
    if (t === T.BRIDGE) {
      px(g, '#3a3150', 0, 0, TS, TS);
      for (i = 3; i < TS; i += 4) px(g, '#2a2340', 0, i, TS, 1);
      /* a rail on any side with water under it */
      var rail = '#9f8cff';
      if (N) { px(g, OUT, 0, 0, TS, 2); px(g, rail, 0, 1, TS, 1); }
      if (S) { px(g, OUT, 0, 14, TS, 2); px(g, rail, 0, 14, TS, 1); }
      if (E) { px(g, OUT, 14, 0, 2, TS); px(g, rail, 14, 0, 1, TS); }
      if (Wd) { px(g, OUT, 0, 0, 2, TS); px(g, rail, 1, 0, 1, TS); }
      if ((v & 3) === 0 && (N || S || E || Wd)) px(g, '#7cf5ff', N || S ? 7 : 1, N ? 1 : S ? 14 : 7, 1, 1);
      return;
    }
    if (t === T.BUILDING) {
      var roof = [p.roof, p.roof2, shade(p.roof, 1.2)][rv || 0], rDark = shade(roof, 0.7), rLit = shade(roof, 1.3);
      if (m & 256) {
        /* an upper storey: wall, a sill under two windows, the eave over them */
        px(g, p.wall, 0, 0, TS, TS);
        px(g, rDark, 0, 0, TS, 2); px(g, shade(p.wall, 0.75), 0, 13, TS, 1); px(g, shade(p.wall, 1.15), 0, 14, TS, 1);
        if (!E) px(g, OUT, 15, 0, 1, TS);
        if (!Wd) px(g, OUT, 0, 0, 1, TS);
        for (i = 0; i < 2; i++) {
          var ux = i ? 9 : 2, uOn = upperOn(v, i);
          px(g, OUT, ux, 4, 5, 7);
          var ug = uOn ? p.glow[(v + i + 1) % p.glow.length] : '#141a2e';
          px(g, ug, ux + 1, 5, 3, 5); px(g, uOn ? shade(ug, 1.35) : '#232b48', ux + 1, 5, 1, 1);
          px(g, OUT, ux + 1, 7, 3, 1); px(g, shade(p.wall, 1.2), ux, 11, 5, 1);
        }
        return;
      }
      if (S) {
        /* the roof: shingle rows, an outline where the building ends */
        px(g, roof, 0, 0, TS, TS);
        for (i = 3; i < TS; i += 4) {
          px(g, rDark, 0, i, TS, 1);
          for (var tx = (i >> 2) % 2 ? 2 : 6; tx < TS; tx += 8) px(g, rDark, tx, i - 2, 1, 2);
        }
        /* roof details: one per tile, picked by variation */
        var rd = v % 11;
        if (rd < 2 && N && E) {
          /* vent: a small box with slats */
          px(g, OUT, 2, 3, 5, 4); px(g, '#5a5a62', 3, 4, 3, 2); px(g, '#4a4a52', 3, 5, 3, 1);
        } else if (rd === 2 && N) {
          /* satellite dish: a disc on a post */
          px(g, '#6a6a72', 9, 7, 1, 3); px(g, OUT, 7, 4, 5, 4); px(g, '#8a8a92', 8, 5, 3, 2); px(g, '#aaa', 8, 5, 1, 1);
        } else if (rd === 3) {
          /* AC unit: a chunky box */
          px(g, OUT, 8, 2, 6, 5); px(g, '#6a7080', 9, 3, 4, 3); px(g, '#5a6070', 9, 5, 4, 1); px(g, '#8a92a6', 9, 3, 4, 1);
        } else if (rd === 4 && Wd && E) {
          /* clothesline: a wire with rectangles */
          px(g, '#5a5a5a', 1, 5, 14, 1);
          for (i = 2; i < 14; i += 3) { px(g, p.glow[i % p.glow.length], i, 6, 2, 3); }
        } else if (rd === 5) {
          /* pipe: runs across the tile */
          px(g, '#5a6070', 0, 10, TS, 1); px(g, '#6a7080', 0, 9, TS, 1);
        }
        if (!N) { px(g, OUT, 0, 0, TS, 1); px(g, rLit, 0, 1, TS, 1); }
        if (!E) px(g, OUT, 15, 0, 1, TS);
        if (!Wd) px(g, OUT, 0, 0, 1, TS);
        if (m & 16) px(g, OUT, 15, 0); if (m & 32) px(g, OUT, 15, 15);
        if (m & 64) px(g, OUT, 0, 15); if (m & 128) px(g, OUT, 0, 0);
        return;
      }
      /* the front: eave shadow, windows in frames, maybe the door */
      px(g, p.wall, 0, 0, TS, TS);
      if (!N) { px(g, OUT, 0, 0, TS, 1); px(g, roof, 0, 1, TS, 2); }
      if (m & 512) px(g, shade(p.wall, 0.75), 0, 0, TS, 1);        /* the floor line under the storey */
      else px(g, rDark, 0, N ? 0 : 3, TS, 2);
      px(g, shade(p.wall, 0.75), 0, 14, TS, 1); px(g, OUT, 0, 15, TS, 1);
      if (!E) px(g, OUT, 15, 0, 1, TS);
      if (!Wd) px(g, OUT, 0, 0, 1, TS);
      if (door) {
        px(g, OUT, 5, 6, 6, 9); px(g, '#1a1426', 6, 7, 4, 8); px(g, p.glow[v % p.glow.length], 6, 7, 4, 1); px(g, '#ffe97c', 9, 11, 1, 1);
        return;
      }
      for (i = 0; i < 2; i++) {
        var wx = i ? 9 : 2, on = (v >> (i + 2)) & 1 || (v & 3) === 1;
        px(g, OUT, wx, 5, 5, 6);
        var glass = on ? p.glow[(v + i) % p.glow.length] : '#141a2e';
        px(g, glass, wx + 1, 6, 3, 4);
        px(g, on ? shade(glass, 1.35) : '#232b48', wx + 1, 6, 1, 1);
        px(g, OUT, wx + 2, 6, 1, 4);
      }
      return;
    }
    /* indoors: boards, the wall with a skirting board, the mat by the door */
    if (t === T.FLOOR) {
      var wood = p.road;
      px(g, wood, 0, 0, TS, TS);
      for (i = 3; i < TS; i += 4) px(g, shade(wood, 0.75), 0, i, TS, 1);
      px(g, shade(wood, 0.75), (v & 3) * 4 + 1, 0, 1, 3); px(g, shade(wood, 0.75), ((v >> 2) & 3) * 4 + 2, 8, 1, 3);
      return;
    }
    if (t === T.CHECK) {
      var tA = shade(p.road, 1.25), tB = shade(p.road, 0.8);
      px(g, tA, 0, 0, TS, TS); px(g, tB, 0, 0, 8, 8); px(g, tB, 8, 8, 8, 8);
      px(g, shade(tA, 1.2), 1, 1, 2, 1);
      return;
    }
    if (t === T.WALL) {
      px(g, p.wall, 0, 0, TS, TS);
      px(g, shade(p.wall, 1.2), 0, 0, TS, 2);
      for (i = 5; i < 13; i += 4) px(g, shade(p.wall, 0.85), 0, i, TS, 1);
      px(g, shade(p.wall, 0.6), 0, 13, TS, 2); px(g, OUT, 0, 15, TS, 1);
      return;
    }
    if (t === T.MAT) {
      px(g, p.road, 0, 0, TS, TS);
      px(g, OUT, 1, 3, 14, 12); px(g, '#5a1e3c', 2, 4, 12, 10);
      for (i = 6; i < 13; i += 3) px(g, '#7a2e54', 2, i, 12, 1);
      return;
    }
    px(g, p.ground, 0, 0, TS, TS);
  }

  /* ── trees: five shapes, each a blob lit from the top left with a dark
     outline, on a trunk, over its own shadow. the canvas is wider than a
     tile and taller, so a canopy spills a little sideways and up ── */
  var TREE_W = TS + 4, TREE_H = TS + 9;
  var TREE_SHAPES = [
    /* round */   [[10, 10, 7.2, 7.2]],
    /* tall */    [[10, 9, 5.8, 8.6]],
    /* bushy */   [[6, 13, 4.8, 4.6], [14, 13, 4.8, 4.6], [10, 8, 5.4, 5.2]],
    /* small */   [[10, 13, 5.4, 5.2]],
    /* pine */    'pine'
  ];
  var treeCache = {};
  function treeCanvas(di, v) {
    var key = di + '.' + v;
    if (treeCache[key]) return treeCache[key];
    var c = document.createElement('canvas'); c.width = TREE_W; c.height = TREE_H;
    var g = c.getContext('2d'), p = pal(di), shape = TREE_SHAPES[v % 5], x, y;
    var lit = shade(p.tree, 1.45), dark = shade(p.tree, 0.7), deep = shade(p.tree, 0.5), base = TREE_H - 3;
    function inside(xx, yy) {
      if (shape === 'pine') {
        /* three stacked tiers, each a little wider than the one above */
        for (var tr = 0; tr < 3; tr++) { var top = 1 + tr * 5, hw = (yy - top) * 0.75 + 1; if (yy >= top && yy < top + 8 && Math.abs(xx + 0.5 - 10) <= hw) return true; }
        return false;
      }
      return shape.some(function (b) { var dx = (xx + 0.5 - b[0]) / b[2], dy = (yy + 0.5 - b[1]) / b[3]; return dx * dx + dy * dy <= 1; });
    }
    var mask = [], top = TREE_H, bot = 0;
    for (y = 0; y < base; y++) for (x = 0; x < TREE_W; x++) if (inside(x, y)) { mask[y * TREE_W + x] = 1; top = Math.min(top, y); bot = Math.max(bot, y); }
    /* shadow on the ground, then the trunk from under the canopy down */
    g.fillStyle = 'rgba(0,0,0,.32)'; g.fillRect(5, base, 10, 2); g.fillRect(4, base + 1, 12, 1);
    px(g, OUT, 8, bot - 2, 4, base - bot + 3); px(g, '#5a3a22', 9, bot - 2, 2, base - bot + 2); px(g, '#7a5232', 9, bot - 2, 1, base - bot + 2);
    var cy0 = (top + bot) / 2, rr = (bot - top) / 2 || 1;
    for (y = 0; y < base; y++) for (x = 0; x < TREE_W; x++) {
      if (!mask[y * TREE_W + x]) continue;
      var edge = !mask[(y - 1) * TREE_W + x] || !mask[(y + 1) * TREE_W + x] || x === 0 || !mask[y * TREE_W + x - 1] || x === TREE_W - 1 || !mask[y * TREE_W + x + 1];
      if (edge) { px(g, OUT, x, y); continue; }
      var dx = (x + 0.5 - 10) / rr, dy = (y + 0.5 - cy0) / rr, sh = dx + dy;
      /* pine tiers: a dark band under each */
      if (shape === 'pine' && (y - 1) % 5 >= 4) { px(g, deep, x, y); continue; }
      px(g, sh < -0.55 ? lit : sh > 0.75 ? deep : sh > 0.25 ? dark : p.tree, x, y);
    }
    /* a few leaf glints, placed by the variant */
    for (var i = 0; i < 4; i++) {
      var lx = 4 + ((v * 7 + i * 5) % 9), ly = top + 2 + ((v * 3 + i * 4) % Math.max(1, rr));
      if (mask[ly * TREE_W + lx] && mask[ly * TREE_W + lx + 1] && mask[(ly - 1) * TREE_W + lx] && (lx - 10) + (ly - cy0) < 2) { px(g, p.leaf, lx, ly, 2, 1); }
    }
    return (treeCache[key] = c);
  }

  /* a tree's sprite: the 32px art (trees.js: broad, pine, palm, banana by
     where it grows), else the old 16px blob */
  function treeKind(x, y) {
    if (!window.MFTrees || ART < 2 || !world) return null;
    var k = y * world.W + x, m = world.treeK || (world.treeK = {});
    /* rooms (the great tree's hall) have no districts: plain trees */
    return m[k] || (m[k] = world.dist ? window.MFTrees.kind(world, x, y, T) : 'broad');
  }
  function treeArt(x, y, tk, v) {
    var kd = treeKind(x, y), di = world.dist ? world.dist[tk] : -1;
    if (kd === 'banana' && !inside && bananaPicked(tk)) kd = 'banana-bare';
    return kd ? window.MFTrees.canvas(kd, di, v, pal(di)) : treeCanvas(di, v);
  }

  /* once per map: every block of buildings gets one roof colour and one
     door, so a block reads as a building, not a quilt of tiles */
  var deco = null;
  function decorate(w) {
    var n = w.W * w.H, comp = new Int32Array(n).fill(-1), roof = new Uint8Array(n), door = new Uint8Array(n), id = 0;
    for (var k = 0; k < n; k++) {
      if (w.tile[k] !== T.BUILDING || comp[k] >= 0) continue;
      var q = [k], cells = [], fronts = [];
      comp[k] = id;
      while (q.length) {
        var c = q.pop(); cells.push(c);
        var cx = c % w.W, cy = (c / w.W) | 0;
        if (cy + 1 >= w.H || w.tile[c + w.W] !== T.BUILDING) fronts.push(c);
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (o) {
          var nx = cx + o[0], ny = cy + o[1], nk = ny * w.W + nx;
          if (nx < 0 || ny < 0 || nx >= w.W || ny >= w.H || comp[nk] >= 0 || w.tile[nk] !== T.BUILDING) return;
          comp[nk] = id; q.push(nk);
        });
      }
      var rv = Math.floor(hash(id, 77) * 3);
      cells.forEach(function (c) { roof[c] = rv; });
      /* the door: the middle of the lowest front, if the front is wide enough */
      var low = fronts.filter(function (c) { return ((c / w.W) | 0) === Math.max.apply(null, fronts.map(function (f) { return (f / w.W) | 0; })); });
      low.sort(function (a, b) { return a - b; });
      if (low.length >= 2 || cells.length === 1) door[low[low.length >> 1]] = 1;
      id++;
    }
    /* small things that sit on the ground (fires) get ground drawn under them */
    var under = new Uint8Array(n);
    (w.marks || []).forEach(function (m) {
      if (m.fire) under[m.y * w.W + m.x] = 1;
      /* the tower stands in the open: ground under its whole footprint */
      if (m.id === 'tower') for (var yy = m.y; yy < m.y + m.h; yy++) for (var xx = m.x; xx < m.x + m.w; xx++) under[yy * w.W + xx] = 1;
    });
    /* streetlamps: on the pavement beside a road, never two within 4 tiles.
       side: which way the road is, so the post stands at the kerb.
       the city only; rooms have their own light */
    var lamps = [], near = {};
    function nearMark(x, y) { return (w.marks || []).some(function (m) { return x >= m.x - 1 && x <= m.x + m.w && y >= m.y - 1 && y <= m.y + m.h; }); }
    function roadSide(k) { return w.tile[k + w.W] === T.ROAD ? 'down' : w.tile[k - w.W] === T.ROAD ? 'up' : w.tile[k + 1] === T.ROAD ? 'right' : w.tile[k - 1] === T.ROAD ? 'left' : ''; }
    if (w.dist && w.W > 60) for (var ly = 1; ly < w.H - 1; ly++) for (var lx = 1; lx < w.W - 1; lx++) {
      var lk = ly * w.W + lx;
      if (w.tile[lk] !== T.GROUND || w.dist[lk] < 0 || hash(lx, ly + 991) > 0.22 || under[lk]) continue;
      if (nearMark(lx, ly)) continue;
      var side = roadSide(lk);
      if (!side) continue;
      var cell = Math.floor(lx / 4) + ',' + Math.floor(ly / 4);
      if (near[cell]) continue;
      near[cell] = 1;
      lamps.push({ x: lx, y: ly, side: side });
    }
    /* street props: bins, hydrants, benches on sidewalks; cars on the road.
       same spacing grid as lamps so they never share a cell */
    var props = [];
    if (w.dist && w.W > 60) {
      lamps.forEach(function (l) { near[Math.floor(l.x / 3) + ':' + Math.floor(l.y / 3)] = 1; });
      for (var py = 1; py < w.H - 1; py++) for (var px = 1; px < w.W - 1; px++) {
        var pk = py * w.W + px;
        if (w.dist[pk] < 0) continue;
        var ph = hash(px + 777, py + 333);
        if (w.tile[pk] === T.GROUND && !under[pk] && ph < 0.10) {
          if (nearMark(px, py)) continue;
          var ps = roadSide(pk);
          if (!ps) continue;
          var pc = Math.floor(px / 3) + ':' + Math.floor(py / 3);
          if (near[pc]) continue;
          near[pc] = 1;
          props.push({ x: px, y: py, kind: ph < 0.033 ? 'bin' : ph < 0.065 ? 'hydrant' : 'bench', side: ps, d: w.dist[pk] });
        } else if (w.tile[pk] === T.ROAD && ph < 0.025) {
          var cs = w.tile[pk + w.W] === T.GROUND ? 'down' : w.tile[pk - w.W] === T.GROUND ? 'up' : w.tile[pk + 1] === T.GROUND ? 'right' : w.tile[pk - 1] === T.GROUND ? 'left' : '';
          if (!cs) continue;
          var cc = Math.floor(px / 3) + ':' + Math.floor(py / 3);
          if (near[cc]) continue;
          near[cc] = 1;
          props.push({ x: px, y: py, kind: 'car', side: cs, d: w.dist[pk] });
        }
      }
    }
    return { roof: roof, door: door, under: under, lamps: lamps, props: props };
  }

  /* landmarks: one picture across their whole footprint */
  var MARK_ART = {
    /* the tuned tower: a replica of the one in paris, iron lattice, two
       platforms, a spire, retuned so the lights hum in colours */
    tower: function (g, w, h) {
      var iron = '#4a3f6e', dark = '#2a2342', lit = '#8a7ac0', cx = w / 2;
      var y1 = Math.round(h * 0.6), y2 = Math.round(h * 0.33), y3 = Math.round(h * 0.1);
      /* the half-width of the outside of the tower at row y */
      function half(y) {
        if (y >= y1) return 6 + (h - 1 - y) / (h - 1 - y1) * -0 + (y - y1) / (h - 1 - y1) * 16 + 6;
        if (y >= y2) return 5 + (y - y2) / (y1 - y2) * 7;
        if (y >= y3) return 1.5 + (y - y3) / (y2 - y3) * 3.5;
        return 1;
      }
      for (var y = 0; y < h; y++) {
        var hw = half(y), x0 = Math.round(cx - hw), x1 = Math.round(cx + hw) - 1;
        if (y >= y1) {
          /* the legs, and the arch between them */
          var leg = 4 + Math.round((y - y1) / (h - y1) * 3), archTop = y1 + (h - y1) * 0.35, ay = (y - archTop) / (h - archTop);
          var open = y > archTop ? Math.round((hw - leg) * Math.sqrt(Math.min(1, ay * 1.4))) : 0;
          for (var x = x0; x <= x1; x++) {
            var d = Math.abs(x + 0.5 - cx);
            if (d < open) continue;
            px(g, (x + y) % 4 === 0 || (x - y) % 4 === 0 ? dark : iron, x, y);
          }
        } else if (y >= y3) {
          for (var x2 = x0; x2 <= x1; x2++) px(g, y < y2 && x2 > x0 && x2 < x1 ? dark : (x2 + y) % 3 === 0 ? dark : iron, x2, y);
        } else px(g, iron, x0, y, Math.max(1, x1 - x0 + 1), 1);
      }
      /* highlights down the left of each leg */
      for (var y4 = y3; y4 < h; y4++) px(g, lit, Math.round(cx - half(y4)), y4);
      /* the platforms, lit */
      function deck(y, hw, col) { px(g, OUT, Math.round(cx - hw) - 1, y - 1, Math.round(hw * 2) + 2, 4); px(g, dark, Math.round(cx - hw), y, Math.round(hw * 2), 2); px(g, col, Math.round(cx - hw), y, Math.round(hw * 2), 1); }
      deck(y1, half(y1) + 2, '#ff4fd8'); deck(y2, half(y2) + 2, '#7cf5ff'); deck(y3, half(y3) + 2, '#9f8cff');
      /* the spire and its light */
      px(g, '#dce3ff', Math.round(cx) - 1, 0, 1, y3); px(g, '#ffe97c', Math.round(cx) - 2, 0, 3, 2);
      /* outline whatever is drawn */
      var id = g.getImageData(0, 0, w, h), dd = id.data, on = function (x, y) { return x >= 0 && y >= 0 && x < w && y < h && dd[(y * w + x) * 4 + 3] > 0; }, edge = [];
      for (var yy = 0; yy < h; yy++) for (var xx = 0; xx < w; xx++) if (!on(xx, yy) && (on(xx + 1, yy) || on(xx - 1, yy) || on(xx, yy + 1) || on(xx, yy - 1))) edge.push([xx, yy]);
      edge.forEach(function (e) { px(g, OUT, e[0], e[1]); });
    },
    sapphire: function (g, w, h) {
      px(g, '#0e2a6a', 0, 0, w, h); px(g, '#3a7aff', 2, 2, w - 4, h - 6);
      for (var x = 4; x < w - 2; x += 6) px(g, '#9fd0ff', x, 2, 1, h - 6);
      px(g, '#0b0d1a', (w >> 1) - 4, h - 8, 8, 8); px(g, '#7cf5ff', (w >> 1) - 4, h - 8, 8, 1);
    },
    ncpd: function (g, w, h) {
      px(g, '#c8ccd8', 0, 0, w, h); px(g, '#e6e8f0', 0, 0, w, 6);
      for (var x = 4; x < w - 2; x += 8) px(g, '#8a92a6', x, 8, 3, h - 14);
      px(g, '#2a6aff', 2, 2, w - 4, 2); px(g, '#ff2a4a', (w >> 1), 2, 6, 2);
      px(g, '#4a5260', (w >> 1) - 5, h - 8, 10, 8);
    },
    hospital: function (g, w, h) {
      px(g, '#e6e8f0', 0, 0, w, h); px(g, '#8ad0b0', 0, 0, w, 4);
      for (var y = 8; y < h - 8; y += 6) for (var x = 4; x < w - 4; x += 6) px(g, '#7cf5ff', x, y, 3, 3);
      px(g, '#ff4f6a', (w >> 1) - 6, 10, 12, 4); px(g, '#ff4f6a', (w >> 1) - 2, 6, 4, 12);
      px(g, '#2a2a30', (w >> 1) - 5, h - 8, 10, 8);
    },
    pagoda: function (g, w, h) {
      px(g, '#2a1e22', 0, 0, w, h);
      for (var i = 0; i < 3; i++) { px(g, '#a83030', 2 + i * 4, 4 + i * 12, w - 4 - i * 8, 4); px(g, '#ffd36a', 6 + i * 4, 8 + i * 12, w - 12 - i * 8, 6); }
      px(g, '#ff6a3a', 4, h - 6, 3, 3); px(g, '#ff6a3a', w - 7, h - 6, 3, 3);
    },
    greattree: function (g, w, h) {
      px(g, '#173a2a', 0, 0, w, h);
      px(g, '#123a2a', 4, 2, w - 8, h - 14); px(g, '#0f2a20', 2, 10, w - 4, h - 22);
      px(g, '#4a2e1a', (w >> 1) - 5, h - 16, 10, 16);
      for (var i = 0; i < 18; i++) px(g, ['#3affc8', '#b28cff', '#7cf5ff'][i % 3], 4 + (i * 11) % (w - 8), 4 + (i * 7) % (h - 20), 2, 2);
    },
    market: function (g, w, h) {
      px(g, '#2f6f5e', 0, 0, w, h);
      for (var x = 0; x < w; x += 8) px(g, x % 16 ? '#e8b13a' : '#c4473a', x, 0, 8, 10);
      px(g, '#ffd36a', 6, 14, w - 12, 2); px(g, '#0b0d1a', (w >> 1) - 6, h - 10, 12, 10);
    },
    arcade: function (g, w, h) {
      px(g, '#1a080c', 0, 0, w, h); px(g, '#ff4fd8', 2, 2, w - 4, 8);
      px(g, '#1a080c', 6, 4, 20, 4); px(g, '#f4f6ff', 8, 5, 12, 1); px(g, '#b0b8d0', 20, 4, 6, 3);
      px(g, '#ff2a4a', 4, 14, 10, 12); px(g, '#7cf5ff', 6, 16, 6, 4);
      px(g, '#0b0d1a', w - 18, 14, 12, h - 14); px(g, '#ff4fd8', w - 18, 14, 12, 1);
    },
    noorborj: function (g, w, h) {
      px(g, '#2a1014', 0, 0, w, h);
      px(g, '#3a2a40', 12, 16, w - 24, h - 16); px(g, '#4a3a58', 14, 16, 6, h - 16);
      px(g, '#3a2a40', 6, h - 36, w - 12, 36); px(g, '#4a3a58', 8, h - 36, 6, 36);
      px(g, '#ff2a4a', 6, 8, w - 12, 10); px(g, '#ffe97c', 14, 2, w - 28, 12);
      px(g, '#fff3b0', 18, 4, w - 36, 8);
      px(g, '#1a080c', (w >> 1) - 2, 0, 4, 4);
      for (var y = 30; y < h - 16; y += 16) px(g, '#ff4f6a', (w >> 1) - 4, y, 8, 7);
      px(g, '#0b0d1a', (w >> 1) - 6, h - 14, 12, 14);
    }
  };
  /* a barber's front: the striped pole, the big window, the chair */
  MARK_ART.barber = function (g, w, h) {
    px(g, '#1c1736', 0, 0, w, h); px(g, '#2a1d5e', 0, 0, w, 3); px(g, '#7cf5ff', 0, 3, w, 1);
    px(g, '#0b0d1a', 10, 7, 22, 14); px(g, '#1e3a4a', 11, 8, 20, 12);
    px(g, '#dce3ff', 16, 13, 6, 2); px(g, '#c4374a', 17, 15, 4, 3); px(g, '#9aa0b8', 18, 18, 2, 2);
    for (var y = 6; y < h - 4; y++) px(g, (y >> 1) % 3 === 0 ? '#ff4fd8' : (y >> 1) % 3 === 1 ? '#dce3ff' : '#7cf5ff', 4, y, 3, 1);
    px(g, '#ffe97c', 4, 5, 3, 1); px(g, '#ffe97c', 4, h - 4, 3, 1);
    px(g, '#0b0d1a', 36, 18, 8, 14); px(g, '#7cf5ff', 36, 18, 8, 1);
  };
  /* a clothes shop: an awning, a lit window, a mannequin in it */
  MARK_ART.threads = function (g, w, h) {
    px(g, '#1c1736', 0, 0, w, h);
    for (var x = 0; x < w; x += 6) px(g, (x / 6) % 2 ? '#ff4fd8' : '#dce3ff', x, 0, 6, 5);
    px(g, '#0b0d1a', 0, 5, w, 1);
    px(g, '#0b0d1a', 4, 9, 26, 14); px(g, '#3a2f6a', 5, 10, 24, 12); px(g, '#7cf5ff', 5, 10, 24, 1);
    px(g, '#e8b796', 15, 11, 4, 3); px(g, '#ff4fd8', 13, 14, 8, 6); px(g, '#9aa0b8', 16, 20, 2, 2);
    px(g, '#0b0d1a', 34, 16, 10, 16); px(g, '#ff4fd8', 34, 16, 10, 1);
  };
  /* an apartment block: brick, rows of lit and dark windows, a buzzer */
  MARK_ART.apt = function (g, w, h) {
    px(g, '#3a2430', 0, 0, w, h); px(g, '#2a1a22', 0, 0, w, 3);
    for (var y = 6; y < h; y += 4) for (var x = (y >> 2) % 2 ? 0 : 3; x < w; x += 6) px(g, '#4a2e3a', x, y, 4, 1);
    for (var r = 0; r < 2; r++) for (var c = 0; c < 4; c++) {
      var wx = 3 + c * 11, wy = 5 + r * 9, lit = (r * 4 + c) % 3 !== 1;
      px(g, OUT, wx, wy, 7, 6); px(g, lit ? '#ffd36a' : '#141a2e', wx + 1, wy + 1, 5, 4);
    }
    px(g, OUT, (w >> 1) - 5, h - 12, 10, 12); px(g, '#1a1426', (w >> 1) - 4, h - 11, 8, 11); px(g, '#ff4fd8', (w >> 1) - 4, h - 11, 8, 1);
    px(g, '#7cf5ff', (w >> 1) + 6, h - 8, 2, 3);
  };
  /* casino settebello: gold, a big seven, red carpet to the door */
  MARK_ART.casino = function (g, w, h) {
    px(g, '#1a0c10', 0, 0, w, h); px(g, '#f2c94c', 0, 0, w, 3); px(g, '#8a6a1a', 0, 3, w, 1);
    for (var x = 4; x < w - 4; x += 8) { px(g, '#fff3b0', x, 6, 3, 3); }
    px(g, '#0b0d1a', (w >> 1) - 10, 12, 20, 18); px(g, '#3a1218', (w >> 1) - 9, 13, 18, 16);
    px(g, '#f2c94c', (w >> 1) - 5, 15, 10, 2); px(g, '#f2c94c', (w >> 1) + 2, 17, 3, 3); px(g, '#f2c94c', (w >> 1), 20, 3, 3); px(g, '#f2c94c', (w >> 1) - 2, 23, 3, 4);
    px(g, '#0b0d1a', (w >> 1) - 6, h - 14, 12, 14); px(g, '#c4473a', (w >> 1) - 5, h - 13, 10, 13); px(g, '#f2c94c', (w >> 1) - 5, h - 13, 10, 1);
    for (var y = 12; y < h - 4; y += 8) { px(g, '#ff4fd8', 6, y, 10, 4); px(g, '#ff4fd8', w - 16, y, 10, 4); }
  };
  MARK_ART.slot = function (g, w, h) {
    px(g, OUT, 2, 0, 12, 16); px(g, '#8a1a2a', 3, 1, 10, 14); px(g, '#f2c94c', 3, 1, 10, 2);
    px(g, '#f4f6ff', 4, 5, 8, 4); px(g, '#c4473a', 5, 6, 2, 2); px(g, '#f2c94c', 9, 6, 2, 2); px(g, '#9aa0b8', 13, 4, 2, 6);
  };
  /* fires to cook on */
  MARK_ART.drumfire = function (g) {
    px(g, OUT, 3, 6, 10, 10); px(g, '#5a5a62', 4, 7, 8, 8); px(g, '#3a3a42', 4, 10, 8, 1); px(g, '#8a2a1a', 5, 13, 2, 2);
    px(g, '#ff6a3a', 5, 3, 6, 4); px(g, '#ffd36a', 6, 1, 4, 4); px(g, '#fff3b0', 7, 3, 2, 2);
  };
  MARK_ART.campfire = function (g) {
    px(g, '#8a8a92', 2, 12, 3, 2); px(g, '#8a8a92', 11, 12, 3, 2); px(g, '#8a8a92', 6, 14, 4, 2);
    px(g, '#5a3a22', 3, 10, 10, 2); px(g, '#6a4422', 5, 11, 6, 2);
    px(g, '#ff6a3a', 5, 6, 6, 5); px(g, '#ffd36a', 6, 4, 4, 5); px(g, '#fff3b0', 7, 7, 2, 2);
  };
  MARK_ART.grill = function (g) {
    px(g, OUT, 2, 4, 12, 10); px(g, '#8a92a6', 3, 5, 10, 8); px(g, '#2a2f4a', 4, 6, 8, 5);
    for (var x = 5; x < 12; x += 2) px(g, '#ff4f5e', x, 7, 1, 3);
    px(g, '#5a6070', 4, 14, 2, 2); px(g, '#5a6070', 10, 14, 2, 2); px(g, '#7cf5ff', 11, 5, 1, 1);
  };
  /* no sign: a steamy window, a red lantern, nothing else */
  MARK_ART.noodlebar = function (g, w, h) {
    px(g, '#1c1736', 0, 0, w, h); px(g, '#2a1d5e', 0, 0, w, 3);
    px(g, OUT, 4, 8, 22, 14); px(g, '#c8ccd8', 5, 9, 20, 12); for (var i = 0; i < 4; i++) px(g, '#f4f6ff', 7 + i * 5, 11 + (i % 2) * 3, 3, 2);
    px(g, '#c4473a', w - 12, 5, 6, 8); px(g, '#ffd36a', w - 11, 7, 4, 4);
    px(g, OUT, w - 14, 16, 10, 16); px(g, '#c4473a', w - 13, 17, 8, 15);
  };
  MARK_ART.teahouse = function (g, w, h) {
    px(g, '#2a1e22', 0, 0, w, h); px(g, '#a83030', 0, 0, w, 5); px(g, '#7a2020', 2, 5, w - 4, 2);
    px(g, '#3a5a3a', 6, 10, 12, 10); px(g, '#ffd36a', 8, 12, 8, 1); px(g, '#ffd36a', 8, 15, 8, 1);
    px(g, OUT, w - 14, 14, 10, h - 14); px(g, '#5a3a22', w - 13, 15, 8, h - 15);
    px(g, '#ff6a3a', 22, 8, 3, 4);
  };
  /* the grease pit: a steamed-up window, a frying-pan sign, a red door */
  MARK_ART.greasepit = function (g, w, h) {
    px(g, '#2a1a12', 0, 0, w, h); px(g, '#c4473a', 0, 0, w, 3); px(g, '#ffd36a', 0, 3, w, 1);
    px(g, OUT, 3, 9, 20, 13); px(g, '#8a7a5a', 4, 10, 18, 11); for (var i = 0; i < 3; i++) px(g, '#c8b88a', 6 + i * 6, 12 + (i % 2) * 3, 3, 2);
    px(g, '#5a6070', 26, 5, 8, 6); px(g, '#2a2f4a', 27, 6, 6, 4); px(g, '#ffd36a', 29, 7, 2, 2); px(g, '#5a6070', 34, 7, 5, 2);
    px(g, OUT, w - 14, 16, 10, 16); px(g, '#8a1a1a', w - 13, 17, 8, 15); px(g, '#ffd36a', w - 7, 24, 1, 2);
  };
  MARK_ART.fountain = function (g, w, h) {
    px(g, '#8a92a6', 0, h - 10, w, 10); px(g, '#c8ccd8', 1, h - 10, w - 2, 2); px(g, '#2f69a0', 3, h - 8, w - 6, 5);
    px(g, '#c8ccd8', (w >> 1) - 3, 6, 6, h - 14); px(g, '#7cf5ff', (w >> 1) - 1, 1, 2, 8);
    for (var i = 0; i < 4; i++) px(g, '#bfe4ff', 6 + i * 6, h - 7, 2, 1);
  };
  /* the back room's door: no sign, a light under it */
  MARK_ART.backroom = function (g, w, h) {
    px(g, '#1a080c', 0, 0, w, h); px(g, '#2a1014', 0, 0, w, 3);
    for (var y = 5; y < h; y += 4) for (var x = (y >> 2) % 2 ? 0 : 3; x < w; x += 6) px(g, '#2a1218', x, y, 4, 1);
    px(g, OUT, (w >> 1) - 6, h - 16, 12, 16); px(g, '#3a2a20', (w >> 1) - 5, h - 15, 10, 15); px(g, '#ffd36a', (w >> 1) - 5, h - 1, 10, 1);
    px(g, '#8a92a6', (w >> 1) + 2, h - 8, 2, 2);
  };
  MARK_ART.lockup = function (g, w, h) {
    px(g, '#1c1e26', 0, 0, w, h); px(g, '#2a2d38', 0, 0, w, 3);
    for (var y = 6; y < h; y += 5) px(g, '#24262f', 0, y, w, 1);
    px(g, OUT, (w >> 1) - 6, h - 16, 12, 16); px(g, '#5a6070', (w >> 1) - 5, h - 15, 10, 15); px(g, '#3a3f4a', (w >> 1) - 5, h - 8, 10, 1);
    px(g, '#8a92a6', (w >> 1) - 3, h - 13, 6, 2);
    /* the crescent, small */
    px(g, '#7cffb2', (w >> 1) + 1, h - 12, 1, 3); px(g, '#7cffb2', w >> 1, h - 13, 1, 1); px(g, '#7cffb2', w >> 1, h - 9, 1, 1);
  };
  MARK_ART.lottobooth = function (g, w, h) {
    px(g, '#3a1218', 0, 2, w, h - 2); px(g, '#f2c94c', 0, 2, w, 3);
    for (var i = 0; i < 3; i++) { px(g, OUT, 8 + i * 12, 7, 8, 8); px(g, '#f4f6ff', 9 + i * 12, 8, 6, 6); px(g, '#c4473a', 11 + i * 12, 10, 2, 2); }
  };
  MARK_ART.bjtable = function (g, w, h) {
    px(g, '#5a3a22', 0, 0, w, h); px(g, '#1f6a3a', 2, 2, w - 4, h - 4); px(g, '#f2c94c', 2, 2, w - 4, 1);
    px(g, '#f4f6ff', 14, 10, 6, 8); px(g, '#f4f6ff', 22, 11, 6, 8); px(g, '#c4473a', 16, 12, 2, 2); px(g, '#0b0d1a', 24, 13, 2, 2);
  };
  MARK_ART.wheel = function (g, w, h) {
    px(g, '#5a3a22', 0, 0, w, h); px(g, '#1f6a3a', 2, 2, w - 4, h - 4);
    var cx = w >> 1, cy = h >> 1;
    for (var y = -10; y <= 10; y++) for (var x = -10; x <= 10; x++) { var d = Math.sqrt(x * x + y * y); if (d <= 10) px(g, d > 8 ? '#5a3a22' : (Math.floor(Math.atan2(y, x) * 4) % 2 ? '#c4473a' : '#0b0d1a'), cx + x, cy + y); }
    px(g, '#f2c94c', cx - 2, cy - 2, 4, 4); px(g, '#f4f6ff', cx + 6, cy - 5, 2, 2);
  };
  MARK_ART.dicetable = function (g, w, h) {
    px(g, '#5a3a22', 0, 0, w, h); px(g, '#1f4a6a', 2, 2, w - 4, h - 4);
    [[14, 10], [26, 14]].forEach(function (d) { px(g, OUT, d[0] - 1, d[1] - 1, 8, 8); px(g, '#f4f6ff', d[0], d[1], 6, 6); px(g, '#0b0d1a', d[0] + 1, d[1] + 1, 1, 1); px(g, '#0b0d1a', d[0] + 4, d[1] + 4, 1, 1); px(g, '#0b0d1a', d[0] + 2, d[1] + 2, 2, 2); });
  };
  /* a corner store: a lit sign, glass doors, a fridge glowing inside */
  MARK_ART.mart = function (g, w, h) {
    px(g, '#1c1736', 0, 0, w, h); px(g, '#7cffb2', 0, 2, w, 5); px(g, '#0b0d1a', 4, 3, w - 8, 3);
    for (var x = 6; x < w - 6; x += 5) px(g, '#7cffb2', x, 4, 3, 1);
    px(g, '#0b0d1a', 4, 10, 22, 16); px(g, '#2a3a5a', 5, 11, 20, 14); px(g, '#9fd0ff', 6, 12, 6, 12); px(g, '#ffe97c', 14, 14, 3, 3); px(g, '#ff8a6b', 19, 14, 3, 3);
    px(g, '#0b0d1a', w - 14, 14, 10, h - 14); px(g, '#7cffb2', w - 14, 14, 10, 1); px(g, '#9fd0ff', w - 12, 16, 2, h - 18);
  };
  /* a pawn shop: three gold balls, a barred window, a heavy door */
  MARK_ART.pawn = function (g, w, h) {
    px(g, '#2a1014', 0, 0, w, h); px(g, '#3a1218', 0, 0, w, 4);
    [[6, 4], [11, 9], [16, 4]].forEach(function (b) { px(g, OUT, b[0] - 1, b[1] - 1, 6, 6); px(g, '#f2c94c', b[0], b[1], 4, 4); px(g, '#fff3b0', b[0], b[1], 1, 1); });
    px(g, '#0b0d1a', 22, 8, 14, 14); px(g, '#3a2a10', 23, 9, 12, 12);
    for (var x = 24; x < 36; x += 3) px(g, '#8a92a6', x, 9, 1, 12);
    px(g, '#0b0d1a', w - 10, 14, 8, h - 14); px(g, '#f2c94c', w - 4, 22, 1, 2);
  };
  /* the boatyard: planks, a hull up on blocks, rope */
  MARK_ART.boatyard = function (g, w, h) {
    px(g, '#3a2a1c', 0, 0, w, h);
    for (var y = 3; y < h; y += 5) px(g, '#4e3a28', 0, y, w, 1);
    px(g, OUT, 6, 8, w - 24, 12); px(g, '#8a5a32', 7, 9, w - 26, 6); px(g, '#c8a878', 7, 9, w - 26, 1); px(g, '#2f5a6a', 9, 15, w - 30, 3);
    px(g, '#5a4a40', 10, 20, 4, 6); px(g, '#5a4a40', w - 26, 20, 4, 6);
    px(g, OUT, w - 14, h - 14, 10, 14); px(g, '#1a1426', w - 13, h - 13, 8, 13); px(g, '#ffd36a', w - 13, h - 13, 8, 1);
    for (var i = 0; i < 4; i++) px(g, '#c8a878', w - 12 + (i % 2), 3 + i * 2, 4, 1);
  };
  /* indoors */
  MARK_ART.chest = function (g) {
    px(g, OUT, 1, 4, 14, 11); px(g, '#7a5638', 2, 5, 12, 9); px(g, '#5a3a22', 2, 8, 12, 1); px(g, '#c8a878', 2, 5, 12, 1);
    px(g, '#f2c94c', 7, 8, 2, 3);
  };
  MARK_ART.window = function (g, w, h) {
    px(g, '#3a3150', 0, 0, w, h); px(g, OUT, 3, 2, w - 6, h - 5); px(g, '#141a2e', 4, 3, w - 8, h - 7);
    for (var i = 0; i < 6; i++) px(g, ['#ff4fd8', '#7cf5ff', '#ffe97c'][i % 3], 6 + (i * 5) % (w - 12), 5 + (i * 3) % (h - 10), 1, 1);
    px(g, OUT, (w >> 1), 2, 1, h - 5); px(g, '#5a4a70', 2, h - 3, w - 4, 2);
  };
  MARK_ART.bed = function (g, w, h) {
    px(g, '#14121c', 0, 0, w, h); px(g, '#5a3a22', 1, 1, w - 2, h - 2);
    px(g, '#dce3ff', 3, 3, w - 6, 7); px(g, '#9f8cff', 2, 11, w - 4, h - 13); px(g, '#7a6acc', 2, 11, w - 4, 2);
  };
  MARK_ART.counter = function (g, w, h) {
    px(g, '#2a2f4a', 0, 0, w, h); px(g, '#8a92a6', 0, 0, w, 4);
    px(g, '#ff4f6a', 4, 1, 4, 3); px(g, '#dce3ff', 14, 1, 3, 3); px(g, '#dce3ff', 19, 1, 3, 3);
    for (var x = 3; x < w - 4; x += 14) { px(g, OUT, x, 6, 8, 8); px(g, '#3a4060', x + 1, 7, 6, 6); }
  };
  MARK_ART.plant = function (g, w, h) {
    px(g, '#5a3a22', 4, 9, 8, 6); px(g, '#7a5638', 4, 9, 8, 1);
    px(g, '#3fd0b0', 7, 2, 2, 8); px(g, '#3fd0b0', 3, 4, 4, 2); px(g, '#3fd0b0', 9, 3, 4, 2); px(g, '#5fd06a', 5, 6, 6, 2);
  };
  MARK_ART.sofa = function (g, w, h) {
    px(g, '#2a1d5e', 0, 2, w, h - 2); px(g, '#3b2f6a', 2, 6, w - 4, 7); px(g, '#4c3d86', 0, 2, 3, h - 2); px(g, '#4c3d86', w - 3, 2, 3, h - 2);
    px(g, '#4c3d86', 3, 3, w - 6, 3);
  };
  MARK_ART.tv = function (g, w, h) {
    px(g, '#2a2f4a', 1, 3, 14, 10); px(g, '#9aa0b8', 3, 5, 10, 6);
    for (var y = 5; y < 11; y += 2) px(g, '#dce3ff', 3, y, 10, 1);
    px(g, '#14121c', 6, 13, 4, 2);
  };
  /* the big buildings' insides */
  MARK_ART.cabinet = function (g, w, h) {
    px(g, OUT, 2, 0, 12, 16); px(g, '#2a1d5e', 3, 1, 10, 14); px(g, '#ff4fd8', 3, 1, 10, 2);
    px(g, OUT, 4, 4, 8, 6); px(g, '#7cf5ff', 5, 5, 6, 4); px(g, '#ffe97c', 6, 6, 2, 1);
    px(g, '#14121c', 4, 11, 8, 2); px(g, '#ff2a4a', 5, 11, 2, 1); px(g, '#7cffb2', 9, 11, 1, 1);
  };
  MARK_ART.claw = function (g, w, h) {
    px(g, OUT, 1, 0, w - 2, h); px(g, '#ffd36a', 2, 1, w - 4, 2); px(g, '#1e3a4a', 2, 3, w - 4, 9);
    px(g, '#9aa0b8', (w >> 1) - 1, 3, 2, 3); px(g, '#9aa0b8', (w >> 1) - 3, 6, 6, 1);
    for (var i = 0; i < 5; i++) px(g, '#f4f6ff', 4 + i * 5, 9 - (i % 2), 3, 3);
    px(g, '#ff4fd8', 2, 12, w - 4, 3);
  };
  MARK_ART.prize = function (g, w, h) {
    px(g, '#3a1218', 0, 4, w, h - 4); px(g, '#ff4fd8', 0, 4, w, 2);
    for (var i = 0; i < 6; i++) px(g, ['#7cf5ff', '#ffe97c', '#f4f6ff', '#b28cff'][i % 4], 3 + i * 7, 0, 4, 4);
    px(g, '#ffe97c', 5, 9, w - 10, 1);
  };
  MARK_ART.lift = function (g, w, h) {
    px(g, '#3a3150', 0, 0, w, h); px(g, OUT, 4, 2, w - 8, h - 2); px(g, '#9aa0b8', 5, 3, (w >> 1) - 5, h - 3); px(g, '#8a92a6', (w >> 1), 3, (w >> 1) - 5, h - 3);
    px(g, '#ff2a4a', (w >> 1) - 2, 0, 4, 2);
  };
  MARK_ART.glass = function (g, w, h) {
    var c = ['#ff4fd8', '#7cf5ff', '#9f8cff', '#ffe97c', '#7cffb2'];
    for (var y = 0; y < h; y += 4) px(g, c[(y >> 2) % c.length], 2, y, w - 4, 4);
    px(g, '#f4f6ff', 4, 2, 1, h - 4);
  };
  MARK_ART.fork = function (g, w, h) {
    px(g, '#5a4a70', 6, h - 6, w - 12, 6); px(g, '#dce3ff', (w >> 1) - 1, h / 2, 2, h / 2 - 6);
    px(g, '#dce3ff', 8, 4, 3, h / 2 - 2); px(g, '#dce3ff', w - 11, 4, 3, h / 2 - 2); px(g, '#dce3ff', 8, h / 2, w - 16, 2);
    px(g, '#9f8cff', 8, 4, 1, 3); px(g, '#ff4fd8', w - 9, 5, 1, 2);
  };
  MARK_ART.bench = function (g, w, h) {
    px(g, OUT, 0, 5, w, 7); px(g, '#5a3a22', 1, 6, w - 2, 3); px(g, '#7a5638', 1, 6, w - 2, 1);
    px(g, '#3a2414', 2, 9, 2, 5); px(g, '#3a2414', w - 4, 9, 2, 5);
  };
  MARK_ART.bars = function (g, w, h) {
    px(g, '#4a5260', 0, 0, w, h);
    for (var x = 2; x < w; x += 4) px(g, '#c8ccd8', x, 0, 2, h);
    px(g, '#8a92a6', 0, 2, w, 2); px(g, '#8a92a6', 0, h - 4, w, 2);
  };
  MARK_ART.board = function (g, w, h) {
    px(g, '#8a92a6', 0, 0, w, h); px(g, OUT, 3, 2, w - 6, h - 4); px(g, '#c8a878', 4, 3, w - 8, h - 6);
    px(g, '#f4f6ff', 7, 5, 6, 7); px(g, '#f4f6ff', 17, 4, 6, 8); px(g, '#ff2a4a', 9, 6, 2, 2);
  };
  MARK_ART.desk = function (g, w, h) {
    px(g, '#2a2f4a', 0, 3, w, h - 3); px(g, '#c8ccd8', 0, 3, w, 3);
    px(g, '#7cf5ff', 6, 0, 6, 4); px(g, '#ffe97c', w - 8, 1, 2, 2);
    for (var x = 4; x < w - 4; x += 12) px(g, '#3a4060', x, 8, 6, 5);
  };
  MARK_ART.shrine = function (g, w, h) {
    px(g, '#7a2020', 0, 2, w, h - 2); px(g, '#a83030', 0, 2, w, 3); px(g, '#ffd36a', 4, 6, w - 8, 2);
    px(g, '#5a4a40', (w >> 1) - 5, 0, 10, 4); px(g, '#ffe97c', (w >> 1) - 1, 0, 2, 2);
  };
  MARK_ART.lantern = function (g, w, h) {
    px(g, OUT, 7, 0, 2, 3); px(g, OUT, 4, 3, 8, 11); px(g, '#ff6a3a', 5, 4, 6, 9); px(g, '#ffd36a', 6, 6, 4, 5);
    px(g, '#a83030', 5, 4, 6, 1); px(g, '#a83030', 5, 12, 6, 1);
  };
  MARK_ART.bell = function (g, w, h) {
    px(g, '#5a3a22', 2, 0, w - 4, 3);
    px(g, OUT, 3, 4, w - 6, h - 8); px(g, '#b08a3a', 4, 5, w - 8, h - 10); px(g, '#e8c46a', 5, 6, 2, h - 14);
    px(g, '#7a5a22', 2, h - 5, w - 4, 2);
  };
  MARK_ART.roots = function (g, w, h) {
    px(g, '#4a2e1a', 0, 6, w, 5); px(g, '#4a2e1a', 4, 2, 4, 6); px(g, '#4a2e1a', w - 9, 3, 4, 5);
    px(g, '#6a4a2a', 0, 6, w, 1); px(g, '#3affc8', 10, 8, 2, 1); px(g, '#b28cff', w - 6, 9, 1, 1);
  };
  MARK_ART.pool = function (g, w, h) {
    px(g, OUT, 2, 2, w - 4, h - 4); px(g, '#123563', 3, 3, w - 6, h - 6); px(g, '#2a2f6a', 6, 6, w - 12, h - 12);
    for (var i = 0; i < 8; i++) px(g, ['#f4f6ff', '#7cf5ff', '#ffe97c'][i % 3], 8 + (i * 13) % (w - 16), 8 + (i * 7) % (h - 16), 1, 1);
  };
  MARK_ART.shrooms = function (g, w, h) {
    [[3, 8], [8, 5], [10, 10]].forEach(function (m, i) {
      px(g, '#dce3ff', m[0] + 1, m[1] + 2, 2, 4); px(g, OUT, m[0] - 1, m[1] - 1, 6, 4); px(g, ['#7cf5ff', '#3affc8', '#b28cff'][i], m[0], m[1], 4, 2);
    });
  };
  MARK_ART.stall = function (g, w, h) {
    px(g, OUT, 0, 0, w, h);
    for (var i = 0; i < w / 4; i++) px(g, i % 2 ? '#f4f6ff' : '#e8b13a', 1 + i * 4, 1, 4, 5);
    px(g, '#5a3c26', 1, 7, w - 2, 8); px(g, '#7a5638', 1, 7, w - 2, 1);
    px(g, '#ff8a6b', 4, 9, 3, 3); px(g, '#7cffb2', 11, 9, 3, 3); px(g, '#ffd36a', 18, 9, 3, 3); px(g, '#ff8a6b', 25, 9, 3, 3);
  };
  var markArt = {}, UNFRAMED = { tower: 1, noorborj: 1, pagoda: 1, greattree: 1, fountain: 1, chest: 1, drumfire: 1, campfire: 1, grill: 1, slot: 1, plant: 1, tv: 1, sofa: 1, cabinet: 1, lantern: 1, bell: 1, roots: 1, shrooms: 1, bench: 1, fork: 1, glass: 1 };
  /* at the canvas's full resolution: the 32px landmark (marks.js) where
     there is one, the tower's own art drawn at that size, else the old
     16px art doubled. drawn at m.w x m.h tiles either way */
  function markCanvas(m) {
    var mk = m.id + ':' + m.w + 'x' + m.h;
    if (markArt[mk]) return markArt[mk];
    var w = m.w * TS, h = m.h * TS, c = document.createElement('canvas'); c.width = w * ART; c.height = h * ART;
    var g = c.getContext('2d');
    if (ART > 1 && window.MFMarks && window.MFMarks.has(m.id)) { window.MFMarks.draw(g, m.id, c.width, c.height, DOOR_PX[m.id] ? DOOR_PX[m.id](w) : null); return (markArt[mk] = c); }
    if (m.id === 'tower') { MARK_ART.tower(g, c.width, c.height); return (markArt[mk] = c); }
    g.setTransform(ART, 0, 0, ART, 0, 0);
    (MARK_ART[m.id] || MARK_ART.market)(g, w, h);
    if (UNFRAMED[m.id]) return (markArt[mk] = c);
    px(g, OUT, 0, 0, w, 1); px(g, OUT, 0, h - 1, w, 1); px(g, OUT, 0, 0, 1, h); px(g, OUT, w - 1, 0, 1, h);
    return (markArt[mk] = c);
  }

  /* ── cast shadows: the light comes from the top left, so everything
     standing drops a flat shadow SH_X right and SH_Y down. a landmark's
     is its own silhouette; a block of buildings' is worked out per tile
     (a pixel is shaded when the pixel up-left of it is a building) ── */
  var SH_X = 4, SH_Y = 3, SHADE = 0.3, markShade = {};
  function markShadow(m) {
    var mk = m.id + ':' + m.w + 'x' + m.h;
    if (markShade[mk]) return markShade[mk];
    var src = markCanvas(m), c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
    var g = c.getContext('2d'); g.drawImage(src, 0, 0);
    g.globalCompositeOperation = 'source-in'; g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
    return (markShade[mk] = c);
  }
  function shadows(x0, y0, cx, cy, at, a) {
    if (a <= 0.01) return;
    if (!inside) {
      ctx.fillStyle = 'rgba(0,0,0,' + a.toFixed(3) + ')';
      for (var y = y0; y <= y0 + VH && y < world.H; y++) for (var x = x0; x <= x0 + VW && x < world.W; x++) {
        var t = world.tile[y * world.W + x];
        if (t === T.BUILDING || t === T.LANDMARK) continue;
        var sx = x * TS - cx, sy = y * TS - cy, B = T.BUILDING;
        if (at(x - 1, y - 1) === B) ctx.fillRect(sx, sy, SH_X, SH_Y);
        if (at(x - 1, y) === B) ctx.fillRect(sx, sy + SH_Y, SH_X, TS - SH_Y);
        if (at(x, y - 1) === B) ctx.fillRect(sx + SH_X, sy, TS - SH_X, SH_Y);
      }
    }
    ctx.globalAlpha = a;
    world.marks.forEach(function (m) {
      if (m.x * TS - cx > VW * TS || (m.x + m.w) * TS - cx + SH_X < 0 || m.y * TS - cy > VH * TS || (m.y + m.h) * TS - cy + SH_Y < 0) return;
      if (window.MFArt && window.MFArt.has('mark:' + m.id)) return;   /* sheet art paints its own ground shadow */
      ctx.drawImage(markShadow(m), m.x * TS - cx + SH_X, m.y * TS - cy + SH_Y, m.w * TS, m.h * TS);
    });
    ctx.globalAlpha = 1;
  }

  /* sun (or moon) on the water: now and then a fleck catches it, one
     canvas pixel wide, for a beat, then goes. calmer in the dark */
  function glints(x0, y0, cx, cy, now) {
    var dk = darkness(novaNow()), beat = Math.floor(now / 260), half = 1 / ART;
    for (var y = y0; y <= y0 + VH && y < world.H; y++) for (var x = x0; x <= x0 + VW && x < world.W; x++) {
      if (!M.water(world, x, y)) continue;
      for (var i = 0; i < 2; i++) {
        var h = hash(x * 7 + i * 131, y * 3 + Math.floor((beat + hash(x, y + i) * 9) / 3));
        if (h > (dk > 0.5 ? 0.06 : 0.14)) continue;
        var gx = x * TS - cx + Math.floor(hash(x + i, y * 5 + beat) * (TS - 3)), gy = y * TS - cy + Math.floor(hash(y + i, x * 5 + beat) * (TS - 2));
        ctx.fillStyle = dk > 0.5 ? 'rgba(200,220,255,.45)' : 'rgba(255,255,255,.75)';
        ctx.fillRect(gx, gy, 3 * half, half); ctx.fillRect(gx + half, gy - half, half, half);
      }
    }
  }
  /* the boat, drawn over the lower half of whoever is in it */
  var hullCanvas = null;
  var hulls = {};
  function hull(look) {
    var P = paint(look), key = P.key;
    if (hulls[key]) return hulls[key];
    var c = document.createElement('canvas'); c.width = c.height = TS;
    var g = c.getContext('2d');
    px(g, OUT, 0, 8, 16, 6); px(g, OUT, 1, 14, 14, 1);
    px(g, P.wood, 1, 9, 14, 4); px(g, P.deck, 1, 9, 14, 1); px(g, P.dark, 2, 13, 12, 1);
    px(g, '#2f5a6a', 3, 11, 10, 1);
    for (var i = 0; i < P.patch; i++) patchAt(g, 3 + i * 4, 10);
    px(g, 'rgba(220,240,255,.7)', 0, 15, 3, 1); px(g, 'rgba(220,240,255,.7)', 13, 15, 3, 1);
    return (hulls[key] = c);
  }
  /* ── her looks (BOATS.md step 8b): the wood, the sails, scrap patches.
     look is { wood, sail, sail2, patch }; anything missing is plain pine
     and bone. the stripe takes the sails' lower band ── */
  function paint(look) {
    var SH = window.MFShops, L0 = look || {}, W = SH.WOODS[L0.wood] || SH.WOODS.pine, S = SH.SAILS[L0.sail] || SH.SAILS.bone, S2 = L0.sail2 && SH.SAILS[L0.sail2];
    var patch = Math.max(0, Math.min(3, L0.patch | 0));
    return { wood: W.hull, deck: W.deck, dark: W.dark, sail: S.col, sail2: S2 ? S2.col : shade(S.col, 0.82), stripe: !!S2, patch: patch,
             key: (L0.wood || 'pine') + '.' + (L0.sail || 'bone') + '.' + (L0.sail2 || '') + '.' + patch };
  }
  /* a square of riveted scrap */
  function patchAt(g, x, y) { px(g, OUT, x - 1, y - 1, 4, 4); px(g, '#8a8e96', x, y, 2, 2); px(g, '#c0c4cc', x, y, 1, 1); }
  function myLook() { var b = s && s.boat; return b ? { wood: b.wood, sail: b.sail, sail2: b.sail2, patch: b.patch } : null; }
  /* someone else's, from what lobby.js heard */
  function theirLook(o) {
    var v = o && o.bv, MF = window.MF;
    if (!v) return null;
    return { wood: MF.BOAT_WOODS[v.w] || 'pine', sail: MF.BOAT_SAILS[v.s] || 'bone', sail2: v.s2 >= 0 ? MF.BOAT_SAILS[v.s2] || '' : '', patch: v.p };
  }
  /* what goes out to the street: numbers, so it stays small */
  function lookShare() {
    var b = s && s.boat, MF = window.MF;
    if (!b || typeof b !== 'object') return 0;
    return [Math.max(0, MF.BOAT_WOODS.indexOf(b.wood)), Math.max(0, MF.BOAT_SAILS.indexOf(b.sail)), b.sail2 ? MF.BOAT_SAILS.indexOf(b.sail2) : -1, b.patch | 0, b.name || ''];
  }

  /* ── sizes (BOATS.md step 6): the skiff is one tile with you sat in it;
     the sloop (2 tiles) and the ship (3) sail with you below deck, long
     along the way they face. still one tile to the game: only the drawing
     is long ── */
  var KIND_NAME = { slip: 'skiff', yard: 'sloop', ship: 'ship' }, KIND_I = { slip: 1, yard: 2, ship: 3 }, KIND_OF = [null, 'slip', 'yard', 'ship'];
  var SAIL_SPEED = { slip: 1.4, yard: 1.7, ship: 1.9 };
  function sailKind() { return me.sail ? KIND_I[s.boat && s.boat.kind] || 1 : 0; }
  var boatCv = {};
  /* horizontal sprites face right (flipped for left); vertical ones face up
     or down. hy: the hull's middle row, which sits on the tile's middle */
  function boatSprite(kind, horiz, down, look) {
    var P = paint(look), key = kind + (horiz ? 'h' : down ? 'd' : 'u') + P.key;
    if (boatCv[key]) return boatCv[key];
    var L2 = kind === 'ship' ? 3 : 2, c = document.createElement('canvas'), g = c.getContext('2d');
    var WOOD = P.wood, DECK = P.deck, DARK = P.dark, TRIM = '#2f5a6a', SAIL = P.sail, SAIL2 = P.sail2, FLAG = '#c4473a';
    if (horiz) {
      var W = L2 * 16, top = kind === 'ship' ? 20 : 15, H = top + 10;
      c.width = W; c.height = H;
      /* the hull: flat stern on the left, raked bow on the right */
      for (var r = 0; r < 7; r++) {
        var x0 = 1 + Math.max(0, r - 4), x1 = W - 2 - Math.floor(r * 0.8) - (r < 2 ? 0 : 1);
        px(g, OUT, x0 - 1, top + r, x1 - x0 + 3, 1);
        px(g, r < 2 ? DECK : r === 3 ? TRIM : r > 5 ? DARK : WOOD, x0, top + r, x1 - x0 + 1, 1);
      }
      px(g, OUT, 1, top + 7, W - 6, 1);
      for (var pa = 0; pa < P.patch; pa++) patchAt(g, 6 + pa * Math.floor((W - 14) / 3), top + 4);
      if (kind === 'ship') {
        /* gunports, a stern castle, two masts with square sails, a flag */
        for (var gp = 8; gp < W - 10; gp += 6) px(g, '#1a1410', gp, top + 4, 2, 1);
        px(g, OUT, 1, top - 5, 13, 6); px(g, WOOD, 2, top - 4, 11, 4); px(g, DECK, 2, top - 4, 11, 1); px(g, '#ffd36a', 5, top - 2, 2, 1); px(g, '#ffd36a', 9, top - 2, 2, 1);
        [20, 34].forEach(function (mx, i) {
          px(g, OUT, mx - 1, 1, 3, top); px(g, DARK, mx, 2, 1, top - 1);
          var sy = 4 + i, sh = top - 9 - i;
          px(g, OUT, mx - 6, sy - 1, 13, sh + 2); px(g, SAIL, mx - 5, sy, 11, sh); px(g, SAIL2, mx - 5, sy + sh - 2, 11, 2); px(g, DARK, mx - 6, sy - 1, 13, 1);
        });
        px(g, FLAG, 35, 0, 4, 2);
      } else {
        /* a sloop: a cabin aft, one mast, a fore-and-aft sail */
        px(g, OUT, 4, top - 5, 9, 6); px(g, '#b07a52', 5, top - 4, 7, 4); px(g, '#ffd36a', 7, top - 3, 2, 1);
        px(g, OUT, 16, 0, 3, top + 1); px(g, DARK, 17, 1, 1, top);
        for (var q = 0; q < top - 4; q++) { var w = Math.floor(q * 0.7) + 1; px(g, OUT, 18, 1 + q, w + 2, 1); px(g, P.stripe && q % 4 >= 2 ? SAIL2 : SAIL, 18, 1 + q, w, 1); }
        px(g, DARK, 17, top - 3, 12, 1);
      }
      c.hy = top + 3;
    } else {
      var Wv = kind === 'ship' ? 20 : 16, Lh = L2 * 16, Hv = Lh + 6;
      c.width = Wv; c.height = Hv;
      var y0 = 6, mid = Wv / 2;
      /* the hull from above: pointed at the bow end */
      for (var rr = 0; rr < Lh - 2; rr++) {
        var fromBow = down ? Lh - 3 - rr : rr, half = Math.min(Wv / 2 - 2, 2 + Math.floor(fromBow * 0.6));
        px(g, OUT, mid - half - 1, y0 + rr, half * 2 + 2, 1);
        px(g, rr % 9 === 4 ? TRIM : WOOD, mid - half, y0 + rr, half * 2, 1);
        px(g, rr % 4 === 2 ? '#a88a5c' : DECK, mid - half + 2, y0 + rr, Math.max(0, half * 2 - 4), 1);
      }
      for (var pv = 0; pv < P.patch; pv++) patchAt(g, pv % 2 ? Wv - 5 : 3, y0 + 8 + pv * Math.floor((Lh - 16) / 3));
      if (kind === 'ship') {
        [0.3, 0.65].forEach(function (f) {
          var my = y0 + Math.floor(Lh * f);
          px(g, OUT, 0, my - 10, Wv, 9); px(g, SAIL, 1, my - 9, Wv - 2, 7); px(g, SAIL2, 1, my - 4, Wv - 2, 2); px(g, SAIL2, mid - 1, my - 9, 2, 5);
          px(g, OUT, mid - 1, my - 2, 2, 3); px(g, DARK, mid - 1, my - 1, 2, 1);
        });
        px(g, FLAG, mid, 0, 4, 2);
      } else {
        var my2 = y0 + Math.floor(Lh * 0.45);
        px(g, OUT, mid - 6, my2 - 12, 12, 11); px(g, SAIL, mid - 5, my2 - 11, 10, 9); px(g, SAIL2, mid - 5, my2 - 4, 10, 2); px(g, SAIL2, mid - 5, my2 - 11, 2, 7);
        px(g, OUT, mid - 1, my2 - 2, 2, 3); px(g, DARK, mid - 1, my2 - 1, 2, 1);
        px(g, OUT, mid - 3, y0 + (down ? 2 : Lh - 10), 6, 6); px(g, '#b07a52', mid - 2, y0 + (down ? 3 : Lh - 9), 4, 4);
      }
      c.hy = y0 + Lh / 2;
    }
    return (boatCv[key] = c);
  }
  /* any boat at tile pixel (bx, by), facing d; the skiff is the old hull */
  function drawBoat(kind, d, bx, by, look) {
    if (!kind || kind === 'slip') { ctx.drawImage(hull(look), bx, by); return; }
    var horiz = d === 'left' || d === 'right', c = boatSprite(kind, horiz, d === 'down', look);
    if (horiz) {
      var dx = bx + 8 - c.width / 2, dy = by + 8 - c.hy;
      if (d === 'left') { ctx.save(); ctx.translate(dx + c.width, dy); ctx.scale(-1, 1); ctx.drawImage(c, 0, 0); ctx.restore(); }
      else ctx.drawImage(c, dx, dy);
    } else ctx.drawImage(c, bx + 8 - c.width / 2, by + 8 - c.hy);
  }
  /* ── naming her: a little box over the talk box (an input keeps the
     game's keys off while you type) ── */
  var naming = null;
  function askName(lead, done) {
    var MF = window.MF, box = document.createElement('div');
    box.className = 'wname'; box.id = 'wName';
    box.innerHTML = '<b></b><input type="text" maxlength="20" autocomplete="off" spellcheck="false" aria-label="boat name"><div><button type="button" class="ok">NAME HER</button><button type="button" class="skip">LATER</button></div>';
    box.querySelector('b').textContent = lead;
    var inp = box.querySelector('input');
    inp.value = s.boat && s.boat.name || '';
    function close(name) {
      if (!naming) return;
      naming = null; box.remove(); held = {};
      if (name !== null && s.boat) { s.boat.name = MF.boatName(name); if (api.save) api.save(); }
      if (done) done(s.boat && s.boat.name);
    }
    box.querySelector('.ok').addEventListener('click', function (e) { e.preventDefault(); close(inp.value); });
    box.querySelector('.skip').addEventListener('click', function (e) { e.preventDefault(); close(null); });
    inp.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); close(inp.value); } else if (e.key === 'Escape') { e.preventDefault(); close(null); } });
    $('wTalk').parentNode.appendChild(box);
    naming = { close: close };
    setTimeout(function () { try { inp.focus(); } catch (e) {} }, 30);
  }
  function named(n) { return n ? say(['"' + n + '". she wears it well.\nyou can change it at the slip or the cove yard, any time.']) : say(['no name yet. the scrapper on the slip\nor the boatwright at port tropics can paint one on.']); }

  /* ── people: 16x16, four directions, two frames ───────────── */
  var BODY = {
    down: ['................', '.....HHHHHH.....', '....HHHHHHHH....', '....HHHHHHHH....', '....HSSSSSSH....', '....SEESSEES....',
           '....SSSSSSSS....', '.....SSmmSS.....', '......SSSS......', '....CCCCCCCC....', '...SCCCCCCCCS...', '...SCCCCCCCCS...',
           '....CCCCCCCC....', '....PPP..PPP....', '....PPP..PPP....', '....kkk..kkk....'],
    up:   ['................', '.....HHHHHH.....', '....HHHHHHHH....', '....HHHHHHHH....', '....HHHHHHHH....', '....HHHHHHHH....',
           '....HHHHHHHH....', '.....HHHHHH.....', '......SSSS......', '....CCCCCCCC....', '...SCCCCCCCCS...', '...SCCCCCCCCS...',
           '....CCCCCCCC....', '....PPP..PPP....', '....PPP..PPP....', '....kkk..kkk....'],
    left: ['................', '.....HHHHHH.....', '....HHHHHHHH....', '....HHHHHHHH....', '....SSSSHHHH....', '....SESSSHHH....',
           '....SSSSSSHH....', '.....mSSSSS.....', '......SSSS......', '.....CCCCCC.....', '.....CSCCCC.....', '.....CSCCCC.....',
           '.....CCCCCC.....', '.....PPPPP......', '.....PPPPP......', '.....kk.kk......']
  };
  var STEP = { down: ['....PPP..PPP....', '....PPP...PP....', '....kkk...kk....'], up: ['....PPP..PPP....', '....PP...PPP....', '....kk...kkk....'],
               left: ['.....PPPPP......', '....PP..PP......', '....kk...kk.....'] };
  /* the other foot: with STEP that's stand, one foot, stand, the other */
  var STEP2 = { down: STEP.up, up: STEP.down, left: ['.....PPPPP......', '......PPP.......', '......kkk.......'] };
  var LOOKS = {
    /* magenta on the left, violet on the right, like her portrait */
    hex:     { H: '#ff4fd8', h: '#b14cff', S: '#e8b48a', C: '#1a1a22', P: '#2a2a3a', k: '#0b0b10', A: '#c8ccd8', hair: 'hex', acc: 'choker' },
    reveler: { H: '#7cf5ff', S: '#c88a64', C: '#ff4fd8', P: '#2a2f4a', k: '#111' },
    local:   { H: '#1a1010', S: '#7a4a30', C: '#e8b13a', P: '#2f6f5e', k: '#111' },
    ape:     { H: '#2a2420', S: '#8a6a54', C: '#3a5a3a', P: '#2a2420', k: '#1a1410', fur: 1 },
    clerk:   { H: '#c8ccd8', S: '#e0b090', C: '#2a3a6a', P: '#2a2f4a', k: '#111' },
    medic:   { H: '#1a1a1a', S: '#e0b48a', C: '#e6e8f0', P: '#8ad0b0', k: '#111' },
    merc:    { H: '#3a1218', S: '#b07a5a', C: '#3a1218', P: '#1a080c', k: '#111' },
    tailor:  { H: '#c9a25a', S: '#e8b796', C: '#5a1e3c', c: '#3a1428', A: '#f2c94c', P: '#14121c', k: '#111', hair: 'bob', acc: 'glasses' },
    /* koga: dark hair, the green robes his people make, war paint (vault: Koga) */
    koga:    { H: '#14100c', B: '#14100c', S: '#8a6a54', C: '#2f6a3a', c: '#1f4a2a', P: '#2a2018', k: '#1a1410', A: '#c4473a', marks: 'scar', fur: 1 },
    /* enzo: classic grey suit and tie, slightly balding (vault: Enzo) */
    enzo:    { H: '#5a4a3a', B: '#5a4a3a', S: '#e8c0a0', C: '#6a6a72', c: '#4a4a52', P: '#4a4a52', k: '#111', hair: 'buzz', acc: 'choker', A: '#8a1a2a' },
    cook:    { H: '#f4f6ff', B: '#2a2018', S: '#c88a64', C: '#f4f6ff', c: '#c8ccd8', P: '#2a2f4a', k: '#111', hair: 'buzz' },
    bouncer: { H: '#111', B: '#111', S: '#7a4a30', C: '#111118', c: '#08080c', P: '#111118', k: '#000', hair: 'buzz', acc: 'glasses', A: '#222' },
    shipwright: { H: '#9aa0a8', B: '#9aa0a8', S: '#b07a52', C: '#2f5a6a', c: '#1f3a48', P: '#3a3020', k: '#1a1410', hair: 'buzz', beard: 'full', A: '#f2c94c', acc: 'cap' },
    barber:  { H: '#14121c', B: '#14121c', S: '#a06a48', C: '#dce3ff', c: '#9aa0b8', P: '#2a2f4a', k: '#111', hair: 'buzz', beard: 'full' }
  };
  /* the Chippin' In parts, at walking size: hair shape, what they wear, the
     extra. dir is down, up or left (right is left mirrored) */
  function styled(rows, dir, look) {
    var g = rows.map(function (r) { return r.split(''); });
    function put(y, x, ch) { if (g[y] && x >= 0 && x < TS) g[y][x] = ch; }
    function swap(y, from, to, x0, x1) { for (var x = x0 || 0; x <= (x1 === undefined ? TS - 1 : x1); x++) if (g[y][x] === from) g[y][x] = to; }
    var y, x, side = dir === 'left';
    switch (look.hair) {
      case 'buzz': for (x = 0; x < TS; x++) g[1][x] = '.'; break;
      case 'long':
        for (y = 4; y <= 10; y++) { if (dir === 'down') { put(y, 3, 'H'); put(y, 12, 'H'); } else if (side) { put(y, 10, 'H'); put(y, 11, 'H'); } else swap(y, 'S', 'H', 4, 11); }
        break;
      case 'bob':
        for (y = 4; y <= 7; y++) { if (dir === 'down') { put(y, 3, 'H'); put(y, 12, 'H'); } else if (side) { put(y, 10, 'H'); put(y, 11, 'H'); } }
        break;
      case 'mohawk':
        for (y = 1; y <= 3; y++) swap(y, 'H', 'S');
        if (dir === 'up') for (y = 4; y <= 7; y++) swap(y, 'H', 'S');
        for (y = 0; y <= 6; y++) { if (side) { put(y, 7, 'H'); put(y, 8, 'H'); } else if (y <= 3 || dir === 'up') { put(y, 7, 'H'); put(y, 8, 'H'); } }
        break;
      case 'spiky': [5, 7, 9, 11].forEach(function (sx) { put(0, side ? sx - 1 : sx, 'H'); }); break;
      case 'undercut': if (dir === 'down') { put(4, 4, 'S'); put(4, 11, 'S'); } break;
      /* hex's: two high bunches, and the tails fall past her shoulders to her waist */
      /* hex's: two high bunches, the tails down to her chest (like her portrait) */
      case 'hex':
        if (side) {
          for (y = 0; y <= 9; y++) { put(y, 11, 'H'); put(y, 12, 'H'); }
        } else {
          for (y = 0; y <= 2; y++) { put(y, 2, 'H'); put(y, 3, 'H'); put(y, 12, 'H'); put(y, 13, 'H'); }
          for (y = 3; y <= 9; y++) { put(y, 2, 'H'); put(y, 13, 'H'); }
          for (y = 3; y <= 7; y++) { put(y, 3, 'H'); put(y, 12, 'H'); }
          /* from behind, a little hangs down her back */
          if (dir === 'up') for (y = 8; y <= 9; y++) for (x = 5; x <= 10; x++) put(y, x, 'H');
        }
        break;
    }
    /* apes: fur round a lighter muzzle, fur down the arms */
    if (look.fur) {
      if (dir === 'down') { for (y = 4; y <= 6; y++) { put(y, 4, 'H'); put(y, 11, 'H'); } put(7, 5, 'H'); put(7, 10, 'H'); put(8, 6, 'H'); put(8, 9, 'H'); }
      else if (side) { put(4, 7, 'H'); put(4, 6, 'H'); put(8, 8, 'H'); }
      for (y = 10; y <= 11; y++) { put(y, 3, 'H'); put(y, 12, 'H'); if (side) put(y, 6, 'H'); }
    }
    /* facial hair, at walking size: a few pixels round the mouth */
    var bd = look.beard;
    if (dir === 'down') {
      if (bd === 'stubble') { put(7, 5, 'B'); put(7, 10, 'B'); }
      if (bd === 'mustache' || bd === 'circle') for (x = 6; x <= 9; x++) put(6, x, 'B');
      if (bd === 'goatee' || bd === 'circle') { put(8, 7, 'B'); put(8, 8, 'B'); }
      if (bd === 'full') { put(6, 4, 'B'); put(6, 11, 'B'); put(7, 5, 'B'); put(7, 6, 'B'); put(7, 9, 'B'); put(7, 10, 'B'); for (x = 6; x <= 9; x++) put(8, x, 'B'); }
      if (bd === 'sideburns') { put(5, 4, 'B'); put(6, 4, 'B'); put(5, 11, 'B'); put(6, 11, 'B'); }
    } else if (side) {
      if (bd === 'stubble') put(7, 7, 'B');
      if (bd === 'mustache' || bd === 'circle') { put(6, 4, 'B'); put(6, 5, 'B'); }
      if (bd === 'goatee' || bd === 'circle') put(8, 6, 'B');
      if (bd === 'full') { for (x = 6; x <= 9; x++) put(7, x, 'B'); put(8, 6, 'B'); put(8, 7, 'B'); }
      if (bd === 'sideburns' || bd === 'full') { put(5, 8, 'B'); put(6, 8, 'B'); }
    }
    /* marks, at walking size: only the ones that read from above */
    if (dir === 'down') {
      if (look.marks === 'implant') { put(6, 4, 'G'); put(6, 11, 'G'); }
      if (look.marks === 'chrome') { put(6, 4, 'A'); put(6, 5, 'A'); }
      if (look.marks === 'freckles') { put(6, 5, 'f'); put(6, 10, 'f'); }
      if (look.marks === 'scar') { put(4, 9, 'r'); put(6, 10, 'r'); }
    } else if (side && (look.marks === 'implant' || look.marks === 'chrome')) put(6, 6, look.marks === 'implant' ? 'G' : 'A');
    if (look.top === 'tank') { put(9, side ? 5 : 4, 'S'); if (!side) put(9, 11, 'S'); }
    if (look.top === 'turtleneck') for (x = 6; x <= 9; x++) put(8, side ? x - 1 : x, 'c');
    if (look.acc === 'cap') {
      for (x = 5; x <= 10; x++) put(1, x, 'A');
      for (x = 4; x <= 11; x++) put(2, x, 'A');
      if (dir === 'down') for (x = 4; x <= 11; x++) put(3, x, 'A');
      else if (side) for (x = 2; x <= 5; x++) put(3, x, 'A');
    }
    if (look.acc === 'headphones') {
      for (x = 5; x <= 10; x++) put(1, x, 'A');
      if (side) { put(4, 9, 'A'); put(5, 9, 'A'); }
      else { put(4, 3, 'A'); put(5, 3, 'A'); put(4, 12, 'A'); put(5, 12, 'A'); }
    }
    if (look.top === 'coat') for (y = 13; y <= 14; y++) { put(y, side ? 5 : 4, 'C'); put(y, side ? 9 : 11, 'C'); }
    if (look.top === 'jacket' && dir === 'down') for (y = 9; y <= 12; y++) { put(y, 7, 'k'); put(y, 8, 'k'); }
    if (look.top === 'hoodie' && dir !== 'down') for (x = 5; x <= 10; x++) put(8, side ? x - 1 : x, 'c');
    if (dir === 'down') {
      if (look.acc === 'glasses') { put(5, 4, 'A'); put(5, 7, 'A'); put(5, 8, 'A'); put(5, 11, 'A'); }
      if (look.acc === 'mask') for (x = 5; x <= 10; x++) put(7, x, 'A');
      if (look.acc === 'choker') for (x = 6; x <= 9; x++) put(8, x, 'A');
      if (look.acc === 'earring' || look.acc === 'studs') { put(6, 3, 'A'); put(6, 12, 'A'); }
    } else if (side && look.acc === 'glasses') { put(5, 4, 'A'); put(5, 6, 'A'); }
    return g.map(function (r) { return r.join(''); });
  }
  /* the game boy outline: every empty pixel touching the figure goes dark */
  function outline(g) {
    var id = g.getImageData(0, 0, TS, TS), d = id.data, solidAt = function (x, y) { return x >= 0 && y >= 0 && x < TS && y < TS && d[(y * TS + x) * 4 + 3] > 0; };
    var edge = [];
    for (var y = 0; y < TS; y++) for (var x = 0; x < TS; x++) {
      if (solidAt(x, y)) continue;
      if (solidAt(x + 1, y) || solidAt(x - 1, y) || solidAt(x, y + 1) || solidAt(x, y - 1)) edge.push([x, y]);
    }
    edge.forEach(function (e) { px(g, OUT, e[0], e[1]); });
  }
  /* step 4: a small animal shape for the encounter (coat + eyes, species silhouette) */
  var encCache = {};
  function drawEncAnimal(ctx, e, sx, sy, now) {
    var CO = window.MFCompanions, sp = CO && CO.SPECIES[e.species];
    if (!sp) return;
    var col = sp.traits.coat[e.look.coat] || '#888';
    var eye = sp.traits.eyes[e.look.eyes] || '#222';
    var flip = e.dir === 'left' || e.dir === 'up';
    var key = e.species + ':' + col + ':' + eye + ':' + (flip ? 'L' : 'R');
    var img = encCache[key];
    if (!img) {
      img = document.createElement('canvas'); img.width = TS; img.height = TS;
      var g = img.getContext('2d');
      if (e.species === 'cat') {
        g.fillStyle = col;
        g.fillRect(flip ? 12 : 10, 20, 10, 6);
        g.fillRect(flip ? 14 : 12, 18, 6, 3);
        g.fillRect(flip ? 14 : 12, 16, 2, 2);
        g.fillRect(flip ? 18 : 18, 16, 2, 2);
        g.fillStyle = eye;
        g.fillRect(flip ? 15 : 14, 19, 1, 1);
        g.fillRect(flip ? 18 : 17, 19, 1, 1);
        g.fillStyle = col;
        if (flip) { g.fillRect(22, 20, 2, 1); g.fillRect(24, 19, 2, 1); }
        else { g.fillRect(8, 20, 2, 1); g.fillRect(6, 19, 2, 1); }
      } else if (e.species === 'dog') {
        g.fillStyle = col;
        g.fillRect(flip ? 10 : 9, 19, 13, 7);
        g.fillRect(flip ? 12 : 11, 16, 8, 4);
        g.fillRect(flip ? 12 : 11, 14, 3, 3);
        g.fillRect(flip ? 18 : 17, 14, 3, 3);
        g.fillStyle = eye;
        g.fillRect(flip ? 14 : 13, 17, 1, 1);
        g.fillRect(flip ? 17 : 16, 17, 1, 1);
        g.fillStyle = col;
        if (flip) { g.fillRect(23, 19, 2, 1); g.fillRect(25, 18, 1, 2); }
        else { g.fillRect(7, 19, 2, 1); g.fillRect(6, 18, 1, 2); }
      } else {
        g.fillStyle = col;
        g.fillRect(12, 19, 8, 7);
        g.fillRect(13, 16, 6, 4);
        var fc = sp.traits.face ? sp.traits.face[e.look.face] || col : col;
        g.fillStyle = fc;
        g.fillRect(14, 17, 4, 3);
        g.fillStyle = eye;
        g.fillRect(15, 18, 1, 1);
        g.fillRect(17, 18, 1, 1);
        g.fillStyle = col;
        if (flip) { g.fillRect(20, 22, 1, 1); g.fillRect(21, 23, 1, 1); g.fillRect(22, 24, 1, 1); g.fillRect(23, 23, 1, 1); }
        else { g.fillRect(11, 22, 1, 1); g.fillRect(10, 23, 1, 1); g.fillRect(9, 24, 1, 1); g.fillRect(8, 23, 1, 1); }
      }
      encCache[key] = img;
    }
    ctx.drawImage(footShadow(), sx + 2, sy + 12, 12, 4);
    if (e.state === 'flee') { var blink = Math.floor(now / 80) % 2; if (blink) { ctx.globalAlpha = 0.5; } }
    ctx.drawImage(img, sx, sy, TS, TS);
    ctx.globalAlpha = 1;
    if (e.state === 'ready' && Math.floor(now / 800) % 2) {
      px(ctx, '#ffe97c', sx + 13, sy + 10, 5, 5);
      px(ctx, '#fff', sx + 15, sy + 11, 1, 2);
      px(ctx, '#fff', sx + 15, sy + 14, 1, 1);
    }
  }
  /* the oval under someone's feet: a darker core in a softer rim, at the
     canvas's full resolution (12 x 4 units) */
  var footCv = null;
  function footShadow() {
    if (footCv) return footCv;
    var w = 12 * ART, h = 4 * ART, c = document.createElement('canvas'); c.width = w; c.height = h;
    var g = c.getContext('2d');
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var dx = (x + 0.5 - w / 2) / (w / 2), dy = (y + 0.5 - h / 2) / (h / 2), q = dx * dx + dy * dy;
      if (q > 1) continue;
      g.fillStyle = q < 0.45 ? 'rgba(0,0,0,.42)' : 'rgba(0,0,0,.22)'; g.fillRect(x, y, 1, 1);
    }
    return (footCv = c);
  }
  var spriteCache = {};
  /* step: 0 standing, 1 and 2 the two walking feet, 3 breathing out (head
     and shoulders down a pixel) */
  function sprite(look, dir, step) {
    /* the 32px figure from the people sheet (art.js), once it has loaded;
       this 16px one until then. either way it draws TS units square */
    var big = window.MFArt && window.MFArt.person(look, dir, step);
    if (big) return big;
    var key = JSON.stringify(look) + dir + step;
    if (spriteCache[key]) return spriteCache[key];
    var c = document.createElement('canvas'); c.width = c.height = TS;
    var g = c.getContext('2d'), flip = dir === 'right', rows = BODY[flip ? 'left' : dir].slice();
    if (step === 1 || step === 2) { var st = (step === 1 ? STEP : STEP2)[flip ? 'left' : dir]; rows[13] = st[0]; rows[14] = st[1]; rows[15] = st[2]; }
    rows = styled(rows, flip ? 'left' : dir, look);
    if (step === 3) rows = ['................'].concat(rows.slice(0, 12), rows.slice(13));
    var colours = { H: look.H, h: look.h || look.H, B: look.B || look.H, S: look.S, f: shade(look.S || '#c88a64', 0.62), r: '#d48a8a', G: '#7cf5ff', E: '#0b0d1a', m: '#7a3a3a', C: look.C, c: look.c || look.C, E: look.E || '#0b0d1a', m: look.m || '#7a3a3a',
                    A: look.A || '#d8dce8', P: look.P || '#2a2f4a', k: look.k || '#111' };
    rows.forEach(function (r, y) {
      for (var x = 0; x < TS; x++) {
        var ch = r.charAt(x); if (ch === '.') continue;
        /* hex's split dye: the right half of her hair is the other colour */
        var col = ch === 'H' && x >= 8 ? colours.h : colours[ch];
        px(g, col, flip ? TS - 1 - x : x, y);
      }
    });
    outline(g);
    return (spriteCache[key] = c);
  }
  /* the crowd: a look of their own from their seed, the same every visit */
  var crowdLooks = {};
  function crowdLook(n) {
    if (crowdLooks[n.seed]) return crowdLooks[n.seed];
    var a = n.seed >>> 0;
    function rng() { a = (a + 0x6D2B79F5) | 0; var t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
    function pick(list) { return list[Math.floor(rng() * list.length)]; }
    /* apes: fur, face, and what their people make them wear */
    if (n.kind === 'ape') {
      var fur = pick(['#1a1410', '#2a2018', '#3a2a1c', '#4a3a2a', '#5a4a3a']);
      return (crowdLooks[n.seed] = { H: fur, B: fur, S: pick(['#8a6a54', '#9a7a60', '#7a5a48']), C: pick(['#3a5a3a', '#2f6f5e', '#5a4a2a', '#4a6a3a']), P: fur, k: '#1a1410', fur: 1 });
    }
    /* androids: chrome, a seam of light for eyes */
    if (n.kind === 'android') {
      var chrome = pick(['#c8ccd8', '#9aa0b8', '#d8dce8', '#8a92a6']);
      return (crowdLooks[n.seed] = { H: shade(chrome, 0.8), S: chrome, C: pick(['#1c1736', '#2a2f4a', '#14121c']), P: '#2a2f4a', k: '#111', E: pick(['#7cf5ff', '#ff4fd8', '#7cffb2']), m: shade(chrome, 0.7), hair: 'buzz' });
    }
    return (crowdLooks[n.seed] = lookOf(A ? A.random(rng) : {}));
  }
  /* the player looks like their Chippin' In face */
  function shade(hex, f) {
    var n = parseInt(String(hex).slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    function c(v) { return ('0' + Math.min(255, Math.round(v * f)).toString(16)).slice(-2); }
    return '#' + c(r) + c(g) + c(b);
  }
  function lookOf(raw) {
    var l = A ? A.normalize(raw) : {}, g = A && A.group ? A.group(l.kind) : 'human';
    var out = { H: l.hairC || '#3a2a20', B: shade(l.hairC || '#3a2a20', 0.85), S: l.skin || '#c88a64', C: l.topC || '#9f8cff', c: shade(l.topC || '#9f8cff', 0.7),
                A: l.accC, P: '#22263a', k: '#0b0b10', hair: l.hair, beard: l.beard, marks: l.marks, top: l.top, acc: l.acc };
    /* a simian: fur where the hair goes and down the arms, its species' face */
    if (g === 'ape') { out.H = out.B = l.skin; out.S = A.FACE[l.kind]; out.P = shade(l.skin, 0.8); out.fur = 1; out.hair = out.beard = undefined; }
    /* an android: its chassis for skin, eyes that glow */
    if (g === 'android') { out.E = l.eyeC; out.m = shade(l.skin, 0.7); }
    return out;
  }
  function playerLook() { return lookOf(s.player.look); }

  /* ── state ─────────────────────────────────────────────────── */
  var me = { x: 0, y: 0, dir: 'down', moving: false, fx: 0, fy: 0, t: 0, step: 0, sail: false };
  var npcs = [], held = {}, pressedA = false, talkBox = null, district = -3, card = { until: 0 };
  var loose = [], toastT = 0;
  /* the city, kept while the player is indoors; inside is the apartment they're in */
  var city = null, cityDeco = null, cityNpcs = null, inside = null, H = (window.MFShops && window.MFShops.HOMES) || {};

  function occupied(x, y) {
    if (M.solid(world, x, y)) return true;
    for (var i = 0; i < npcs.length; i++) if (npcs[i].x === x && npcs[i].y === y) return true;
    if (mobAt(x, y)) return true;
    if (!inside && s.boat && s.boat.moor === 'ground' && s.boat.x === x && s.boat.y === y) return true;
    return me.x === x && me.y === y;
  }
  var DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

  var stuckAt = 0;
  function tryMove(dir) {
    me.dir = dir;
    var d = DIRS[dir], nx = me.x + d[0], ny = me.y + d[1];
    /* too much to carry: not a step until something goes */
    if (!me.sail && window.MFShops.load(s) > window.MFShops.FROZEN) {
      if (Date.now() - stuckAt > 8000) { stuckAt = Date.now(); say(['you can\'t move under all this.\ndrop something, or stash it. (INV)']); }
      return;
    }
    if (me.sail) {
      if (nx < 0 || ny < 0 || nx >= world.W || ny >= world.H) { edgeOfTheWorld(); return; }
      var crewed = npcs.some(function (n) { return n.x === nx && n.y === ny; });
      if (walled(nx, ny)) { lowTide(); if (L) L.moved(me.x, me.y, dir, sailKind()); return; }
      /* a threat's hull in the way: you don't sail through it */
      if (foeAt(nx, ny)) { if (L) L.moved(me.x, me.y, dir, sailKind()); return; }
      if (M.water(world, nx, ny) && !crewed) { step(nx, ny, dir); return; }
      /* run aground: step ashore, if there's ground to step on and somewhere
         to leave her: a pier, a jetty or a beach (BOATS.md step 2) */
      if (!occupied(nx, ny)) {
        var lt = world.tile[ny * world.W + nx];
        if (lt !== T.BRIDGE && lt !== T.SAND) { noLanding(); if (L) L.moved(me.x, me.y, dir, sailKind()); return; }
        tieUp(nx, ny, dir); me.sail = false; step(nx, ny, dir); return;
      }
      if (L) L.moved(me.x, me.y, dir, sailKind());
      return;
    }
    /* on foot up the coast toward nova city: washed out for now */
    if (!inside && walled(nx, ny)) { washedOut(); if (L) L.moved(me.x, me.y, dir); return; }
    if (occupied(nx, ny)) {
      if (L) L.moved(me.x, me.y, dir);
      /* walking up into your own front door lets you in: the door, not the wall beside it */
      var hm = !inside && dir === 'up' && markAt(nx, ny);
      if (hm && (hm.home || hm.room) && !atDoor(hm, nx, ny)) hm = null;
      if (hm && (hm.home || hm.room) && handsFull()) return;
      if (hm && hm.home && s.homes[hm.home]) goIn(hm.home);
      else if (hm && hm.room && !(M.ROOMS[hm.room] && M.ROOMS[hm.room].door > window.MF.joules(s))) goIn(hm.room);
      return;
    }
    step(nx, ny, dir);
  }
  function step(nx, ny, dir) {
    me.fx = me.x; me.fy = me.y; me.x = nx; me.y = ny; me.moving = true; me.t = 0; me.step ^= 1;
    if (me.sail && s.boat) { s.boat.x = nx; s.boat.y = ny; s.boat.d = dir; s.boat.moor = 'sea'; }
    if (!inside) reveal(nx, ny);
    if (L) L.moved(nx, ny, dir, sailKind());
    if (me.sail) seaStep();
  }
  /* ── the low tide (Oms, 2026-12-03): nova city isn't open yet. a reef
     shows all round it at low tide, far enough out that nova city is never on
     screen from the far side (the view is at most 24 x 18 tiles). novaD is how
     many tiles each tile is from nova city's ground. coming from outside
     (novaD > WALL_OUT) you can't step onto anything at WALL_OUT or closer:
     the reef at sea, a washed-out coast on land. anyone already inside (an old
     save) moves freely and can leave. s.dev.nova goes straight through. the
     nova city update deletes this block, drawShoals and the wakeUp/lawHere
     lines that use novaOpen() ── */
  /* where the reef sits: not a ring at one distance but a ragged flat, the
     way a real one is. the outer edge wanders 0-8 tiles further out (slow
     noise), the flat is 4-9 tiles deep, and near any other coast it runs into
     the shore like a sandbar. distance is a chamfer (round, not square), and
     the noise only ever pushes it outward, so a boat stopped outside is still
     too far to see the city */
  var WALL_OUT = 18, novaD = null, novaE = null, novaFor = null;
  function vnoise(x, y, cell, salt) {
    var gx = Math.floor(x / cell), gy = Math.floor(y / cell), fx = x / cell - gx, fy = y / cell - gy;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    var a = hash(gx * 7 + salt, gy * 13), b = hash(gx * 7 + 7 + salt, gy * 13), c = hash(gx * 7 + salt, gy * 13 + 13), d = hash(gx * 7 + 7 + salt, gy * 13 + 13);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }
  function novaDist() {
    var W = world.W, H = world.H, N = W * H, d = new Float32Array(N), BIG = 1e6;
    for (var k = 0; k < N; k++) {
      var di = world.dist ? world.dist[k] : -1;
      d[k] = di >= 0 && D[di] && D[di].style !== 'island' && !M.water(world, k % W, (k / W) | 0) ? 0 : BIG;
    }
    /* two-pass chamfer: 1 straight, 1.41 diagonal */
    var R2 = 1.4142;
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
      var i = y * W + x, v = d[i];
      if (x > 0 && d[i - 1] + 1 < v) v = d[i - 1] + 1;
      if (y > 0) { if (d[i - W] + 1 < v) v = d[i - W] + 1; if (x > 0 && d[i - W - 1] + R2 < v) v = d[i - W - 1] + R2; if (x < W - 1 && d[i - W + 1] + R2 < v) v = d[i - W + 1] + R2; }
      d[i] = v;
    }
    for (var y2 = H - 1; y2 >= 0; y2--) for (var x2 = W - 1; x2 >= 0; x2--) {
      var j = y2 * W + x2, u = d[j];
      if (x2 < W - 1 && d[j + 1] + 1 < u) u = d[j + 1] + 1;
      if (y2 < H - 1) { if (d[j + W] + 1 < u) u = d[j + W] + 1; if (x2 < W - 1 && d[j + W + 1] + R2 < u) u = d[j + W + 1] + R2; if (x2 > 0 && d[j + W - 1] + R2 < u) u = d[j + W - 1] + R2; }
      d[j] = u;
    }
    /* e: the distance with the wander taken off, so the reef's edge is where e = WALL_OUT */
    var e = new Float32Array(N);
    for (var k2 = 0; k2 < N; k2++) {
      var xx = k2 % W, yy = (k2 / W) | 0;
      e[k2] = d[k2] >= BIG ? BIG : d[k2] - (vnoise(xx, yy, 23, 5) * 6 + vnoise(xx, yy, 6, 9) * 2);
    }
    novaD = d; novaE = e; novaFor = world;
  }
  function nd(x, y) {
    if (inside || x < 0 || y < 0 || x >= world.W || y >= world.H) return 1e6;
    if (novaFor !== world) novaDist();
    return novaD[y * world.W + x];
  }
  function ne(x, y) {
    if (inside || x < 0 || y < 0 || x >= world.W || y >= world.H) return 1e6;
    if (novaFor !== world) novaDist();
    return novaE[y * world.W + x];
  }
  /* how deep the flat runs at this spot, 4-9 tiles */
  function flatDepth(x, y) { return 4 + vnoise(x, y, 17, 31) * 5; }
  function novaOpen() { return !!(s.dev && s.dev.nova); }
  function walled(x, y) { return !inside && !novaOpen() && ne(x, y) <= WALL_OUT && ne(me.x, me.y) > WALL_OUT; }
  /* 0 at the reef's inner edge, 1 at the breakers; -1 off the reef */
  function reefAt(x, y) {
    if (novaOpen() || !M.water(world, x, y)) return -1;
    var e = ne(x, y), fd = flatDepth(x, y);
    /* near another coast the flat widens into the shore, like a sandbar */
    var shore = 0;
    for (var b = -2; b <= 2 && !shore; b++) for (var a = -2; a <= 2; a++) if (!M.water(world, x + a, y + b)) { shore = 1; break; }
    if (shore) fd += 3;
    if (e > WALL_OUT || e < WALL_OUT - fd) return -1;
    return 1 - (WALL_OUT - e) / fd;
  }
  function reef(x, y) { return reefAt(x, y) >= 0; }
  var noLandAt = 0;
  function noLanding() {
    if (Date.now() - noLandAt < 15000) return;
    noLandAt = Date.now();
    say(['nowhere to tie her up here. she\'d be smashed on the edge.\nfind a beach or a pier.']);
  }
  var turnedAt = 0;
  function lowTide() {
    if (Date.now() - turnedAt < 15000) return;
    turnedAt = Date.now();
    say(['the keel scrapes. the tide\'s right out,\na reef showing as far as you can see either way.', 'no getting a boat through that. not till the water comes back.']);
  }
  function washedOut() {
    if (Date.now() - turnedAt < 15000) return;
    turnedAt = Date.now();
    say(['the coast\'s washed out past here.\nmud and loose rock all the way down to the water.', 'no way on. not on foot.']);
  }
  /* the rocks, drawn over the water: a few per tile, wet tops, foam that
     comes and goes round them */
  /* the reef drawn in 4px cells, its distance blended between tiles, so the
     flat's edges and its sandbars curve instead of stepping tile by tile */
  var RC = 4, RN = TS / RC;
  function neSmooth(fx, fy) {
    var x = Math.floor(fx), y = Math.floor(fy), ax = fx - x, ay = fy - y;
    var a = ne(x, y), b = ne(x + 1, y), c = ne(x, y + 1), d = ne(x + 1, y + 1);
    return a + (b - a) * ax + (c - a) * ay + (a - b - c + d) * ax * ay;
  }
  function drawShoals(cx, cy, now) {
    if (novaOpen()) return;
    var x0 = Math.max(0, Math.floor(cx / TS)), y0 = Math.max(0, Math.floor(cy / TS));
    if (ne(x0 + (VW >> 1), y0 + (VH >> 1)) > WALL_OUT + 40) return;
    var dk = darkness(novaNow()), night = dk > 0.5;
    var rock = night ? '#2a2c3a' : '#5a5650', top = night ? '#3c3f52' : '#86807a', weed = night ? '#1f3a34' : '#3e6a4a';
    var flat = night ? 'rgba(120,110,90,' : 'rgba(205,184,132,', foam = night ? 'rgba(170,180,230,' : 'rgba(240,244,255,';
    for (var y = y0; y <= y0 + VH && y < world.H; y++) for (var x = x0; x <= x0 + VW && x < world.W; x++) {
      if (!M.water(world, x, y)) continue;
      var e0 = ne(x, y);
      if (e0 > WALL_OUT + 2 || e0 < WALL_OUT - 14) continue;
      var fd = flatDepth(x, y), shore = 0;
      for (var sb = -2; sb <= 2 && !shore; sb++) for (var sa = -2; sa <= 2; sa++) if (!M.water(world, x + sa, y + sb)) { shore = 1; break; }
      if (shore) fd += 3;
      var px = x * TS - cx, py = y * TS - cy;
      for (var j = 0; j < RN; j++) for (var i = 0; i < RN; i++) {
        var e = neSmooth(x + (i + 0.5) / RN - 0.5, y + (j + 0.5) / RN - 0.5);
        if (e > WALL_OUT || e < WALL_OUT - fd) continue;
        var t = 1 - (WALL_OUT - e) / fd;
        /* shallow water over sand, fading in from the lagoon side */
        ctx.fillStyle = flat + ((0.1 + 0.12 * t) * Math.min(1, t * 4 + 0.25)).toFixed(3) + ')';
        ctx.fillRect(px + i * RC, py + j * RC, RC, RC);
        /* bars of bare sand where the flat's highest */
        var bar = vnoise(x * RN + i, y * RN + j, 22, 71);
        if (bar > 0.6) { ctx.fillStyle = flat + Math.min(0.8, (bar - 0.6) * 5).toFixed(2) + ')'; ctx.fillRect(px + i * RC, py + j * RC, RC, RC); }
        /* the breakers: waves only break on the seaward edge */
        if (e > WALL_OUT - 0.9) {
          var ph = now / 900 + (x + i / RN) * 0.6 + (y + j / RN) * 0.4;
          var f = 0.15 + 0.4 * Math.max(0, Math.sin(ph));
          ctx.fillStyle = foam + f.toFixed(2) + ')';
          ctx.fillRect(px + i * RC, py + j * RC + ((Math.floor(now / 400) + i + j) & 1 ? 1 : 2), RC, 1);
        }
      }
      /* rocks: thicker toward the breakers; weed on some */
      var tt = reefAt(x, y);
      if (tt < 0) continue;
      for (var r = 0; r < 4; r++) {
        var h = hash(x * 3 + r, y * 7 + 11);
        if (h > 0.15 + 0.5 * tt) continue;
        var rx = Math.floor(hash(x + r * 17, y) * 11) + 1, ry = Math.floor(hash(x, y + r * 23) * 10) + 3, w = 2 + Math.floor(h * 6), hh = 2 + Math.floor(h * 4);
        ctx.fillStyle = rock; ctx.fillRect(px + rx, py + ry, w, hh);
        ctx.fillStyle = top; ctx.fillRect(px + rx, py + ry, w, 1);
        if (h < 0.08) { ctx.fillStyle = weed; ctx.fillRect(px + rx, py + ry + hh - 1, w, 1); }
      }
    }
  }
  var edgeAt = 0;
  function edgeOfTheWorld() {
    if (Date.now() - edgeAt < 20000) return;
    edgeAt = Date.now();
    say(['the jörmun ocean goes on and on.\nthey say it wraps all the way round. not today.']);
  }
  /* ── the boat in the world (BOATS.md step 1): it's tied up where you
     left the water, drawn there, and you board it by facing it and pressing
     A. a new one (x < 0) waits at its builder's dock ── */
  function boatAt(x, y) { return !!(s.boat && !me.sail && s.boat.x === x && s.boat.y === y); }
  function dockOf(home) {
    var end = home === 'slip' ? world.slip : home === 'cove' ? world.cove : world.pier;
    if (!end) return null;
    /* the water off the pier's end: straight on first, then round it */
    var tries = [[1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [2, 0], [-1, 1]];
    for (var i = 0; i < tries.length; i++) { var x = end.x + tries[i][0], y = end.y + tries[i][1]; if (M.water(world, x, y)) return { x: x, y: y }; }
    return null;
  }
  /* ── carrying the skiff (BOATS.md step 3): only the scrapper's skiff. you
     walk slowly with it over your head, no running, no dashing, no doors,
     and swinging at anything puts it down first. it goes back in the water
     off sand or a pier, or down on the ground wherever you stand ── */
  function carrying() { return !!(s && s.boat && s.boat.moor === 'carried'); }
  function liftBoat() {
    s.boat.moor = 'carried'; s.boat.x = -1; s.boat.y = -1;
    if (api.save) api.save();
    say(['you get her up over your head. heavier than she looks.\nface the water from a beach or a pier to put her in.']);
  }
  function launch(tx, ty) {
    var here = world.tile[me.y * world.W + me.x];
    if (here !== T.BRIDGE && here !== T.SAND) return say(['too steep to get her in here.\nfind a beach or a pier.']);
    s.boat.x = tx; s.boat.y = ty; s.boat.d = me.dir; s.boat.moor = here === T.BRIDGE ? 'dock' : 'beach'; s.boat.at = novaNow().mins || 0;
    if (api.save) api.save();
    say(['she slaps into the water and bobs there, waiting.']);
  }
  function setDown(quiet) {
    if (!carrying()) return;
    s.boat.x = me.x; s.boat.y = me.y; s.boat.moor = 'ground'; s.boat.at = novaNow().mins || 0;
    /* she lands in front of you if there's room, else at your feet */
    var d = DIRS[me.dir], fx = me.x + d[0], fy = me.y + d[1];
    if (!inside && !occupied(fx, fy) && !M.water(world, fx, fy)) { s.boat.x = fx; s.boat.y = fy; }
    if (api.save) api.save();
    if (!quiet) say(['you set her down on the ground.']);
  }
  /* ── the hold and the beach (BOATS.md step 4): the hold opens only at the
     boat, aboard or standing right by her. a boat left on a beach, a shore or
     dry land is fair game: once a nova night starts (21:00) while you're away,
     someone goes through the hold. a dock is safe. being near her keeps her
     watched (s.boat.at is the last time you were) ── */
  var NIGHT_AT = 21 * 60, WATCH = 8, boatTick = 0;
  function atBoat() {
    if (!s.boat || inside) return false;
    if (me.sail) return true;
    if (s.boat.moor === 'carried' || s.boat.x < 0) return false;
    return Math.abs(s.boat.x - me.x) <= 1 && Math.abs(s.boat.y - me.y) <= 1;
  }
  function exposed() { return !!(s.boat && (s.boat.moor === 'beach' || s.boat.moor === 'shore' || s.boat.moor === 'ground')); }
  function nightsSince(a, b) { return Math.floor((b - NIGHT_AT) / 1440) - Math.floor((a - NIGHT_AT) / 1440); }
  function holdFull() { var h = s.hold; return !!(h && ((h.items && Object.keys(h.items).length) || (h.res && Object.keys(h.res).length))); }
  function boatWatch() {
    if (!s.boat || inside || s.boat.x < 0 || me.sail || s.boat.moor === 'carried') return;
    if (Math.abs(s.boat.x - me.x) > WATCH || Math.abs(s.boat.y - me.y) > WATCH) return;
    var now = novaNow().mins;
    if (exposed() && nightsSince(s.boat.at || 0, now) > 0 && holdFull()) {
      s.hold = { items: {}, res: {} };
      s.boat.at = now;
      if (api.save) api.save();
      sayLater('hold:stripped', ['the hold\'s lid hangs open. somebody had a good night.\neverything in it is gone.', 'a dock\'s safe. a beach isn\'t.'], '');
    }
    /* rides along with the next save */
    s.boat.at = now;
  }
  /* ── seen by others (BOATS.md step 5): the lobby carries where she's tied
     up; others in the same street draw her there while you're online ── */
  var DIR_I = { up: 0, down: 1, left: 2, right: 3 };
  function boatShare() {
    if (!s.boat || me.sail || s.boat.x < 0 || s.boat.moor === 'carried' || s.boat.moor === 'sea') return 0;
    return [s.boat.x, s.boat.y, DIR_I[s.boat.d] || 3, s.boat.moor === 'ground' ? 1 : 0, KIND_I[s.boat.kind] || 1];
  }
  function shareBoat() { if (L && L.docked) L.docked(boatShare()); if (L && L.boatLook) L.boatLook(lookShare()); }
  /* a moored boat's name floats over her while you're close (Oms 2026-12-04) */
  var NAME_NEAR = 3;
  function boatNames(list, cx, cy) {
    if (!list.length || inside) return;
    ctx.font = 'bold 7px monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    list.forEach(function (p) {
      var tx = Math.round(p.x / TS), ty = Math.round(p.y / TS);
      if (Math.max(Math.abs(tx - me.x), Math.abs(ty - me.y)) > NAME_NEAR) return;
      var x = Math.round(p.x - cx) + 8, y = Math.round(p.y - cy) - (p.kind === 'ship' ? 18 : p.kind === 'yard' ? 13 : 2);
      ctx.fillStyle = OUT; ctx.fillText(p.name, x + 1, y + 1);
      ctx.fillStyle = p.mine ? '#ffe97c' : '#f4f6ff'; ctx.fillText(p.name, x, y);
    });
    ctx.textAlign = 'left';
  }
  function handsFull() { if (!carrying()) return false; say(['she won\'t fit through the door.\nset her down first. (INV)']); return true; }
  function placeBoat() {
    if (s.boat && typeof s.boat !== 'object') s.boat = window.MF.boatNorm(s.boat);
    if (!s.boat || inside || s.boat.x >= 0 || s.boat.moor === 'carried') return;
    var d = dockOf(s.boat.home || (s.boat.kind === 'slip' ? 'slip' : 'pier'));
    if (d) { s.boat.x = d.x; s.boat.y = d.y; s.boat.d = s.boat.kind === 'slip' ? 'right' : 'down'; s.boat.moor = 'dock'; }
  }
  function tieUp(lx, ly, dir) {
    if (!s.boat) return;
    var t = world.tile[ly * world.W + lx];
    s.boat.x = me.x; s.boat.y = me.y;
    /* a long boat lies alongside the pier or the beach; the skiff noses in */
    s.boat.d = s.boat.kind === 'slip' ? dir : dir === 'left' || dir === 'right' ? 'down' : 'right';
    s.boat.moor = t === T.BRIDGE ? 'dock' : t === T.SAND ? 'beach' : 'shore';
    s.boat.at = novaNow().mins || 0;
    if (api.save) api.save();
  }
  /* knocked out or hauled off at sea: someone tows her back to her dock */
  function towHome() { if (s.boat && me.sail) { s.boat.x = -1; s.boat.y = -1; placeBoat(); } }

  /* ── passengers (BOATS.md step 7): a sloop seats 3 and a ship 6. you
     always take one; your companions take theirs; the rest go to other
     players. they face your boat, A, and ask; you say yes or no. a
     passenger rides inside the hull wherever you sail (lobby.js says where
     you are and they follow), and steps off with A once she's alongside a
     pier or a beach. if the boat goes (you log off, leave the street) they
     wade ashore. none of it is saved: a reload puts them back where they
     climbed in ── */
  var RIDE_MS = 45000, LOST_MS = 8000, riders = {}, asking = {}, rideTold = 0;
  function petsAboard() {
    var p = s && s.pets, n = 0;
    if (p) ['land', 'air', 'sea'].forEach(function (f) { if (p[f]) n++; });
    return n;
  }
  function seatsTaken() { var n = 0; for (var id in riders) n += riders[id].n; return n; }
  function seatsFree() {
    if (!s.boat || typeof s.boat !== 'object') return 0;
    var all = window.MF.BOAT_SEATS[s.boat.kind] || 1;
    return Math.max(0, all - 1 - Math.min(all - 1, petsAboard()) - seatsTaken() - window.MFShops.crewOf(s).length);
  }
  /* where my boat is right now: under me at sea, else where she's tied up */
  function myBoatAt() {
    if (!s.boat || inside) return null;
    if (me.sail) return { x: me.x, y: me.y };
    if (s.boat.x < 0 || s.boat.moor === 'carried' || s.boat.moor === 'ground') return null;
    return { x: s.boat.x, y: s.boat.y };
  }
  /* someone else's boat on this tile: they're in her, or she's tied up */
  function theirBoatAt(x, y) {
    if (!L || inside) return null;
    var ws = L.list();
    for (var i = 0; i < ws.length; i++) {
      var o = ws[i];
      if (o.boat && o.tx === x && o.ty === y) return { o: o, k: o.bk || 'slip' };
      if (!o.boat && o.moor && !o.moor.g && o.moor.x === x && o.moor.y === y) return { o: o, k: o.moor.k || 'slip' };
    }
    return null;
  }
  function askAboard(o, k) {
    var nm = KIND_NAME[k] || 'boat', who = whoOf(o);
    if (k === 'slip') return say([who + '\'s skiff. one seat, and it\'s theirs.']);
    if (carrying()) return say(['not with a skiff over your head.\nset her down first. (INV)']);
    var now = Date.now();
    for (var id in asking) if (now - asking[id].at > RIDE_MS) delete asking[id];
    if (Object.keys(asking).length) return say(['you\'ve already asked. give them a minute.']);
    ask([who + '\'s ' + nm + '. ask to come aboard?'], function () {
      var id = Math.random().toString(36).slice(2, 12);
      if (!L.tell(o.id, 'ride', { id: id, p: petsAboard() })) return say(['the streets are offline.']);
      asking[id] = { to: o.id, k: k, at: Date.now() };
      say(['you call up to ' + who + '...']);
    });
  }
  /* climb in: from now on you go where her owner goes */
  function boardRide(o, k) {
    me.ride = { id: o.id, name: whoOf(o), k: k, lost: 0 };
    me.moving = false; me.t = 0; walking = false; rideTold = 0;
    var b = rideSpot(o);
    if (b) { me.fx = me.x; me.fy = me.y; me.x = b.x; me.y = b.y; me.dir = b.d || me.dir; me.moving = true; }
    if (L) L.moved(me.x, me.y, me.dir, 0, 1);
    say(['you climb aboard ' + whoOf(o) + '\'s ' + (KIND_NAME[k] || 'boat') + ' and find a seat.', 'they steer. press A once she\'s alongside a pier or a beach to step off.']);
  }
  /* where the boat i'm riding is: under her owner, or where they tied her */
  function rideSpot(o) {
    if (!o) return null;
    if (o.boat) return { x: o.tx, y: o.ty, d: o.td || o.dir };
    if (o.moor) return { x: o.moor.x, y: o.moor.y, d: o.moor.d };
    return null;
  }
  function rideTo(x, y, d) {
    if (x === me.x && y === me.y) { if (d) me.dir = d; return; }
    var far = Math.abs(x - me.x) + Math.abs(y - me.y) > 3;
    me.fx = far ? x : me.x; me.fy = far ? y : me.y; me.x = x; me.y = y; me.moving = !far; me.t = 0; me.step ^= 1;
    if (d) me.dir = d;
    reveal(x, y);
    if (world.dist && world.dist[y * world.W + x] !== undefined) enterDistrict(world.dist[y * world.W + x]);
    if (L) L.moved(x, y, me.dir, 0, 1);
  }
  function tickRide(dt, now) {
    var r = me.ride, o = L && L.who(r.id), b = rideSpot(o);
    if (me.moving) { me.t += dt * SPEED * 1.8; if (me.t >= 1) { me.moving = false; me.t = 0; } }
    if (b) { r.lost = 0; rideTo(b.x, b.y, b.d); }
    else {
      if (!r.lost) r.lost = now;
      /* they sailed into the next district's waters a beat before we did:
         follow the way they were heading, and they turn up again there */
      if (o === null && !r.peek && now - r.lost > 1500 && r.last) {
        r.peek = 1;
        var dd = DIRS[r.last.d] || [0, 0], nx = me.x + dd[0], ny = me.y + dd[1];
        if (nx >= 0 && ny >= 0 && nx < world.W && ny < world.H) rideTo(nx, ny, r.last.d);
      }
      if (now - r.lost > LOST_MS) return strand();
    }
    if (o && o.boat) r.last = { d: o.td || o.dir }; if (b) r.peek = 0;
    var dir = held.up || held.down || held.left || held.right;
    if (dir && now - rideTold > 12000) { rideTold = now; sayLater('ride:steer', ['you\'re a passenger. ' + r.name + ' steers.\npress A alongside a pier or a beach to step off.']); }
  }
  /* a pier or a beach right alongside: the way you face first */
  function landBeside() {
    var ks = [me.dir].concat(['up', 'down', 'left', 'right'].filter(function (k) { return k !== me.dir; }));
    for (var i = 0; i < ks.length; i++) {
      var d = DIRS[ks[i]], x = me.x + d[0], y = me.y + d[1];
      if (x < 0 || y < 0 || x >= world.W || y >= world.H) continue;
      var t = world.tile[y * world.W + x];
      if ((t === T.BRIDGE || t === T.SAND) && !occupied(x, y) && !walled(x, y)) return { x: x, y: y, d: ks[i] };
    }
    return null;
  }
  function leaveRide(x, y, d) {
    var r = me.ride;
    me.ride = null; me.moving = false; me.t = 0;
    me.fx = me.x = x; me.fy = me.y = y; if (d) me.dir = d;
    if (r && L) L.tell(r.id, 'off', { id: 'off' + Date.now().toString(36) });
    reveal(x, y);
    if (world.dist) enterDistrict(world.dist[y * world.W + x]);
    if (L) L.moved(x, y, me.dir, 0, 0);
    s.world = here();
    if (api.save) api.save();
    return r;
  }
  function stepOff() {
    var l = landBeside();
    if (!l) return say(['no pier or beach alongside.\nwait till she puts in somewhere.']);
    var r = leaveRide(l.x, l.y, l.d);
    say(['you step off onto ' + (world.tile[l.y * world.W + l.x] === T.BRIDGE ? 'the boards' : 'the sand') + '.' + (r ? ' ' + r.name + ' gives you a nod.' : '')]);
  }
  /* the boat's gone from under you: wade or swim for the nearest ground */
  function strand() {
    var r = me.ride, best = null;
    for (var rad = 1; rad <= 14 && !best; rad++) for (var dy = -rad; dy <= rad && !best; dy++) for (var dx = -rad; dx <= rad; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
      var x = me.x + dx, y = me.y + dy;
      if (x < 0 || y < 0 || x >= world.W || y >= world.H || M.water(world, x, y) || M.solid(world, x, y) || occupied(x, y) || walled(x, y)) continue;
      best = { x: x, y: y }; break;
    }
    if (!best) best = { x: world.spawn.x, y: world.spawn.y };
    leaveRide(best.x, best.y);
    say([(r ? r.name + '\'s boat' : 'the boat') + ' is gone. no wave, no sign of her.', 'you swim for it and drag yourself up onto dry ground.']);
  }
  /* the owner's side of it, and the passenger's answer (lobby.js routes
     ride / seat / off here) */
  function onRide(ev, q, from) {
    var who = whoOf(from), now = Date.now();
    if (ev === 'ride') {
      if (later.filter(function (x) { return /^ride:/.test(x.key); }).length >= 3) return;
      var need = 1 + Math.max(0, Math.min(3, q.p | 0)), b = myBoatAt();
      var near = function () { var bb = myBoatAt(); return bb && Math.abs(from.tx - bb.x) + Math.abs(from.ty - bb.y) <= 2; };
      if (!b || !near()) return L.tell(from.id, 'seat', { id: q.id, ok: 0, why: 'far' });
      if (seatsFree() < need) return L.tell(from.id, 'seat', { id: q.id, ok: 0, why: 'full' });
      sayLater('ride:' + q.id, [who + ' wants to come aboard ' + (s.boat.name ? '"' + s.boat.name + '"' : 'your ' + KIND_NAME[s.boat.kind]) + '.\n' + seatsFree() + ' seat' + (seatsFree() === 1 ? '' : 's') + ' free. let them?'], from.name || '', function () {
        if (Date.now() - now > RIDE_MS || !near()) { L.tell(from.id, 'seat', { id: q.id, ok: 0, why: 'late' }); return say(['too slow. ' + who + ' has wandered off.']); }
        if (seatsFree() < need) { L.tell(from.id, 'seat', { id: q.id, ok: 0, why: 'full' }); return say(['no room left. every seat\'s taken.']); }
        riders[from.id] = { n: need, name: who, at: Date.now() };
        L.tell(from.id, 'seat', { id: q.id, ok: 1, k: KIND_I[s.boat.kind] || 1 });
        say([who + ' climbs aboard.']);
      }, function () { L.tell(from.id, 'seat', { id: q.id, ok: 0 }); }, 'A: let them    B: no');
    } else if (ev === 'seat') {
      var a = asking[q.id];
      if (!a || a.to !== from.id) return;
      delete asking[q.id];
      if (!q.ok) return heard(q.why === 'full' ? 'no room aboard. every seat on ' + who + '\'s boat is taken.' : q.why === 'far' ? who + ' can\'t hear you from there.' : who + ' shakes their head. not this time.');
      if (me.sail || me.ride || inside || carrying() || now - a.at > RIDE_MS * 2) return;
      boardRide(from, KIND_OF[q.k] || a.k);
    } else if (ev === 'off') {
      if (!riders[from.id]) return;
      delete riders[from.id];
      heard(who + ' steps off.');
    }
  }
  /* passengers who logged off or left the street give their seat back */
  function pruneRiders() {
    for (var id in riders) {
      var o = L && L.who(id);
      if (o && o.ride) { riders[id].at = Date.now(); continue; }
      if (Date.now() - riders[id].at > 20000) delete riders[id];
    }
  }

  /* ── sea fights (BOATS.md step 10; sea.js has the rules). a threat finds
     you by the water you sail: smugglers off the coasts, pirates in open
     sea, a serpent in the jörmun. it's run by the game it found (mine:
     seaFoes) and shown to the street (theirs: theirFoes, from lobby.js); A
     at sea fires the side it's on, if you've guns. shots never hurt a
     player's boat. lose your hull and she's gone, hold and all ── */
  var seaFoes = {}, theirFoes = {}, seaQuiet = 0, seaSent = 0, reloadAt = 0, carpAcc = 0, carpTold = 0, hullSeen = 0, seaHurt = 0;
  var SEA_FAR = 16, SEA_NEAR = 9, SEA_SEND = 400, SEA_LOST = 3000;
  function sea() { return window.MFSea; }
  /* tiles to the nearest dry ground (to 8), and a pier within 2 (a harbour mouth) */
  function shoreNear(x, y) {
    var land = 9, pier = false;
    for (var oy = -8; oy <= 8; oy++) for (var ox = -8; ox <= 8; ox++) {
      var nx = x + ox, ny = y + oy, dd = Math.max(Math.abs(ox), Math.abs(oy));
      if (nx < 0 || ny < 0 || nx >= world.W || ny >= world.H || dd >= land) continue;
      var t = world.tile[ny * world.W + nx];
      if (t === T.BRIDGE) { if (dd <= 2) pier = true; land = dd; }
      else if (!M.water(world, nx, ny)) land = dd;
    }
    return { land: land, pier: pier };
  }
  function seaZone(x, y) {
    if (inside || !M.water(world, x, y)) return 'safe';
    var sn = shoreNear(x, y);
    return sea().zoneOf({ reef: (!novaOpen() && ne(x, y) <= WALL_OUT) || sn.pier, deep: M.fishZone(world, x, y) === 'jormun', land: sn.land });
  }
  function foeCount() { return Object.keys(seaFoes).length; }
  function foeAt(x, y) {
    for (var id in seaFoes) if (seaFoes[id].x === x && seaFoes[id].y === y) return seaFoes[id];
    for (var j in theirFoes) if (theirFoes[j].x === x && theirFoes[j].y === y) return theirFoes[j];
    return null;
  }
  /* each tile sailed: maybe something finds you */
  function seaStep() {
    var SE = sea();
    if (!SE || !me.sail || me.ride || inside || foeCount() || performance.now() < seaQuiet || (s.dev && s.dev.peace)) return;
    var k = SE.roll(seaZone(me.x, me.y), darkness(novaNow()), Math.random);
    if (k) seaSpawn(k);
  }
  function seaSpawn(k) {
    var SE = sea(), f = SE.spawn(k, s.boat, Math.random);
    if (!f) return null;
    for (var tries = 0; tries < 80; tries++) {
      var a = Math.random() * Math.PI * 2, r = f.far + Math.floor(Math.random() * 3) - 1;
      var x = me.x + Math.round(Math.cos(a) * r), y = me.y + Math.round(Math.sin(a) * r);
      if (!M.water(world, x, y) || (!novaOpen() && ne(x, y) <= WALL_OUT) || foeAt(x, y)) continue;
      f.id = 'sf' + Math.random().toString(36).slice(2, 10); f.x = f.fx = x; f.y = f.fy = y; f.t = 0; f.moving = false;
      f.d = Math.abs(me.x - x) >= Math.abs(me.y - y) ? (me.x > x ? 'right' : 'left') : (me.y > y ? 'down' : 'up');
      f.by = {}; f.mine = true; f.flash = 0;
      seaFoes[f.id] = f;
      float(x * TS + 6, y * TS - 4, '!', '#ff4f5e');
      var line = SE.THREATS[k].hail.slice();
      line.push(SE.armed(s.boat) ? 'line up a side and press A to fire it.' : 'no guns aboard. run for it.');
      sayLater('sea:' + f.id, line, '');
      seaSend(f, true);
      return f;
    }
    return null;
  }
  function seaSend(f, now) {
    if (!L || !L.sea) return;
    L.sea({ op: 'f', f: sea().pack(f) });
  }
  /* the boats it can go for: mine, if i'm at sea, and anyone else sailing */
  function seaTargets() {
    var out = [];
    if (me.sail && !me.ride) out.push({ x: me.x, y: me.y, d: me.dir, me: 1 });
    if (L) L.list().forEach(function (o) { if (o.boat) out.push({ x: o.tx, y: o.ty, d: o.td || o.dir, id: o.id }); });
    return out;
  }
  function nearest(f, list) {
    var best = null, bd = 1e9;
    list.forEach(function (t) { var d = Math.abs(t.x - f.x) + Math.abs(t.y - f.y); if (d < bd) { bd = d; best = t; } });
    return best && bd <= SEA_FAR ? best : null;
  }
  function px0(x) { return x * TS + 8; }
  function tickSea(dt, now) {
    var SE = sea();
    if (!SE) return;
    /* the street's: a step at a time toward where their runner says */
    for (var j in theirFoes) {
      var o = theirFoes[j];
      if (now - o.seen > SEA_LOST) { delete theirFoes[j]; continue; }
      seaWalk(o, dt);
    }
    var targets = seaTargets();
    for (var id in seaFoes) {
      var f = seaFoes[id], T = SE.THREATS[f.k], tg = nearest(f, targets);
      /* nobody left to chase (ashore, gone, out of reach): it slips away */
      if (!tg || inside) { seaGone(f, false); continue; }
      f.cd -= dt;
      if (f.moving) { seaWalk(f, dt); continue; }
      var th = SE.think(f, tg.x, tg.y, tg.d);
      if ((th.fire || th.ram) && f.cd <= 0) {
        f.cd = T.reload;
        var dmg = SE.foeDmg(f.k, th.ram ? 'ram' : 'gun', Math.random);
        seaFx(f.x, f.y, tg.x, tg.y, now, th.ram);
        if (tg.me) hullHit(dmg, T.name, now);
        else if (L && L.sea) L.sea({ op: 'h', to: tg.id, id: f.id, k: f.k, dmg: dmg });
      } else if (th.step) {
        var d = DIRS[th.step], nx = f.x + d[0], ny = f.y + d[1];
        f.d = th.step;
        if (M.water(world, nx, ny) && !(nx === me.x && ny === me.y) && !foeAt(nx, ny) && (novaOpen() || ne(nx, ny) > WALL_OUT)) { f.fx = f.x; f.fy = f.y; f.x = nx; f.y = ny; f.moving = true; f.t = 0; }
      } else if (th.turn) f.d = th.turn;
      if (now - seaSent > SEA_SEND) { seaSent = now; seaSend(f); }
    }
    seaMend(dt, now);
  }
  function seaWalk(f, dt) {
    if (!f.moving) return;
    f.t += dt * (f.speed || 6);
    if (f.t >= 1) { f.moving = false; f.t = 0; }
  }
  /* a broadside or a ram: a flash at their end, sparks and a splash at the other */
  function seaFx(x0, y0, x1, y1, now, ram) {
    if (!ram) shots.push({ x0: px0(x0), y0: px0(y0) - 2, x1: px0(x1), y1: px0(y1) - 2, t0: now });
    burst(px0(x1), px0(y1) - 2, ram ? 10 : 6, ram ? ['#c8ccd8', '#7cc8ff'] : ['#ffe97c', '#ff8a3a', '#c8ccd8'], 40);
  }
  /* my hull takes it */
  function hullHit(dmg, by, now) {
    var SE = sea();
    if (!me.sail || !s.boat || dmg <= 0) return;
    var r = SE.hurt(s, dmg, Math.random);
    seaHurt = now + 140; hullSeen = now; jolt(160, 3);
    float(me.x * TS + 2, me.y * TS - 8, '-' + dmg, '#ff4f5e');
    if (r.died) sayLater('sea:died:' + r.died.name, ['the hit throws ' + r.died.name + ' over the side. you look for a long time.\nthe ' + window.MFShops.CREW[r.died.role].name + ' doesn\'t come back up.'], '');
    if (r.sunk) return sinkMe(by);
    if (api.save) api.save();
  }
  /* she's gone. you swim for the nearest dry ground */
  /* she goes down; you black out in the water and come round at the doc's
     (or the hospital's), who tells you how you got there and what it cost */
  function sinkMe(by) {
    var SE = sea(), held0 = 0;
    if (s.hold) ['items', 'res'].forEach(function (k) { var h = s.hold[k] || {}; Object.keys(h).forEach(function (i) { held0 += h[i] > 0 ? h[i] : 0; }); });
    var b = SE.sink(s);
    for (var id in seaFoes) seaGone(seaFoes[id], false);
    me.sail = false; riders = {};
    var g = nearGround(me.x, me.y);
    me.fx = me.x = g.x; me.fy = me.y = g.y; me.moving = false; me.t = 0;
    reveal(g.x, g.y);
    if (world.dist) enterDistrict(world.dist[g.y * world.W + g.x]);
    if (L) { L.moved(me.x, me.y, me.dir, 0); L.docked(0); L.boatLook(0); }
    s.world = here();
    sunkTo = { name: b && b.name ? '"' + b.name + '"' : 'your ' + (KIND_NAME[b && b.kind] || 'boat'), by: by || 'they', held: held0, crew: b && b.crew ? b.crew.length : 0 };
    if (api.save) api.save();
    faint(performance.now(), true);
  }
  var sunkTo = null;
  /* what you wake up to after a sinking (wakeUp puts it first) */
  function sunkLines() {
    var k = sunkTo; sunkTo = null;
    if (!k) return [];
    return [k.name + ' went down under you. ' + k.by + ' didn\'t stay to watch.',
            (k.held ? 'the hold went with her: ' + k.held + ' thing' + (k.held === 1 ? '' : 's') + ', gone.' : 'the hold was empty, at least.') + (k.crew ? ' the crew swam off their own way.' : ''),
            'a fishing crew pulled you out half drowned and dropped you here.\nno boat now. the slip or the cove can build another.'];
  }
  /* the nearest ground you could stand on */
  function nearGround(x0, y0) {
    for (var rad = 1; rad <= 20; rad++) for (var dy = -rad; dy <= rad; dy++) for (var dx = -rad; dx <= rad; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
      var x = x0 + dx, y = y0 + dy;
      if (x < 0 || y < 0 || x >= world.W || y >= world.H || M.water(world, x, y) || M.solid(world, x, y) || occupied(x, y) || walled(x, y)) continue;
      return { x: x, y: y };
    }
    return { x: world.spawn.x, y: world.spawn.y };
  }
  /* mine sank or slipped away: tell the street, and who hit it */
  function seaGone(f, sunk) {
    delete seaFoes[f.id];
    seaQuiet = performance.now() + sea().QUIET_SECS * 1000;
    var by = Object.keys(f.by || {}).filter(function (k) { return k !== 'me'; });
    if (L && L.sea) L.sea({ op: 'x', id: f.id, k: f.k, sunk: sunk ? 1 : 0, by: by.slice(0, 12) });
    if (sunk) { seaSink(f); if (f.by.me) seaLoot(f.k); }
  }
  /* a burst of wreckage where it went down */
  function seaSink(f) { burst(px0(f.x), px0(f.y), 16, ['#8a5a32', '#c8ccd8', '#ffe97c'], 50); burst(px0(f.x), px0(f.y), 10, ['#7cc8ff', '#f4f6ff'], 25); jolt(200, 2); }
  /* the damage lands on one of mine; who: 'me' or a street id */
  function foeHit(f, dmg, who) {
    f.hp = Math.max(0, f.hp - dmg); f.by[who] = 1; f.flash = performance.now() + 90;
    float(f.x * TS + 2, f.y * TS - 8, '-' + dmg, '#ffe97c');
    if (f.hp <= 0) seaGone(f, true); else seaSend(f);
  }
  /* A at sea with a threat near: fire the side it's on (true: A was used) */
  function seaFire(now) {
    var SE = sea();
    if (!SE || !me.sail || me.ride || talkBox) return false;
    var all = [], id;
    for (id in seaFoes) all.push(seaFoes[id]);
    for (id in theirFoes) all.push(theirFoes[id]);
    var tg = null, bd = 1e9;
    all.forEach(function (f) { var d = Math.abs(f.x - me.x) + Math.abs(f.y - me.y); if (d < bd) { bd = d; tg = f; } });
    if (!tg || bd > SEA_NEAR) return false;
    if (!SE.armed(s.boat)) { float(me.x * TS - 4, me.y * TS - 10, 'no guns', '#8a8f99'); return true; }
    var sd = SE.sideOf(me.dir, tg.x - me.x, tg.y - me.y);
    if (!sd.side) { float(me.x * TS - 8, me.y * TS - 10, 'turn side-on', '#8a8f99'); return true; }
    if (now < reloadAt) { float(me.x * TS - 6, me.y * TS - 10, 'reloading', '#8a8f99'); return true; }
    var n = SE.perSide(s.boat);
    if (!SE.useShot(s, n)) { float(me.x * TS - 4, me.y * TS - 10, 'no shot', '#ff4f5e'); sayLater('sea:noshot', ['no shot in the hold. the guns are just weight now.', 'the cove yard sells it, ten at a time.']); return true; }
    reloadAt = now + SE.reload(s.boat) * 1000;
    /* the side it's on, out to the guns' reach */
    var f0 = DIRS[me.dir], sx = sd.side === 'right' ? -f0[1] : f0[1], sy = sd.side === 'right' ? f0[0] : -f0[0];
    var reach = sd.hit ? Math.abs(sd.across) : SE.RANGE;
    shots.push({ x0: px0(me.x), y0: px0(me.y) - 2, x1: px0(me.x + sx * reach), y1: px0(me.y + sy * reach) - 2, t0: now });
    jolt(90, 1.5);
    if (!sd.hit) { burst(px0(me.x + sx * reach), px0(me.y + sy * reach), 6, ['#c8ccd8', '#7cc8ff'], 30); float(px0(me.x + sx * reach) - 8, px0(me.y + sy * reach) - 12, 'miss', '#8a8f99'); return true; }
    var dmg = SE.gunDmg(s.boat, Math.random);
    burst(px0(tg.x), px0(tg.y) - 2, 8, ['#ffe97c', '#ff8a3a', '#8a5a32'], 40);
    if (tg.mine) foeHit(tg, dmg, 'me');
    else {
      if (L && L.sea) L.sea({ op: 's', to: tg.owner, id: tg.id, dmg: dmg });
      tg.by = 1; tg.flash = now + 90;
      float(tg.x * TS + 2, tg.y * TS - 8, '-' + dmg, '#ffe97c');
    }
    exp('combat', { xp: 6 });
    if (api.save) api.save();
    return true;
  }
  /* what they left: joules to you, the rest into the hold while there's room */
  function seaLoot(k) {
    var SE = sea(), SH = window.MFShops, MF = window.MF, r = SE.loot(k, Math.random), got = [], lost = 0;
    if (r.joules) { MF.earn(s, r.joules); wallet('+' + MF.fmtJ(r.joules)); got.push(MF.fmtJ(r.joules)); }
    var h = SH.stashOf(s, 'hold'), cap = SH.holdCap(s);
    [['items', r.items], ['res', r.res]].forEach(function (p) {
      Object.keys(p[1]).forEach(function (key) {
        for (var i = 0; i < p[1][key]; i++) {
          if (SH.weighs(h) + SH.weightOf(key) > cap) { lost++; continue; }
          if (!h[p[0]]) h[p[0]] = {};
          h[p[0]][key] = (h[p[0]][key] || 0) + 1;
          got.push(SH.goods(key) ? SH.goods(key).name : key);
        }
      });
    });
    exp('combat', { xp: k === 'serpent' ? 60 : k === 'pirate' ? 45 : 25 });
    if (api.save) api.save();
    var T = SE.THREATS[k];
    sayLater('sea:loot:' + Date.now(), [(k === 'serpent' ? 'the serpent rolls over and sinks out of sight.' : 'the ' + T.name + ' go down, cursing all the way.'), got.length ? 'you haul aboard: ' + tally(got) + '.' + (lost ? '\nthe hold\'s full. the rest goes down with them.' : '') : 'nothing worth hauling up.'], '');
  }
  function tally(list) {
    var c = {}, order = [];
    list.forEach(function (n) { if (!c[n]) { c[n] = 0; order.push(n); } c[n]++; });
    return order.map(function (n) { return c[n] > 1 ? n + ' x' + c[n] : n; }).join(', ');
  }
  /* the carpenter: out of a fight, timber from the hold into her hull */
  function seaMend(dt, now) {
    var SE = sea();
    if (!me.sail || !s.boat || !SE.carpenters(s.boat)) { carpAcc = 0; return; }
    var near = false, id;
    for (id in seaFoes) near = true;
    for (id in theirFoes) if (Math.abs(theirFoes[id].x - me.x) + Math.abs(theirFoes[id].y - me.y) <= SEA_FAR) near = true;
    if (near || SE.hull(s.boat) >= SE.hullMax(s.boat)) { carpAcc = 0; return; }
    carpAcc += dt;
    if (carpAcc < SE.CARP_SECS) return;
    var r = SE.mend(s, carpAcc); carpAcc = 0;
    if (r.hp) { hullSeen = now; float(me.x * TS + 2, me.y * TS - 8, '+' + r.hp, '#7cffb2'); }
    if (r.why === 'no timber' && now - carpTold > 120000) { carpTold = now; sayLater('sea:timber', ['the carpenter shows you empty hands.\nno timber in the hold, no mending.']); }
  }
  /* the street's side: where their threats are, a hit on mine, a hit on me, one gone */
  function onSea(q, from) {
    var SE = sea(), now = performance.now();
    if (!SE) return;
    if (q.op === 'f') {
      var f = SE.unpack(q.f);
      if (!f || seaFoes[f.id]) return;
      var o = theirFoes[f.id];
      if (!o) { o = theirFoes[f.id] = { id: f.id, k: f.k, x: f.x, y: f.y, fx: f.x, fy: f.y, t: 0, moving: false, speed: SE.THREATS[f.k].speed }; float(f.x * TS + 6, f.y * TS - 4, '!', '#ff4f5e'); }
      if (o.x !== f.x || o.y !== f.y) {
        var far = Math.abs(o.x - f.x) + Math.abs(o.y - f.y) > 2;
        o.fx = far ? f.x : o.x; o.fy = far ? f.y : o.y; o.x = f.x; o.y = f.y; o.moving = !far; o.t = 0;
      }
      o.d = f.d; o.hp = f.hp; o.max = f.max; o.owner = from.id; o.seen = now;
    } else if (q.op === 's') {
      var mine = seaFoes[q.id], dmg = Math.floor(+q.dmg);
      if (mine && dmg > 0 && dmg <= 200) foeHit(mine, dmg, from.id);
    } else if (q.op === 'h') {
      var hd = Math.floor(+q.dmg), T = SE.THREATS[q.k];
      if (hd > 0 && hd <= 200 && T) { var t0 = theirFoes[q.id]; if (t0) seaFx(t0.x, t0.y, me.x, me.y, now, hd >= T.ram * 0.8 && !T.guns); hullHit(hd, T.name, now); }
    } else if (q.op === 'x') {
      var g = theirFoes[q.id];
      delete theirFoes[q.id];
      if (!q.sunk) return;
      if (g) seaSink(g);
      if (Array.isArray(q.by) && L && q.by.indexOf(L.me) >= 0 && SE.THREATS[q.k]) seaLoot(q.k);
    }
  }
  if (L) L.onSea = onSea;
  /* where one is drawn this frame, in world pixels */
  function foePos(f) { return { x: (f.moving ? f.fx + (f.x - f.fx) * f.t : f.x) * TS, y: (f.moving ? f.fy + (f.y - f.fy) * f.t : f.y) * TS }; }
  function seaShown(list, onScreen) {
    if (inside) return;
    var all = [], id;
    for (id in seaFoes) all.push(seaFoes[id]);
    for (id in theirFoes) all.push(theirFoes[id]);
    all.forEach(function (f) { var p = foePos(f); if (onScreen(p.x, p.y)) list.push({ x: p.x, y: p.y, seaFoe: f }); });
  }
  function drawFoe(f, x, y, now) {
    var T = sea().THREATS[f.k];
    if (!T) return;
    if (T.kind === 'serpent') drawSerpent(f, x, y, now);
    else drawBoat(T.kind, f.d, x, y + Math.floor(now / 450) % 2 - 2, { wood: T.wood, sail: T.sail, patch: f.k === 'pirate' ? 2 : 1 });
    if (now < f.flash) { ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fillRect(x, y - 4, TS, TS); }
  }
  /* a jörmun serpent: a head and humps out of the water along the way it faces, rolling */
  function drawSerpent(f, x, y, now) {
    var d = DIRS[f.d] || [1, 0], SC = '#2f6a5a', SD = '#1f4a40', SL = '#7cd8b0';
    for (var i = 4; i >= 0; i--) {
      var bx = x + 8 - d[0] * i * 6, by = y + 8 - d[1] * i * 6, up = Math.round(Math.sin(now / 220 - i * 1.1) * 2), r = i ? 3 : 4;
      if (i && up < 0) { px(ctx, 'rgba(220,240,255,.5)', bx - r, by + 2, r * 2, 1); continue; }
      px(ctx, OUT, bx - r - 1, by - r - 1 - up, r * 2 + 2, r * 2 + 2);
      px(ctx, i ? SC : SD, bx - r, by - r - up, r * 2, r * 2);
      px(ctx, SL, bx - r + 1, by - r - up, r * 2 - 2, 1);
      px(ctx, 'rgba(220,240,255,.6)', bx - r - 1, by + r - up + 1, r * 2 + 2, 1);
      if (!i) { px(ctx, '#ffe97c', bx - 2 + d[0] * 2, by - 2 - up + d[1] * 2, 2, 2); px(ctx, '#ffe97c', bx + 1 + d[0] * 2, by - 2 - up + d[1] * 2, 1, 2); }
    }
  }
  /* bars over them, her hull over me while it matters, the red of a hit */
  function drawSea(cx, cy, now, ppx, ppy) {
    if (inside) return;
    var SE = sea(), any = false, id;
    function bar(wx, wy, frac, col, back) {
      var x = Math.round(wx - cx), y = Math.round(wy - cy);
      px(ctx, OUT, x - 1, y - 12, 18, 4); px(ctx, back, x, y - 11, 16, 2);
      px(ctx, col, x, y - 11, Math.max(0, Math.round(16 * frac)), 2);
    }
    [seaFoes, theirFoes].forEach(function (set) {
      for (id in set) { var f = set[id], p = foePos(f); any = true; if (f.max) bar(p.x, p.y - 4, f.hp / f.max, '#ff4f5e', '#3a1218'); }
    });
    if (me.sail && s.boat && (any || now - hullSeen < 2500)) {
      var max = SE.hullMax(s.boat), hp = SE.hull(s.boat);
      bar(ppx, ppy - (s.boat.kind === 'ship' ? 10 : s.boat.kind === 'yard' ? 6 : 0), max ? hp / max : 0, hp / max < 0.3 ? '#ffb02e' : '#7cc8ff', '#12283a');
      if (any && SE.armed(s.boat) && now < reloadAt) {
        ctx.font = 'bold 7px monospace'; ctx.textBaseline = 'bottom'; ctx.textAlign = 'center';
        ctx.fillStyle = OUT; ctx.fillText('reloading', Math.round(ppx - cx) + 9, Math.round(ppy - cy) + 25);
        ctx.fillStyle = '#c8ccd8'; ctx.fillText('reloading', Math.round(ppx - cx) + 8, Math.round(ppy - cy) + 24);
        ctx.textAlign = 'left';
      }
    }
    if (now < seaHurt) { ctx.fillStyle = 'rgba(255,40,60,.2)'; ctx.fillRect(0, 0, VW * TS, VH * TS); }
  }

  /* ── talking ─────────────────────────────────────────────── */
  /* lines nobody asked for (a warning, a nudge, a gift) wait their turn:
     they come once you're free (no phone, game, counter, table or other
     line up), one at a time, and the same one never stacks. the phone's
     bar shows how many are waiting */
  var later = [];
  /* yes, no: it's a question (ask), asked when its turn comes; label: what A and B say */
  function sayLater(key, lines, who, yes, no, label) {
    if (later.some(function (q) { return q.key === key; })) return;
    later.push({ key: key, lines: lines, who: who, yes: yes, no: no, label: label });
    if (phone) drawPhoneBar();
  }
  function free() { return !(phone || talkBox || mini || counter || table || fainting || naming); }
  function tickLater() { if (later.length && free()) { var q = later.shift(); if (q.yes) { ask(q.lines, q.yes, q.no, q.label); talkBox.who = q.who || ''; showLine(); } else say(q.lines, q.who); } }
  function say(lines, who) {
    talkBox = { lines: lines.slice(), who: who || '' };
    $('wTalk').hidden = false;
    showLine();
  }
  /* a little menu in the talk box: ▲ ▼ pick, A choose, B never mind (or tap
     one). opts: [[label, run], ...]; a 'never mind' row is added at the end */
  var menuPrev = {};
  function menu(title, opts, who) {
    talkBox = { lines: [title], who: who || '', menu: opts.concat([['never mind', null]]), sel: 0 };
    menuPrev = { up: !!held.up, down: !!held.down, b: !!held.b };
    $('wTalk').hidden = false;
    showLine();
  }
  function pickMenu(i) {
    var row = talkBox && talkBox.menu && talkBox.menu[i];
    if (!row) return;
    talkBox = null; $('wTalk').hidden = true; $('wMenu').hidden = true;
    if (row[1]) row[1]();
  }
  function tickMenu() {
    var up = !!held.up && !menuPrev.up, dn = !!held.down && !menuPrev.down, n = talkBox.menu.length;
    menuPrev = { up: !!held.up, down: !!held.down, b: menuPrev.b && !!held.b };
    if (up || dn) { talkBox.sel = (talkBox.sel + (dn ? 1 : n - 1)) % n; showLine(); }
  }
  function showLine() {
    $('wWho').textContent = talkBox.who;
    var mb = $('wMenu');
    mb.hidden = !talkBox.menu; mb.innerHTML = '';
    mb.classList.toggle('many', !!talkBox.menu && talkBox.menu.length > 6);
    $('wTalk').classList.toggle('menu', !!talkBox.menu);
    if (talkBox.menu) talkBox.menu.forEach(function (row, i) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'crow' + (i === talkBox.sel ? ' sel' : ''); b.textContent = row[0];
      b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); pickMenu(i); });
      mb.appendChild(b);
    });
    var last = talkBox.yes && talkBox.lines.length === 1;
    $('wLine').textContent = talkBox.lines[0].replace(/\$handle\b/g, s.player.handle || 'stranger') + (last ? '\n\n' + (talkBox.label || 'A: yes    B: no') : '');
  }
  /* a yes/no question: A on the last line says yes, B says no */
  /* no: what B does instead of just closing; label: the line under the question */
  function ask(lines, yes, no, label) { say(lines); talkBox.yes = yes; talkBox.no = no; talkBox.label = label; showLine(); }
  function answer(ok) {
    var yes = talkBox.yes, no = talkBox.no;
    talkBox = null; $('wTalk').hidden = true;
    if (ok) yes(); else if (no) no();
  }
  function nextLine() {
    talkBox.lines.shift();
    if (talkBox.lines.length) return showLine();
    var after = talkBox.after;
    talkBox = null; $('wTalk').hidden = true;
    if (after) after();
  }
  /* after the cinnamon line she keeps it short */
  var HEX_COLD = ['...hey.', "arcade's open. i'm busy.", 'not tonight, ok?'];
  /* after her chapter she has a line for you, never the same one twice in
     a row (DRAFT lines for Oms to rewrite) */
  var HEX_AFTER = ["the arcade's open. high score's mine though. it's always mine.", 'back already? you missed me. say you missed me.',
                   "don't go knocking on the lighthouse, $handle. trust me on that one.",
                   "you again! like a song stuck in my head. a good one. mostly.",
                   "I'm on shift, babe. watching the door. the door's watching back. it's a whole standoff.",
                   "the rain's got opinions tonight. I told it to keep 'em to itself.",
                   "go get lost a little. nova city keeps the good stuff down the alleys you shouldn't take.",
                   'anybody gives you trouble, say my name. then run. in that order.',
                   "you're gonna wear a groove in this sidewalk, $handle. I'm flattered."];
  var HEX_KEYED = ["how's the walk-up? if the closet starts talking, don't answer. that's just manners."];
  var HEX_WORD = ["line-word still good? don't say it out loud, I'll know it's you. I always know."];
  var hexLast = -1;
  function hexLine() {
    var f = s.flags || {};
    if (f['hex-closed']) return HEX_COLD[Math.floor(Math.random() * HEX_COLD.length)];
    var pool = HEX_AFTER.concat(f['hex-key'] ? HEX_KEYED : [], f['has-line-word'] ? HEX_WORD : []);
    var i = Math.floor(Math.random() * (pool.length - 1));
    if (i >= hexLast) i++;
    hexLast = i;
    return pool[i];
  }
  /* her chapter is done once any of its marks is on the run: a run that
     lost the "met" (an old save, a restore) shouldn't sit through it again */
  function metHex() {
    var f = s.flags || {};
    if (!s.met.hex && (f['has-line-word'] || f['hex-key'] || f['hex-closed'])) s.met.hex = new Date().toISOString().slice(0, 10);
    return !!s.met.hex;
  }
  function interact() {
    var d = DIRS[me.dir], tx = me.x + d[0], ty = me.y + d[1], i;
    if (me.ride) return stepOff();
    var fallen = !inside && (bodyAt(tx, ty) || bodyAt(me.x, me.y));
    if (fallen) return searchBody(fallen);
    var ea = encAt(tx, ty);
    if (ea) {
      var CO = window.MFCompanions, sp = CO && CO.SPECIES[ea.species];
      if (ea.state === 'ready') return say(['you crouch and hold out a hand.\nthe ' + sp.name + ' sniffs it, then nudges your palm.'], '');
      if (ea.state === 'watch') return say(['the ' + sp.name + ' tenses. not yet.'], '');
      return;
    }
    for (i = 0; i < npcs.length; i++) {
      var n = npcs[i];
      if (n.x !== tx || n.y !== ty) continue;
      n.dir = { up: 'down', down: 'up', left: 'right', right: 'left' }[me.dir];
      if (n.shop && api.shop) { api.shop(n.shop); return; }
      if (n.wright === 'slip') return scrapper();
      if (n.wright === 'cove') return coveYard();
      if (n.wright) return shipwright();
      if (n.store) return openCounter(n.store);
      if (n.scene === 'hex') {
        if (!metHex() && api.talk) { api.talk(); return; }
        return say([hexLine()], 'Hex');
      }
      /* someone running a game on the street */
      if (n.game) return openTable(n.game, n.house || 'street');
      if (n.vend) return openCounter(n.vend);
      if (n.name && n.lines) { n.said = ((n.said || 0) + 1) % n.lines.length; return say([n.lines[n.said]], n.name); }
      if (n.koga) {
        var kin = M.KOGA_ORIGIN[window.MF.knownOrigin(s, window.MFAvatar)];
        if (kin && !n.knew) { n.knew = 1; return say([kin], 'Koga'); }
        n.said = ((n.said || 0) + 1) % M.KOGA.length; return say([M.KOGA[n.said]], 'Koga');
      }
      if (n.pool !== undefined && n.kind) return say([chatter(n)]);
      /* an ape or an android indoors notices you the way the crowd does */
      var r = reaction(n.look, n.x * 31 + n.y, n.said || 0);
      if (r && !n.knew) { n.knew = 1; return say([r]); }
      var said = n.said || 0;
      n.said = (said + 1) % n.lines.length;
      return say([n.lines[said]]);
    }
    /* someone else's boat: ask to come aboard */
    var tb = !me.sail && theirBoatAt(tx, ty);
    if (tb) return askAboard(tb.o, tb.k);
    /* another player: they can't hear you yet, but you can see who they are */
    if (L && (!inside || inside.place)) {
      var walkers = L.list();
      for (i = 0; i < walkers.length; i++) {
        if (walkers[i].boat || walkers[i].x !== tx || walkers[i].y !== ty) continue;
        return say([(walkers[i].name || 'a stranger') + ' is walking the city too.\nto hand them something: INV, pick it, GIVE.'], walkers[i].name || '');
      }
    }
    if (!inside && M.water(world, tx, ty) && !npcs.some(function (n) { return n.x === tx && n.y === ty; })) {
      var rod = window.MFShops.bestRod(s);
      if (me.sail && rod) return cast(tx, ty, rod);
      if (carrying()) return launch(tx, ty);
      if (boatAt(tx, ty)) {
        var opts = [['⛵ climb in', function () { me.sail = true; step(tx, ty, me.dir); }]];
        opts.push(['📦 open the hold', openHold]);
        if (s.boat.kind === 'slip') opts.push(['🛶 pick her up', liftBoat]);
        if (rod) opts.push(['🎣 cast a line', function () { cast(tx, ty, rod); }]);
        return menu('your boat\'s right there. what now?', opts);
      }
      if (!me.sail && rod) return cast(tx, ty, rod);
    }
    /* your skiff, set down on dry land: pick her back up */
    if (!inside && s.boat && s.boat.moor === 'ground' && s.boat.x === tx && s.boat.y === ty) {
      return ask(['your skiff, upside down in the dirt. pick her up?'], liftBoat);
    }
    /* a banana tree: shake it (trees.js grows them in vistadelsol) */
    if (!inside && tx >= 0 && ty >= 0 && tx < world.W && ty < world.H && world.tile[ty * world.W + tx] === T.TREE && treeKind(tx, ty) === 'banana') return shakeBanana(tx, ty);
    /* walking into a shop's front opens it too; an apartment's door sells
       itself or lets you in; furniture has something to say */
    var m = markAt(tx, ty);
    if (m && m.shop && api.shop) { api.shop(m.shop); return; }
    if (m && m.store) return openCounter(m.store);
    if (m && (m.home || (m.room && !inside)) && !(me.dir === 'up' && atDoor(m, tx, ty))) return notTheDoor(m, tx, ty);
    if (m && m.home) return homeDoor(m.home);
    /* the walk-up's lobby: the lift goes up to your flat with a key; the desk sells one */
    if (m && m.lift && inside) return s.homes[m.lift] ? goIn(m.lift) : say(['residents only.\nthe lift wants a key. the front desk sells them.']);
    if (m && m.homeDesk && inside) return homeDoor(m.homeDesk, true);
    if (m && m.room && !inside) {
      var need = M.ROOMS[m.room] && M.ROOMS[m.room].door;
      if (need && window.MF.joules(s) < need) return say(['high stakes only.\n' + window.MF.fmtJ(need) + ' in your pocket or keep walking.'], 'BOUNCER');
      if (handsFull()) return;
      return goIn(m.room);
    }
    if (m && m.game) return openTable(m.game, m.house || 'grand');
    if (m && m.vend) return openCounter(m.vend);
    if (m && m.fire) return openCounter('cook:fire:' + m.fire);
    if (m && m.kitchen && inside) return openCounter('cook:kitchen');
    if (m && m.chest && inside) return openCounter('stash:' + inside.id);
    if (m && m.fountain) {
      window.MF.consume(s, 0, 20);
      if (api.save) api.save();
      drawBody();
      return say(['you drink from the fountain anyway.\nit tastes like a permit.']);
    }
    if (m && m.shut) return say([m.shut]);
    if (m && m.cell && inside) return atBars(m);
    if (m && m.text) {
      if (m.bed && inside) {
        s.wake = inside.id;
        /* a proper rest, once a nova city day */
        var today2 = novaNow().day;
        /* any lie-down puts stamina and brainpower back; health once a day */
        var spent = window.MF.vital(s, 'sta') < window.MF.maxOf(s, 'sta') || window.MF.vital(s, 'int') < window.MF.maxOf(s, 'int');
        window.MF.rest(s); winded = false;
        if (s.items && s.items.flashlight) { spent = spent || s.torch < window.MFShops.GEAR.flashlight.secs; s.torch = window.MFShops.GEAR.flashlight.secs; }
        if (s.body.rested !== today2 && window.MF.vital(s, 'hp') < window.MF.maxOf(s, 'hp')) { s.body.rested = today2; window.MF.heal(s, 25); drawBody(); if (api.save) api.save(); return say(['you lie down for a while. the city hums.\nyou get up feeling better. (+25 health, rested)']); }
        if (spent) { drawBody(); if (api.save) api.save(); return say(['you lie down for a while. the city hums.\nyou get up rested. (stamina and brainpower back)']); }
        if (api.save) api.save();
      }
      return say([m.text]);
    }
    /* a sign is read facing it, or standing on it */
    for (i = 0; i < world.signs.length; i++) {
      var sg = world.signs[i];
      if ((sg.x === tx && sg.y === ty) || (sg.x === me.x && sg.y === me.y)) return say([sg.text]);
    }
  }

  /* the shipwright: says what a boat takes, and builds it when it's all there */
  function shipwright() {
    var SH = window.MFShops, MF = window.MF;
    if (s.boat) return say(['she\'s yours. wherever you tied her up,\nface her and press A to climb in.', 'mind the east coast. the reef\'s further out than it looks.'], 'SHIPWRIGHT');
    var short = SH.boatShort(MF, s, 'yard'), need = SH.BOAT.need;
    var list = Object.keys(need).map(function (k) { return SH.RES[k].name + ' ' + SH.haveFor(s, 'yard', k) + '/' + need[k]; }).join('\n') + '\n' + MF.fmtJ(MF.joules(s)) + ' of ' + MF.fmtJ(SH.BOAT.joules);
    if (short.length && canLeave('yard')) return leaveWith('yard', 'SHIPWRIGHT');
    var pitch = 'a boat? i can build you one. it gets you past the shore:\nvistadelsol, the islands, the whole nova sea.';
    if (short.length) return say([pitch, 'bring me ' + need.timber + ' timber, ' + need.fibre + ' palm fibre,\n' + need.scrap + ' scrap metal, and ' + MF.fmtJ(SH.BOAT.joules) + ' for my time.', 'what you\'ve got:\n' + list, 'timber\'s in naturia, by the trees. fibre in yucayeque.\nscrap round the labs, or over in redrum.'], 'SHIPWRIGHT');
    ask([pitch, 'that\'s everything. ' + need.timber + ' timber, ' + need.fibre + ' fibre, ' + need.scrap + ' scrap and ' + MF.fmtJ(SH.BOAT.joules) + '.\nbuild it?'], function () {
      var r = SH.buildBoat(MF, s);
      if (!r.ok) return say(['short of something. check your pockets.'], 'SHIPWRIGHT');
      wallet('-' + MF.fmtJ(SH.BOAT.joules));
      exp('craft', { xp: 60 });
      if (api.save) api.save();
      placeBoat();
      say(['sawing. hammering. a lot of swearing.', 'done. she\'s moored off the end of the pier.\nface her and press A to climb in.', 'she needs a name. every boat does.'], 'SHIPWRIGHT');
      talkBox.after = function () { askName('what\'s she called?', named); };
    });
  }
  /* a builder holds what you bring a load at a time */
  function canLeave(yard) {
    var SH = window.MFShops, B = SH.specOf(yard), bank = SH.banked(s, yard);
    return Object.keys(B.need).some(function (k) { return ((s.res || {})[k] || 0) > 0 && (bank[k] || 0) < B.need[k]; });
  }
  function leaveWith(yard, who) {
    var SH = window.MFShops, MF = window.MF, B = SH.specOf(yard);
    ask(['you\'ve brought some of what the boat needs.\nleave it with me? i\'ll keep it till there\'s enough.'], function () {
      var moved = SH.leaveMats(s, yard), bank = SH.banked(s, yard);
      if (api.save) api.save();
      var got = Object.keys(moved).map(function (k) { return moved[k] + ' ' + SH.RES[k].name; }).join(', ');
      var still = SH.boatShort(MF, s, yard).map(function (x) { return x.kind === 'joules' ? MF.fmtJ(x.need) + ' for the labour' : (x.need - x.have) + ' more ' + SH.RES[x.kind].name; });
      say(['left with me: ' + got + '.\nheld for you: ' + Object.keys(B.need).map(function (k) { return (bank[k] || 0) + '/' + B.need[k] + ' ' + SH.RES[k].name; }).join(', ') + '.',
           still.length ? 'still need ' + still.join(', ') + '.' : 'that\'s everything. talk to me again and i\'ll build it.'], who);
    }, null);
  }
  /* the scrapper on redrum's slip: a skiff out of scrap, or one for cash.
     the only way off the island. PLACEHOLDER lines */
  function scrapper() {
    var SH = window.MFShops, MF = window.MF, B = SH.BOATS.slip, have = SH.haveFor(s, 'slip', 'scrap');
    if (s.boat) return scrapWork();
    var pitch = 'the city? no bridge. never was.\nyou want across, you want a boat.';
    var terms = 'i\'ll knock you a skiff together: ' + B.need.scrap + ' scrap and ' + MF.fmtJ(B.joules) + ' for the labour.\nor ' + MF.fmtJ(B.buy) + ' and you take the one tied up out back.';
    var mine = 'you\'ve got ' + have + '/' + B.need.scrap + ' scrap, ' + MF.fmtJ(MF.joules(s)) + '.';
    var build = !SH.boatShort(MF, s, 'slip').length, buy = MF.joules(s) >= B.buy;
    function done(paid, built) {
      wallet('-' + MF.fmtJ(paid));
      if (built) exp('craft', { xp: 30 });
      if (api.save) api.save();
      placeBoat();
      say(['banging. welding. one swear word, very long.', 'there. she floats. mostly.\nshe\'s tied up off the end of the slip. face her and press A.', 'give her a name. bad luck otherwise.'], 'SCRAPPER');
      talkBox.after = function () { askName('what\'s she called?', named); };
    }
    if (!build && !buy && canLeave('slip')) return leaveWith('slip', 'SCRAPPER');
    if (!build && !buy) return say([pitch, terms, mine, 'scrap\'s lying about all over redrum.\nbring it a load at a time. i\'ll keep it for you.'], 'SCRAPPER');
    if (build) return ask([pitch, terms, mine + '\nbuild it?'], function () { if (SH.buildBoat(MF, s, 'slip').ok) done(B.joules, true); }, buy ? function () { if (SH.buyBoat(MF, s, 'slip').ok) done(B.buy); } : null, buy ? 'A: build it    B: just buy one' : null);
    ask([pitch, terms, mine + '\nbuy one?'], function () { if (SH.buyBoat(MF, s, 'slip').ok) done(B.buy); });
  }
  /* the scrapper, once you've a boat: a size up (while the city's shut,
     Oms 2026-12-03), or a new name on her */
  function scrapWork() {
    var SH = window.MFShops, opts = [], u = SH.upgradeFor(s);
    if (u) opts.push(['⬆ make her a ' + KIND_NAME[u.to], scrapUpgrade]);
    if (sea().repairCost(s.boat)) opts.push(['🔨 repair the hull', function () { repairMenu('SCRAPPER', 'slip'); }]);
    if ((s.boat.patch || 0) < window.MF.PATCH_MAX) opts.push(['🔩 patch her up', patchMenu]);
    if (s.boat.patch) opts.push(['✂ strip the patches', function () { window.MFShops.stripPatches(s); if (api.save) api.save(); shareBoat(); say(['off they come. she looks almost new.'], 'SCRAPPER'); }]);
    opts.push(['✎ ' + (s.boat.name ? 'rename her' : 'name her'), function () { askName(s.boat.name ? 'what\'s she called now?' : 'what\'s she called?', named); }]);
    menu((s.boat.name ? '"' + s.boat.name + '". ' : '') + 'what can i do for your ' + KIND_NAME[s.boat.kind] + '?\nthe city\'s off, mind. tide\'s out, reef all round it.', opts, 'SCRAPPER');
  }
  function scrapUpgrade() { upgradeAt('SCRAPPER', 'slip'); }
  /* a size up from whoever's yard you're at: she has to be tied up there */
  function upgradeAt(who, home) {
    var SH = window.MFShops, MF = window.MF, u = SH.upgradeFor(s), nm = KIND_NAME[u.to];
    var short = SH.boatShort(MF, s, u.key);
    if (short.length && canLeave(u.key)) return leaveWith(u.key, who);
    var terms = 'a ' + nm + '? ' + Object.keys(u.need).map(function (k) { return u.need[k] + ' ' + SH.RES[k].name; }).join(', ') + ',\nand ' + MF.fmtJ(u.joules) + ' for the labour. same name, same hold, bigger.';
    if (short.length) return say([terms, 'what i\'m holding or you\'ve got:\n' + Object.keys(u.need).map(function (k) { return SH.RES[k].name + ' ' + SH.haveFor(s, u.key, k) + '/' + u.need[k]; }).join('\n') + '\n' + MF.fmtJ(MF.joules(s)) + ' of ' + MF.fmtJ(u.joules), 'bring it a load at a time. i\'ll keep it for you.'], who);
    var b = s.boat, sl = home === 'cove' ? world.cove : world.slip, at = home === 'cove' ? 'the pier' : 'the slip', here = carrying() || (b.moor === 'dock' && sl && Math.abs(b.x - sl.x) <= 3 && Math.abs(b.y - sl.y) <= 3);
    if (!here) return say([terms, 'everything\'s here but her.\nbring her round to ' + at + ' and i\'ll get started.'], who);
    ask([terms, 'that\'s everything. do it?'], function () {
      var r = SH.upgradeBoat(MF, s);
      if (!r.ok) return say(['short of something. check your pockets.'], who);
      s.boat.home = home; s.boat.x = -1; s.boat.y = -1; s.boat.moor = 'dock';
      placeBoat();
      wallet('-' + MF.fmtJ(u.joules));
      exp('craft', { xp: u.to === 'ship' ? 150 : 80 });
      if (api.save) api.save();
      say(['three days of noise in about an hour.\nyou don\'t ask how.', 'she\'s a ' + nm + ' now: ' + MF.BOAT_SEATS[u.to] + ' seats, a bigger hold.\ntied up off ' + at + '.'], who);
    });
  }
  /* ── her looks at the yards (BOATS.md step 8b): a new hull in another
     wood and new sails at the cove yard, scrap patches at the scrapper.
     she has to be tied up at that yard's pier (a skiff can be carried in).
     paid from your pockets. PLACEHOLDER lines ── */
  function atYard(home) {
    var b = s.boat, sl = home === 'cove' ? world.cove : world.slip;
    return carrying() || !!(b && b.moor === 'dock' && sl && Math.abs(b.x - sl.x) <= 3 && Math.abs(b.y - sl.y) <= 3);
  }
  function costText(c) {
    var MF = window.MF, SH = window.MFShops, bits = Object.keys(c.need).map(function (k) { return c.need[k] + ' ' + SH.RES[k].name; });
    if (c.joules) bits.push(MF.fmtJ(c.joules));
    return bits.length ? bits.join(', ') : 'nothing';
  }
  function shortText(sh) { var MF = window.MF, SH = window.MFShops; return sh.map(function (x) { return x.kind === 'joules' ? MF.fmtJ(x.need - x.have) + ' more' : (x.need - x.have) + ' more ' + SH.RES[x.kind].name; }).join(', '); }
  function woodMenu(W) {
    var SH = window.MFShops, MF = window.MF;
    if (!atYard('cove')) return say(['bring her round to the pier first.\ni don\'t work on boats i can\'t see.'], W);
    var opts = MF.BOAT_WOODS.filter(function (w) { return w !== s.boat.wood; }).map(function (w) {
      var c = SH.woodCost(s, w);
      return [SH.WOODS[w].name + ' · ' + costText(c), function () {
        var sh = SH.shortFor(MF, s, c);
        if (sh.length) return say(['a ' + SH.WOODS[w].name + ' hull: ' + costText(c) + '.', 'you\'re short: ' + shortText(sh) + '.'], W);
        ask(['strip her back and plank her in ' + SH.WOODS[w].name + '?\n' + costText(c) + '.'], function () {
          var r = SH.refit(MF, s, w);
          if (!r.ok) return say(['short of something. check your pockets.'], W);
          if (c.joules) wallet('-' + MF.fmtJ(c.joules));
          exp('craft', { xp: 20 });
          if (api.save) api.save(); shareBoat();
          say(['a day of sawdust and shouting.', 'there. ' + SH.WOODS[w].name + ', end to end.' + (w === 'ironwood' ? '\nshe\'ll take a beating now.' : '')], W);
        });
      }];
    });
    menu('she\'s ' + (SH.WOODS[s.boat.wood] || SH.WOODS.pine).name + ' now. what wood do you want?', opts, W);
  }
  function sailMenu(W) {
    var SH = window.MFShops, MF = window.MF, c = SH.sailCost(s);
    if (s.boat.kind === 'slip') return say(['a skiff\'s got oars, not sails.\nmake her a sloop and we\'ll talk colours.'], W);
    if (!atYard('cove')) return say(['bring her round to the pier first.\ni don\'t work on boats i can\'t see.'], W);
    var sh = SH.shortFor(MF, s, c);
    if (sh.length) return say(['new sails: ' + costText(c) + '.', 'you\'re short: ' + shortText(sh) + '.'], W);
    menu('new sails, ' + costText(c) + '. what colour?', MF.BOAT_SAILS.map(function (col) {
      return [SH.SAILS[col].name, function () {
        var rest = MF.BOAT_SAILS.filter(function (k) { return k !== col; }).map(function (k) { return [SH.SAILS[k].name + ' stripe', function () { dye(col, k); }]; });
        menu(SH.SAILS[col].name + '. a stripe through it?', [['no stripe', function () { dye(col, ''); }]].concat(rest), W);
      }];
    }), W);
    function dye(col, stripe) {
      var r = SH.dyeSails(MF, s, col, stripe);
      if (!r.ok) return say([r.why === 'already' ? 'that\'s what she\'s wearing now.' : 'short of something. check your pockets.'], W);
      wallet('-' + MF.fmtJ(c.joules));
      if (api.save) api.save(); shareBoat();
      say(['the old canvas comes down, the new goes up.', 'she looks like somebody\'s now.'], W);
    }
  }
  function patchMenu() {
    var SH = window.MFShops, MF = window.MF, c = SH.patchCost(), n = s.boat.patch || 0;
    if (!atYard('slip')) return say(['bring her round to the slip.\ni patch what\'s in front of me.'], 'SCRAPPER');
    if (n >= MF.PATCH_MAX) return say(['any more scrap on her and she\'s a raft.'], 'SCRAPPER');
    var sh = SH.shortFor(MF, s, c);
    if (sh.length) return say(['a patch is ' + costText(c) + '.', 'you\'re short: ' + shortText(sh) + '.'], 'SCRAPPER');
    ask(['rivet a sheet of scrap on her? ' + costText(c) + '.\nugly. honest.'], function () {
      if (!SH.patchBoat(MF, s).ok) return say(['short of something. check your pockets.'], 'SCRAPPER');
      wallet('-' + MF.fmtJ(c.joules));
      if (api.save) api.save(); shareBoat();
      say(['bang. bang. bang. there.'], 'SCRAPPER');
    });
  }
  /* ── crew (BOATS.md step 9): hired at the cove yard, one seat each. a
     wage every nova day; short and they walk off at the next dock. the
     carpenter waits for step 10's hulls. PLACEHOLDER lines ── */
  function crewRoom() {
    if (!s.boat) return 0;
    var all = window.MF.BOAT_SEATS[s.boat.kind] || 1;
    return Math.max(0, all - 1 - petsAboard() - seatsTaken() - window.MFShops.crewOf(s).length);
  }
  function crewMenu(W) {
    var SH = window.MFShops, MF = window.MF, cr = SH.crewOf(s), opts = [];
    if (s.boat.kind === 'slip') return say(['a skiff\'s got room for you and nobody else.'], W);
    var room = crewRoom();
    if (room) Object.keys(SH.CREW).forEach(function (role) {
      var C = SH.CREW[role];
      opts.push(['hire a ' + C.name + ' · ' + MF.fmtJ(C.fee) + ', ' + MF.fmtJ(C.wage) + '/day', function () {
        if (MF.joules(s) < C.fee) return say(['a ' + C.name + ' wants ' + MF.fmtJ(C.fee) + ' up front, then ' + MF.fmtJ(C.wage) + ' a day.', 'you haven\'t got it.'], W);
        ask(['a ' + C.name + ': ' + C.what + '.\n' + MF.fmtJ(C.fee) + ' now, ' + MF.fmtJ(C.wage) + ' every day after. hire one?'], function () {
          var r = SH.hire(MF, s, role, crewRoom(), novaDay());
          if (!r.ok) return say([r.why === 'full' ? 'no seat left for them.' : 'short of something. check your pockets.'], W);
          wallet('-' + MF.fmtJ(C.fee));
          if (api.save) api.save();
          say([r.crew.name + ' shakes your hand and throws a bag aboard.', 'paid by the day. miss a day and they\'re off at the next dock.'], W);
        });
      }]);
    });
    cr.forEach(function (c, i) {
      opts.push(['let ' + c.name + ' go (' + SH.CREW[c.role].name + ')', function () {
        ask(['let ' + c.name + ' go?'], function () { SH.letGo(s, i); if (api.save) api.save(); say([c.name + ' shrugs, takes the bag and wanders off up the beach.'], W); });
      }]);
    });
    var head = cr.length ? 'aboard: ' + cr.map(function (c) { return c.name + ' (' + SH.CREW[c.role].name + ')'; }).join(', ') + '.' : 'no crew yet.';
    menu(head + (room ? '\n' + room + ' seat' + (room === 1 ? '' : 's') + ' free.' : '\nevery seat\'s taken.'), opts, W);
  }
  /* ── guns, shot and repairs (BOATS.md step 10): cannons and shot at the
     cove yard, the hull put right there or at the scrapper's slip. she has
     to be tied up at that yard. PLACEHOLDER lines ── */
  function gunMenu(W) {
    var SE = sea(), MF = window.MF, b = s.boat, have = SE.guns(b), most = SE.gunsMax(b), c = SE.GUN_COST;
    if (!most) return say(['a skiff with a cannon on it is a skiff that\'s upside down.\nmake her a sloop first.'], W);
    if (!atYard('cove')) return say(['bring her round to the pier first.\ni don\'t work on boats i can\'t see.'], W);
    var terms = 'a gun is ' + MF.fmtJ(c.joules) + ' and ' + c.need.scrap + ' scrap for the mount.\nshe takes ' + most + ' (' + most / 2 + ' a side). she\'s got ' + have + '.';
    if (have >= most) return say([terms, 'she\'s carrying all she can.'], W);
    var sh = SE.gunShort(MF, s);
    if (sh.length) return say([terms, 'you\'re short: ' + shortText(sh) + '.'], W);
    ask([terms + '\nmount one?'], function () {
      var r = SE.buyGun(MF, s);
      if (!r.ok) return say(['short of something. check your pockets.'], W);
      wallet('-' + MF.fmtJ(c.joules));
      exp('craft', { xp: 25 });
      if (api.save) api.save();
      say(['a crane, a lot of rope, a lot of swearing.', 'there. ' + r.guns + ' gun' + (r.guns === 1 ? '' : 's') + ' aboard.' + (r.guns === 1 ? '\nshot goes in the hold. you\'ll want some.' : '')], W);
    });
  }
  function shotMenu(W) {
    var SE = sea(), SH = window.MFShops, MF = window.MF, S = SE.SHOT;
    if (!atYard('cove')) return say(['bring her round to the pier first.\nshot goes straight in the hold.'], W);
    var room = SH.holdCap(s) - SH.weighs(SH.stashOf(s, 'hold'));
    var terms = S.n + ' shot for ' + MF.fmtJ(S.joules) + '. one a gun, every broadside.\nthere\'s ' + SE.shotIn(s) + ' in the hold now.';
    if (MF.joules(s) < S.joules) return say([terms, 'you haven\'t got it.'], W);
    ask([terms + '\nload ' + S.n + '?'], function () {
      var r = SE.buyShot(MF, s, room);
      if (!r.ok) return say([r.why === 'hold full' ? 'no room in the hold for it.' : 'short of something. check your pockets.'], W);
      wallet('-' + MF.fmtJ(S.joules));
      if (api.save) api.save();
      say(['a boy rolls a crate down the pier.', SE.shotIn(s) + ' shot in the hold.'], W);
    });
  }
  function repairMenu(W, home) {
    var SE = sea(), MF = window.MF, c = SE.repairCost(s.boat);
    if (!c) return say(['she\'s sound. not a plank out of place.'], W);
    if (!atYard(home)) return say(['bring her round to ' + (home === 'cove' ? 'the pier' : 'the slip') + ' first.'], W);
    var terms = 'her hull\'s at ' + SE.hull(s.boat) + ' of ' + SE.hullMax(s.boat) + '. ' + MF.fmtJ(c) + ' to put her right.';
    if (MF.joules(s) < c) return say([terms, 'you haven\'t got it.'], W);
    ask([terms + '\ndo it?'], function () {
      var r = SE.repair(MF, s);
      if (!r.ok) return say(['short of something. check your pockets.'], W);
      wallet('-' + MF.fmtJ(r.cost));
      if (api.save) api.save();
      say(['planks out, planks in, pitch on everything.', 'good as she was.'], W);
    });
  }
  function novaDay() { return Math.floor((novaNow().mins || 0) / 1440); }
  /* a new day's wages, and anyone unpaid leaving once she's at a dock */
  function crewPay() {
    var SH = window.MFShops, MF = window.MF;
    if (!s.boat || !SH.crewOf(s).length) return;
    var r = SH.payWages(MF, s, novaDay());
    if (r.paid) { wallet('-' + MF.fmtJ(r.paid)); if (api.save) api.save(); sayLater('crew:paid', ['a new day. ' + MF.fmtJ(r.paid) + ' in wages to the crew.']); }
    else if (r.owed) { if (api.save) api.save(); sayLater('crew:owed', ['a new day, and ' + MF.fmtJ(r.owed) + ' you don\'t have for the crew.', 'they\'ll walk at the next dock unless you let them go first.']); }
    if (!me.sail && s.boat.moor === 'dock' && SH.crewOf(s).some(function (c) { return c.owed; })) {
      var gone = SH.walkOff(s);
      if (api.save) api.save();
      sayLater('crew:gone', [gone.map(function (c) { return c.name; }).join(' and ') + (gone.length > 1 ? ' pack their bags' : ' packs a bag') + ' at the pier.\nno pay, no crew.']);
    }
  }
  /* the cove yard at port tropics (BOATS.md step 8): outside the reef, so
     it does what the shipwright would: a new sloop, a size up, a name.
     PLACEHOLDER lines */
  function coveYard() {
    var SH = window.MFShops, MF = window.MF, B = SH.BOATS.cove, W = 'BOATWRIGHT';
    if (s.boat) {
      var opts = [], u = SH.upgradeFor(s);
      if (u) opts.push(['⬆ make her a ' + KIND_NAME[u.to], function () { upgradeAt(W, 'cove'); }]);
      opts.push(['🪵 a new hull', function () { woodMenu(W); }]);
      if (s.boat.kind !== 'slip') opts.push(['⛵ new sails', function () { sailMenu(W); }]);
      if (s.boat.kind !== 'slip') opts.push(['🧑 crew', function () { crewMenu(W); }]);
      if (s.boat.kind !== 'slip') opts.push(['💣 cannons (' + sea().guns(s.boat) + '/' + sea().gunsMax(s.boat) + ')', function () { gunMenu(W); }]);
      if (sea().armed(s.boat)) opts.push(['⚫ shot (' + sea().shotIn(s) + ' aboard)', function () { shotMenu(W); }]);
      if (sea().repairCost(s.boat)) opts.push(['🔨 repair the hull', function () { repairMenu(W, 'cove'); }]);
      opts.push(['✎ ' + (s.boat.name ? 'rename her' : 'name her'), function () { askName(s.boat.name ? 'what\'s she called now?' : 'what\'s she called?', named); }]);
      return menu((s.boat.name ? '"' + s.boat.name + '". ' : '') + 'nice ' + KIND_NAME[s.boat.kind] + '. what are we doing to her?', opts, W);
    }
    var short = SH.boatShort(MF, s, 'cove');
    if (short.length && canLeave('cove')) return leaveWith('cove', W);
    var pitch = 'out here past the reef, a boat\'s the only road.\ni build sloops. three seats, a proper hold.';
    var terms = B.need.timber + ' timber, ' + B.need.fibre + ' palm fibre, ' + B.need.scrap + ' scrap, and ' + MF.fmtJ(B.joules) + ' for the work.';
    var list = Object.keys(B.need).map(function (k) { return SH.RES[k].name + ' ' + SH.haveFor(s, 'cove', k) + '/' + B.need[k]; }).join('\n') + '\n' + MF.fmtJ(MF.joules(s)) + ' of ' + MF.fmtJ(B.joules);
    if (short.length) return say([pitch, terms, 'what you\'ve got:\n' + list, 'bring it a load at a time. i\'ll keep it for you.'], W);
    ask([pitch, terms + '\nthat\'s everything. build her?'], function () {
      var r = SH.buildBoat(MF, s, 'cove');
      if (!r.ok) return say(['short of something. check your pockets.'], W);
      wallet('-' + MF.fmtJ(B.joules));
      exp('craft', { xp: 60 });
      if (api.save) api.save();
      placeBoat();
      say(['sawing, hammering, the radio on loud.', 'there. she\'s tied up off the end of the pier.\nface her and press A to climb in.', 'she needs a name.'], W);
      talkBox.after = function () { askName('what\'s she called?', named); };
    });
  }
  /* the crowd: their district's pool, in their own order, and now and then
     something about you, if there's something to say (world.js TALK) */
  /* what someone of this kind says about where you come from, if they can
     tell and have something to say (world.js ORIGIN_TALK) */
  function reaction(kind, seed, said) {
    var seen = window.MF.knownOrigin(s, window.MFAvatar), by = M.ORIGIN_TALK[kind];
    var lines = by && ((seen === 'product' && s.player.side && by['product-' + s.player.side]) || by[seen]);
    return lines ? lines[(seed + said) % lines.length] : '';
  }
  function chatter(n) {
    var ctx = [], hour = new Date().getHours();
    if (s.boat) ctx.push('boat');
    if (s.flags['hex-closed']) ctx.push('cold'); else if (s.met.hex) ctx.push('hex');
    if (window.MF.joules(s) >= 2000) ctx.push('rich');
    if (hour < 5) ctx.push('late');
    if (Object.keys(s.homes || {}).length) ctx.push('home');
    var said = n.said = (n.said || 0) + 1, seed = (n.seed || 7) >>> 0, roll = hash(seed, said);
    /* where you're from, if they can tell: likely the first time, now and then after */
    var r = reaction(n.kind, seed, said);
    if (r && hash(seed + 17, said) < (said === 1 ? 0.6 : 0.15)) return r;
    if (ctx.length && roll < 0.25) {
      var talk = M.TALK[ctx[(seed + said) % ctx.length]];
      return talk[(seed + said * 3) % talk.length];
    }
    /* him, by whatever their people call him */
    if (roll < 0.5) {
      var h = n.kind !== 'novan' ? n.kind : n.coast ? 'coast' : n.pool === 'redrum' ? 'redrum' : n.pool === 'haven' ? 'haven' : 'novan';
      var said2 = M.HANDLES[h] || M.HANDLES.novan;
      return said2[(seed + said * 5) % said2.length];
    }
    var pool = n.kind !== 'novan' && M.KIND_TALK[n.kind] && roll < 0.8 ? M.KIND_TALK[n.kind] : M.CROWD[n.pool] || n.lines;
    return pool[(seed + said * 7) % pool.length];
  }
  function markAt(x, y) {
    for (var i = 0; i < world.marks.length; i++) {
      var m = world.marks[i];
      if (x >= m.x && x < m.x + m.w && y >= m.y && y < m.y + m.h) return m;
    }
    return null;
  }
  /* where a building's door is drawn (MARK_ART): a pixel span across its
     front. most are centred; these few hang theirs on the right */
  var DOOR_PX = { arcade: function (W) { return [W - 18, W - 6]; }, noodlebar: function (W) { return [W - 14, W - 4]; }, teahouse: function (W) { return [W - 14, W - 4]; }, greasepit: function (W) { return [W - 14, W - 4]; } };
  /* the front-row tiles the drawn door covers (a centred door on an even
     front straddles two) */
  function doorCols(m) {
    var W = m.w * TS, sp = DOOR_PX[m.id] ? DOOR_PX[m.id](W) : [(W >> 1) - 5, (W >> 1) + 5], out = [];
    for (var c = 0; c < m.w; c++) if (Math.min(sp[1], (c + 1) * TS) - Math.max(sp[0], c * TS) >= 4) out.push(m.x + c);
    return out.length ? out : [m.x + (m.w >> 1)];
  }
  /* walking up into (x, y) is walking through m's door */
  function atDoor(m, x, y) { return y === m.y + m.h - 1 && doorCols(m).indexOf(x) >= 0; }
  /* bumped the wrong part of a building: point them at the door */
  function notTheDoor(m, x, y) {
    var cols = doorCols(m);
    if (me.dir !== 'up' || y !== m.y + m.h - 1) return say(['no way in from here.\nthe door\'s round the front.']);
    return say(['that\'s wall. the door\'s to your ' + (cols[0] < x ? 'left' : 'right') + '.']);
  }

  /* ── apartments ──────────────────────────────────────────────
     a door you own lets you in; one you don't is for sale */
  function homeDoor(id, desk) {
    var h = H[id] || { name: 'apartments', where: '', price: 0 }, have = window.MF.joules(s), cost = window.MF.fmtJ(h.price);
    if (s.homes[id]) return desk ? say(['you\'ve got a key already.\nthe lift\'s right there.'], 'FRONT DESK') : handsFull() ? null : goIn(id);
    if (have < h.price) return say([h.name.toUpperCase() + '\nfor sale: ' + cost + '. you have ' + window.MF.fmtJ(have) + '.\nloose joules turn up all over the city, every day.']);
    ask([h.name.toUpperCase() + '\nfor sale: ' + cost + '. it comes with a key and a bed.', 'buy it for ' + cost + '?'], function () {
      if (!window.MF.spend(s, h.price)) return;
      s.homes[id] = 1;
      wallet('-' + cost);
      if (api.save) api.save();
      say(['the key is yours.\n' + h.name + ', ' + h.where + '.']);
    });
  }
  function doorOf(id) {
    /* a flat up a tower: its street door is the lobby's */
    if (M.HOME_LOBBY && M.HOME_LOBBY[id]) id = M.HOME_LOBBY[id];
    for (var i = 0; i < city.marks.length; i++) {
      var m = city.marks[i];
      if (m.home !== id && m.room !== id) continue;
      var y = m.y + m.h, mid = doorCols(m)[0];
      /* out the door, unless someone's standing there; then the nearest free spot along the front */
      for (var o = 0; o < m.w * 2; o++) {
        var x = mid + (o % 2 ? -((o + 1) >> 1) : o >> 1);
        if (x < m.x || x >= m.x + m.w || M.solid(city, x, y)) continue;
        if (cityNpcs.some(function (n) { return n.still && n.x === x && n.y === y; })) continue;
        return { x: x, y: y };
      }
      return { x: mid, y: y };
    }
    return { x: city.spawn.x, y: city.spawn.y };
  }
  /* a room you can be in: a public building, or an apartment you hold the key to */
  function canBeIn(id) { var r = id && M.room(id); return !!r && (!r.home || !!s.homes[r.home]); }
  /* public rooms have their own street channel; apartments are private */
  function lobbyRoom() { return inside ? (inside.place ? 'in-' + inside.id : '') : district >= 0 ? D[district].id : district === -2 ? 'vistadelsol' : ''; }
  function here() { return { x: me.x, y: me.y, d: me.dir, v: M.V, in: inside ? inside.id : undefined, sail: me.sail ? 1 : undefined }; }
  /* ── the iris: going through a door, the old place closes down to a
     circle on you, then the new one opens out from where you stand. the
     swap itself happens at once (so saves and the lobby never lag); this
     only covers it, from a snapshot of the last frame. no walking meanwhile ── */
  var WIPE_MS = 420, wipe = null, lastCam = [0, 0];
  function startWipe() {
    if (!canvas || !canvas.width) return;
    var snap = document.createElement('canvas'); snap.width = canvas.width; snap.height = canvas.height;
    snap.getContext('2d').drawImage(canvas, 0, 0);
    wipe = { t0: performance.now(), snap: snap, ox: me.x * TS - lastCam[0] + 8, oy: me.y * TS - lastCam[1] + 8 };
  }
  function iris(x0, y0, r) {
    var W = VW * TS, Hh = VH * TS;
    ctx.fillStyle = '#05060b';
    for (var y = 0; y < Hh; y++) {
      var dy = y + 0.5 - y0, hw = r * r - dy * dy;
      if (hw <= 0) { ctx.fillRect(0, y, W, 1); continue; }
      hw = Math.round(Math.sqrt(hw));
      ctx.fillRect(0, y, Math.max(0, Math.round(x0) - hw), 1);
      ctx.fillRect(Math.round(x0) + hw, y, W, 1);
    }
  }
  function drawWipe(now) {
    if (!wipe) return;
    var e = now - wipe.t0, half = WIPE_MS / 2, R = Math.hypot(VW * TS, VH * TS);
    if (e >= WIPE_MS) { wipe = null; return; }
    if (e < half) {
      ctx.drawImage(wipe.snap, 0, 0, VW * TS, VH * TS);
      iris(wipe.ox, wipe.oy, R * Math.pow(1 - e / half, 1.6));
    } else iris(me.x * TS - lastCam[0] + 8, me.y * TS - lastCam[1] + 8, R * Math.pow((e - half) / half, 1.6));
  }
  function wiping(now) { return wipe && now - wipe.t0 < WIPE_MS; }

  function goIn(id, at) {
    var r = M.room(id);
    if (!r) return;
    startWipe();
    inside = { id: id, place: !!r.place };
    world = r; deco = decorate(r);
    npcs = r.npcs.map(function (n) { var c = {}; for (var k in n) c[k] = n[k]; c.hx = n.x; c.hy = n.y; c.moving = false; c.t = 0; c.step = 0; return c; });
    me.x = at ? at.x : r.spawn.x; me.y = at ? at.y : r.spawn.y; me.dir = at ? at.d || 'up' : r.spawn.dir;
    me.moving = false; held = {};
    /* an apartment is private: off the street's channel until they come back out */
    if (L) { L.setRoom(lobbyRoom()); L.moved(me.x, me.y, me.dir); }
    s.world = here();
    if (api.save) api.save();
    if (charging() && s.body.food < 95 && !talkBox) say(['you find a socket and plug in.\ncharging, at your joules\' expense. stay a minute.']);
  }
  function goOut() {
    /* out of a flat up a tower: down the lift, into the lobby */
    var lob = M.HOME_LOBBY && M.HOME_LOBBY[inside.id];
    if (lob) {
      var lr = M.room(lob), lm = lr && lr.marks.filter(function (k) { return k.lift === inside.id; })[0];
      if (lm) return goIn(lob, { x: lm.x, y: lm.y + lm.h, d: 'down' });
    }
    startWipe();
    var d = doorOf(inside.id);
    inside = null;
    world = city; deco = cityDeco; npcs = cityNpcs;
    me.x = d.x; me.y = d.y; me.dir = 'down'; me.moving = false;
    if (L) L.setRoom(lobbyRoom());
    if (L) L.moved(me.x, me.y, me.dir);
    s.world = here();
    if (api.save) api.save();
  }

  /* ── joules ──────────────────────────────────────────────────
     today's loose ones come from world.js; s.found remembers which were
     picked up, and starts over when the day does */
  function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function looseNow() {
    var day = today();
    if (!s.found || s.found.day !== day) s.found = { day: day, got: {} };
    if (!loose.day || loose.day !== day) { loose = M.loose(world, day); loose.day = day; }
    return loose.filter(function (j) { return !s.found.got[j.id]; });
  }
  var piles = [], STRAIN = { timber: 12, scrap: 10, fibre: 6, fruit: 4 };
  function pilesNow() {
    var day = today();
    if (!s.gathered || s.gathered.day !== day) s.gathered = { day: day, got: {} };
    if (!piles.day || piles.day !== day) { piles = M.nodes(city, day); piles.day = day; }
    return piles.filter(function (j) { return !s.gathered.got[j.id]; });
  }
  /* stepping on a pile starts its game (minigames.js); the pile is only
     used up once the game is played, so B walks away and leaves it */
  function gather() {
    var left = pilesNow();
    for (var i = 0; i < left.length; i++) {
      var p = left[i];
      if (p.x !== me.x || p.y !== me.y) continue;
      /* hauling is work: it costs stamina up front */
      var cost = STRAIN[p.kind] || 5;
      if (!window.MF.strain(s, cost)) return say(['you\'re spent. catch your breath first.\n(' + cost + ' stamina to work this pile)']);
      if (window.MFMini) return startMini(p);
      return collect(p, p.n, '');
    }
  }
  function collect(p, n, how) {
    var RS = (window.MFShops && window.MFShops.RES) || {};
    s.gathered.got[p.id] = 1;
    if (!s.res) s.res = {};
    s.res[p.kind] = (s.res[p.kind] || 0) + n;
    wallet((how ? how + ' ' : '') + '+' + n + ' ' + (RS[p.kind] ? RS[p.kind].name : p.kind));
    exp('gather', { perfect: how === 'PERFECT' });
    if (api && api.save) api.save();
  }

  /* ── banana trees: A shakes one. BANANA_ODDS a banana drops and the
     tree is bare till the next nova day (s.picked); else nothing falls.
     each shake costs a little stamina, so it isn't free to spam ── */
  var BANANA_ODDS = 0.25, SHAKE_STA = 3;
  var SHAKE_MISS = ['you shake the trunk. the leaves rustle.\nnothing falls.', 'the tree sways. the bunch holds on.\nnot today, maybe. try again.', 'something scuttles off through the leaves.\nno banana.', 'a leaf drops on your head.\njust the leaf.'];
  function bananaPicked(k) {
    var day = novaNow().day;
    if (!s.picked || s.picked.day !== day) s.picked = { day: day, got: {} };
    return !!s.picked.got[k];
  }
  function shakeBanana(x, y) {
    var k = y * world.W + x;
    if (bananaPicked(k)) return say(['picked clean. the bunch grows back by tomorrow.']);
    if (!window.MF.strain(s, SHAKE_STA)) return say(['you\'re spent. catch your breath first.\n(' + SHAKE_STA + ' stamina to shake a tree)']);
    drawBody();
    if (Math.random() >= BANANA_ODDS) { if (api && api.save) api.save(); return say([SHAKE_MISS[Math.floor(Math.random() * SHAKE_MISS.length)]]); }
    s.picked.got[k] = 1;
    s.items = s.items || {}; s.items.banana = (s.items.banana || 0) + 1;
    wallet('+1 banana');
    exp('gather', {});
    if (api && api.save) api.save();
    return say(['you shake the trunk and a banana drops into your hand.\nthat was the last ripe one on this tree. (+1 banana)']);
  }

  /* ── the counter: general stores and pawn shops ────────────
     up/down picks a row, A buys or sells one, left/right switches buy and
     sell at a pawn shop, B leaves. rows can be tapped too */
  var counter = null, cPrev = {};
  function openCounter(id) {
    var st = window.MFShops.place(id, s);
    if (!st) return;
    counter = { id: id, tab: 'buy', sel: 0, msg: st.line };
    cPrev = { up: !!held.up, down: !!held.down, left: !!held.left, right: !!held.right, b: !!held.b };
    pressedA = false;
    $('wCounter').hidden = false;
    drawCounter();
  }
  function closeCounter() { counter = null; $('wCounter').hidden = true; }
  function counterRows() { return window.MFShops.storeRows(window.MF, s, counter.id, counter.tab); }
  function counterAct(i) {
    var rows = counterRows(), r = rows[i];
    if (!r) return;
    counter.sel = i;
    var t = window.MFShops.trade(window.MF, s, counter.id, counter.tab, r.key);
    if (t.ok && t.healed) {
      counter.msg = 'patched up. full health. try not to need this again.';
      wallet('-' + window.MF.fmtJ(t.price)); drawBody();
      if (api.save) api.save();
    } else if (t.ok && t.ate) {
      counter.msg = 'you have ' + t.name + '.' + (t.buff ? ' ' + t.buff + '!' : '');
      wallet('-' + window.MF.fmtJ(t.price));
      drawBody();
      if (api.save) api.save();
    } else if (t.ok && t.moved) {
      counter.msg = t.moved + ' ' + t.name + '.';
      drawBody();
      if (api.save) api.save();
    } else if (t.ok && t.cooked) {
      counter.msg = 'it sizzles. you have ' + t.name + '. (eat it from INV)';
      exp('cook', { kitchen: window.MFShops.place(counter.id, s).where === 'kitchen' });
      if (api.save) api.save();
    } else if (t.ok) {
      counter.msg = (counter.tab === 'buy' ? 'bought ' : 'sold ') + t.name + ' for ' + window.MF.fmtJ(t.price) + '.';
      wallet((counter.tab === 'buy' ? '-' : '+') + window.MF.fmtJ(t.price));
      if (counter.tab === 'sell') exp('sell', { price: t.price });
      if (api.save) api.save();
    } else counter.msg = t.why === 'not enough joules' ? 'not enough joules for that.' : t.why + '.';
    var left = counterRows().length;
    if (counter.sel >= left) counter.sel = Math.max(0, left - 1);
    drawCounter();
  }
  function tickCounter() {
    var st = window.MFShops.place(counter.id, s);
    function edge(k) { var e = !!held[k] && !cPrev[k]; cPrev[k] = !!held[k]; return e; }
    var up = edge('up'), down = edge('down'), lf = edge('left'), rt = edge('right'), b = edge('b'), a = pressedA;
    pressedA = false;
    if (b) return closeCounter();
    var n = counterRows().length;
    if (up && n) { counter.sel = (counter.sel + n - 1) % n; drawCounter(); }
    if (down && n) { counter.sel = (counter.sel + 1) % n; drawCounter(); }
    if ((lf || rt) && (st.kind === 'pawn' || st.kind === 'stash')) { counter.tab = counter.tab === 'buy' ? 'sell' : 'buy'; counter.sel = 0; drawCounter(); }
    if (a) counterAct(counter.sel);
  }
  function drawCounter() {
    var st = window.MFShops.place(counter.id, s), rows = counterRows(), list = $('wCounterList');
    $('wCounterT').textContent = st.name;
    $('wCounterTabs').hidden = st.kind !== 'pawn' && st.kind !== 'stash';
    $('wCounterTabs').children[0].textContent = st.kind === 'stash' ? 'TAKE' : 'BUY';
    $('wCounterTabs').children[1].textContent = st.kind === 'stash' ? 'STORE' : 'SELL';
    if (st.kind === 'stash') { var bx = window.MFShops.stashOf(s, st.where); counter.msg = counter.msg || st.line; $('wCounterT').textContent = st.name + ' · ' + window.MFShops.weighs(bx) + '/' + st.cap + 'kg · you ' + window.MFShops.carried(s) + '/' + window.MFShops.cap(s) + 'kg'; }
    [].forEach.call($('wCounterTabs').children, function (b) { b.setAttribute('aria-selected', b.getAttribute('data-tab') === counter.tab ? 'true' : 'false'); });
    list.innerHTML = '';
    rows.forEach(function (r, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'crow' + (i === counter.sel ? ' sel' : '') + (r.ok ? '' : ' no');
      b.textContent = r.label + (r.have ? ' (' + r.have + ')' : '');
      var pr = document.createElement('span'); pr.textContent = st.kind === 'cook' || st.kind === 'stash' ? '' : window.MF.fmtJ(r.price); b.appendChild(pr);
      b.addEventListener('click', function (e) { e.preventDefault(); counterAct(i); });
      list.appendChild(b);
    });
    if (!rows.length) { var p = document.createElement('p'); p.className = 'cnone'; p.textContent = counter.tab === 'sell' ? 'nothing they want. go gather something.' : 'sold out.'; list.appendChild(p); }
    $('wCounterM').textContent = counter.msg;
  }

  /* the sky's tint through the day, blended between these hours so it
     never snaps: violet before dawn, rose, a gold sunrise, plain day, a
     gold hour, violet dusk, then night's own dark takes over (night()) */
  var SKY = [
    [4.5, 20, 10, 40, 0.10], [5.5, 60, 24, 40, 0.18], [6.5, 255, 170, 90, 0.12], [8, 5, 6, 11, 0.04],
    [16, 5, 6, 11, 0.04], [17.3, 255, 150, 60, 0.14], [18.5, 48, 20, 60, 0.22], [20, 20, 10, 50, 0.18], [21.5, 4, 6, 24, 0.10]
  ];
  function skyTint(c) {
    var h = c.hour + c.minute / 60, a, b, f;
    for (var i = 0; i < SKY.length; i++) {
      a = SKY[i]; b = SKY[(i + 1) % SKY.length];
      var start = a[0], end = b[0] > start ? b[0] : b[0] + 24, hh = h < start ? h + 24 : h;
      if (hh >= start && hh < end) { f = (hh - start) / (end - start); break; }
    }
    f = f * f * (3 - 2 * f);
    var mix = function (j) { return a[j] + (b[j] - a[j]) * f; };
    return 'rgba(' + Math.round(mix(1)) + ',' + Math.round(mix(2)) + ',' + Math.round(mix(3)) + ',' + mix(4).toFixed(3) + ')';
  }
  /* shadows stretch when the sun is low: 1 at midday, nearly double at
     the ends of the day */
  function shadowLen(c) {
    var h = c.hour + c.minute / 60, k = Math.min(1, Math.abs(h - 12.5) / 6.5);
    return 1 + 0.8 * k * k;
  }

  /* ── hunger and thirst (engine.js drain): the hud, tired, fainting ── */
  var tired = false, bodyT = 0, fainting = 0, warned = false, winded = false, staT = 0;
  /* sprinting: B held, on foot, fed, not overloaded, not winded */
  function running() { return !!(held.b && me.moving && !me.sail && !tired && !winded && !carrying() && window.MFShops.load(s) <= 1); }
  function body(dt, now) {
    var MF = window.MF;
    if (!MF.drain || fainting) { if (fainting && now > fainting) wakeUp(); return; }
    var run = running(), sta = MF.exert(s, dt, run);
    if (sta <= 0) winded = true; else if (winded && sta >= MF.RUN_AGAIN) winded = false;
    if (now - staT > 100) { staT = now; drawSta(run); }
    torchTick(dt);
    if (charging() && s.body.food < 100 && !MF.charge(s, 100 * dt / CHARGE_SECS) && !MF.joules(s)) sayLater('broke', ['the socket clicks off.\nno joules, no charge. you\'ll have to earn some.']);
    var state = s.dev && s.dev.nohunger ? (MF.weak(s) ? 'weak' : '') : MF.drain(s, dt, run ? 1.5 : 1, feltNow());
    tired = state !== '';
    if (state === 'collapse') return faint(now, true);
    if (state === 'faint') return faint(now);
    /* weak from heat or cold, not hunger: climate() says so instead */
    if (MF.weak(s) && !warned) { warned = true; sayLater('tired', [MF.ibc(s) ? 'core at ' + Math.round(s.body.food) + '%. you\'re running on fumes.\ncharge at home, the hospital or the police. no running till then.' : s.body.drink < MF.WEAK ? 'your mouth is dust. you need a drink.\nno running till you find one.' : 'your stomach is eating itself.\nyou need food. no running till you eat.']); }
    if (!MF.weak(s)) warned = false;
    climate();
    if (now - bodyT > 400) { bodyT = now; drawBody(); weekly(); }
  }
  /* the time and the weather where you stand */
  function novaNow() { return window.MF.clock(Date.now(), s.dev && s.dev.shift || 0); }
  function whereNow() {
    if (inside) return 'indoors';
    if (me.sail) return M.fishZone(world, me.x, me.y) === 'jormun' ? 'jormun' : 'bay';
    var di = world.dist[me.y * world.W + me.x];
    return di === -2 ? 'vistadelsol' : di >= 0 ? D[di].id : 'bay';
  }
  function tempNow() {
    if (!inside && s.dev && typeof s.dev.temp === 'number') return s.dev.temp;
    return window.MF.temperature(novaNow(), inside ? 'indoors' : whereNow());
  }
  /* what it feels like where you stand (engine.js feels): the weather, the
     midday sun, a fire within FIRE_NEAR tiles */
  var FIRE_NEAR = 2;
  function feltNow() {
    var c = novaNow(), wx = weatherAt(c);
    var fire = !inside && world.marks.some(function (m) { return m.fire && Math.abs(m.x - me.x) + Math.abs(m.y - me.y) <= FIRE_NEAR; });
    var fx = window.MF.originFx(s);
    return Math.round(window.MF.feels(tempNow(), { indoors: !!inside, weather: wx, sun: wx === 'clear' && c.hour >= 11 && c.hour < 16, fire: fire, sunMul: fx.sunMul }));
  }
  /* a line when your body crosses into a worse stage, never when it's getting better */
  var climateWas = '';
  function climate() {
    var MF = window.MF, g = MF.stage(s), id = g ? g.id : '', i = MF.STAGES.indexOf(g), j = MF.STAGES.map(function (x) { return x.id; }).indexOf(climateWas);
    var side = function (x) { return x && x.below !== undefined ? 'cold' : 'hot'; };
    if (id && id !== climateWas && (j < 0 || side(g) !== side(MF.STAGES[j]) || i < j)) sayLater('climate', [g.say]);
    climateWas = id;
  }
  /* the hud keeps to the time, a dish's perk, stamina while you run, and a
     warning when something's low. the full picture is the phone's ID › VITALS */
  function drawBody() {
    var b = s.body, c = novaNow();
    var fl = feltNow(), air = tempNow();
    $('wTime').textContent = c.text + ' · ' + WEATHER[weatherAt(c)].icon + ' ' + air + '°C' + (Math.abs(fl - air) >= 2 ? ' (feels ' + fl + '°)' : '');
    var left = jailLeft();
    $('wBuff').textContent = left ? '⛓ ' + mmss(left) : b.buff && b.buffT > 0 ? b.buff + ' ' + Math.ceil(b.buffT / 60) + 'm' : '';
    drawSiren();
    var eye = $('wEye'), near = !inside && (helis.length || mobs.some(watcher)), sn = near && seen();
    eye.hidden = !near;
    eye.classList.toggle('open', sn);
    eye.setAttribute('aria-label', sn ? 'seen' : 'out of sight'); eye.title = sn ? 'they see you' : 'out of sight';
    var tb = $('wTorch'), hasT = !!(s.items && s.items.flashlight);
    tb.hidden = !hasT;
    if (hasT) { tb.classList.toggle('on', !s.torchOff); tb.title = 'flashlight ' + (s.torchOff ? 'off' : 'on') + ' · battery ' + Math.round(100 * s.torch / window.MFShops.GEAR.flashlight.secs) + '% (F)'; tb.setAttribute('aria-label', tb.title); }
    var al = alerts(), crit = al.some(function (a) { return a.crit; }), btn = $('wAlert');
    btn.hidden = !al.length;
    btn.textContent = '⚠ ' + al.map(function (a) { return a.name; }).join(' · ');
    btn.className = 'alert' + (crit ? ' crit' : '');
    btn.title = al.length ? 'running low: ' + al.map(function (a) { return a.name; }).join(', ') + '. open ID › VITALS' : '';
  }
  /* what's running low: low under a quarter (hunger and thirst: under WEAK),
     critical under a tenth */
  function alerts() {
    var MF = window.MF, SH = window.MFShops, b = s.body, out = [];
    function part(name, v, max, low, crit) { if (v < crit * max) out.push({ name: name, crit: true }); else if (v < low * max) out.push({ name: name, crit: false }); }
    part('HEALTH', MF.vital(s, 'hp'), MF.maxOf(s, 'hp'), 0.25, 0.1);
    if (MF.ibc(s)) part('CHARGE', b.food, 100, MF.WEAK / 100, 0.08);
    else { part('FOOD', b.food, 100, MF.WEAK / 100, 0.08); part('DRINK', b.drink, 100, MF.WEAK / 100, 0.08); }
    part('BRAINPOWER', MF.vital(s, 'int'), MF.maxOf(s, 'int'), 0.2, 0.08);
    var cg = MF.stage(s);
    if (cg && (cg.slow || cg.severe)) out.push({ name: cg.name.toUpperCase(), crit: !!cg.severe });
    var ld = SH.load(s);
    if (ld > 1) out.push({ name: 'LOAD', crit: ld > SH.FROZEN });
    if (torchLit && s.torch < 0.2 * SH.GEAR.flashlight.secs) out.push({ name: 'BATTERY', crit: s.torch < 0.08 * SH.GEAR.flashlight.secs });
    return out;
  }
  /* ── the dark past the city: districts are lit, the wilds and the water
     aren't. a flashlight switched on shines whenever it's dark outside and
     runs its battery down (shops.js GEAR); a bed charges it. F, the 🔦 on
     the hud or INV switch it ── */
  var torchLit = false, darkSaid = 0;
  /* an IBC core charges inside your own place or a government building */
  var CHARGE_AT = { hospital: 1, ncpd: 1 }, CHARGE_SECS = 60;
  function charging() {
    if (!inside || !window.MF.ibc(s)) return false;
    var r = M.room(inside.id);
    return !!(CHARGE_AT[inside.id] || (r && r.home));
  }
  function wild() { return !inside && ['vistadelsol', 'bay', 'jormun'].indexOf(whereNow()) >= 0; }
  function torchTick(dt) {
    var night = !inside && darkness(novaNow()) > 0.3, dark = wild() && night, has = !!(s.items && s.items.flashlight), on = has && !s.torchOff;
    var was = torchLit;
    torchLit = night && on && s.torch > 0;
    if (torchLit) s.torch = Math.max(0, s.torch - dt);
    if (was && on && night && s.torch <= 0) sayLater('torch', ['your flashlight flickers and dies.\na night in bed will charge it.']);
    if (dark && !torchLit && Date.now() - darkSaid > 90000) {
      darkSaid = Date.now();
      sayLater('dark', [!has ? 'pitch black out here. you can barely see your hands.\na flashlight would help. the general stores sell them.' : s.torchOff ? 'pitch black out here, and your flashlight\'s off.\nF, or tap the 🔦 up top.' : 'pitch black out here, and the flashlight\'s flat.\nstay close to the city lights.']);
    }
  }
  function toggleTorch() {
    if (!(s.items && s.items.flashlight)) return false;
    s.torchOff = s.torchOff ? 0 : 1;
    if (api.save) api.save();
    drawBody();
    return true;
  }
  /* the stamina bar: up while you run, and until it's full again */
  function drawSta(run) {
    var MF = window.MF, v = MF.vital(s, 'sta'), max = MF.maxOf(s, 'sta'), el = $('wSta');
    el.hidden = !run && v >= max;
    if (el.hidden) return;
    $('wStaBar').style.width = Math.round(100 * v / max) + '%';
    el.classList.toggle('winded', winded);
  }
  /* the treasury writes once a nova city week (shops.js treasury) */
  function weekly() {
    var c = novaNow(), r = window.MFShops.treasury(window.MF, s, Math.floor(c.day / 7), c.day);
    if (!r) return;
    if (r.paid) wallet('-' + window.MF.fmtJ(r.paid));
    if (api.save) api.save();
    $('wMail').hidden = false; $('wMail').classList.remove('on'); void $('wMail').offsetWidth; $('wMail').classList.add('on');
    setTimeout(function () { $('wMail').hidden = true; }, 5000);
  }
  var collapsed = false;
  function faint(now, hard) {
    collapsed = !!hard;
    if (!hard) window.MF.hurt(s, 25);
    if (mini) closeMini(); if (counter) closeCounter(); if (table && !(table.hand && !table.hand.done)) closeTable(); if (phone) closePhone();
    talkBox = null; $('wTalk').hidden = true; me.moving = false; held = {};
    fainting = now + 1800;
    $('world').classList.add('fainted');
  }
  /* you come round in your own bed, or the hospital's (and it isn't free) */
  function wakeUp() {
    /* the law put you down: you come round cuffed (law.js caught) */
    if (lawDown) {
      lawDown = false; collapsed = false; fainting = 0;
      $('world').classList.remove('fainted');
      window.MF.revive(s);
      s.body.health = Math.max(s.body.health, 30);
      if (arrest()) { drawBody(); return; }
    }
    var MF = window.MF, home = collapsed ? '' : s.wake && s.homes[s.wake] ? s.wake : Object.keys(s.homes || {})[0], line;
    /* down on redrum: the street doc drags you in, not the city hospital */
    var doc = (inside ? M.ROOMS[inside.id] && M.ROOMS[inside.id].d === 'redrum' : whereNow() === 'redrum' || (!novaOpen() && ne(me.x, me.y) > WALL_OUT)) && (inside ? cityNpcs : npcs).filter(function (n) { return n.id === 'street-doc'; })[0];
    fainting = 0;
    $('world').classList.remove('fainted');
    MF.revive(s);
    MF.rest(s); winded = false;
    towHome();
    setDown(true);
    me.sail = false;
    if (me.ride) leaveRide(me.x, me.y);
    if (inside) goOut();
    var sank = !!sunkTo, beat = sunkLines().concat(lostLines());
    var cell = window.MFLaw && window.MFLaw.jailed(s, Date.now());
    if (cell) { var jw = cell.room === 'lockup' ? 'redrum' : 'city'; goIn(cell.room, { x: window.MFLaw.JAILS[jw].cell.x, y: window.MFLaw.JAILS[jw].cell.y, d: 'down' }); line = ['you come round on the cell floor.\nsomeone pushed a cup of water through the bars.']; home = cell.room; }
    else if (home) { goIn(home); line = ['you come round on your own floor.\nsomeone left a glass of water by the door. you don\'t ask who.']; }
    else {
      /* a collapse (health gone) costs more than a faint, and always ends here */
      var bill = collapsed ? Math.min(600, Math.floor(MF.joules(s) * 0.2)) : Math.min(300, Math.floor(MF.joules(s) * 0.1));
      MF.spend(s, bill);
      if (collapsed) s.body.health = Math.max(s.body.health, 50);
      if (doc) {
        /* beside the doc's table, on whichever side is free */
        var side = [[0, 1, 'up'], [-1, 0, 'right'], [1, 0, 'left'], [0, -1, 'down']].filter(function (o) {
          var x = doc.x + o[0], y = doc.y + o[1];
          return !M.solid(world, x, y) && !npcs.some(function (n) { return n.x === x && n.y === y; });
        })[0] || [0, 1, 'up'];
        me.x = doc.x + side[0]; me.y = doc.y + side[1]; me.dir = side[2]; me.moving = false; s.world = here();
      }
      else goIn('hospital');
      wallet(bill ? '-' + MF.fmtJ(bill) : '');
      if (sank) line = doc ? ['you wake up on a folding table in an alley, coughing up seawater.\nthe street doc is counting your joules.',
                              bill ? 'medical fees: ' + MF.fmtJ(bill) + '. getting the sea out of you isn\'t free.\nstay off the deep water till you can fight back.' : 'you had nothing to pay with. i did it anyway.\ndon\'t make a habit of drowning.']
                           : ['you wake up in nova city hospital, lungs full of salt.\na medic is already writing the bill.',
                              bill ? 'medical fees: ' + MF.fmtJ(bill) + '. near-drowning, two nights\' observation.\nwe\'d rather not see you again tonight.' : 'no charge. you came in with nothing.\nstay out of the water.'];
      else if (doc) line = [collapsed ? 'you wake up on a folding table in an alley.\nsomeone stitched you up. the stitches are crooked.' : 'you wake up on a folding table in an alley.\nthe street doc is counting your joules.',
                       bill ? 'that\'s ' + MF.fmtJ(bill) + '. eat something.\nnext time, fall down somewhere cheaper.' : 'you had nothing. i did it anyway.\ndon\'t tell anyone.'];
      else line = [collapsed ? 'you wake up in nova city hospital, wired to three machines.\nthey stopped beeping at you an hour ago.' : 'you wake up in nova city hospital.\na medic is already writing the bill.',
              bill ? 'treatment: ' + MF.fmtJ(bill) + '. eat something. drink something.\nwe\'d rather not see you again tonight.' : 'no charge. you didn\'t have anything.\neat something. please.'];
      collapsed = false;
    }
    warned = false;
    if (api.save) api.save();
    drawBody();
    say(beat.concat(line), home ? '' : doc ? 'STREET DOC' : 'MEDIC');
  }

  /* ── the phone: its own button, PHONE (c / tab), out and away ──
     home has the apps; in an app B goes back; on home B puts it away.
     MAP lifts it to fill the screen: up/down zoom, left/right switch view */
  var bTap = { at: 0, busy: false };
  function bEdge(down) {
    if (down) { bTap = { at: Date.now(), busy: !!(talkBox || mini || counter || table || fainting) }; return; }
    /* in the phone there is no running, so a press of any length is B
       (a finger on glass is slow). out on the street a hold runs, a tap dashes */
    if (bTap.busy || !active) return;
    if (phone) phoneTap(); else if (Date.now() - bTap.at < DASH.tap) dashTap();
  }
  /* PHONE takes it out from anywhere you're free, and puts it straight away */
  function phoneKey() {
    if (!active) return;
    if (phone) closePhone(); else if (!(talkBox || mini || counter || table || fainting)) openPhone();
  }
  var phone = null, pPrev = {}, pRep = {}, pDrawn = 0;
  var APPS = [['id', 'ID', '#ff9de2', '◉'], ['inv', 'INV', '#7cc8ff', '▦'], ['clock', 'CLOCK', '#ffe97c', '◷'], ['map', 'MAP', '#7cffb2', '⌖'], ['mail', 'MAIL', '#ff8a6b', '✉'], ['sys', 'SYS', '#b9a8ff', '⚙']];
  /* DEV: the owner's test drawer, only on a phone that holds the owner key */
  function apps() { return isDev() ? APPS.concat([['dev', 'DEV', '#ff4f6d', '⚑']]) : APPS; }
  /* MAP: vista del sol (region.js draws it from the canon map) and the
     streets you walk, close up */
  var MAP_LAYERS = ['vista del sol', 'nova city'], ZOOM_MAX = [6, 16];
  function phoneTap() {
    if (!phone) { if (talkBox || mini || counter || table || fainting) return; openPhone(); return; }
    if (phone.app === 'inv' && phone.act >= 0) { phone.act = -1; drawPhone(); return; }
    if (phone.app === 'sys' && phone.sub) { phone.sub = ''; drawPhone(); return; }
    if (phone.app !== 'home') { phone.app = 'home'; $('wPhone').classList.remove('lifted'); drawPhone(); return; }
    closePhone();
  }
  function openPhone() {
    phone = { app: 'home', sel: 0, tab: 'id', isel: 0, layer: 1, zoom: [1, 3], c: [null, null] };
    pPrev = { up: !!held.up, down: !!held.down, left: !!held.left, right: !!held.right };
    pressedA = false; me.moving = me.moving; held.b = false;
    $('wPhone').hidden = false; $('wPhone').classList.remove('lifted');
    drawPhone();
  }
  /* the phone fills the screen for MAP and INV, and for any other app when
     you ask it to (⤢ in the bar, or M); that choice sticks on this device */
  var BIG_ALWAYS = { map: 1, inv: 1, sys: 1, dev: 1 };
  function bigPref() { try { return localStorage.getItem('exiled.t2d.bigphone') === '1'; } catch (e) { return false; } }
  function lift() { $('wPhone').classList.toggle('lifted', !!phone && phone.app !== 'home' && (BIG_ALWAYS[phone.app] || bigPref())); }
  function toggleBig() {
    if (!phone || phone.app === 'home' || BIG_ALWAYS[phone.app]) return;
    try { localStorage.setItem('exiled.t2d.bigphone', bigPref() ? '0' : '1'); } catch (e) {}
    lift(); drawPhone();
  }
  function closePhone() { shelveSave(); phone = null; $('wPhone').hidden = true; $('wPhone').classList.remove('lifted'); }
  function openApp(id) {
    phone.app = id; phone.sub = ''; phone.ssel = 0; phone.wipeAt = 0; phone.msel = 0; phone.open = -1; phone.isel = 0; phone.act = -1; phone.imsg = '';
    lift();
    drawPhone();
    if (id === 'dev' && window.MFUI) window.MFUI.fillDev();
  }
  function tickPhone(now) {
    /* a press, and then, held, a repeat every 110ms after 380ms */
    function edge(k) {
      if (!held[k]) { pPrev[k] = false; pRep[k] = 0; return false; }
      if (!pPrev[k]) { pPrev[k] = true; pRep[k] = now + 380; return true; }
      if (!pRep[k]) pRep[k] = now + 380;            /* held since before the phone opened */
      if (now >= pRep[k]) { pRep[k] = now + 110; return true; }
      return false;
    }
    var up = edge('up'), dn = edge('down'), lf = edge('left'), rt = edge('right'), a = pressedA;
    pressedA = false;
    if (phone.app === 'home') {
      var n = apps().length;
      if (lf) phone.sel = (phone.sel + n - 1) % n;
      if (rt) phone.sel = (phone.sel + 1) % n;
      /* up and down a row of the grid */
      if (up) phone.sel = phone.sel - HOME_COLS >= 0 ? phone.sel - HOME_COLS : phone.sel;
      if (dn) phone.sel = Math.min(n - 1, phone.sel + HOME_COLS);
      if (up || dn || lf || rt) drawPhone();
      if (a) openApp(apps()[phone.sel][0]);
    } else if (phone.app === 'mail') {
      var box = (s.inbox || []).slice().reverse();
      if (phone.open >= 0) { scrollHeld(); if (a) { phone.open = -1; drawPhone(); } }
      else {
        if (up && box.length) { phone.msel = (phone.msel + box.length - 1) % box.length; drawPhone(); }
        if (dn && box.length) { phone.msel = (phone.msel + 1) % box.length; drawPhone(); }
        if (a && box[phone.msel]) { phone.open = phone.msel; box[phone.msel].read = true; if (api.save) api.save(); drawPhone(); }
      }
    } else if (phone.app === 'id') {
      tickId(up, dn, lf, rt, a);
    } else if (phone.app === 'inv') {
      tickInv(up, dn, lf, rt, a);
    } else if (phone.app === 'clock' || phone.app === 'dev') {
      scrollHeld();
    } else if (phone.app === 'sys') {
      tickSys(up, dn, a);
    } else if (phone.app === 'map') {
      /* hold the arrows to pan; A zooms in */
      var px = (held.right ? 1 : 0) - (held.left ? 1 : 0), py = (held.down ? 1 : 0) - (held.up ? 1 : 0);
      if (px || py) panMap(px * 9, py * 9);
      if (a) zoomMap(1.25);
      if (phone.layer === 1 && now - pDrawn > 500) { pDrawn = now; drawOverlay(); }
    }
    if (now - pDrawn > 1000 && phone.app !== 'map') { pDrawn = now; drawPhoneBar(); if (phone.app === 'clock' || (phone.app === 'id' && phone.tab === 'vitals')) drawPhone(); }
  }
  /* holding ▲ ▼ scrolls a screen that has nothing to pick on it, picking
     up speed the longer it's held */
  var HOME_COLS = 3, sHeld = 0;
  function scrollHeld() {
    var d = (held.down ? 1 : 0) - (held.up ? 1 : 0);
    if (!d) { sHeld = 0; return; }
    sHeld++;
    $('wPhoneScreen').scrollTop += d * Math.min(16, 5 + sHeld / 4);
  }
  function drawPhoneBar() {
    var c = novaNow();
    $('wPhoneBar').textContent = '';
    var l = document.createElement('span'); l.textContent = c.text + (later.length ? '  ● ' + later.length : '');
    if (later.length) l.title = later.length + ' waiting for when you put the phone away'; var r = document.createElement('span'); r.textContent = tempNow() + '°C · ' + window.MF.fmtJ(window.MF.joules(s));
    $('wPhoneBar').appendChild(l); $('wPhoneBar').appendChild(r);
    if (phone && phone.app !== 'home' && !BIG_ALWAYS[phone.app]) {
      var big = bigPref(), b = document.createElement('button'); b.type = 'button'; b.className = 'pbig'; b.id = 'wPhoneBig';
      b.textContent = big ? '⤡' : '⤢'; b.setAttribute('aria-label', big ? 'make the phone small' : 'make the phone big'); b.title = (big ? 'smaller' : 'bigger') + ' (M)';
      b.addEventListener('click', function (e) { e.preventDefault(); toggleBig(); });
      $('wPhoneBar').appendChild(b);
    }
  }
  var drawnAs = '';
  function drawPhone() {
    var scr = $('wPhoneScreen'), hint = $('wPhoneHint'), as = phone.app + '/' + phone.tab + '/' + phone.open, keep = scr.scrollTop;
    drawPhoneBar();
    shelveSave();
    scr.innerHTML = '';
    drawPhoneIn(scr, hint);
    /* the same screen redrawn keeps its scroll, then the pick is brought
       into sight */
    scr.scrollTop = as === drawnAs ? keep : 0;
    showPicked(scr);
    drawnAs = as;
  }
  /* scroll the phone (only the phone: scrollIntoView would drag the page
     around it too) so the pick shows; in INV, its details under the grid
     as well, as long as the pick itself stays on screen */
  function showPicked(scr) {
    var on = scr.querySelector('.crow.sel, .icell.sel, .papp.sel');
    if (!on) return;
    var base = scr.getBoundingClientRect().top - scr.scrollTop, m = 6;
    function top(el) { return el.getBoundingClientRect().top - base; }
    var t = top(on) - m, b = top(on) + on.offsetHeight + m, det = on.classList.contains('icell') && scr.querySelector('.idet');
    if (det) b = Math.max(b, top(det) + det.offsetHeight + m);
    if (b - scr.scrollTop > scr.clientHeight) scr.scrollTop = Math.min(t, b - scr.clientHeight);
    if (t < scr.scrollTop) scr.scrollTop = t;
  }
  function drawPhoneIn(scr, hint) {
    if (phone.app === 'home') {
      var grid = document.createElement('div'); grid.className = 'papps';
      apps().forEach(function (ap, i) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'papp' + (i === phone.sel ? ' sel' : '');
        var ic = document.createElement('i'); ic.style.background = ap[2]; ic.textContent = ap[3]; b.appendChild(ic);
        var unread = ap[0] === 'mail' ? (s.inbox || []).filter(function (m) { return !m.read; }).length : 0;
        var lb = document.createElement('span'); lb.textContent = ap[1] + (unread ? ' (' + unread + ')' : ''); b.appendChild(lb);
        b.addEventListener('click', function (e) { e.preventDefault(); phone.sel = i; openApp(ap[0]); });
        grid.appendChild(b);
      });
      scr.appendChild(grid);
      hint.textContent = 'arrows pick · A open · B or PHONE: put it away';
    } else if (phone.app === 'id') {
      drawId(scr);
      hint.textContent = '◀ ▶ tab' + (idRows().length ? ' · ▲ ▼ pick · A choose' : ' · ▲ ▼ scroll') + ' · B: back';
    } else if (phone.app === 'clock') {
      var c = novaNow(), box = document.createElement('div'); box.className = 'pclock';
      var fc = '';
      for (var h = 2; h <= 12; h += 2) { var fcl = window.MF.clock(Date.now(), (s.dev && s.dev.shift || 0) + h * 60); fc += '<span>' + ('0' + fcl.hour).slice(-2) + 'h<br>' + window.MF.temperature(fcl, whereNow()) + '°</span>'; }
      box.innerHTML = '<div class="big">' + c.text + '</div><div>nova city · day ' + c.day + ' · ' + c.phase + '</div><div>' + tempNow() + '°C ' + (inside ? 'indoors' : 'here') + '</div><div class="fc">' + fc + '</div>';
      scr.appendChild(box);
      hint.textContent = 'next 12 hours · ▲ ▼ scroll · B: back';
    } else if (phone.app === 'mail') {
      var mails = (s.inbox || []).slice().reverse(), list = document.createElement('div'); list.className = 'pmail';
      if (phone.open >= 0 && mails[phone.open]) {
        var m = mails[phone.open], art = document.createElement('div'); art.className = 'pletter';
        var hd = document.createElement('b'); hd.textContent = m.from + ' · day ' + m.day; art.appendChild(hd);
        var tt = document.createElement('div'); tt.className = 'pt'; tt.textContent = m.title; art.appendChild(tt);
        var bd = document.createElement('pre'); bd.textContent = m.body; art.appendChild(bd);
        list.appendChild(art);
        hint.textContent = '▲ ▼ scroll · A: back to the list · B: home';
      } else {
        if (!mails.length) { var e0 = document.createElement('p'); e0.textContent = 'no mail yet.'; list.appendChild(e0); }
        mails.forEach(function (m, i) {
          var b = document.createElement('button'); b.type = 'button'; b.className = 'crow' + (i === phone.msel ? ' sel' : '') + (m.read ? '' : ' unread');
          b.textContent = (m.read ? '' : '● ') + m.title;
          b.addEventListener('click', function (ev) { ev.preventDefault(); phone.msel = i; phone.open = i; m.read = true; if (api.save) api.save(); drawPhone(); });
          list.appendChild(b);
        });
        hint.textContent = '▲ ▼ pick · A read · B: home';
      }
      scr.appendChild(list);
    } else if (phone.app === 'inv') {
      drawInv(scr);
      hint.textContent = phone.act >= 0 ? '◀ ▶ pick · A do it · B: back' : 'arrows pick · A use · B: home';
    } else if (phone.app === 'sys') {
      drawSys(scr);
      hint.textContent = phone.sub ? 'B: back to SYS' : '▲ ▼ pick · A choose · B: home';
    } else if (phone.app === 'dev') {
      var dv = document.createElement('div'); dv.className = 'pdevbox'; dv.appendChild($('dev')); scr.appendChild(dv);
      hint.textContent = 'tap to use · ▲ ▼ scroll · B: home';
    } else if (phone.app === 'map') drawMap();
  }
  /* ── SYS: the phone's settings. SAVE is the backup screen ui.js owns: it
     is lent to the phone while open and put back on its shelf after, so
     ui.js can always find its parts. LOOK AHEAD and STREETS are this
     device's choices; WIPE asks twice ── */
  function lookPref() { try { return localStorage.getItem('exiled.t2d.lookahead') !== '0'; } catch (e) { return true; } }
  var lookAhead = lookPref();
  function sysRows() {
    var armed = Date.now() - (phone.wipeAt || 0) < 4000;
    return [
      { id: 'save', label: 'SAVE', note: 'back up your run, or bring one back' },
      { id: 'look', label: 'LOOK AHEAD', val: lookAhead ? 'ON' : 'OFF', note: 'the view leans the way you walk, so you see what is coming' },
      { id: 'online', label: 'STREETS', val: offline() ? 'OFFLINE' : 'ONLINE', note: offline() ? 'nobody sees you, you see nobody' : 'players walking nova city see you and you see them: handle, look, where you stand. nothing else leaves this browser' },
      { id: 'remind', label: 'SAVE REMINDER', val: remindPref() ? 'ON' : 'OFF', note: 'a nudge to back up when you never have, or your last backup is a week old' },
      { id: 'wipe', label: armed ? 'PRESS A AGAIN TO WIPE' : 'WIPE THIS RUN', note: 'gone for good, unless you backed it up', danger: true }
    ];
  }
  function sysDo(id) {
    if (id === 'save') { phone.sub = 'save'; drawPhone(); if (window.MFUI) window.MFUI.fillSave(); return; }
    if (id === 'look') { lookAhead = !lookAhead; try { localStorage.setItem('exiled.t2d.lookahead', lookAhead ? '1' : '0'); } catch (e) {} }
    else if (id === 'online') setOffline(!offline());
    else if (id === 'remind') setRemind(!remindPref());
    else if (id === 'wipe') {
      if (Date.now() - (phone.wipeAt || 0) > 4000) phone.wipeAt = Date.now();
      else { closePhone(); if (window.MFUI) window.MFUI.wipe(); return; }
    }
    drawPhone();
  }
  function tickSys(up, dn, a) {
    if (phone.sub) { scrollHeld(); return; }
    var n = sysRows().length;
    if (up) { phone.ssel = (phone.ssel + n - 1) % n; drawPhone(); }
    if (dn) { phone.ssel = (phone.ssel + 1) % n; drawPhone(); }
    if (a) sysDo(sysRows()[phone.ssel].id);
    /* an armed wipe cools off on its own */
    if (phone.wipeAt && Date.now() - phone.wipeAt > 4000) { phone.wipeAt = 0; drawPhone(); }
  }
  function shelveSave() {
    var sv = $('sysSave');
    if (sv && sv.parentNode !== $('sysShelf')) $('sysShelf').appendChild(sv);
    var dv = $('dev');
    if (dv && dv.parentNode !== $('devShelf')) $('devShelf').appendChild(dv);
  }
  function drawSys(scr) {
    var box = document.createElement('div'); box.className = 'psys';
    if (phone.sub === 'save') { box.appendChild($('sysSave')); scr.appendChild(box); return; }
    sysRows().forEach(function (row, i) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'crow' + (i === phone.ssel ? ' sel' : '') + (row.danger ? ' danger' : '');
      b.textContent = row.label;
      if (row.val) { var v = document.createElement('span'); v.textContent = row.val; b.appendChild(v); }
      var sm = document.createElement('small'); sm.textContent = row.note; b.appendChild(sm);
      b.addEventListener('click', function (e) { e.preventDefault(); phone.ssel = i; sysDo(row.id); });
      box.appendChild(b);
    });
    scr.appendChild(box);
  }
  /* ── the INV app: what you carry, as icons. the safe slots up top (a
     mugging leaves those alone: MF.toggleSafe), then everything else, then
     your keys and the boat. it lifts to fill the screen like MAP. arrows
     pick, A opens what you can do with it, B backs out ── */
  function invEntries() {
    var MF = window.MF, SH = window.MFShops, safe = MF.safeKeys(s), out = [], seen = {};
    safe.forEach(function (k) { seen[k] = 1; out.push({ key: k, safe: true }); });
    Object.keys(s.items || {}).concat(Object.keys(s.res || {})).forEach(function (k) {
      if (!seen[k] && ((s.items || {})[k] > 0 || (s.res || {})[k] > 0)) { seen[k] = 1; out.push({ key: k }); }
    });
    Object.keys(s.homes || {}).forEach(function (k) { if (SH.HOMES[k]) out.push({ key: '@key', home: k }); });
    if (s.boat) out.push({ key: '@boat' });
    return out;
  }
  /* a layer's or an outfit's worth against the weather, in words */
  function layerNote(w) { return [w.warm ? 'warm +' + w.warm + '°' : '', w.cool ? 'cool +' + w.cool + '°' : ''].filter(Boolean).join(' · '); }
  function invInfo(e) {
    var MF = window.MF, SH = window.MFShops, k = e.key;
    if (e.home) { var h = SH.HOMES[e.home]; return { name: 'key: ' + h.name, what: h.where + (s.wake === e.home ? '. you wake up here.' : '.'), acts: [] }; }
    if (k === '@boat' && carrying()) return { name: s.boat.name || 'your skiff', what: 'over your head. face the water from a beach or a pier and press A to put her in.', acts: [['SET DOWN', function () { setDown(); }]] };
    if (k === '@boat') return { name: s.boat && s.boat.name ? s.boat.name : 'your ' + (KIND_NAME[s.boat && s.boat.kind] || 'boat'), what: !s.boat ? '' : (KIND_NAME[s.boat.kind] || 'boat') + ', ' + window.MF.BOAT_SEATS[s.boat.kind] + (window.MF.BOAT_SEATS[s.boat.kind] > 1 ? ' seats' : ' seat') + ', a ' + window.MFShops.holdCap(s) + 'kg hold. ' + (seatsTaken() || petsAboard() ? seatsTaken() + petsAboard() + ' aboard with you. ' : '') + (window.MFShops.crewOf(s).length ? 'crew: ' + window.MFShops.crewOf(s).map(function (c) { return c.name + ' (' + window.MFShops.CREW[c.role].name + ')'; }).join(', ') + '. ' : '') + (me.sail ? 'you\'re in her.' : s.boat.moor === 'ground' ? 'set down on dry land. face her and press A to pick her up.' : s.boat.moor === 'dock' ? 'tied up at a pier. face her and press A to climb in.' : s.boat.moor === 'beach' ? 'pulled up on a beach. face her and press A to climb in.' : 'left by the shore. face her and press A to climb in.'), acts: [] };
    var g = SH.goods(k), n = ((s.items || {})[k] || 0) + ((s.res || {})[k] || 0), acts = [];
    var C = window.MFCombat, arm = C && C.isWeapon(k);
    var note = arm ? C.usesLeft(s, k) + '/' + C.WEAPONS[k].dur + ' uses left' + (C.wielded(s) === k ? ' · in hand' : '') : SH.TOOLS[k] ? SH.rodLeft(s, k) + '/' + SH.TOOLS[k].dur + ' uses left' : SH.GEAR[k] && SH.GEAR[k].secs ? 'battery ' + Math.round(100 * (s.torch || 0) / SH.GEAR[k].secs) + '%' : MF.LAYERS[k] ? layerNote(MF.LAYERS[k]) + (MF.worn(s) === k ? ' · wearing it' : '') : '';
    if (SH.FOODS[k]) acts.push([SH.FOODS[k].food ? 'EAT' : 'DRINK', function () { var r = SH.eat(MF, s, k); return r.ok ? 'down it goes.' : r.why; }]);
    var CO = window.MFCompanions, lsp = CO && CO.lureFor(k);
    if (lsp) acts.push(['LURE', function () {
      var zn = zoneNow(), tile = world.tile[me.y * world.W + me.x];
      var adj = [[1,0],[-1,0],[0,1],[0,-1]].map(function (d) {
        var nx = me.x + d[0], ny = me.y + d[1];
        return (nx >= 0 && ny >= 0 && nx < world.W && ny < world.H) ? world.tile[ny * world.W + nx] : -1;
      });
      if (!CO.habitatOk(lsp, zn, tile, adj, T)) {
        var hint = CO.habitatHint(lsp);
        return 'this won\'t work here.' + (hint ? '\n' + CO.SPECIES[lsp].name + 's like ' + hint + '.' : '');
      }
      var r = CO.useLure(s, k, novaNow().mins);
      if (!r.ok) return r.why;
      lureTold = false;
      return 'you set the ' + (g ? g.name : k) + ' down and step back.\na ' + CO.SPECIES[lsp].name + ' might come looking. stay close.';
    }]);
    if (arm) acts.push([C.wielded(s) === k ? 'UNEQUIP' : 'EQUIP', function () { var on = C.wielded(s) !== k, r = C.equip(s, on ? k : 'fists'); return !r.ok ? r.why : on ? 'in hand: ' + C.WEAPONS[k].name + '.' : 'back to your fists.'; }]);
    if (MF.LAYERS[k]) acts.push([MF.worn(s) === k ? 'TAKE OFF' : 'WEAR', function () { var on = MF.worn(s) !== k, r = MF.putOn(s, on ? k : ''); return !r.ok ? r.why : on ? 'you put on ' + SH.GEAR[k].name + '.' : 'you take it off.'; }]);
    if (k === 'flashlight') acts.push([s.torchOff ? 'TURN ON' : 'TURN OFF', function () { toggleTorch(); return s.torchOff ? 'flashlight off.' : 'flashlight on. it shines whenever it\'s dark outside.'; }]);
    if (SH.MEDS[k]) acts.push(['USE', function () { var r = SH.useMed(MF, s, k); return r.ok ? 'patched up. health ' + Math.round(MF.vital(s, 'hp')) + '/' + MF.maxOf(s, 'hp') + '.' : r.why; }]);
    acts.push([MF.isSafe(s, k) ? 'TAKE OUT' : 'SAFE', function () { var r = MF.toggleSafe(s, k); return !r.ok ? r.why : r.safe ? 'locked in a safe slot. muggers can\'t touch it.' : 'out of the safe slot.'; }]);
    var to = g && facingWalker();
    if (to) acts.push(['GIVE', function () { return offer(to, k); }]);
    acts.push(['DROP', function () { return SH.drop(s, k) ? 'dropped one.' : 'nothing to drop.'; }]);
    return { name: g ? g.name : k, n: n, what: g ? g.what : '', note: note, kg: SH.weightOf(k), acts: acts };
  }
  /* ── giving: face another player, INV, GIVE. they're asked first, and
     only on a yes does it leave your pockets (lobby.js carries the
     messages). one at a time; an offer nobody answers lapses ── */
  var GIVE_MS = 45000, offers = {}, taking = {};
  function facingWalker() {
    if (!L || !L.live || (inside && !inside.place)) return null;
    var d = DIRS[me.dir], tx = me.x + d[0], ty = me.y + d[1];
    return L.list().filter(function (o) { return o.x === tx && o.y === ty; })[0] || null;
  }
  function whoOf(o) { return o.name || 'the stranger'; }
  function goodsName(k) { var g = window.MFShops.goods(k); return g ? g.name : k; }
  function heard(line) {
    if (phone && phone.app === 'inv') { phone.imsg = line; drawPhone(); }
    else sayLater('hand:' + line, [line]);
  }
  function offer(o, k) {
    var SH = window.MFShops, now = Date.now(), name = goodsName(k);
    for (var id in offers) if (now - offers[id].at > GIVE_MS) delete offers[id];
    if (Object.keys(offers).some(function (i) { return offers[i].to === o.id; })) return whoOf(o) + " still hasn't answered your last one.";
    id = Math.random().toString(36).slice(2, 12);
    if (!L.tell(o.id, 'give', { id: id, k: k })) return 'the streets are offline.';
    offers[id] = { k: k, to: o.id, at: now };
    return 'you hold out ' + name + ' to ' + whoOf(o) + '...';
  }
  function onGive(ev, q, from) {
    var SH = window.MFShops, MF = window.MF, now = Date.now(), who = whoOf(from), name, o, t;
    if (ev === 'give') {
      if (typeof q.k !== 'string' || !SH.goods(q.k) || later.filter(function (x) { return /^give:/.test(x.key); }).length >= 3) return;
      name = goodsName(q.k);
      sayLater('give:' + q.id, [who + ' holds out ' + name + '.\ntake it?'], from.name || '', function () {
        if (Date.now() - now > GIVE_MS) { L.tell(from.id, 'reply', { id: q.id, ok: 0 }); return say(['too slow. ' + who + ' put it away.']); }
        taking[q.id] = { k: q.k, from: from.id, at: Date.now() };
        L.tell(from.id, 'reply', { id: q.id, ok: 1 });
      }, function () { L.tell(from.id, 'reply', { id: q.id, ok: 0 }); });
    } else if (ev === 'reply') {
      o = offers[q.id];
      if (!o || o.to !== from.id) { if (q.ok) L.tell(from.id, 'gone', { id: q.id }); return; }
      delete offers[q.id]; name = goodsName(o.k);
      if (!q.ok) return heard(who + ' waves ' + name + ' off.');
      if (!((s.items || {})[o.k] > 0 || (s.res || {})[o.k] > 0)) { L.tell(from.id, 'gone', { id: q.id }); return heard('you go to hand it over, but the ' + name.replace(/^(an?|the|some) /, '') + "'s gone."); }
      var w = s.wear && s.wear[o.k];
      SH.drop(s, o.k);
      L.tell(from.id, 'sent', { id: q.id, k: o.k, w: w > 0 ? w : 0 });
      if (api.save) api.save();
      refresh();
      heard('you hand ' + who + ' ' + name + '.');
    } else if (ev === 'sent') {
      t = taking[q.id];
      if (!t || t.from !== from.id || t.k !== q.k) return;
      delete taking[q.id];
      var box = SH.RES[q.k] ? (s.res = s.res || {}) : (s.items = s.items || {}), had = box[q.k] > 0;
      box[q.k] = (box[q.k] || 0) + 1;
      var dur = (SH.TOOLS[q.k] || (window.MFCombat && window.MFCombat.WEAPONS[q.k]) || {}).dur;
      if (!had && dur && q.w > 0) { s.wear = s.wear || {}; s.wear[q.k] = Math.min(dur, Math.floor(q.w)); }
      if (api.save) api.save();
      refresh();
      heard(who + ' hands you ' + goodsName(q.k) + '.');
    } else if (ev === 'gone') {
      if (taking[q.id] && taking[q.id].from === from.id) { delete taking[q.id]; heard(who + " doesn't have it any more."); }
    }
  }
  if (L) L.onGive = function (ev, q, from) { if (ev === 'ride' || ev === 'seat' || ev === 'off') onRide(ev, q, from); else onGive(ev, q, from); };
  function runInv(e, i) {
    var act = invInfo(e).acts[i];
    if (!act) return;
    phone.imsg = act[1]();
    if (api.save) api.save();
    refresh();
    /* the pick follows the thing (into or out of the safe row); if it's all
       gone, it stays where it was */
    var es = invEntries(), at = -1;
    es.forEach(function (x, i) { if (at < 0 && x.key === e.key && x.home === e.home) at = i; });
    if (at >= 0) { phone.isel = at; phone.act = Math.min(phone.act, invInfo(es[at]).acts.length - 1); }
    else { phone.isel = Math.max(0, Math.min(phone.isel, es.length - 1)); phone.act = -1; }
    drawPhone();
  }
  /* arrows move to the nearest icon that way (the grid wraps with the screen) */
  function invStep(dx, dy) {
    var cells = phone.cells || [], me0 = cells[phone.isel], best = -1, bd = 1e9;
    if (!me0) return;
    cells.forEach(function (c, i) {
      if (i === phone.isel) return;
      var ox = c.x - me0.x, oy = c.y - me0.y;
      if (dy ? oy * dy <= 4 : (Math.abs(oy) > 4 || ox * dx <= 0)) return;
      var d = dy ? Math.abs(oy) * 4 + Math.abs(ox) : Math.abs(ox);
      if (d < bd) { bd = d; best = i; }
    });
    if (best >= 0) { phone.isel = best; phone.imsg = ''; }
  }
  function tickInv(up, dn, lf, rt, a) {
    var es = invEntries();
    if (phone.act >= 0) {
      var acts = es[phone.isel] ? invInfo(es[phone.isel]).acts : [];
      if (!acts.length) { phone.act = -1; drawPhone(); return; }
      if (lf || up) { phone.act = (phone.act + acts.length - 1) % acts.length; drawPhone(); }
      if (rt || dn) { phone.act = (phone.act + 1) % acts.length; drawPhone(); }
      if (a) runInv(es[phone.isel], phone.act);
      return;
    }
    /* ▲ ▼ past the top or bottom row scrolls on, to what's under the grid */
    if (lf || rt || up || dn) {
      var was = phone.isel; invStep(lf ? -1 : rt ? 1 : 0, up ? -1 : dn ? 1 : 0);
      phone.iend = (up || dn) && phone.isel === was;
      if (!phone.iend) drawPhone();
    }
    if (phone.iend && (held.up || held.down)) scrollHeld(); else phone.iend = false;
    if (a && es[phone.isel] && invInfo(es[phone.isel]).acts.length) { phone.act = 0; drawPhone(); }
  }
  function drawInv(scr) {
    var MF = window.MF, SH = window.MFShops, I = window.MFIcons, es = invEntries(), box = document.createElement('div'); box.className = 'pinv';
    if (phone.isel >= es.length) phone.isel = Math.max(0, es.length - 1);
    var top = document.createElement('div'); top.className = 'itop';
    var C = window.MFCombat, inHand = C ? C.wielded(s) : 'fists';
    top.textContent = MF.fmtJ(MF.joules(s)) + ' · ✊ ' + (inHand === 'fists' ? 'fists' : C.WEAPONS[inHand].name.replace(/^an? /, '')) + ' · 🎒 ' + SH.carried(s) + ' / ' + SH.cap(s) + 'kg' + (SH.load(s) > SH.FROZEN ? ' · too heavy to move' : SH.load(s) > 1 ? ' · overloaded' : '');
    box.appendChild(top);
    var cellsEl = [];
    function cell(e, i) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'icell' + (i === phone.isel ? ' sel' : '');
      b.appendChild(I.canvas(e.key, 36, SH));
      var n = ((s.items || {})[e.key] || 0) + ((s.res || {})[e.key] || 0);
      if (n > 1) { var c = document.createElement('b'); c.textContent = n; b.appendChild(c); }
      if (C && C.wielded(s) === e.key) { b.classList.add('held'); var hd = document.createElement('i'); hd.textContent = '✊'; b.appendChild(hd); }
      b.setAttribute('aria-label', invInfo(e).name);
      /* tap once to look, tap again for what you can do */
      b.addEventListener('click', function (ev) { ev.preventDefault(); phone.act = phone.isel === i && invInfo(e).acts.length ? 0 : -1; phone.isel = i; phone.imsg = ''; drawPhone(); });
      cellsEl[i] = b;
      return b;
    }
    var lab = document.createElement('div'); lab.className = 'ilab'; lab.textContent = '🔒 SAFE · a mugging leaves these alone'; box.appendChild(lab);
    var safeRow = document.createElement('div'); safeRow.className = 'igrid isafe';
    var nsafe = 0;
    for (var j = 0; j < MF.SAFE_SLOTS; j++) {
      if (es[j] && es[j].safe) { safeRow.appendChild(cell(es[j], j)); nsafe++; }
      else { var em = document.createElement('span'); em.className = 'icell empty'; safeRow.appendChild(em); }
    }
    box.appendChild(safeRow);
    var lab2 = document.createElement('div'); lab2.className = 'ilab'; lab2.textContent = 'CARRYING'; box.appendChild(lab2);
    var grid = document.createElement('div'); grid.className = 'igrid';
    for (j = nsafe; j < es.length; j++) grid.appendChild(cell(es[j], j));
    if (es.length === nsafe) { var none = document.createElement('p'); none.className = 'inone'; none.textContent = nsafe ? 'nothing else.' : 'nothing yet.'; grid.appendChild(none); }
    box.appendChild(grid);
    var e = es[phone.isel];
    if (e) {
      var inf = invInfo(e), det = document.createElement('div'); det.className = 'idet';
      var nm = document.createElement('b'); nm.textContent = inf.name + (inf.n > 1 ? ' x' + inf.n : '') + (e.safe ? ' 🔒' : ''); det.appendChild(nm);
      if (inf.note || inf.kg) { var nt = document.createElement('div'); nt.className = 'inote'; nt.textContent = [inf.note, inf.kg ? inf.kg + 'kg each' : ''].filter(Boolean).join(' · '); det.appendChild(nt); }
      if (inf.what) { var wh = document.createElement('div'); wh.textContent = inf.what; det.appendChild(wh); }
      var row = document.createElement('div'); row.className = 'iacts';
      inf.acts.forEach(function (ac, i) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'iact' + (i === phone.act ? ' sel' : ''); b.textContent = ac[0];
        b.addEventListener('click', function (ev) { ev.preventDefault(); phone.act = i; runInv(e, i); });
        row.appendChild(b);
      });
      if (inf.acts.length) det.appendChild(row);
      box.appendChild(det);
    }
    if (phone.imsg) { var mg = document.createElement('div'); mg.className = 'imsg'; mg.textContent = phone.imsg; box.appendChild(mg); }
    if (atBoat()) {
      var hb = document.createElement('button'); hb.type = 'button'; hb.className = 'iact'; hb.textContent = 'BOAT HOLD';
      hb.addEventListener('click', function (ev) { ev.preventDefault(); closePhone(); openHold(); });
      box.appendChild(hb);
    }
    if (SH.FISH && Object.keys(s.fishlog || {}).length) { var fl = document.createElement('div'); fl.className = 'inote'; fl.textContent = 'fish log: ' + Object.keys(s.fishlog).length + ' of ' + Object.keys(SH.FISH).length + ' kinds'; box.appendChild(fl); }
    scr.appendChild(box);
    phone.cells = cellsEl.map(function (b) { return b ? { x: b.offsetLeft + b.offsetWidth / 2, y: b.offsetTop + b.offsetHeight / 2 } : { x: -1e6, y: -1e6 }; });
  }

  /* ── the ID app: you, your level and level-up pick (ID), your vitals,
     your traits, and (DEV key only, for now) the perk trees.
     ◀ ▶ switch tab, ▲ ▼ pick, A choose; everything can be tapped too ── */
  function isDev() { try { return !!localStorage.getItem('exiled.owner'); } catch (e) { return false; } }
  function idTabs() { return isDev() ? ['id', 'vitals', 'traits', 'contacts', 'perks'] : ['id', 'vitals', 'traits', 'contacts']; }
  /* the rows A can act on in this tab: [label, run] */
  function idRows() {
    var LV = window.MFLevel, MF = window.MF, rows = [];
    if (!LV) return rows;
    if (phone.tab === 'id' && LV.picks(s) > 0) Object.keys(MF.CORE).forEach(function (k) {
      var c = MF.CORE[k];
      rows.push([c.icon + ' ' + c.name.toUpperCase() + '  ' + MF.maxOf(s, k) + ' → ' + (MF.maxOf(s, k) + MF.CORE_STEP), function () { if (LV.pickCore(MF, s, k)) { drawBody(); if (api.save) api.save(); } }]);
    });
    if (phone.tab === 'perks') Object.keys(LV.TRAITS).forEach(function (t) {
      LV.tree(t, true).forEach(function (id) {
        var p = LV.PERKS[id], why = LV.blocked(s, id);
        rows.push([(LV.has(s, id) ? '■ ' : why ? '□ ' : '▶ ') + LV.TRAITS[t].short + ' ' + p.name + ' · lv ' + p.need, function () { if (LV.take(s, id) && api.save) api.save(); }, p.what + (why && !LV.has(s, id) ? ' (' + why + ')' : ''), !why]);
      });
    });
    return rows;
  }
  function tickId(up, dn, lf, rt, a) {
    var tabs = idTabs(), i = Math.max(0, tabs.indexOf(phone.tab)), rows = idRows();
    if (lf || rt) { phone.tab = tabs[(i + (rt ? 1 : tabs.length - 1)) % tabs.length]; phone.isel = 0; drawPhone(); return; }
    if ((up || dn) && rows.length) { phone.isel = (phone.isel + (dn ? 1 : rows.length - 1)) % rows.length; drawPhone(); }
    if (!rows.length) scrollHeld();
    if (a && rows[phone.isel]) { rows[phone.isel][1](); phone.isel = Math.min(phone.isel, Math.max(0, idRows().length - 1)); drawPhone(); }
  }
  function drawId(scr) {
    var LV = window.MFLevel, MF = window.MF, box = document.createElement('div'); box.className = 'pid';
    var tabs = idTabs();
    if (tabs.indexOf(phone.tab) < 0) phone.tab = 'id';
    var head = document.createElement('div'); head.className = 'ptabs';
    tabs.forEach(function (t) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = t.toUpperCase();
      if (t === phone.tab) b.className = 'on';
      b.addEventListener('click', function (e) { e.preventDefault(); phone.tab = t; phone.isel = 0; drawPhone(); });
      head.appendChild(b);
    });
    box.appendChild(head);
    function line(cls, text) { var d = document.createElement('div'); if (cls) d.className = cls; d.textContent = text; box.appendChild(d); return d; }
    function bar(frac, cls) { var b = document.createElement('span'); b.className = 'xbar' + (cls ? ' ' + cls : ''); var f = document.createElement('i'); f.style.width = Math.max(0, Math.min(100, Math.round(100 * frac))) + '%'; b.appendChild(f); box.appendChild(b); }
    function gauge(icon, name, v, max, cls) {
      var r = document.createElement('div'); r.className = 'vrow';
      var n = document.createElement('span'); n.textContent = icon + ' ' + name; r.appendChild(n);
      var q = document.createElement('b'); q.textContent = Math.round(v) + '/' + max; r.appendChild(q);
      box.appendChild(r); bar(v / max, cls);
    }
    function rows() {
      idRows().forEach(function (r, i) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'crow' + (i === phone.isel ? ' sel' : '') + (r[3] === false ? ' dim' : '');
        b.textContent = r[0];
        if (r[2]) { var w = document.createElement('small'); w.textContent = r[2]; b.appendChild(w); }
        b.addEventListener('click', function (e) { e.preventDefault(); phone.isel = i; r[1](); drawPhone(); });
        box.appendChild(b);
      });
    }
    if (!LV) { line('who', s.player.handle || 'stranger'); scr.appendChild(box); return; }
    if (phone.tab === 'id') {
      var i = LV.info(s), pk = LV.picks(s), pts = LV.points(s);
      line('who', (s.player.handle || 'stranger') + (s.player.origin ? ' · ' + s.player.origin + (s.player.power ? ' (' + s.player.power.toUpperCase() + ')' : '') + (s.player.side ? ' (' + window.MF.SIDE[s.player.side].name + ')' : '') : ''));
      line('lv', 'LVL ' + i.level);
      bar(i.need ? i.into / i.need : 1);
      line('', i.need ? i.into + ' / ' + i.need + ' EXP to LVL ' + (i.level + 1) : 'max level');
      if (pk) { line('up', 'LEVEL UP! raise one' + (pk > 1 ? ' (' + pk + ' to pick)' : '') + ':'); rows(); }
      line('pts', 'perk points: ' + pts + (pts && !isDev() ? ' · the trees open soon' : ''));
    } else if (phone.tab === 'vitals') {
      var b = s.body, SH = window.MFShops;
      Object.keys(MF.CORE).forEach(function (k) { var c = MF.CORE[k]; gauge(c.icon, c.pool, MF.vital(s, k), MF.maxOf(s, k), k); });
      if (MF.ibc(s)) gauge('🔋', MF.ibcCore(s).name + (charging() ? ' · charging' : ''), b.food, 100, 'sta');
      else { gauge('🍞', 'food', b.food, 100, 'food'); gauge('💧', 'drink', b.drink, 100, 'drink'); }
      var cg = MF.stage(s), bt = MF.bodyTemp(s);
      line('vrow', '🌡 body ' + bt.toFixed(1) + '°C' + (cg ? ' · ' + cg.name : ' · fine') + ' · feels ' + feltNow() + '° here');
      var bd = MF.band(s), wl = MF.worn(s);
      line('vrow', '🧥 ' + ((s.player.look && s.player.look.top) || 'tee') + (wl ? ' + ' + SH.GEAR[wl].name.replace(/^(a|an) /, '') : '') + ' · fine from ' + Math.round(bd[0]) + '° to ' + Math.round(bd[1]) + '°');
      line('vrow', '🎒 load ' + SH.carried(s) + ' / ' + SH.cap(s) + 'kg');
      if (s.items && s.items.flashlight) line('vrow', '🔦 flashlight ' + Math.round(100 * s.torch / SH.GEAR.flashlight.secs) + '%' + (s.torchOff ? ' · off' : torchLit ? ' · lit' : ' · on'));
      if (b.buff && b.buffT > 0) line('buff', b.buff + ' · ' + Math.ceil(b.buffT / 60) + 'm left');
    } else if (phone.tab === 'traits') {
      Object.keys(LV.TRAITS).forEach(function (t) {
        var ti = LV.traitInfo(s, t), r = document.createElement('div'); r.className = 'vrow';
        var n = document.createElement('span'); n.textContent = LV.TRAITS[t].short + ' ' + LV.TRAITS[t].name; r.appendChild(n);
        var q = document.createElement('b'); q.textContent = 'lv ' + ti.level; r.appendChild(q);
        box.appendChild(r); bar(ti.need ? ti.into / ti.need : 1, 'trait');
      });
    } else if (phone.tab === 'contacts') {
      var who = (window.MF_DATA && window.MF_DATA.who) || {}, ks = Object.keys(s.met || {});
      if (!ks.length) line('', 'no one yet.');
      ks.forEach(function (k) { var r = document.createElement('div'); r.className = 'vrow'; var n = document.createElement('span'); n.textContent = who[k] || k; r.appendChild(n); var q = document.createElement('b'); q.textContent = 'since ' + s.met[k]; r.appendChild(q); box.appendChild(r); });
    } else if (phone.tab === 'perks') {
      line('pts', 'perk points: ' + LV.points(s) + ' · DEV: draft trees');
      rows();
    }
    scr.appendChild(box);
  }
  /* the hud's warning opens straight onto VITALS */
  function openVitals() {
    if (!phone) { if (talkBox || mini || counter || table || fainting) return; openPhone(); }
    phone.tab = 'vitals'; openApp('id');
  }
  /* ── fog of war: the MAP shows only what you've had on screen. the world
     is cut into FOG_C x FOG_C tile cells, one bit each, kept in the save as
     base64 (s.fog). every step clears the cells round the view ── */
  var FOG_C = 8, FOG_W = Math.ceil(M.W / FOG_C), FOG_H = Math.ceil(M.H / FOG_C), fogBits = null, fogFor = null;
  function fogLoad() {
    var n = Math.ceil(FOG_W * FOG_H / 8);
    if (fogBits && fogFor === s) return fogBits;
    fogFor = s;
    fogBits = new Uint8Array(n);
    try {
      var raw = atob(s.fog || '');
      if (raw.length === n) for (var i = 0; i < n; i++) fogBits[i] = raw.charCodeAt(i);
    } catch (e) {}
    return fogBits;
  }
  function fogSave() { var b = fogBits, out = ''; for (var i = 0; i < b.length; i += 4096) out += String.fromCharCode.apply(null, b.subarray(i, i + 4096)); s.fog = btoa(out); }
  function fogged(x, y) {
    var c = Math.floor(y / FOG_C) * FOG_W + Math.floor(x / FOG_C), b = fogLoad();
    return !(b[c >> 3] & (1 << (c & 7)));
  }
  function reveal(x, y) {
    if (!s) return;
    var b = fogLoad(), hx = (VW >> 1) + 2, hy = (VH >> 1) + 2, any = false;
    var c0 = Math.max(0, Math.floor((x - hx) / FOG_C)), c1 = Math.min(FOG_W - 1, Math.floor((x + hx) / FOG_C));
    var r0 = Math.max(0, Math.floor((y - hy) / FOG_C)), r1 = Math.min(FOG_H - 1, Math.floor((y + hy) / FOG_C));
    for (var r = r0; r <= r1; r++) for (var c = c0; c <= c1; c++) {
      var k = r * FOG_W + c;
      if (!(b[k >> 3] & (1 << (k & 7)))) { b[k >> 3] |= 1 << (k & 7); any = true; }
    }
    if (any) { fogSave(); cityCv = null; }
  }
  /* ── the map app: three layers, each one draggable and zoomable ──
     drag / hold the arrows to pan, wheel / pinch / A / + to zoom in, - out,
     ◎ ME back to you. nova city zooms all the way to the street */
  /* your boat on the map, where she's tied up (not while you're in her or
     carrying her: then she's where you are) */
  function boatPin(layer) {
    if (!s.boat || me.sail || s.boat.x < 0 || s.boat.moor === 'carried' || fogged(s.boat.x, s.boat.y)) return null;
    if (layer === undefined) layer = phone.layer;
    if (layer === 1) return [s.boat.x + 0.5, s.boat.y + 0.5];
    return window.MFRegion.toPx(window.MFWorldMap.toMap(s.boat.x + 0.5, s.boat.y + 0.5));
  }
  function mapContent(layer) {
    var at = mapPos();
    if (layer === 1) return { w: city.W, h: city.H, here: [at.x + 0.5, at.y + 0.5] };
    var G = window.MFRegion;
    return { w: G.W, h: G.H, here: G.toPx(window.MFWorldMap.toMap(at.x + 0.5, at.y + 0.5)) };
  }
  function drawMap() {
    var scr = $('wPhoneScreen'), wrap = document.createElement('div'); wrap.className = 'pmap';
    var head = document.createElement('div'); head.className = 'lvl';
    var tabs = document.createElement('span'); tabs.className = 'zoom';
    MAP_LAYERS.forEach(function (name, i) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = name.toUpperCase();
      if (i === phone.layer) b.className = 'on';
      b.addEventListener('click', function (e) { e.preventDefault(); setLayer(i); });
      tabs.appendChild(b);
    });
    var zoom = document.createElement('span'); zoom.className = 'zoom';
    [['−', function () { zoomMap(0.8); }], ['+', function () { zoomMap(1.25); }], ['◎ ME', function () { phone.c[phone.layer] = null; layoutMap(); }]].forEach(function (z) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = z[0];
      b.addEventListener('click', function (e) { e.preventDefault(); z[1](); });
      zoom.appendChild(b);
    });
    head.appendChild(tabs); head.appendChild(zoom); wrap.appendChild(head);
    var view = document.createElement('div'); view.className = 'view'; view.id = 'wMapView';
    var stage = document.createElement('div'); stage.className = 'stage'; stage.id = 'wMapStage'; view.appendChild(stage);
    wrap.appendChild(view);
    scr.appendChild(wrap);
    if (phone.layer === 1) {
      stage.appendChild(cityCanvas());
      var ov = document.createElement('canvas'); ov.id = 'wMapOverlay'; ov.width = city.W; ov.height = city.H; stage.appendChild(ov);
    } else {
      stage.appendChild(regionCanvas());
    }
    var bp = boatPin();
    if (bp) { var bd = document.createElement('span'); bd.className = 'pin'; bd.id = 'wMapBoat'; bd.title = s.boat.name || 'your boat'; bd.appendChild(document.createElement('span')).className = 'boatpin'; stage.appendChild(bd); }
    var dot = document.createElement('span'); dot.className = 'pin'; dot.id = 'wMapDot'; dot.appendChild(document.createElement('span')).className = 'here'; stage.appendChild(dot);
    mapGestures(view);
    layoutMap(); setTimeout(layoutMap, 300);
    if (phone.layer === 1) drawOverlay();
    $('wPhoneHint').textContent = 'drag or arrows: move · wheel, pinch, A or +: zoom · ◎ ME: you · B: back';
  }
  function setLayer(i) { phone.layer = i; drawPhone(); }
  /* place the stage: the content scaled to fit, times the zoom, centred on c */
  function layoutMap() {
    var view = $('wMapView'), stage = $('wMapStage'), L2 = phone && phone.layer, ct = view && mapContent(L2);
    if (!view || !stage || !ct) return;
    var r = view.getBoundingClientRect(), fit = Math.min(r.width / ct.w, r.height / ct.h), z = phone.zoom[L2], sc = fit * z;
    var c = phone.c[L2] || ct.here.slice();
    var tx = r.width / 2 - c[0] * sc, ty = r.height / 2 - c[1] * sc;
    /* keep the map on the screen */
    tx = ct.w * sc <= r.width ? (r.width - ct.w * sc) / 2 : Math.min(0, Math.max(r.width - ct.w * sc, tx));
    ty = ct.h * sc <= r.height ? (r.height - ct.h * sc) / 2 : Math.min(0, Math.max(r.height - ct.h * sc, ty));
    phone.c[L2] = [(r.width / 2 - tx) / sc, (r.height / 2 - ty) / sc];
    phone.scale = sc; phone.tx = tx; phone.ty = ty;
    stage.style.width = ct.w + 'px'; stage.style.height = ct.h + 'px';
    stage.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + sc + ')';
    var dot = $('wMapDot');
    dot.style.left = ct.here[0] + 'px'; dot.style.top = ct.here[1] + 'px';
    dot.style.transform = 'scale(' + (1 / sc) + ')';
    var bd = $('wMapBoat'), bp = bd && boatPin(L2);
    if (bd && bp) { bd.style.left = bp[0] + 'px'; bd.style.top = bp[1] + 'px'; bd.style.transform = 'scale(' + (1 / sc) + ')'; }
  }
  function panMap(dx, dy) {
    var c = phone.c[phone.layer];
    if (!c || !phone.scale) return;
    phone.c[phone.layer] = [c[0] + dx / phone.scale, c[1] + dy / phone.scale];
    layoutMap();
  }
  /* zoom by f, keeping the point under (sx, sy) where it is (default: the middle) */
  function zoomMap(f, sx, sy) {
    var view = $('wMapView'), L2 = phone.layer;
    if (!view || !phone.scale) return;
    var r = view.getBoundingClientRect();
    if (sx === undefined) { sx = r.width / 2; sy = r.height / 2; }
    var px = (sx - phone.tx) / phone.scale, py = (sy - phone.ty) / phone.scale;
    var z = Math.max(1, Math.min(ZOOM_MAX[L2], phone.zoom[L2] * f));
    var s2 = phone.scale * z / phone.zoom[L2];
    phone.zoom[L2] = z;
    phone.c[L2] = [px + (r.width / 2 - sx) / s2, py + (r.height / 2 - sy) / s2];
    layoutMap();
  }
  /* drag with a mouse or a finger, pinch with two, the wheel zooms */
  function mapGestures(view) {
    var pts = {}, last = null;
    function pos(e) { var r = view.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
    view.addEventListener('pointerdown', function (e) { e.preventDefault(); try { view.setPointerCapture(e.pointerId); } catch (x) {} pts[e.pointerId] = pos(e); last = null; });
    view.addEventListener('pointermove', function (e) {
      if (!pts[e.pointerId]) return;
      var p0 = pts[e.pointerId], p1 = pos(e), ids = Object.keys(pts);
      pts[e.pointerId] = p1;
      if (ids.length === 1) panMap(p0[0] - p1[0], p0[1] - p1[1]);
      else if (ids.length === 2) {
        var a2 = pts[ids[0]], b2 = pts[ids[1]], d = Math.hypot(a2[0] - b2[0], a2[1] - b2[1]);
        if (last) zoomMap(d / last, (a2[0] + b2[0]) / 2, (a2[1] + b2[1]) / 2);
        last = d;
      }
    });
    function up(e) { delete pts[e.pointerId]; last = null; }
    view.addEventListener('pointerup', up); view.addEventListener('pointercancel', up);
    view.addEventListener('wheel', function (e) { e.preventDefault(); var p2 = pos(e); zoomMap(e.deltaY < 0 ? 1.15 : 1 / 1.15, p2[0], p2[1]); }, { passive: false });
  }
  /* + and -, 1 2 3 for the layers, while the map is open */
  document.addEventListener('keydown', function (e) {
    if (!phone || phone.app !== 'map') return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomMap(1.25); }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomMap(0.8); }
    else if (e.key === '1' || e.key === '2') { e.preventDefault(); setLayer(+e.key - 1); }
  });
  /* close in on the city: who's about (shopkeepers green, players violet) */
  function drawOverlay() {
    var ov = $('wMapOverlay');
    if (!ov) return;
    var g = ov.getContext('2d');
    g.clearRect(0, 0, ov.width, ov.height);
    if (phone.zoom[2] < 4 || inside) return;
    cityNpcs.forEach(function (n) { if (fogged(n.x, n.y)) return; g.fillStyle = n.vend || n.store || n.shop || n.game ? '#7cffb2' : '#dce3ff'; g.fillRect(n.x, n.y, 1, 1); });
    if (L) L.list().forEach(function (o) { if (fogged(o.x, o.y)) return; g.fillStyle = '#b9a8ff'; g.fillRect(o.x, o.y, 1, 1); });
    var at = mapPos(); $('wMapDot').style.left = (at.x + 0.5) + 'px'; $('wMapDot').style.top = (at.y + 0.5) + 'px';
  }
  function mapPos() { return inside ? doorOf(inside.id) : { x: me.x, y: me.y }; }
  function tileColour(w, k) {
    var t = w.tile[k], p = pal(w.dist[k]);
    return t === T.DEEP ? '#0a1834' : t === T.SHALLOW ? '#123563' : t === T.SAND ? '#76664a' : t === T.MAINLAND ? '#14301c' : t === T.BRIDGE ? '#5a4a70'
      : t === T.BUILDING ? p.roof2 : t === T.ROAD ? p.road : t === T.GRASS ? p.grass : t === T.TREE ? p.tree : t === T.LANDMARK ? '#ffd36a'
      : t === T.WALL ? p.wall : t === T.FLOOR || t === T.CHECK ? p.road : t === T.MAT ? '#7a2e54' : p.ground;
  }
  var cityCv = null, regionCv = null;
  /* drawn once, the first time it is opened (the font has loaded by then) */
  function regionCanvas() {
    if (!regionCv) { regionCv = document.createElement('canvas'); window.MFRegion.draw(regionCv); }
    var copy = document.createElement('canvas'); copy.width = regionCv.width; copy.height = regionCv.height;
    var g = copy.getContext('2d');
    g.drawImage(regionCv, 0, 0);
    var G = window.MFRegion, Q = 4, b = fogLoad();
    var mask = document.createElement('canvas'); mask.width = Math.ceil(G.W / Q); mask.height = Math.ceil(G.H / Q);
    var mg = mask.getContext('2d'); mg.fillStyle = '#000';
    var cs = Math.max(1, FOG_C / 5.5 * G.P / Q);  /* a cell in region px (5.5 tiles a map unit) */
    for (var k = 0; k < FOG_W * FOG_H; k++) {
      if (!(b[k >> 3] & (1 << (k & 7)))) continue;
      var tx = (k % FOG_W + 0.5) * FOG_C, ty = (Math.floor(k / FOG_W) + 0.5) * FOG_C;
      var pp = G.toPx(window.MFWorldMap.toMap(tx, ty));
      mg.fillRect(pp[0] / Q - cs * 0.75, pp[1] / Q - cs * 0.75, cs * 1.5, cs * 1.5);
    }
    var fog = document.createElement('canvas'); fog.width = G.W; fog.height = G.H;
    var fg = fog.getContext('2d');
    fg.fillStyle = '#05060b'; fg.fillRect(0, 0, G.W, G.H);
    /* scaled up smooth, so the edge of what you know is soft */
    fg.globalCompositeOperation = 'destination-out'; fg.imageSmoothingEnabled = true;
    fg.drawImage(mask, 0, 0, G.W, G.H);
    g.globalAlpha = 0.94; g.drawImage(fog, 0, 0); g.globalAlpha = 1;
    return copy;
  }
  function cityCanvas() {
    if (!cityCv) {
      cityCv = document.createElement('canvas'); cityCv.width = city.W; cityCv.height = city.H;
      var g = cityCv.getContext('2d'), img = g.createImageData(city.W, city.H);
      var seen = s ? s.mapSeen : {};
      for (var k = 0; k < city.W * city.H; k++) {
        var vis = !fogged(k % city.W, Math.floor(k / city.W));
        var c = parseInt(tileColour(city, k).slice(1), 16);
        /* unknown ground: near black, a faint dither so it reads as fog */
        var fog = vis ? 1 : ((k % city.W + Math.floor(k / city.W)) & 1) ? 0.07 : 0.1;
        img.data[k * 4] = (c >> 16) * fog; img.data[k * 4 + 1] = ((c >> 8) & 255) * fog; img.data[k * 4 + 2] = (c & 255) * fog; img.data[k * 4 + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      g.font = 'bold 9px monospace'; g.textAlign = 'center';
      D.forEach(function (d) {
        if (!(s && s.mapSeen[d.id])) return;
        g.fillStyle = 'rgba(0,0,0,.6)'; g.fillText(d.name, d.cx + 1, d.cy + 1); g.fillStyle = '#f4f6ff'; g.fillText(d.name, d.cx, d.cy);
      });
    }
    var copy = document.createElement('canvas'); copy.width = cityCv.width; copy.height = cityCv.height; copy.getContext('2d').drawImage(cityCv, 0, 0);
    return copy;
  }

  /* ── the tables: casino.js plays, this deals ──────────────
     left/right sets the stake, up/down picks a play, A plays it, B leaves
     (not in the middle of a blackjack hand). everything can be tapped */
  var table = null, tPrev = {};
  var SYM = { seven: '7', bolt: '⚡', knife: '†', ghost: '☺', bar: 'BAR', cherry: '♥' };
  var RBET = [['red', 'RED'], ['black', 'BLACK'], ['odd', 'ODD'], ['even', 'EVEN'], ['low', '1-18'], ['high', '19-36'], ['dozen1', '1-12'], ['dozen2', '13-24'], ['dozen3', '25-36'], ['zero', 'ZERO 35:1']];
  function openTable(game, house) {
    var C = window.MFCasino, h = C.HOUSES[house];
    table = { game: game, house: house, bet: h.min, sel: 0, msg: '', view: '', hand: null };
    tPrev = { up: !!held.up, down: !!held.down, left: !!held.left, right: !!held.right, b: !!held.b };
    pressedA = false;
    if (game === 'lotto') claimTickets();
    $('wTable').hidden = false;
    drawTable();
  }
  function closeTable() { table = null; $('wTable').hidden = true; }
  function tableActions() {
    var g = table.game;
    if (g === 'slots') return [['spin', 'SPIN']];
    if (g === 'dice') return [['high', 'HIGH (8-12)'], ['low', 'LOW (2-6)'], ['seven', 'SEVEN 4:1']];
    if (g === 'roulette') return RBET;
    if (g === 'lotto') return [['ticket', 'QUICK PICK ' + window.MF.fmtJ(window.MFCasino.HOUSES[table.house].ticket)]];
    if (table.hand && !table.hand.done) return [['hit', 'HIT'], ['stand', 'STAND']].concat(table.hand.player.length === 2 ? [['double', 'DOUBLE']] : []);
    return [['deal', 'DEAL']];
  }
  function stake() {
    var r = window.MFCasino.play(window.MF, s, table.house, table.bet);
    if (!r.ok) { table.msg = r.why + '.'; return false; }
    wallet('-' + window.MF.fmtJ(table.bet));
    return true;
  }
  function won(x, why) {
    var MF = window.MF, C = window.MFCasino, paid = C.payOut(MF, s, table.bet * x);
    table.msg = (paid > table.bet ? 'win! +' + MF.fmtJ(paid) : paid === table.bet ? 'stake back.' : paid ? 'a little back: ' + MF.fmtJ(paid) : 'no luck.') + (why ? ' ' + why : '');
    if (paid) wallet('+' + MF.fmtJ(paid));
  }
  function tablePlay(act) {
    var C = window.MFCasino, MF = window.MF, g = table.game;
    if (g === 'lotto') {
      var price = C.HOUSES[table.house].ticket;
      if (!MF.spend(s, price)) { table.msg = 'not enough joules.'; return drawTable(); }
      var nums = C.quickPick(Math.random);
      if (!s.lotto) s.lotto = [];
      s.lotto.push({ day: today(), nums: nums, house: table.house });
      wallet('-' + MF.fmtJ(price));
      table.msg = 'ticket ' + nums.join(' ') + '. drawn tomorrow. come back to collect.';
    } else if (g === 'blackjack') {
      if (act === 'deal') { if (!stake()) return drawTable(); table.hand = C.bj.deal(table.bet, Math.random); }
      else if (act === 'hit') C.bj.hit(table.hand);
      else if (act === 'stand') C.bj.stand(table.hand);
      else if (act === 'double') {
        if (!MF.spend(s, table.bet)) { table.msg = 'not enough to double.'; return drawTable(); }
        wallet('-' + MF.fmtJ(table.bet)); C.bj.double(table.hand);
      }
      if (table.hand.done) {
        var h = table.hand, paid = C.payOut(MF, s, h.paid);
        if (paid) wallet('+' + MF.fmtJ(paid));
        table.msg = h.result + (paid ? '. +' + MF.fmtJ(paid) : '.');
      } else table.msg = '';
      table.sel = 0;
    } else {
      if (!stake()) return drawTable();
      if (g === 'slots') { var line = C.slots(Math.random); table.view = line.map(function (x) { return '[' + SYM[x] + ']'; }).join(' '); won(C.pays(line)); }
      else if (g === 'dice') { var roll = C.dice(Math.random); table.view = 'rolled ' + roll[0] + ' + ' + roll[1] + ' = ' + (roll[0] + roll[1]); won(C.diceWin(act, roll)); }
      else if (g === 'roulette') {
        var n = C.roulette(Math.random);
        table.view = 'the ball lands on ' + n + ' ' + C.colour(n);
        won(act === 'zero' ? C.rouletteWin('number', n, 0) : C.rouletteWin(act, n));
      }
    }
    if (api.save) api.save();
    drawTable();
  }
  /* yesterday's tickets: drawn, paid, gone */
  function claimTickets() {
    var C = window.MFCasino, MF = window.MF, day = today(), keep = [], lines = [], total = 0;
    (s.lotto || []).forEach(function (t) {
      if (t.day >= day || t.house !== table.house) { keep.push(t); return; }
      var draw = C.lottoDraw(t.day), x = C.lottoWin(t.nums, draw), paid = x * C.HOUSES[t.house].ticket;
      total += paid;
      lines.push(t.nums.join('') + ' vs ' + draw.join('') + (paid ? ' +' + MF.fmtJ(paid) : ''));
    });
    s.lotto = keep;
    if (total) { MF.earn(s, total); wallet('+' + MF.fmtJ(total)); }
    table.msg = lines.length ? 'your tickets: ' + lines.join(', ') + '.' : 'draws happen at midnight. tickets pay out here the day after.';
    if (api.save) api.save();
  }
  function tickTable() {
    function edge(k) { var e = !!held[k] && !tPrev[k]; tPrev[k] = !!held[k]; return e; }
    var up = edge('up'), dn = edge('down'), lf = edge('left'), rt = edge('right'), b = edge('b'), a = pressedA;
    pressedA = false;
    var h = window.MFCasino.HOUSES[table.house], acts = tableActions(), step = table.house === 'grand' ? 100 : 5;
    if (b) { if (table.hand && !table.hand.done) { table.msg = 'finish the hand first.'; return drawTable(); } return closeTable(); }
    if (lf || rt) {
      if (!(table.hand && !table.hand.done)) { table.bet = Math.max(h.min, Math.min(h.max, table.bet + (rt ? step : -step))); drawTable(); }
    }
    if (up && acts.length) { table.sel = (table.sel + acts.length - 1) % acts.length; drawTable(); }
    if (dn && acts.length) { table.sel = (table.sel + 1) % acts.length; drawTable(); }
    if (a && acts[table.sel]) tablePlay(acts[table.sel][0]);
  }
  function drawTable() {
    var C = window.MFCasino, MF = window.MF, h = C.HOUSES[table.house], g = table.game, acts = tableActions();
    if (table.sel >= acts.length) table.sel = 0;
    $('wTableT').textContent = h.name + ' · ' + { slots: 'SLOTS', blackjack: 'BLACKJACK', roulette: 'ROULETTE', dice: 'HIGH-LOW DICE', lotto: 'LOTTERY' }[g];
    var view = table.view;
    if (g === 'blackjack' && table.hand) {
      var hd = table.hand, hide = !hd.done;
      view = 'dealer: ' + (hide ? hd.dealer[0] + ' ??' : hd.dealer.join(' ') + ' (' + C.bj.total(hd.dealer) + ')') + '\nyou:    ' + hd.player.join(' ') + ' (' + C.bj.total(hd.player) + ')';
    }
    if (g === 'lotto') view = 'today\'s tickets: ' + ((s.lotto || []).filter(function (t) { return t.day === today() && t.house === table.house; }).map(function (t) { return t.nums.join(''); }).join(', ') || 'none') + '\nthree right pays 250x. two pays 8x. one gets your money back.';
    $('wTableV').textContent = view || ' ';
    $('wTableBet').textContent = g === 'lotto' ? 'ticket ' + MF.fmtJ(h.ticket) : 'stake ' + MF.fmtJ(table.bet) + '  (' + MF.fmtJ(h.min) + '-' + MF.fmtJ(h.max) + ')';
    var list = $('wTableActs'); list.innerHTML = '';
    acts.forEach(function (ac, i) {
      var bt = document.createElement('button'); bt.type = 'button'; bt.className = 'crow' + (i === table.sel ? ' sel' : ''); bt.textContent = ac[1];
      bt.addEventListener('click', function (e) { e.preventDefault(); table.sel = i; tablePlay(ac[0]); });
      list.appendChild(bt);
    });
    $('wTableM').textContent = table.msg;
  }
  function tableButtons() {
    $('wTableX').addEventListener('click', function () { if (table && !(table.hand && !table.hand.done)) closeTable(); });
    $('wTableLess').addEventListener('click', function () { if (!table || (table.hand && !table.hand.done)) return; var h = window.MFCasino.HOUSES[table.house]; table.bet = Math.max(h.min, table.bet - (table.house === 'grand' ? 100 : 5)); drawTable(); });
    $('wTableMore').addEventListener('click', function () { if (!table || (table.hand && !table.hand.done)) return; var h = window.MFCasino.HOUSES[table.house]; table.bet = Math.min(h.max, table.bet + (table.house === 'grand' ? 100 : 5)); drawTable(); });
  }

  /* ── the gathering games ─────────────────────────────────── */
  var mini = null, prevL = false, prevR = false, prevB = false;
  function startMini(p) {
    mini = { pile: p, g: window.MFMini.create(p.kind, null, tired ? { harder: 1.25 } : null), end: 0 };
    prevL = !!held.left; prevR = !!held.right; prevB = !!held.b; pressedA = false;
    $('wMini').hidden = false; $('wMini').className = 'wmini k-' + p.kind;
    $('wMiniT').textContent = mini.g.title;
    drawMini();
  }
  function closeMini() { mini = null; $('wMini').hidden = true; }
  function cast(tx, ty, rod) {
    var SH = window.MFShops, zone = M.fishZone(world, tx, ty), lvl = SH.TOOLS[rod].level, cb = me.sail ? SH.crewBonus(s) : { luck: 0, ease: 1 };
    var id = SH.pickFish(zone, Math.random, lvl, new Date().getHours(), cb.luck), f = SH.FISH[id];
    mini = { fish: id, zone: zone, rod: rod, g: window.MFMini.create('fish', null, { hard: SH.TIER_HARD[f.tier] * (tired ? 1.2 : 1), ease: (lvl >= 2 ? 0.75 : lvl ? 0.85 : 1) * (window.MF.buff(s, 'steady line') ? 0.75 : 1) * cb.ease }), end: 0 };
    prevL = !!held.left; prevR = !!held.right; prevB = !!held.b; pressedA = false;
    $('wMini').hidden = false; $('wMini').className = 'wmini k-fish';
    $('wMiniT').textContent = 'FISH · ' + SH.ZONES[zone].name + ' · rod ' + SH.rodLeft(s, rod) + '/' + SH.TOOLS[rod].dur;
    drawMini();
  }
  function landFish(now) {
    var SH = window.MFShops, f = SH.FISH[mini.fish], g = mini.g, msg;
    if (g.score >= 1) {
      var first = !(s.fishlog || {})[mini.fish];
      s.items[mini.fish] = (s.items[mini.fish] || 0) + 1;
      if (!s.fishlog) s.fishlog = {};
      s.fishlog[mini.fish] = (s.fishlog[mini.fish] || 0) + 1;
      wallet('+1 ' + f.name.replace(/^(a|an) /, ''));
      exp('fish', { tier: f.tier });
      msg = (g.perfect ? 'clean catch! ' : 'caught ') + f.name + (f.tier === 'rare' || f.tier === 'legendary' ? ' (' + f.tier + '!)' : '') + (first ? ' · new' : '');
      if (api && api.save) api.save();
    } else msg = { spooked: 'too soon. it swam off.', missed: 'missed the bite.', snapped: 'the line snapped.' }[g.why] || 'it got away.';
    /* the rod takes it either way; worse when it goes wrong */
    var worn = SH.wearRod(s, mini.rod, g.score >= 1 ? 'caught' : g.why);
    if (worn.broke) { msg += ' and your rod snaps in half. it\'s gone.'; mini.end = now + 2400; }
    else if (worn.left <= 5) msg += ' (rod: ' + worn.left + (worn.left === 1 ? ' use' : ' uses') + ' left)';
    if (api && api.save) api.save();
    $('wMiniH').textContent = msg;
    mini.end = Math.max(mini.end, now + 1600);
  }
  function tickMini(dt, now) {
    var inp = { a: pressedA, hold: !!held.a, left: !!held.left && !prevL, right: !!held.right && !prevR }, b = !!held.b && !prevB;
    pressedA = false; prevL = !!held.left; prevR = !!held.right; prevB = !!held.b;
    if (mini.end) { if (now > mini.end) closeMini(); return; }
    if (b) { closeMini(); return; }
    window.MFMini.step(mini.g, dt, inp);
    drawMini();
    if (!mini.g.done) return;
    if (mini.fish) return landFish(now);
    var n = window.MFMini.amount(mini.pile.n, mini.g) + (window.MF.buff(s, 'sharp eye') ? 1 : 0);
    collect(mini.pile, n, mini.g.perfect ? 'PERFECT' : mini.g.score >= 1 ? 'NICE' : mini.g.score > 0.4 ? 'OK' : '');
    $('wMiniH').textContent = (mini.g.perfect ? 'perfect! ' : mini.g.score >= 1 ? 'nice. ' : mini.g.score > 0.4 ? 'not bad. ' : 'rough. ') + '+' + n;
    mini.end = now + 1100;
  }
  function drawMini() {
    var g = mini.g, zone = $('wMiniZone'), mark = $('wMiniMark'), track = $('wMiniTrack'), lanes = $('wMiniLanes');
    track.hidden = g.kind === 'fruit'; lanes.hidden = g.kind !== 'fruit';
    var hint = g.hint + '  ·  B: leave it';
    if (g.kind === 'fish') {
      /* the bar fills as you reel it in; the marker is the line's tension */
      zone.style.left = '0%'; zone.style.width = g.progress + '%';
      mark.hidden = g.phase !== 'reel'; mark.style.left = Math.min(100, g.tension) + '%';
      track.className = 'mtrack' + (g.tension > 70 ? ' taut' : '');
      if (!mini.end) $('wMiniH').textContent = (g.phase === 'reel' ? 'tension ' + Math.round(g.tension) + '  ·  ' : '') + g.hint + '  ·  B: walk away';
      return;
    }
    if (g.kind === 'timber') {
      zone.style.left = g.zone[0] + '%'; zone.style.width = (g.zone[1] - g.zone[0]) + '%';
      mark.hidden = false; mark.style.left = g.pos + '%';
      hint = 'swing ' + Math.min(g.swings + 1, g.of) + ' of ' + g.of + '  ·  ' + hint;
    } else if (g.kind === 'fibre') {
      zone.style.left = '0%'; zone.style.width = g.meter + '%'; mark.hidden = true;
      hint = Math.max(0, g.time).toFixed(1) + 's  ·  ' + hint;
    } else if (g.kind === 'scrap') {
      zone.style.left = g.zone[0] + '%'; zone.style.width = (g.zone[1] - g.zone[0]) + '%';
      mark.hidden = false; mark.style.left = Math.min(100, g.meter) + '%';
      hint = 'tries ' + g.tries + '  ·  ' + hint;
    } else {
      var html = '';
      g.drops.forEach(function (d) {
        if (d.done || d.y < 0) return;
        html += '<span class="fr" style="left:' + (d.lane * 33.3 + 12) + '%;top:' + d.y + '%"></span>';
      });
      html += '<span class="bk" style="left:' + (g.basket * 33.3 + 4) + '%"></span>';
      lanes.innerHTML = html;
      hint = g.caught + ' caught  ·  ' + hint;
    }
    if (!mini.end) $('wMiniH').textContent = hint;
  }
  var PILE = {
    timber: function (g, x, y) { px(g, OUT, x + 2, y + 7, 12, 7); px(g, '#8a5a32', x + 3, y + 8, 10, 2); px(g, '#6a4422', x + 3, y + 11, 10, 2); px(g, '#c8a878', x + 3, y + 8, 2, 2); px(g, '#c8a878', x + 3, y + 11, 2, 2); },
    fibre:  function (g, x, y) { px(g, OUT, x + 4, y + 4, 8, 11); px(g, '#c8b878', x + 5, y + 5, 6, 9); px(g, '#8a7a48', x + 5, y + 9, 6, 1); px(g, '#e8d898', x + 6, y + 5, 1, 4); },
    scrap:  function (g, x, y) { px(g, OUT, x + 3, y + 7, 10, 7); px(g, '#8a92a6', x + 4, y + 8, 4, 3); px(g, '#5a6070', x + 8, y + 9, 4, 4); px(g, '#c8ccd8', x + 5, y + 8, 1, 1); px(g, '#c4473a', x + 9, y + 10, 2, 1); },
    fruit:  function (g, x, y) { px(g, OUT, x + 4, y + 6, 8, 8); px(g, '#ff8a3a', x + 5, y + 7, 6, 6); px(g, '#ffd36a', x + 6, y + 8, 2, 2); px(g, '#3fd06a', x + 7, y + 4, 2, 3); }
  };
  function drawPiles(cx, cy, now) {
    pilesNow().forEach(function (p) {
      var sx = p.x * TS - cx, sy = p.y * TS - cy;
      if (sx < -TS || sy < -TS || sx > VW * TS || sy > VH * TS) return;
      (PILE[p.kind] || PILE.scrap)(ctx, sx, sy - (Math.floor(now / 500 + p.x) % 2));
    });
  }
  function pickUp() {
    gather();
    var left = looseNow();
    for (var i = 0; i < left.length; i++) {
      if (left[i].x !== me.x || left[i].y !== me.y) continue;
      s.found.got[left[i].id] = 1; window.MF.earn(s, left[i].n);
      wallet('+' + window.MF.fmtJ(left[i].n));
      if (api && api.save) api.save();
      return;
    }
  }
  function wallet(gain) {
    $('wJ').textContent = window.MF.fmtJ(window.MF.joules(s));
    if (!gain) return;
    var t = $('wJGain'); t.textContent = gain;
    t.classList.remove('on'); void t.offsetWidth; t.classList.add('on');
  }
  /* exp for one go at something (level.js SOURCES), shown under the purse:
     the trait it trained, or the level-up (picked in the phone's ID app) */
  function exp(source, d) {
    var LV = window.MFLevel;
    if (!LV) return null;
    var r = LV.award(s, source, d), t = $('wXPGain'), short = LV.TRAITS[r.trait].short;
    if (!r.xp) return r;
    t.textContent = r.up ? 'LEVEL ' + r.level + '! · phone › ID' : r.tup ? short + ' ' + r.tlevel + '!' : '+' + r.xp + ' ' + short;
    t.classList.toggle('up', r.up > 0 || r.tup > 0);
    t.classList.remove('on'); void t.offsetWidth; t.classList.add('on');
    return r;
  }
  /* a dropped joule: a little bolt that winks */
  var BOLT = ['..YY', '.YY.', 'YYYY', '.YY.', 'YY..'];
  function drawLoose(cx, cy, now) {
    looseNow().forEach(function (j) {
      var sx = j.x * TS - cx, sy = j.y * TS - cy;
      if (sx < -TS || sy < -TS || sx > VW * TS || sy > VH * TS) return;
      var bob = Math.floor(now / 300 + j.x) % 2, lit = Math.floor(now / 150 + j.y) % 8 === 0;
      px(ctx, 'rgba(0,0,0,.35)', sx + 5, sy + 12, 6, 1);
      BOLT.forEach(function (r, y) {
        for (var x = 0; x < 4; x++) if (r.charAt(x) === 'Y') px(ctx, OUT, sx + 5 + x, sy + 4 + y - bob, 3, 3);
      });
      BOLT.forEach(function (r, y) {
        for (var x = 0; x < 4; x++) if (r.charAt(x) === 'Y') px(ctx, lit ? '#ffffff' : '#ffe97c', sx + 6 + x, sy + 5 + y - bob);
      });
    });
  }

  /* ── district cards ──────────────────────────────────────── */
  var VDS = { id: 'vistadelsol', name: 'VISTADELSOL', sub: 'the beaches and islands // past the shore' };
  function enterDistrict(di) {
    if ((di < 0 && di !== -2) || di === district) return;
    district = di;
    var d = di === -2 ? VDS : D[di], c = $('wCard');
    if (s && d.id) { s.mapSeen[d.id] = 1; regionCv = null; cityCv = null; }
    if (L) L.setRoom(d.id);
    $('wCardImg').hidden = di === -2;
    if (di !== -2) $('wCardImg').setAttribute('src', 'places/' + d.id + '.jpg');
    $('wCardImg').setAttribute('alt', d.name);
    $('wCardName').textContent = d.name; $('wCardSub').textContent = d.sub;
    c.hidden = false; c.classList.remove('out'); void c.offsetWidth; c.classList.add('in');
    card.until = performance.now() + 2600;
  }

  /* ── the loop ────────────────────────────────────────────── */
  var SPEED = 4.5;                                   /* tiles a second; B doubles it */
  /* from standing, a tap only turns you; a press held this long walks.
     once walking, a held direction keeps going with no wait */
  var TURN_MS = 130, pressAt = 0, walking = false;
  /* ── the dash: a tap of B. a burst of tiles the way you face, untouchable
     for the length of it and a beat after (a hit that lands then is dodged,
     and dodging trains REF). stamina up front, then a breather ── */
  var DASH = { tap: 220, tiles: 2, speed: 4, iframes: 160, cd: 650, sta: 8 };
  var dashLeft = 0, dashDir = 'down', dashReady = 0, dodgeUntil = 0, dodged = false, ghosts = [], ghostAt = 0;
  function dashTap() {
    var now = performance.now();
    if (talkBox || mini || counter || table || fainting || me.sail) return;
    if (now < dashReady || dashLeft || window.MFShops.load(s) > 1 || carrying()) return;
    if (tired || winded || !window.MF.strain(s, DASH.sta)) { float(me.x * TS - 2, me.y * TS - 10, 'winded', '#8a8f99'); return; }
    dashDir = me.dir; dashLeft = DASH.tiles; dodged = false;
    dashReady = now + DASH.cd; dodgeUntil = now + 1e9;
    var d = DIRS[dashDir];
    burst(me.x * TS + 8 - d[0] * 5, me.y * TS + 14, 5, ['#a89878', '#d8d4c8'], 30);
    drawSta(false);
  }
  function dashing() { return dashLeft > 0 || dodgeUntil > 1e8; }
  /* the next tile of a dash, once the step before it is done: a wall or a
     body ends it early. the beat of cover starts when the feet stop */
  function dashStep(now) {
    var d = DIRS[dashDir], nx = me.x + d[0], ny = me.y + d[1];
    if (dashLeft > 0 && !occupied(nx, ny)) { dashLeft--; me.dir = dashDir; step(nx, ny, dashDir); return; }
    dashLeft = 0; dodgeUntil = now + DASH.iframes;
  }
  /* a hit while you're untouchable: it whiffs, and REF learns from it once a dash */
  function dodge(now) {
    if (!(now < dodgeUntil)) return false;
    float(me.x * TS + 2, me.y * TS - 6, 'dodge', '#7cf5ff');
    if (!dodged) { dodged = true; exp('dodge', {}); }
    return true;
  }
  function face(dir) {
    if (me.dir === dir) return;
    me.dir = dir; s.world = here();
    if (L) L.moved(me.x, me.y, dir, sailKind());
  }
  var last = 0, npcTick = 0;
  var wakes = [], wakeAt = 0;
  function update(now) {
    var dt = Math.min(0.05, (now - (last || now)) / 1000); last = now;
    if (card.until && now > card.until) { $('wCard').classList.add('out'); card.until = 0; }
    body(dt, now);
    if (wiping(now)) { pressedA = false; return; }
    if (now < freezeUntil) return;
    if (fainting) return;
    if (naming) { pressedA = false; return; }
    /* a line that turns up while the phone is out (a nudge, a warning) is
       read first: the phone waits under it, or neither A nor B would reach it */
    if (phone && !talkBox) { tickPhone(now); return; }
    if (now - boatTick > 1000) { boatTick = now; boatWatch(); shareBoat(); pruneRiders(); crewPay(); }
    tickLater();
    if (mini) { tickMini(dt, now); return; }
    if (counter) { tickCounter(); return; }
    if (table) { tickTable(); return; }
    if (talkBox && talkBox.yes && talkBox.lines.length === 1 && held.b) { held.b = false; answer(false); }
    if (talkBox && talkBox.menu) {
      if (held.b && !menuPrev.b) { held.b = false; pickMenu(talkBox.menu.length - 1); }
      else { tickMenu(); if (pressedA) { pressedA = false; pickMenu(talkBox.sel); } }
    }
    if (pressedA) {
      pressedA = false;
      if (talkBox && talkBox.yes && talkBox.lines.length === 1) answer(true);
      else if (talkBox) nextLine();
      else if (me.sail && seaFire(now)) { /* a broadside */ }
      else if (!me.moving && !attackTap(now)) interact();
    }
    if (L) { L.step(dt, SPEED); online(now); }
    /* the others finish any step they're in, even while you talk */
    npcs.forEach(function (n) { if (n.moving) { n.t += dt * SPEED * (n.run ? 1.3 : 0.55); if (n.t >= 1) { n.moving = false; n.t = 0; n.run = false; } } });
    if (talkBox) return;
    if (me.ride) { tickRide(dt, now); return; }
    if (me.moving && me.sail && now - wakeAt > 70) {
      wakeAt = now;
      var wd = DIRS[me.dir];
      wakes.push({ x: (me.fx + (me.x - me.fx) * me.t) * TS + 8 - wd[0] * 7, y: (me.fy + (me.y - me.fy) * me.t) * TS + 10 - wd[1] * 6, d: wd, t0: now });
    }
    if (me.moving) {
      var heavy = !me.sail && (window.MFShops.load(s) > 1 || carrying());
      me.t += dt * SPEED * (me.sail ? (SAIL_SPEED[s.boat && s.boat.kind] || 1.4) * window.MFShops.crewBonus(s).speed : dashing() ? DASH.speed : heavy ? 0.25 : running() ? (window.MF.buff(s, 'fast feet') ? 2.5 : 2) : 1);
      if (dashing() && now - ghostAt > 30) { ghostAt = now; ghosts.push({ x: me.fx + (me.x - me.fx) * Math.min(1, me.t), y: me.fy + (me.y - me.fy) * Math.min(1, me.t), d: me.dir, step: me.step, t0: now }); }
      if (me.t >= 1) {
        me.moving = false; me.t = 0;
        if (inside) {
          s.world = here();
          if (world.tile[me.y * world.W + me.x] === T.MAT) goOut();
        } else {
          enterDistrict(world.dist[me.y * world.W + me.x]);
          s.world = here();
          if (!me.sail) pickUp();
        }
      }
    }
    if (!me.moving && dashing()) dashStep(now);
    if (!me.moving) {
      var dir = held.up ? 'up' : held.down ? 'down' : held.left ? 'left' : held.right ? 'right' : '';
      if (!dir) { pressAt = 0; walking = false; }
      else if (walking) tryMove(dir);
      else if (me.dir === dir && (!pressAt || now - pressAt >= TURN_MS)) { walking = true; tryMove(dir); }
      else {
        if (!pressAt) pressAt = now;
        face(dir);
        if (now - pressAt >= TURN_MS) { walking = true; tryMove(dir); }
      }
    }
    tickTalk(now);
    tickLure();
    tickEncounter(dt, now);
    tickLaw(dt, now);
    tickMobs(dt, now);
    tickSea(dt, now);
    tickCombo(now);
    tickScatter(now);
    /* the others wander a little, near where they stand */
    if (now - npcTick > 900) {
      npcTick = now;
      npcs.forEach(function (n) {
        if (n.still || n.moving || Math.random() < 0.6) return;
        var ks = Object.keys(DIRS), k = ks[Math.floor(Math.random() * 4)], d = DIRS[k];
        var nx = n.x + d[0], ny = n.y + d[1];
        n.dir = k;
        /* never further than roam from home, except on the way back (after running off) */
        var far = Math.max(Math.abs(nx - n.hx), Math.abs(ny - n.hy));
        if ((far > n.roam && far >= Math.max(Math.abs(n.x - n.hx), Math.abs(n.y - n.hy))) || occupied(nx, ny)) return;
        n.fx = n.x; n.fy = n.y; n.x = nx; n.y = ny; n.moving = true; n.t = 0; n.step ^= 1;
      });
    }
  }

  /* ── the street: foes that come for you (streets.js says who and when,
     combat.js does the maths). they turn up a few tiles off with a '!',
     walk you down and hit when they're next to you. double-tap A swings at
     whoever's next to you (it turns you to face them first). lose to a
     robber and you wake up with empty pockets, all but the safe slots ── */
  var mobs = [], spawnClock = -45, lastA = 0, swingFx = 0, hurtUntil = 0, floats = [], lostTo = null;
  var lureTold = false;
  var encounter = null, encClock = 0;
  /* the feel of a hit: a beat of freeze, a shake, sparks; a KO blinks out in a puff */
  var freezeUntil = 0, shake = { until: 0, amp: 0 }, sparks = [], downs = [];
  function jolt(ms, amp) { var t = performance.now(); if (t + ms > shake.until) { shake.until = t + ms; shake.amp = amp; } }
  var whites = new WeakMap();
  function whiteOf(img) {
    var c = whites.get(img);
    if (c) return c;
    c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    var g = c.getContext('2d'); g.drawImage(img, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
    whites.set(img, c);
    return c;
  }
  function burst(x, y, n, cols, speed) {
    var t = performance.now();
    for (var i = 0; i < n; i++) { var a = Math.random() * Math.PI * 2, v = speed * (0.6 + Math.random() * 0.6); sparks.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t0: t, col: cols[i % cols.length] }); }
    if (sparks.length > 60) sparks.splice(0, sparks.length - 60);
  }
  var DOUBLE_TAP = 380, SWING_CD = 330, GIVE_UP = 14, SIDE_SWING = 0.35, wonAt = 0;
  /* the combo: once a swing is out, every tap of A keeps it going (one
     too early waits for the arm to come back). slash, backhand, then a
     thrust that hits harder and shoves them two tiles; a gap ends it */
  var COMBO = ['slash', 'back', 'thrust'], COMBO_GAP = 450, COMBO_HOLD = 300, FINISH = 1.2;
  var comboN = 0, queuedA = 0, swingLog = [];
  var MOB_LOOK = {
    bandit:   { H: '#2a2a2a', S: '#b07a5a', C: '#5a4a3a', c: '#3a3020', P: '#2a2420', k: '#111', acc: 'glasses', A: '#14121c' },
    zombie:   { H: '#3a3a2a', S: '#7fa36a', C: '#4a4a3a', c: '#33332a', P: '#3a3020', k: '#111', E: '#ffe97c', m: '#5a2a2a' },
    skeleton: { H: '#e8e4d8', B: '#e8e4d8', S: '#e8e4d8', C: '#d8d4c8', c: '#b8b4a8', P: '#d8d4c8', k: '#111', hair: 'buzz' },
    rogueai:  { H: '#3a3f4a', S: '#8a92a6', C: '#2a2f3d', P: '#2a2f3d', k: '#111', E: '#ff3a4a', m: '#5a6378', hair: 'buzz' },
    vampire:  { H: '#14121c', S: '#e8e4f0', C: '#14121c', c: '#5a1020', P: '#14121c', k: '#000', E: '#ff3a4a', m: '#8a1a2a' },
    werewolf: { H: '#5a4632', B: '#5a4632', S: '#7a5e44', C: '#5a4632', P: '#4a3a2a', k: '#1a1410', E: '#ffe97c', fur: 1 },
    agent:    { H: '#14121c', S: '#e0b48a', C: '#e6e8f0', c: '#b8bcc8', P: '#14121c', k: '#000', hair: 'buzz', acc: 'glasses', A: '#111' },
    'law:npd':         { H: '#1a2a5a', S: '#c89a74', C: '#1f3a8a', c: '#16296a', P: '#14183a', k: '#000', hair: 'buzz', acc: 'glasses', A: '#0b0d1a' },
    'law:hashshashin': { H: '#0b0b10', B: '#0b0b10', S: '#a87a5a', C: '#14141c', c: '#7cffb2', P: '#0b0b10', k: '#000', E: '#7cffb2' }
  };
  /* gangs wear their colour; the troop and the revengers are apes */
  var APE_GANGS = { troop: 1, revengers: 1 };
  function mobLook(f, seed) {
    if (MOB_LOOK[f.id]) return MOB_LOOK[f.id];
    var base = f.sub === 'ape' || APE_GANGS[f.gang] ? crowdLook({ kind: 'ape', seed: seed }) : crowdLook({ seed: seed });
    var out = {}; for (var k in base) out[k] = base[k];
    if (f.colour) { out.C = f.colour; out.c = shade(f.colour, 0.7); }
    return out;
  }
  function mobAt(x, y) { for (var i = 0; i < mobs.length; i++) if (mobs[i].x === x && mobs[i].y === y) return mobs[i]; return null; }
  function zoneNow() { return window.MFStreets ? window.MFStreets.zone(world, me.x, me.y, inside, me.sail) : ''; }
  function float(x, y, text, col) { floats.push({ x: x, y: y, text: text, col: col || '#fff', t0: performance.now() }); if (floats.length > 12) floats.shift(); }
  function spawnFoe(zn, force) {
    var ST = window.MFStreets, C = window.MFCombat, LV = window.MFLevel, di = world.dist[me.y * world.W + me.x];
    var p = typeof force === 'string' ? { id: force, sub: '', level: 1 } : ST.pick({ s: s, MF: window.MF, A: A, zone: zn, district: di >= 0 ? D[di].id : '', dark: darkness(novaNow()), level: LV ? LV.level(s) : 1 }, Math.random);
    if (!p) return null;
    var f = C.foe(p.id, p.sub, p.level, Math.random, p.exact), seed = Math.floor(Math.random() * 1e9);
    for (var tries = 0; tries < 60; tries++) {
      var dx = Math.floor(Math.random() * 19) - 9, dy = Math.floor(Math.random() * 11) - 5, d = Math.abs(dx) + Math.abs(dy), x = me.x + dx, y = me.y + dy;
      if (d < 5 || d > 10 || x < 0 || y < 0 || x >= world.W || y >= world.H || occupied(x, y)) continue;
      if (ST.zone(world, x, y, inside, false) === '' || (zn === 'city') !== (world.dist[y * world.W + x] !== -2)) continue;
      var m = { f: f, x: x, y: y, fx: x, fy: y, t: 0, moving: false, dir: 'down', step: 0, cd: 1.2, hurt: 0, lunge: 0,
                speed: 2.2 + Math.min(2.5, f.ref * 0.12), look: mobLook(f, seed) };
      mobs.push(m);
      float(x * TS + 6, y * TS - 4, '!', '#ff4f5e');
      return m;
    }
    return null;
  }
  /* the foe next to you: the one you face, else any */
  function mobNear() {
    var d = DIRS[me.dir], m = mobAt(me.x + d[0], me.y + d[1]);
    if (m) return m;
    for (var k in DIRS) { m = mobAt(me.x + DIRS[k][0], me.y + DIRS[k][1]); if (m) return m; }
    return null;
  }
  function faceTo(dx, dy) { return Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'); }
  /* A with a foe beside you: a double tap swings, a single one just squares up */
  function attackTap(now) {
    /* the second tap of the swing that won it doesn't go through their pockets */
    if (now - wonAt < DOUBLE_TAP) return true;
    var m = mobNear();
    if (m && carrying()) { setDown(true); float(me.x * TS - 4, me.y * TS - 10, 'skiff down', '#c8a878'); return true; }
    if (!m) return civTap(now);
    me.dir = faceTo(m.x - me.x, m.y - me.y);
    if (swingFx && now < swingFx + SWING_CD) queuedA = now;
    else if (swingFx && now < swingFx + SWING_CD + COMBO_GAP) swingAt(m, now);
    else if (now - lastA < DOUBLE_TAP) { lastA = 0; swingAt(m, now); } else lastA = now;
    return true;
  }
  /* a tap that came while the arm was still out goes the moment it's back */
  function tickCombo(now) {
    if (!queuedA || now < swingFx + SWING_CD) return;
    var m = now - queuedA < COMBO_HOLD + SWING_CD && mobNear();
    queuedA = 0;
    if (m) { me.dir = faceTo(m.x - me.x, m.y - me.y); swingAt(m, now); }
  }
  function swingAt(m, now) {
    if (now < swingFx + SWING_CD) return;
    var C = window.MFCombat, LV = window.MFLevel, MF = window.MF, LAW = window.MFLaw, P = C.player(s, LV), r = C.strike(P, m.f), w = C.swing(s);
    comboN = swingFx && now < swingFx + SWING_CD + COMBO_GAP ? (comboN + 1) % COMBO.length : 0;
    swingFx = now; queuedA = 0;
    swingLog.push(COMBO[comboN]); if (swingLog.length > 8) swingLog.shift();
    var finish = COMBO[comboN] === 'thrust';
    if (finish && r.hit) r.dmg = Math.round(r.dmg * FINISH);
    /* unseen, a landed blow hits twice as hard; it has a chance to place
       you (a point-blank look), else it knows exactly where you are */
    var sneak = unaware(m) && !seen() && r.hit;
    if (sneak) r.dmg *= LAW.SNEAK;
    m.hits = (m.hits || 0) + 1;
    /* hit a passer-by who was busy with someone else: now it's you */
    m.foe = null;
    if (!sneak || Math.random() < LAW.spotChance(LV ? LV.traitLevel(s, 'stl') : 1, 1)) m.spot = true;
    if (m.civ && !m.struck) { m.struck = true; crime('assault', m.x, m.y, m.civ); }
    if (m.law && !m.struck) { m.struck = true; crime('officer', m.x, m.y, null, true); }
    if (w.broke) float(me.x * TS + 2, me.y * TS - 12, C.WEAPONS[w.key].name.replace(/^an? /, '') + ' breaks!', '#ffb02e');
    if (!r.hit) { float(m.x * TS + 2, m.y * TS - 6, 'miss', '#9aa0b8'); return; }
    m.f.hp -= r.dmg; m.hurt = now + 220; m.cd = Math.max(m.cd, 0.35); m.flash = now + 70;
    freezeUntil = now + (r.crit || finish ? 95 : 55);
    if (r.crit || finish) jolt(140, 1);
    var hd = DIRS[me.dir];
    burst(me.x * TS + 8 + hd[0] * 10, me.y * TS + 7 + hd[1] * 10, r.crit ? 9 : 5, r.crit ? ['#ffe97c', '#fff3b0', '#ffffff'] : ['#ffffff', '#dce3ff'], r.crit ? 70 : 50);
    float(m.x * TS + 3, m.y * TS - 6, (sneak ? 'SNEAK ' : r.crit ? 'CRIT ' : '') + r.dmg, sneak ? '#b9a8ff' : r.crit ? '#ffe97c' : '#fff');
    if (m.f.hp <= 0) return beaten(m, w.key, sneak);
    /* knocked back a tile, if there's room */
    var kx = m.x + Math.sign(m.x - me.x), ky = m.y + Math.sign(m.y - me.y);
    if ((kx !== m.x) !== (ky !== m.y) && !occupied(kx, ky)) {
      var k2x = kx + Math.sign(m.x - me.x), k2y = ky + Math.sign(m.y - me.y);
      if (finish && !occupied(k2x, k2y)) { kx = k2x; ky = k2y; }
      m.fx = m.x; m.fy = m.y; m.x = kx; m.y = ky; m.moving = true; m.t = finish ? 0 : 0.5;
    }
  }
  /* a win trains ATK; STL a little, or a lot when the eye never opened */
  function wonExp(m, unseen) {
    exp(unseen ? 'combat' : 'fight', { xp: m.f.xp });
    exp(unseen ? 'unseen' : 'combat', { xp: m.f.xp });
    if (unseen) float(me.x * TS - 4, me.y * TS - 16, 'unseen', '#b9a8ff');
  }
  function beaten(m, weapon, quiet) {
    var MF = window.MF;
    wonAt = performance.now();
    mobs = mobs.filter(function (o) { return o !== m; });
    var unseen = !!quiet && !seen();
    if (m.civ) return civFalls(m, weapon, unseen);
    if (m.law) crime(window.MFLaw.fall(weapon, Math.random) === 'dead' ? 'murder' : 'officer', m.x, m.y, null, true);
    downs.push({ x: m.x * TS, y: m.y * TS, img: sprite(m.look, m.dir, 0), t0: performance.now() });
    freezeUntil = performance.now() + 120; jolt(180, 1);
    if (m.f.joules > 0) {
      if (window.MFCombat.hack(s, MF)) { MF.earn(s, m.f.joules); wallet('+' + MF.fmtJ(m.f.joules)); float(me.x * TS - 4, me.y * TS - 16, 'chip cracked', '#7cf5ff'); }
      else float(me.x * TS - 4, me.y * TS - 16, 'chip locked', '#8a8f99');
    }
    wonExp(m, unseen);
    float(m.x * TS, m.y * TS - 8, m.f.name + ' down', '#7cffb2');
    if (api.save) api.save();
  }
  function mobHit(m, now) {
    var C = window.MFCombat, MF = window.MF, P = C.player(s, window.MFLevel), r = C.strike(m.f, { def: P.def, ref: P.ref, soak: P.soak });
    m.cd = 1.5 - Math.min(0.7, m.f.ref * 0.03); m.lunge = now + 150;
    if (dodge(now)) return false;
    if (!r.hit) { float(me.x * TS + 2, me.y * TS - 6, 'dodge', '#7cf5ff'); return false; }
    MF.hurt(s, r.dmg); hurtUntil = now + 260; jolt(220, 2); freezeUntil = now + 45;
    burst(me.x * TS + 8, me.y * TS + 8, 4, ['#ff4f5e', '#ffb0b8'], 40);
    if (m.f.drain) m.f.hp = Math.min(m.f.max, m.f.hp + Math.round(r.dmg * m.f.drain));
    float(me.x * TS + 3, me.y * TS - 6, '-' + r.dmg, '#ff4f5e');
    drawBody();
    if (s.body.health <= 0) { lose(m, now); return false; }
    return true;
  }
  function lose(m, now) {
    if (m.law) { lawDown = true; dropMobs(); floats = []; faint(now, true); return; }
    var took = m.f.robs ? window.MFCombat.rob(s, window.MF, m.f.hacks) : null;
    lostTo = { name: m.f.name, took: took, civ: !!m.civ, hacks: !!m.f.hacks };
    dropMobs(); floats = [];
    wallet();
    faint(now, true);
  }
  /* what you wake up to after a beating (wakeUp puts it first) */
  function lostLines() {
    var l = lostTo, MF = window.MF; lostTo = null;
    if (!l) return [];
    if (l.civ) return ['you picked the wrong fight.\nsomeone called it in before it got worse.'];
    if (!l.took) return ['a ' + l.name + ' left you for dead out there.\nwe got to you before anything else did.'];
    var n = 0; ['items', 'res'].forEach(function (b) { Object.keys(l.took[b]).forEach(function (k) { n += l.took[b][k]; }); });
    var kept = window.MF.safeKeys(s).length;
    var safe = kept ? ' the safe slots held.' : '';
    if (l.hacks) return ['a ' + l.name + ' jacked your chip before we found you.\n' + (l.took.joules ? MF.fmtJ(l.took.joules) : 'not a joule') + (n ? ' and ' + n + ' thing' + (n > 1 ? 's' : '') : '') + ' gone.' + safe];
    return ['a ' + l.name + ' went through your pockets before we found you.\n' + (n ? n + ' thing' + (n > 1 ? 's' : '') + ' gone.' : 'nothing worth taking.') + safe + '\nyour joules are on your chip. they couldn\'t touch them.'];
  }
  /* the first step of the shortest way round the walls to a tile next to
     you (or gx, gy), searched within CHASE tiles; null when there's no way */
  var CHASE = 16;
  function chaseStep(m, gx, gy) {
    if (gx === undefined) { gx = me.x; gy = me.y; }
    var span = CHASE * 2 + 1, ox = m.x - CHASE, oy = m.y - CHASE, from = new Int16Array(span * span).fill(-1);
    var start = CHASE * span + CHASE, q = [start], head = 0;
    from[start] = start;
    while (head < q.length) {
      var c = q[head++], cx = c % span, cy = (c / span) | 0, wx = cx + ox, wy = cy + oy;
      if (Math.abs(wx - gx) + Math.abs(wy - gy) === 1) {
        /* walk it back to the first step */
        while (from[c] !== start) c = from[c];
        if (c === start) return null;
        return [(c % span) - CHASE, ((c / span) | 0) - CHASE];
      }
      for (var k in DIRS) {
        var nx = cx + DIRS[k][0], ny = cy + DIRS[k][1];
        if (nx < 0 || ny < 0 || nx >= span || ny >= span) continue;
        var n = ny * span + nx;
        if (from[n] >= 0 || occupied(nx + ox, ny + oy)) continue;
        from[n] = c; q.push(n);
      }
    }
    return null;
  }
  /* ── being seen (law.js spotChance): hostiles and enforcers have to pick
     you out before they come for you; your stealth makes that harder. one
     that has you keeps you until you've been out of its sight a while, then
     goes to where it saw you last. the eye on the hud says if anyone has
     you. behind one (it faces away) you're much harder to pick out. a
     passer-by you squared up to always knows where you are ── */
  var sightT = 0;
  function watcher(m) { return !m.civ && !m.foe && !m.leaving; }
  function tickSight(dt) {
    var LAW = window.MFLaw, LV = window.MFLevel, stl = LV ? LV.traitLevel(s, 'stl') : 1, solid = function (x, y) { return M.solid(world, x, y); };
    sightT += dt;
    var look = sightT >= LAW.SPOT_EVERY;
    if (look) sightT = 0;
    mobs.forEach(function (m) {
      if (!watcher(m)) return;
      var d = Math.abs(m.x - me.x) + Math.abs(m.y - me.y), can = !inside && d <= LAW.SIGHT && LAW.clearShot(solid, m.x, m.y, me.x, me.y);
      var fd = DIRS[m.dir] || [0, 0], behind = fd[0] * (me.x - m.x) + fd[1] * (me.y - m.y) < 0;
      if (can && !m.spot && look && Math.random() < LAW.spotChance(stl, d, behind)) m.spot = true;
      if (!m.spot) return;
      m.lost = can ? 0 : (m.lost || 0) + dt;
      if (m.lost > LAW.LOSE) { m.spot = false; m.lost = 0; return; }
      m.lx = me.x; m.ly = me.y;
    });
  }
  /* didn't see it coming: a hostile or the law that hasn't picked you out,
     or a passer-by before the first blow */
  function unaware(m) { return watcher(m) ? !m.spot : !m.hits; }
  function seen() { return !inside && (helis.some(heliSees) || mobs.some(function (m) { return watcher(m) && m.spot; })); }
  /* not seen: head for where it saw you last, else drift about */
  function search(m, dt) {
    if (m.lx !== undefined && (m.x !== m.lx || m.y !== m.ly)) {
      var o = chaseStep(m, m.lx, m.ly);
      if (o) { m.fx = m.x; m.fy = m.y; m.x += o[0]; m.y += o[1]; m.moving = true; m.t = 0; m.step ^= 1; m.dir = faceTo(o[0], o[1]); return; }
    }
    m.lx = undefined;
    if (Math.random() > dt * 0.7) return;
    var ks = Object.keys(DIRS), k = ks[Math.floor(Math.random() * ks.length)], nx = m.x + DIRS[k][0], ny = m.y + DIRS[k][1];
    m.dir = k;
    if (M.solid(world, nx, ny) || occupied(nx, ny) || (nx === me.x && ny === me.y)) return;
    m.fx = m.x; m.fy = m.y; m.x = nx; m.y = ny; m.moving = true; m.t = 0; m.step ^= 1;
  }
  function tickLure() {
    var CO = window.MFCompanions; if (!CO) return;
    var active = CO.lureActive(s, novaNow().mins);
    if (active) { lureTold = false; return; }
    if (!lureTold && s.lure && s.lure.species) {
      lureTold = true;
      sayLater('lure:off', ['the scent faded.\nwhatever was drawn to it has moved on.']);
    }
  }
  /* ── step 4: a wild animal drawn by the lure ── */
  function spawnEncounter(species) {
    var CO = window.MFCompanions, ST = window.MFStreets;
    if (!CO || !ST) return null;
    var enc = CO.makeEncounter(species);
    if (!enc) return null;
    for (var tries = 0; tries < 80; tries++) {
      var dx = Math.floor(Math.random() * 15) - 7, dy = Math.floor(Math.random() * 11) - 5;
      var d = Math.abs(dx) + Math.abs(dy), x = me.x + dx, y = me.y + dy;
      if (d < 5 || d > 9 || x < 0 || y < 0 || x >= world.W || y >= world.H || occupied(x, y)) continue;
      var zn = ST.zone(world, x, y, false, false);
      var tile = world.tile[y * world.W + x];
      var adj = [[1,0],[-1,0],[0,1],[0,-1]].map(function (dd) {
        var nx = x + dd[0], ny = y + dd[1];
        return (nx >= 0 && ny >= 0 && nx < world.W && ny < world.H) ? world.tile[ny * world.W + nx] : -1;
      });
      if (!CO.habitatOk(species, zn, tile, adj, T)) continue;
      enc.x = x; enc.y = y; enc.fx = x; enc.fy = y;
      enc.t = 0; enc.moving = false; enc.dir = faceTo(me.x - x, me.y - y);
      enc.state = 'approach'; enc.cd = 1; enc.patience = 0;
      sayLater('enc:arrive', ['something rustles nearby.']);
      return enc;
    }
    return null;
  }
  function tickEncounter(dt, now) {
    var CO = window.MFCompanions; if (!CO) return;
    var ENC = CO.ENCOUNTER, active = CO.lureActive(s, novaNow().mins);
    if (!encounter && !active) { encClock = 0; return; }
    if (encounter && encounter.state === 'gone') { encounter = null; return; }
    if (!encounter && active) {
      encClock += dt;
      if (encClock >= ENC.CHECK) {
        encClock = 0;
        if (!mobs.length && Math.random() < ENC.CHANCE) encounter = spawnEncounter(active);
      }
      return;
    }
    if (!encounter) return;
    var e = encounter;
    var dist = Math.abs(e.x - me.x) + Math.abs(e.y - me.y);
    if (dist > ENC.GIVE_UP) { e.state = 'gone'; sayLater('enc:left', ['whatever was there slipped away.']); return; }
    if (swingFx && now - swingFx < 500 && dist <= ENC.SCARE) { e.state = 'flee'; e.fleeT = now; sayLater('enc:scare', ['it bolts.']); return; }
    for (var i = 0; i < mobs.length; i++) {
      if (Math.abs(mobs[i].x - e.x) + Math.abs(mobs[i].y - e.y) <= 3) { e.state = 'flee'; e.fleeT = now; sayLater('enc:scare', ['something spooked it.']); return; }
    }
    if (e.moving) { e.t += dt * (e.state === 'flee' ? 3 : 1.2); if (e.t >= 1) { e.moving = false; e.t = 0; } }
    if (e.state === 'flee') {
      if (now - e.fleeT > 2000) { e.state = 'gone'; return; }
      if (e.cd > 0) { e.cd -= dt; return; }
      if (!e.moving) {
        e.cd = 0.4;
        var fdx = e.x - me.x, fdy = e.y - me.y;
        var fd = Math.abs(fdx) >= Math.abs(fdy) ? [fdx > 0 ? 1 : -1, 0] : [0, fdy > 0 ? 1 : -1];
        var nx = e.x + fd[0], ny = e.y + fd[1];
        if (nx >= 0 && ny >= 0 && nx < world.W && ny < world.H && !M.solid(world, nx, ny)) {
          e.fx = e.x; e.fy = e.y; e.x = nx; e.y = ny; e.moving = true; e.t = 0; e.dir = faceTo(fd[0], fd[1]);
        }
      }
      return;
    }
    if (e.state === 'approach') {
      if (dist <= ENC.WATCH_DIST) {
        e.state = 'watch'; e.patience = 0; e.dir = faceTo(me.x - e.x, me.y - e.y);
        sayLater('enc:watch', ['a ' + CO.SPECIES[e.species].name + ' watches you from a few steps away.']);
        return;
      }
      if (dist <= 1) { e.state = 'flee'; e.fleeT = now; sayLater('enc:scare', ['too close! it bolts.']); return; }
      if (e.cd > 0) { e.cd -= dt; return; }
      if (!e.moving) {
        e.cd = ENC.APPROACH;
        var o = chaseStep(e, me.x, me.y);
        if (o) { e.fx = e.x; e.fy = e.y; e.x += o[0]; e.y += o[1]; e.moving = true; e.t = 0; e.dir = faceTo(o[0], o[1]); }
      }
      return;
    }
    if (e.state === 'watch' || e.state === 'ready') {
      e.dir = faceTo(me.x - e.x, me.y - e.y);
      if (e.state === 'watch') {
        e.patience += dt;
        if (e.patience >= ENC.PATIENCE) { e.state = 'ready'; sayLater('enc:ready', ['it settles. it\'s not going anywhere.']); }
      }
      if (dist > ENC.WATCH_DIST + 2) { e.state = 'approach'; e.cd = 0.5; }
    }
  }
  function encAt(x, y) { return encounter && encounter.state !== 'gone' && encounter.x === x && encounter.y === y ? encounter : null; }
  function scareEncounter(now) { if (encounter && encounter.state !== 'flee' && encounter.state !== 'gone') { encounter.state = 'flee'; encounter.fleeT = now; } }
  function tickMobs(dt, now) {
    var zn = zoneNow();
    tickBodies(now);
    if (!zn) { dropMobs(); return; }
    tickSight(dt);
    if (!(s.dev && s.dev.peace) && window.MFStreets) {
      spawnClock += dt;
      if (spawnClock >= window.MFStreets.CHECK[zn]) {
        spawnClock = 0;
        var di = world.dist[me.y * world.W + me.x];
        if (window.MFStreets.roll(zn, di >= 0 ? D[di].id : '', darkness(novaNow()), mobs.length, Math.random)) spawnFoe(zn);
      }
    }
    mobs.forEach(function (m) {
      m.cd -= dt;
      if (m.moving) { m.t += dt * m.speed; if (m.t >= 1) { m.moving = false; m.t = 0; } return; }
      /* gone from the street mid-tick (an arrest clears it) */
      if (m.dead || mobs.indexOf(m) < 0) return;
      /* a passer-by squaring up to a hostile: once it's gone, so are they */
      var foe = m.foe;
      if (foe && (foe.dead || mobs.indexOf(foe) < 0)) { m.gone = true; return; }
      var gx = foe ? foe.x : me.x, gy = foe ? foe.y : me.y, dx = gx - m.x, dy = gy - m.y, d = Math.abs(dx) + Math.abs(dy);
      if (d > GIVE_UP) { m.gone = true; return; }
      /* a hostile goes for whoever it passes that it would: always on the way
         to you, now and then even with you right there (SIDE_SWING) */
      if (m.law) return m.leaving || m.spot ? lawMove(m, d, dx, dy, now) : search(m, dt);
      var v = !foe && !m.civ && m.cd <= 0 ? victimNear(m) : null;
      if (v && (d !== 1 || Math.random() < SIDE_SWING)) { m.dir = faceTo(v.x - m.x, v.y - m.y); return mobOn(m, v, now); }
      if (watcher(m) && !m.spot) return search(m, dt);
      if (d === 1) { m.dir = faceTo(dx, dy); if (m.cd <= 0) { if (foe) brawl(m, foe, now); else mobHit(m, now); } return; }
      var o = chaseStep(m, gx, gy);
      if (o) { m.fx = m.x; m.fy = m.y; m.x += o[0]; m.y += o[1]; m.moving = true; m.t = 0; m.step ^= 1; m.dir = faceTo(o[0], o[1]); }
    });
    mobs.forEach(function (m) { if (m.gone && m.civ) backToCrowd(m); });
    mobs = mobs.filter(function (m) { return !m.gone; });
  }
  /* ── the crowd, when it comes to blows (law.js). double-tap A at a
     passer-by and they hit back. beaten, they lie there: knocked out, or
     dead if what you used could kill. A over them goes through their
     pockets. the knocked out get up; the dead are taken away, and in time
     someone new moves into the spot. a single A still just talks (it
     waits a beat for the second tap) ── */
  var bodies = [], gone = [], pendingTalk = null;
  function civTap(now) {
    var LAW = window.MFLaw, d = DIRS[me.dir], x = me.x + d[0], y = me.y + d[1];
    if (!LAW || inside || me.sail) return false;
    var n = npcs.filter(function (o) { return o.x === x && o.y === y; })[0];
    if (!n || !LAW.attackable(n)) return false;
    if (pendingTalk && pendingTalk.n === n && now - pendingTalk.at < DOUBLE_TAP) { pendingTalk = null; swingAt(provoke(n), now); return true; }
    pendingTalk = { n: n, at: now, x: me.x, y: me.y, dir: me.dir };
    return true;
  }
  /* no second tap: it was a hello after all */
  function tickTalk(now) {
    if (!pendingTalk || now - pendingTalk.at < DOUBLE_TAP) return;
    var p = pendingTalk; pendingTalk = null;
    if (!talkBox && !me.moving && me.x === p.x && me.y === p.y && me.dir === p.dir && npcs.indexOf(p.n) >= 0) interact();
  }
  /* a passer-by squares up: out of the crowd, into the fight */
  function provoke(n) {
    var LV = window.MFLevel, cap = Math.min(window.MFFoes.DANGER.city[1], (LV ? LV.level(s) : 1) + 1);
    cityNpcs.splice(cityNpcs.indexOf(n), 1);
    var f = n.f || window.MFLaw.civ(n, 1 + Math.floor(Math.random() * cap), Math.random);
    var m = { f: f, civ: n, x: n.x, y: n.y, fx: n.x, fy: n.y, t: 0, moving: false, dir: n.dir, step: 0, cd: 0.9, hurt: 0, lunge: 0,
              speed: 2.2 + Math.min(2.5, f.ref * 0.12), look: n.look === 'gen' ? crowdLook(n) : LOOKS[n.look] || LOOKS.local };
    mobs.push(m);
    return m;
  }
  /* ── a hostile and the street (law.js preys / brave): it hits the
     passers-by it would on its way to you. the brave hit back (a passer-by
     with a foe of their own), the rest run from it; if a passer-by goes
     down it's for good as often as the hostile kills (foes.js lethal) ── */
  function victimNear(m) {
    var LAW = window.MFLaw;
    for (var k in DIRS) {
      var x = m.x + DIRS[k][0], y = m.y + DIRS[k][1], c = mobAt(x, y);
      if (c && c.foe === m) return c;
      if (inside) continue;
      for (var i = 0; i < npcs.length; i++) { var n = npcs[i]; if (n.x === x && n.y === y && !n.moving && LAW.attackable(n) && LAW.preys(m.f, n)) return n; }
    }
    return null;
  }
  function civLevel() { var LV = window.MFLevel; return 1 + Math.floor(Math.random() * Math.min(window.MFFoes.DANGER.city[1], (LV ? LV.level(s) : 1) + 1)); }
  /* a hostile's blow at a passer-by: v is a crowd npc, or one already fighting it */
  function mobOn(m, v, now) {
    if (v.f && v.civ) return brawl(m, v, now);
    var LAW = window.MFLaw, C = window.MFCombat;
    if (!v.f) v.f = LAW.civ(v, civLevel(), Math.random);
    var r = C.strike(m.f, v.f);
    m.cd = 1.5 - Math.min(0.7, m.f.ref * 0.03); m.lunge = now + 150;
    if (!r.hit) { float(v.x * TS + 2, v.y * TS - 6, 'dodge', '#9aa0b8'); }
    else {
      v.f.hp -= r.dmg;
      burst(v.x * TS + 8, v.y * TS + 8, 4, ['#ff4f5e', '#ffb0b8'], 40);
      float(v.x * TS + 3, v.y * TS - 6, '-' + r.dmg, '#ffb0b8');
      if (v.f.hp <= 0) { cityNpcs.splice(cityNpcs.indexOf(v), 1); layBody(v, v.x, v.y, v.look === 'gen' ? crowdLook(v) : LOOKS[v.look] || LOOKS.local, LAW.dies(m.f.lethal, Math.random) === 'dead'); return; }
    }
    /* the brave square up; everyone else runs */
    if (LAW.brave(v)) { var c = provoke(v); c.foe = m; c.cd = 0.5; }
  }
  /* two fighters on the street that aren't you: a passer-by and a hostile */
  function brawl(a, b, now) {
    var LAW = window.MFLaw, C = window.MFCombat, r = C.strike(a.f, b.f);
    a.cd = 1.5 - Math.min(0.7, a.f.ref * 0.03); a.lunge = now + 150;
    if (!r.hit) { float(b.x * TS + 2, b.y * TS - 6, 'dodge', '#9aa0b8'); return; }
    b.f.hp -= r.dmg; b.hurt = now + 220; b.flash = now + 70;
    burst(b.x * TS + 8, b.y * TS + 8, 4, ['#ffffff', '#dce3ff'], 40);
    float(b.x * TS + 3, b.y * TS - 6, '-' + r.dmg, '#dce3ff');
    if (b.f.hp > 0) return;
    b.dead = true;
    mobs = mobs.filter(function (o) { return o !== b; });
    if (b.civ) { layBody(b.civ, b.x, b.y, b.look, LAW.dies(a.f.lethal, Math.random) === 'dead'); return; }
    /* a passer-by beat a hostile: it goes up in a puff, nobody's exp */
    downs.push({ x: b.x * TS, y: b.y * TS, img: sprite(b.look, b.dir, 0), t0: now });
    float(b.x * TS, b.y * TS - 8, b.f.name + ' down', '#7cffb2');
  }
  /* the ones a hostile would go for run from it; the brave hold their ground */
  var scatterAt = 0;
  function tickScatter(now) {
    var LAW = window.MFLaw;
    if (inside || !LAW || now - scatterAt < 260) return;
    scatterAt = now;
    var hostiles = mobs.filter(function (m) { return !m.civ && !m.dead; });
    if (!hostiles.length) return;
    npcs.forEach(function (n) {
      if (n.moving || LAW.brave(n) || !LAW.attackable(n)) return;
      var near = null, nd = 99;
      hostiles.forEach(function (m) { var d = Math.abs(m.x - n.x) + Math.abs(m.y - n.y); if (d < nd && LAW.preys(m.f, n)) { nd = d; near = m; } });
      if (!near || nd > LAW.FLEE) return;
      var best = null, bd = nd;
      for (var k in DIRS) {
        var nx = n.x + DIRS[k][0], ny = n.y + DIRS[k][1], d = Math.abs(near.x - nx) + Math.abs(near.y - ny);
        if (d > bd && !occupied(nx, ny)) { bd = d; best = k; }
      }
      if (!best) return;
      n.dir = best; n.fx = n.x; n.fy = n.y; n.x += DIRS[best][0]; n.y += DIRS[best][1]; n.moving = true; n.t = 0; n.step ^= 1; n.run = true;
    });
  }
  function layBody(n, x, y, look, dead) {
    var LAW = window.MFLaw;
    bodies.push({ n: n, x: x, y: y, dead: dead, at: performance.now(), pockets: LAW.pockets(n, Math.random), look: look });
    float(x * TS, y * TS - 8, (LAW.CIV[n.kind] || LAW.CIV.novan).name + (dead ? ' killed' : ' knocked out'), dead ? '#ff4f5e' : '#ffb02e');
  }
  /* ── the siren (law.js): a crime counts if anyone on the street saw it.
     out of the law's sight it winds down; caught, it's a fine at 1-2 and a
     cell at 3+ (the NCPD's, or on redrum the hashshashin's lockup) ── */
  function witnessed(x, y, victim) {
    var W = window.MFLaw.WITNESS, near = function (o) { return o !== victim && Math.abs(o.x - x) + Math.abs(o.y - y) <= W; };
    return cityNpcs.some(near) || mobs.some(function (m) { return m.civ && m.civ !== victim && near(m); });
  }
  function crime(kind, x, y, victim, sure) {
    var LAW = window.MFLaw, was = LAW.law(s).siren, seen = sure || witnessed(x, y, victim), now = LAW.commit(s, kind, seen);
    if (!seen) float(me.x * TS - 4, me.y * TS - 16, 'no witnesses', '#9aa0b8');
    else if (now > was) { float(me.x * TS - 2, me.y * TS - 16, 'SIREN ' + now, '#ff3a4a'); jolt(160, 1); }
    drawSiren();
    if (api.save) api.save();
    return seen;
  }
  var lawT = 0;
  function tickLaw(dt, now) {
    var LAW = window.MFLaw;
    if (!LAW) return;
    var was = LAW.law(s).siren;
    if (was) LAW.cool(s, dt, lawSees(), !!inside);
    tickEnforcers(dt, now);
    tickHelis(dt, now);
    tickCharges(now);
    if (LAW.law(s).siren !== was) { drawSiren(); if (api.save) api.save(); }
    else if (was && now - lawT > 400) { lawT = now; drawSiren(); }
  }
  function drawSiren() {
    var LAW = window.MFLaw, el = $('wSiren');
    if (!LAW || !el) return;
    var L = LAW.law(s);
    el.hidden = !L.siren;
    el.classList.toggle('cooling', L.siren > 0 && L.cool > 1);
    el.setAttribute('aria-label', 'wanted: ' + L.siren + ' of 5');
    [].forEach.call(el.children, function (i, k) { i.className = k < L.siren ? 'on' : ''; });
  }
  /* whose law you're under: hex's people on redrum, the NCPD everywhere else */
  function lawHere() { return (inside ? M.ROOMS[inside.id] && M.ROOMS[inside.id].d === 'redrum' : whereNow() === 'redrum' || (!novaOpen() && ne(me.x, me.y) > WALL_OUT)) ? 'redrum' : 'city'; }
  function arrest() {
    var LAW = window.MFLaw, MF = window.MF, where = lawHere(), by = LAW.JAILS[where].by, out = LAW.caught(s, MF, where, Date.now());
    if (!out.level) return '';
    dropMobs(); shots = []; drawSiren(); wallet(); if (phone) closePhone();
    talkBox = null; $('wTalk').hidden = true; held = {}; me.moving = false;
    var what = Object.keys(out.crimes).map(function (k) { return LAW.CRIMES[k].name + (out.crimes[k] > 1 ? ' x' + out.crimes[k] : ''); }).join(', ');
    if (!out.jail) {
      say([(where === 'redrum' ? 'a hashshashin steps out of nowhere and takes your wrist.\n' : 'an officer stops you. very politely.\n') + what + '.',
           (out.fine ? 'that\'s ' + MF.fmtJ(out.fine) + '. ' : '') + (out.owed ? 'you\'re ' + MF.fmtJ(out.owed) + ' short. we\'ll call it even. this once.' : where === 'redrum' ? 'hex says the street is square. stay that way.' : 'have a safe day.')], by);
      if (api.save) api.save();
      return 'fined ' + MF.fmtJ(out.fine);
    }
    var took = Object.keys(out.took).length;
    setDown(true);
    goIn(out.jail.room, { x: LAW.JAILS[where].cell.x, y: LAW.JAILS[where].cell.y, d: 'down' });
    say([(where === 'redrum' ? 'the hashshashin drag you into the lockup.\nthe cage shuts behind you.' : 'you come round in an NCPD holding cell.\nit\'s very clean.') + (took ? ' they kept your weapons.' : ''),
         what + '.\nsentence: ' + LAW.JAIL[out.level].mins + ' minutes. or bail, ' + MF.fmtJ(out.jail.bail) + '. ask at the bars.'], by);
    if (api.save) api.save();
    return 'jailed: ' + LAW.JAIL[out.level].mins + ' min';
  }
  function jailLeft() { var j = window.MFLaw && window.MFLaw.jailed(s, Date.now()); return j ? Math.ceil((j.until - Date.now()) / 1000) : 0; }
  function mmss(n) { return Math.floor(n / 60) + ':' + ('0' + n % 60).slice(-2); }
  /* the bars: from inside, wait it out or pay; once it's up, out you go */
  function atBars(m) {
    var LAW = window.MFLaw, MF = window.MF, inCell = me.y < m.y, by = lawHere() === 'redrum' ? 'HASHSHASHIN' : 'NCPD';
    function out() { LAW.release(s); me.x = m.x + 1; me.y = m.y + 1; me.dir = 'down'; s.world = here(); if (api.save) api.save(); }
    if (!inCell) return say([m.text]);
    var left = jailLeft();
    if (!left) { out(); return say([lawHere() === 'redrum' ? 'the cage swings open.\nget out. go on.' : 'the door buzzes open.\nyour sentence is served. please collect nothing on the way out.'], by); }
    ask([mmss(left) + ' left on your sentence.', 'pay bail, ' + MF.fmtJ(LAW.law(s).jail.bail) + '?'], function () {
      var r = LAW.bail(s, MF, Date.now());
      if (!r.ok) return say([r.why + '.\nyou don\'t have it. sit tight.'], by);
      wallet(); out();
      say(['bail paid. you\'re free to go.\ndon\'t make us do this again.'], by);
    });
  }
  /* DEV: the siren up or off, caught now, sentence over */
  function devLaw(act) {
    var LAW = window.MFLaw, L = LAW.law(s);
    if (act === 'siren') { L.siren = Math.min(5, L.siren + 1); L.cool = 0; L.fine += 40 * L.siren; L.crimes.assault = (L.crimes.assault || 0) + 1; }
    else if (act === 'siren0') { L.siren = 0; L.heat = 0; L.fine = 0; L.cool = 0; L.crimes = {}; }
    else if (act === 'caught') { var r = arrest(); return r || 'nobody wants you'; }
    else if (act === 'free') { if (L.jail.room) L.jail.until = 0; return 'sentence served: talk to the bars'; }
    drawSiren(); if (api.save) api.save();
    return 'siren ' + L.siren;
  }
  /* ── enforcers (law.js): the NPD in the city, hex's hashshashin on
     redrum. called in while the siren's on, a squad per level; they hold
     the siren while they can see you; up close they grab, from GUN_AT on
     they shoot. once the siren's off they stand down and go ── */
  var lawDown = false, callClock = 0, shots = [];
  function lawSees() {
    return !inside && (helis.some(heliSees) || mobs.some(function (m) { return m.law && !m.leaving && m.spot; }));
  }
  function tickEnforcers(dt, now) {
    var LAW = window.MFLaw, siren = LAW.law(s).siren, zn = zoneNow();
    if (!siren) { mobs.forEach(function (m) { if (m.law && !m.leaving) { m.leaving = now + 1500; float(m.x * TS, m.y * TS - 8, 'stand down', '#7cc8ff'); } }); return; }
    if (zn !== 'city') return;
    callClock += dt;
    var have = mobs.filter(function (m) { return m.law && !m.leaving; }).length;
    if (have >= LAW.SQUAD[siren] || mobs.length >= LAW.MAX_FIGHTERS || callClock < (have ? LAW.CALL_EVERY : 2)) return;
    callClock = 0;
    callIn(siren);
  }
  function callIn(siren) {
    var LAW = window.MFLaw, f = LAW.enforcer(lawHere(), siren), seed = Math.floor(Math.random() * 1e9);
    for (var tries = 0; tries < 80; tries++) {
      var dx = Math.floor(Math.random() * 25) - 12, dy = Math.floor(Math.random() * 17) - 8, d = Math.abs(dx) + Math.abs(dy), x = me.x + dx, y = me.y + dy;
      if (d < 8 || d > 13 || x < 0 || y < 0 || x >= world.W || y >= world.H || occupied(x, y) || world.dist[y * world.W + x] < 0) continue;
      var m = { f: f, law: f.law, x: x, y: y, fx: x, fy: y, lx: me.x, ly: me.y, t: 0, moving: false, dir: 'down', step: 0, cd: 1, hurt: 0, lunge: 0,
                speed: LAW.LAW_SPEED, look: MOB_LOOK[f.id] };
      mobs.push(m);
      float(x * TS + 4, y * TS - 4, '!', '#7cc8ff');
      return m;
    }
    return null;
  }
  function lawMove(m, d, dx, dy, now) {
    var LAW = window.MFLaw;
    if (m.leaving) { if (now > m.leaving) m.gone = true; return; }
    /* armed: shoot from range when there's a clear line */
    if (m.f.auto && !m.burst && m.cd <= 0 && d >= LAW.BLAST.min && d <= LAW.RANGE && Math.random() < LAW.BLAST.chance) { m.dir = faceTo(dx, dy); return lob(m, now); }
    if (m.f.armed && d > 1 && d <= LAW.RANGE && m.cd <= 0 && LAW.clearShot(function (x, y) { return M.solid(world, x, y); }, m.x, m.y, me.x, me.y)) {
      m.dir = faceTo(dx, dy); return shoot(m, now);
    }
    if (d === 1) { m.dir = faceTo(dx, dy); if (m.cd <= 0) grab(m, now); return; }
    /* armed ones keep their distance a little: no need to close past 3 */
    if (m.f.armed && d <= 3 && m.cd > 0) return;
    var o = chaseStep(m, me.x, me.y);
    if (o) { m.fx = m.x; m.fy = m.y; m.x += o[0]; m.y += o[1]; m.moving = true; m.t = 0; m.step ^= 1; m.dir = faceTo(o[0], o[1]); }
  }
  /* up close: a baton or a hand; a hit that lands may be the cuffs */
  function grab(m, now) {
    var LAW = window.MFLaw;
    if (mobHit(m, now) && Math.random() < LAW.GRAB) {
      float(me.x * TS - 2, me.y * TS - 14, 'CUFFED', '#7cc8ff');
      arrest();
    }
  }
  function shoot(m, now) {
    var AU = window.MFLaw.AUTO;
    m.lunge = now + 90;
    if (m.f.auto) { m.burst = (m.burst || 0) + 1; if (m.burst < AU.burst) m.cd = AU.gap; else { m.burst = 0; m.cd = AU.rest; } }
    else m.cd = 1.7;
    fire(m.x * TS + 8, m.y * TS + 7, m.f.gun, m.f.ref, now, m);
  }
  /* one round from (x0, y0) px at you: a tracer, and maybe a hit. by: who
     fired (a law mob, or a helicopter dressed as one) */
  function fire(x0, y0, gun, ref, now, by) {
    var C = window.MFCombat, MF = window.MF, P = C.player(s, window.MFLevel), r = C.strike({ pow: gun, ref: ref, crit: 0 }, { def: P.def, ref: P.ref, soak: P.soak });
    if (r.hit && dodge(now)) r.hit = false;
    shots.push({ x0: x0, y0: y0, x1: me.x * TS + 8 + (r.hit ? 0 : (Math.random() - 0.5) * 18), y1: me.y * TS + 7 + (r.hit ? 0 : (Math.random() - 0.5) * 18), t0: now });
    if (!r.hit) { float(me.x * TS + 2, me.y * TS - 6, 'miss', '#7cf5ff'); return; }
    MF.hurt(s, r.dmg); hurtUntil = now + 260; jolt(200, 2); freezeUntil = now + 40;
    burst(me.x * TS + 8, me.y * TS + 8, 5, ['#ff4f5e', '#ffe97c'], 50);
    float(me.x * TS + 3, me.y * TS - 6, '-' + r.dmg, '#ff4f5e');
    drawBody();
    if (s.body.health <= 0) lose(by, now);
  }
  /* ── the top of the siren (law.js HELIS / AUTO / BLAST): helicopters
     with a spotlight and a door gunner; at 5 the squad throws charges ── */
  var helis = [], charges = [], heliClock = 0;
  function meX() { return me.x * TS + 8; }
  function meY() { return me.y * TS + 8; }
  function heliSees(h) { var HL = window.MFLaw.HELI; return !h.leaving && Math.hypot(h.sx - meX(), h.sy - meY()) <= HL.spot * TS; }
  function tickHelis(dt, now) {
    var LAW = window.MFLaw, HL = LAW.HELI, siren = LAW.law(s).siren, want = zoneNow() === 'city' && !inside ? LAW.HELIS[siren] : 0;
    var up = helis.filter(function (h) { return !h.leaving; });
    up.slice(want).forEach(function (h) { h.leaving = true; });
    heliClock += dt;
    if (up.length < want && heliClock >= HL.call) {
      heliClock = 0;
      var side = Math.random() < 0.5 ? -1 : 1, kind = LAW.force(lawHere());
      helis.push({ x: meX() + side * 18 * TS, y: meY() - 9 * TS, sx: meX() + side * 6 * TS, sy: meY() - 3 * TS, ang: Math.random() * 6.28, cd: 2, burst: 0, kind: kind, face: -side });
      float(me.x * TS - 8, me.y * TS - 16, 'chopper inbound', '#7cc8ff');
    }
    helis.forEach(function (h) {
      /* the body circles you, lazily; the spotlight hunts for you on its own */
      h.ang += dt * 0.6;
      var tx = h.leaving ? h.x + h.face * 40 * TS : meX() + Math.cos(h.ang) * 2.5 * TS, ty = h.leaving ? h.y - 20 * TS : meY() - 2 * TS + Math.sin(h.ang) * 1.2 * TS;
      var dx = tx - h.x, dy = ty - h.y, dd = Math.hypot(dx, dy), v = HL.speed * TS * dt;
      if (dd > 1) { h.x += dx / dd * Math.min(v, dd); h.y += dy / dd * Math.min(v, dd); if (Math.abs(dx) > 4) h.face = dx > 0 ? 1 : -1; }
      var sx = meX() - h.sx, sy = meY() - h.sy, sd = Math.hypot(sx, sy), sv = HL.spotSpeed * TS * dt;
      if (sd > 1) { h.sx += sx / sd * Math.min(sv, sd); h.sy += sy / sd * Math.min(sv, sd); }
      if (h.leaving) { if (Math.hypot(h.x - meX(), h.y - meY()) > 30 * TS) h.gone = true; return; }
      /* in the light: the door gunner opens up, a burst at a time */
      h.cd -= dt;
      if (h.cd > 0 || !heliSees(h)) return;
      h.burst++;
      if (h.burst < HL.burst) h.cd = 0.12; else { h.burst = 0; h.cd = HL.every; }
      fire(h.x, h.y + 4, Math.round(HL.gun * (1 + 0.2 * (siren - 1))), 8, now, { law: h.kind, f: { name: 'helicopter' } });
    });
    helis = helis.filter(function (h) { return !h.gone; });
  }
  /* a charge, thrown at where you stand: it blinks, then goes */
  function lob(m, now) {
    m.cd = window.MFLaw.AUTO.rest + 0.5; m.lunge = now + 150;
    charges.push({ x: me.x, y: me.y, sx: m.x, sy: m.y, t0: now, by: m });
  }
  function tickCharges(now) {
    var LAW = window.MFLaw, B = LAW.BLAST, MF = window.MF;
    charges = charges.filter(function (c) {
      if (now - c.t0 < B.fuse * 1000) return true;
      /* boom */
      burst(c.x * TS + 8, c.y * TS + 8, 18, ['#ffe97c', '#ff8a2a', '#ff3a4a', '#ffffff'], 110);
      jolt(320, 3); freezeUntil = now + 70;
      booms.push({ x: c.x * TS + 8, y: c.y * TS + 8, t0: now });
      var hit = function () { return Math.round(B.dmg * (0.85 + Math.random() * 0.3)); };
      if (!inside && LAW.inBlast(c.x, c.y, me.x, me.y)) {
        var n = hit(); MF.hurt(s, n); hurtUntil = now + 300;
        float(me.x * TS + 3, me.y * TS - 6, '-' + n, '#ff4f5e'); drawBody();
        if (s.body.health <= 0) { lose(c.by, now); return false; }
      }
      /* anyone else standing too close */
      mobs.slice().forEach(function (m) {
        if (m.law || !LAW.inBlast(c.x, c.y, m.x, m.y)) return;
        m.f.hp -= hit(); m.flash = now + 70;
        if (m.f.hp > 0) return;
        m.dead = true; mobs = mobs.filter(function (o) { return o !== m; });
        if (m.civ) layBody(m.civ, m.x, m.y, m.look, LAW.dies(B.lethal, Math.random) === 'dead');
        else downs.push({ x: m.x * TS, y: m.y * TS, img: sprite(m.look, m.dir, 0), t0: now });
      });
      cityNpcs.slice().forEach(function (n) {
        if (!LAW.attackable(n) || !LAW.inBlast(c.x, c.y, n.x, n.y)) return;
        cityNpcs.splice(cityNpcs.indexOf(n), 1);
        layBody(n, n.x, n.y, n.look === 'gen' ? crowdLook(n) : LOOKS[n.look] || LOOKS.local, LAW.dies(B.lethal, Math.random) === 'dead');
      });
      return false;
    });
  }
  var booms = [];
  /* the air: shadow on the ground, the body, a spinning rotor; a pool of light by day */
  function drawAir(cx, cy, now) {
    var B = window.MFLaw && window.MFLaw.BLAST;
    charges.forEach(function (c) {
      var e = now - c.t0, tx = c.x * TS + 8 - cx, ty = c.y * TS + 10 - cy;
      if (e < 380) {
        /* in the air: an arc from the thrower */
        var f = e / 380, ax = (c.sx * TS + 8 - cx) + (tx - (c.sx * TS + 8 - cx)) * f, ay = (c.sy * TS + 8 - cy) + (ty - (c.sy * TS + 8 - cy)) * f - Math.sin(f * Math.PI) * 18;
        px(ctx, OUT, Math.round(ax) - 2, Math.round(ay) - 2, 4, 4); px(ctx, '#3a3f4a', Math.round(ax) - 1, Math.round(ay) - 1, 2, 2);
        return;
      }
      ctx.strokeStyle = 'rgba(255,58,74,' + (0.25 + 0.25 * Math.sin(e / 60)).toFixed(3) + ')'; ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(tx - 8 - B.radius * TS) + 0.5, Math.round(ty - 10 - B.radius * TS) + 0.5, (2 * B.radius + 1) * TS - 1, (2 * B.radius + 1) * TS - 1);
      px(ctx, OUT, Math.round(tx) - 3, Math.round(ty) - 2, 6, 4); px(ctx, '#3a3f4a', Math.round(tx) - 2, Math.round(ty) - 1, 4, 2);
      if (Math.floor(e / (e > 800 ? 60 : 140)) % 2) px(ctx, '#ff3a4a', Math.round(tx) - 1, Math.round(ty) - 2, 2, 1);
    });
    booms = booms.filter(function (b) { return now - b.t0 < 420; });
    booms.forEach(function (b) {
      var f = (now - b.t0) / 420, r = 6 + f * 20;
      ctx.fillStyle = 'rgba(255,' + Math.round(233 - 140 * f) + ',124,' + (0.8 * (1 - f)).toFixed(3) + ')';
      ctx.beginPath(); ctx.arc(b.x - cx, b.y - cy, r, 0, 6.283); ctx.fill();
    });
    var dk = darkness(novaNow()), HL = window.MFLaw && window.MFLaw.HELI;
    helis.forEach(function (h) {
      if (dk < 0.5) {
        ctx.fillStyle = 'rgba(255,255,236,' + (heliSees(h) ? 0.2 : 0.12) + ')';
        ctx.beginPath(); ctx.ellipse(h.sx - cx, h.sy - cy, HL.spot * TS, HL.spot * TS * 0.75, 0, 0, 6.283); ctx.fill();
      }
      var x = Math.round(h.x - cx), y = Math.round(h.y - cy), body = h.kind === 'hashshashin' ? '#14141c' : '#1f3a8a', trim = h.kind === 'hashshashin' ? '#7cffb2' : '#f4f6ff';
      ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.fillRect(x - 8, y + 26, 20, 6); ctx.fillRect(x + 10 * h.face, y + 28, 12, 2);
      ctx.save(); ctx.translate(x, y); if (h.face > 0) ctx.scale(-1, 1);
      /* tail, fin, cabin, windscreen, stripe */
      px(ctx, OUT, 6, -2, 16, 4); px(ctx, body, 7, -1, 14, 2); px(ctx, OUT, 20, -5, 3, 10); px(ctx, trim, 21, -4, 1, 8);
      px(ctx, OUT, -11, -6, 19, 12); px(ctx, body, -10, -5, 17, 10); px(ctx, '#7cc8ff', -10, -4, 4, 8); px(ctx, trim, -5, -5, 11, 1);
      if (Math.floor(now / 400) % 2) px(ctx, '#ff3a4a', 0, 5, 2, 1);
      var a = now / 35; ctx.strokeStyle = 'rgba(220,227,255,.6)'; ctx.lineWidth = 1; ctx.beginPath();
      for (var i = 0; i < 2; i++) { var aa = a + i * Math.PI / 2; ctx.moveTo(-2 - Math.cos(aa) * 16, -Math.sin(aa) * 8); ctx.lineTo(-2 + Math.cos(aa) * 16, Math.sin(aa) * 8); }
      ctx.stroke(); px(ctx, '#3a3f4a', -3, -1, 2, 2);
      ctx.restore();
    });
  }
  /* they gave up, or you went somewhere they can't follow: back in the crowd where they stand */
  function backToCrowd(m) { var n = m.civ; n.f = m.f; n.x = m.x; n.y = m.y; n.fx = m.x; n.fy = m.y; n.moving = false; n.t = 0; n.dir = m.dir; cityNpcs.push(n); }
  function dropMobs() { mobs.forEach(function (m) { if (m.civ) backToCrowd(m); }); mobs = []; helis = []; charges = []; encounter = null; }
  function civFalls(m, weapon, unseen) {
    var LAW = window.MFLaw, now = performance.now();
    var dead = LAW.fall(weapon, Math.random) === 'dead';
    layBody(m.civ, m.x, m.y, m.look, dead);
    crime(dead ? 'murder' : 'knockout', m.x, m.y, m.civ);
    freezeUntil = now + 120; jolt(180, 1);
    wonExp(m, unseen);
    if (api.save) api.save();
  }
  function bodyAt(x, y) { for (var i = bodies.length - 1; i >= 0; i--) if (bodies[i].x === x && bodies[i].y === y) return bodies[i]; return null; }
  function searchBody(b) {
    var LAW = window.MFLaw, MF = window.MF, SH = window.MFShops, p = b.pockets, what = [];
    var state = b.dead ? 'they\'re not breathing.' : 'they\'re out cold.';
    if (LAW.empty(p)) return say([state + '\nnothing in their pockets. not any more.']);
    var C = window.MFCombat, crack = p.joules > 0 && C.canHack(s, MF);
    var chip = !p.joules ? '' : crack ? 'their chip. you could crack it: ' + MF.fmtJ(p.joules) + ' on it, ' + C.HACK_COST + ' brainpower.'
      : MF.maxOf(s, 'int') < C.HACK_INT ? 'their chip, locked. you\'d need intelligence ' + C.HACK_INT + ' to crack it.'
      : 'their chip, locked. your head\'s too tired to crack it. (' + C.HACK_COST + ' brainpower)';
    Object.keys(p.items).forEach(function (k) { var g = SH.FOODS[k] || SH.MEDS[k]; what.push(g ? g.name : k); });
    if (!what.length && !crack) return say([state + '\n' + chip]);
    ask([state + '\n' + (what.length ? 'in their pockets: ' + what.join(', ') + '.' : '') + (chip ? (what.length ? '\n' : '') + chip : ''), 'take it?'], function () {
      var r = LAW.loot(s, MF, p, crack && C.hack(s, MF));
      if (!r.ok) return;
      var saw = crime('theft', b.x, b.y, b.n);
      exp('steal', { joules: r.got.joules, unseen: !saw });
      if (r.got.joules) wallet('+' + MF.fmtJ(r.got.joules));
      if (api.save) api.save();
    });
  }
  function tickBodies(now) {
    var LAW = window.MFLaw;
    if (!LAW) return;
    bodies = bodies.filter(function (b) {
      if (b.dead) { if (now - b.at < LAW.BODY_SECS * 1000) return true; gone.push({ n: b.n, at: b.at }); return false; }
      if (now - b.at < LAW.DOWN_SECS * 1000 || (!inside && me.x === b.x && me.y === b.y)) return true;
      /* back on their feet, a little unsteady */
      var n = b.n; n.x = b.x; n.y = b.y; n.moving = false; n.t = 0; n.dir = 'down'; delete n.f; cityNpcs.push(n);
      return false;
    });
    /* someone new moves into the spot, once you're not looking */
    if (inside) return;
    gone = gone.filter(function (g) {
      var n = g.n;
      if (now - g.at < LAW.RESPAWN_SECS * 1000 || (Math.abs(n.hx - me.x) <= VW && Math.abs(n.hy - me.y) <= VH) || occupied(n.hx, n.hy)) return true;
      var c = {}; for (var k in n) c[k] = n[k];
      delete c.f; c.seed = (n.seed * 31 + 7919) >>> 0; c.x = c.fx = n.hx; c.y = c.fy = n.hy; c.moving = false; c.t = 0; c.dir = 'down';
      cityNpcs.push(c);
      return false;
    });
  }
  /* the fallen lie across their tile: out cold, or in a spreading pool */
  function drawBodies(cx, cy, now) {
    bodies.forEach(function (b) {
      var x = Math.round(b.x * TS - cx), y = Math.round(b.y * TS - cy);
      if (x < -TS || y < -TS || x > VW * TS || y > VH * TS) return;
      if (b.dead) {
        var r = Math.round(Math.min(1, (now - b.at) / 4000) * 2);
        ctx.fillStyle = 'rgba(120,10,24,.8)';
        ctx.fillRect(x + 3 - r, y + 9, 10 + 2 * r, 4); ctx.fillRect(x + 4 - r, y + 8, 8 + 2 * r, 6);
      }
      ctx.save(); ctx.translate(x + 8, y + 10); ctx.rotate(b.dead ? Math.PI / 2 : -Math.PI / 2);
      ctx.drawImage(sprite(b.look, 'down', 0), -8, -8, TS, TS);
      ctx.restore();
      /* out cold: a little star going round */
      if (!b.dead) { var a = now / 300; px(ctx, '#ffe97c', x + 8 + Math.round(Math.cos(a) * 4), y + 2 + Math.round(Math.sin(a) * 1.5), 1, 1); }
    });
  }
  /* bars over heads, numbers that float up, the swing, the sting of a hit */
  /* each swing in two frames, turned the way you face. slash: half an arc,
     then the whole sweep with a fainter smear outside it. back: the same
     the other way round, smear inside. thrust: a jab out, then the full
     reach with a spark at the tip */
  function drawSwing(kind, age, px0, py0) {
    var d = DIRS[me.dir], sx = Math.round(px0) + 8 + d[0] * 10, sy = Math.round(py0) + 7 + d[1] * 10, base = Math.atan2(d[1], d[0]), early = age < 70;
    ctx.lineWidth = 1;
    if (kind === 'thrust') {
      var ox = Math.round(px0) + 8 + d[0] * 4, oy = Math.round(py0) + 7 + d[1] * 4, reach = early ? 9 : 17, tx = ox + d[0] * reach, ty = oy + d[1] * reach;
      if (!early) { ctx.strokeStyle = 'rgba(244,246,255,.45)'; ctx.beginPath(); ctx.moveTo(ox - d[1] * 2, oy + d[0] * 2); ctx.lineTo(tx, ty); ctx.lineTo(ox + d[1] * 2, oy - d[0] * 2); ctx.stroke(); }
      ctx.strokeStyle = '#f4f6ff'; ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(tx, ty); ctx.stroke();
      if (!early) { px(ctx, '#ffe97c', tx - 1, ty - 1, 3, 3); px(ctx, '#ffffff', tx, ty, 1, 1); }
      return;
    }
    var w = kind === 'back' ? -1 : 1, a0 = base - 1.3 * w, a1 = base + 1.3 * w;
    ctx.strokeStyle = '#f4f6ff';
    if (early) { ctx.beginPath(); ctx.arc(sx, sy, 5, Math.min(a0, base), Math.max(a0, base)); ctx.stroke(); return; }
    ctx.strokeStyle = 'rgba(244,246,255,.45)'; ctx.beginPath(); ctx.arc(sx, sy, w > 0 ? 7 : 3, Math.min(a0, a1) + 0.2, Math.max(a0, a1)); ctx.stroke();
    ctx.strokeStyle = '#f4f6ff'; ctx.beginPath(); ctx.arc(sx, sy, 5, Math.min(a0, a1), Math.max(a0, a1)); ctx.stroke();
  }
  function drawFight(cx, cy, now, ppx, ppy) {
    mobs.forEach(function (m) {
      var mx = Math.round((m.moving ? m.fx + (m.x - m.fx) * m.t : m.x) * TS - cx), my = Math.round((m.moving ? m.fy + (m.y - m.fy) * m.t : m.y) * TS - cy);
      px(ctx, OUT, mx + 1, my - 6, 14, 4); px(ctx, '#3a1218', mx + 2, my - 5, 12, 2);
      /* pink: far past your level. amber: a passer-by fighting someone else, not you */
      px(ctx, m.law ? '#4f8aff' : m.foe ? '#ffb02e' : m.f.tier === 'unnamed' && m.f.level > (window.MFLevel ? window.MFLevel.level(s) + 3 : 99) ? '#ff4fd8' : '#ff4f5e', mx + 2, my - 5, Math.max(1, Math.round(12 * m.f.hp / m.f.max)), 2);
    });
    if (mobs.length || now < hurtUntil + 1500) {
      var hx = Math.round(ppx - cx), hy = Math.round(ppy - cy), MF = window.MF;
      px(ctx, OUT, hx + 1, hy - 6, 14, 4); px(ctx, '#123a22', hx + 2, hy - 5, 12, 2);
      px(ctx, '#7cffb2', hx + 2, hy - 5, Math.max(0, Math.round(12 * MF.vital(s, 'hp') / MF.maxOf(s, 'hp'))), 2);
    }
    if (now < swingFx + 150) drawSwing(COMBO[comboN], now - swingFx, ppx - cx, ppy - cy);
    /* gunfire: a tracer and a muzzle flash, gone in a blink */
    shots = shots.filter(function (q) { return now - q.t0 < 110; });
    shots.forEach(function (q) {
      ctx.strokeStyle = 'rgba(255,233,124,' + (1 - (now - q.t0) / 110).toFixed(3) + ')'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(q.x0 - cx, q.y0 - cy); ctx.lineTo(q.x1 - cx, q.y1 - cy); ctx.stroke();
      if (now - q.t0 < 50) px(ctx, '#fff3b0', Math.round(q.x0 - cx) - 1, Math.round(q.y0 - cy) - 1, 3, 3);
    });
    sparks = sparks.filter(function (q) { return now - q.t0 < 260; });
    sparks.forEach(function (q) {
      var a = (now - q.t0) / 1000;
      px(ctx, q.col, Math.round(q.x + q.vx * a - cx), Math.round(q.y + q.vy * a + 60 * a * a - cy), 1, 1);
    });
    /* a KO: blinks a few times, then goes up in a puff */
    downs = downs.filter(function (k) { return now - k.t0 < 700; });
    downs.forEach(function (k) {
      var e = now - k.t0, x = Math.round(k.x - cx), y = Math.round(k.y - cy);
      if (e < 380) { if (Math.floor(e / 60) % 2 === 0) ctx.drawImage(k.img, x, y - 2, TS, TS); return; }
      var f = (e - 380) / 320, r = 2 + Math.round(f * 5);
      ctx.fillStyle = 'rgba(200,204,216,' + (0.7 * (1 - f)).toFixed(3) + ')';
      [[4, 9], [11, 8], [8, 4], [6, 12], [10, 12]].forEach(function (o, i) {
        /* each puff a little plus of two rects, so it reads round */
        var bx = x + o[0] + (i % 2 ? 1 : -1) * Math.round(f * 3), by = y + o[1] - Math.round(f * 6);
        ctx.fillRect(bx - r, by - r + 1, r * 2, r * 2 - 2); ctx.fillRect(bx - r + 1, by - r, r * 2 - 2, r * 2);
      });
    });
    ctx.font = 'bold 7px monospace'; ctx.textBaseline = 'bottom';
    floats = floats.filter(function (f) { return now - f.t0 < 900; });
    floats.forEach(function (f) {
      var up = (now - f.t0) / 900 * 10, x = Math.round(f.x - cx), y = Math.round(f.y - cy - up);
      ctx.fillStyle = OUT; ctx.fillText(f.text, x + 1, y + 1); ctx.fillStyle = f.col; ctx.fillText(f.text, x, y);
    });
    if (now < hurtUntil) { ctx.fillStyle = 'rgba(255,40,60,.22)'; ctx.fillRect(0, 0, VW * TS, VH * TS); }
  }
  /* DEV: someone, right now (an id, or whoever fits here) */
  /* DEV: a sea threat, right now (a kind, or whatever this water has) */
  function devSea(k) { if (!me.sail) return 'not at sea'; var f = seaSpawn(k || sea().threatFor(seaZone(me.x, me.y)) || 'smuggler'); return f ? f.k : 'no water for it'; }
  function devFoe(id) { var zn = zoneNow(); if (!zn) return 'not out here'; var m = spawnFoe(zn, id || false); return m ? m.f.name + ' lv ' + m.f.level : 'nobody fits here'; }

  /* ── night: how dark it is, and the city's lights through it ──
     0 by day; ramps up 18:00-21:00, full till 05:00, lifts by 07:00 */
  function darkness(c) {
    var h = c.hour + c.minute / 60;
    return h >= 21 || h < 5 ? 1 : h >= 18 ? (h - 18) / 3 : h < 7 ? 1 - (h - 5) / 2 : 0;
  }
  function rgba(hex, a) { var n = parseInt(hex.slice(1), 16); return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')'; }
  /* each landmark's neon; the rest take their district's first glow */
  var MARK_GLOW = { tower: '#9f8cff', ncpd: '#2a6aff', hospital: '#ff4f6a', pagoda: '#ffd36a', greattree: '#3affc8', market: '#ffd36a', arcade: '#ff4fd8',
                    casino: '#f2c94c', sapphire: '#7cf5ff', noorborj: '#ffe97c', noodlebar: '#ffd36a', teahouse: '#ff6a3a', greasepit: '#ffd36a', fountain: '#7cf5ff', boatyard: '#ffd36a' };
  /* a streetlamp: a post at the kerb, with a bracket arm and housing */
  var LAMP_AT = { down: [7, 9], up: [7, 0], right: [12, 4], left: [2, 4] };
  function lampHead(l, cx, cy) { var o = LAMP_AT[l.side]; return [l.x * TS - cx + o[0] + 1, l.y * TS - cy + o[1] - 6]; }
  function drawLamps(cx, cy) {
    var lit = darkness(novaNow()) > 0.3;
    (deco.lamps || []).forEach(function (l) {
      var sx = l.x * TS - cx, sy = l.y * TS - cy;
      if (sx < -TS || sy < -2 * TS || sx > VW * TS || sy > VH * TS + TS) return;
      var o = LAMP_AT[l.side], bx = sx + o[0], by = sy + o[1];
      px(ctx, 'rgba(0,0,0,.35)', bx - 1, by + 5, 5, 2);
      var ps = 'rgba(0,0,0,' + (SHADE * (1 - darkness(novaNow()))).toFixed(3) + ')';
      for (var i = 0; i < SH_X + 3; i++) px(ctx, ps, bx + 3 + i, by + 5 + Math.floor(i * 0.75), 1, 1);
      /* pole */
      px(ctx, OUT, bx, by - 9, 3, 15); px(ctx, '#5a6070', bx + 1, by - 8, 1, 13);
      px(ctx, '#4a5060', bx, by + 3, 1, 3); px(ctx, '#6a7080', bx + 2, by - 2, 1, 2);
      /* bracket arm: curves out toward the road */
      var arm = l.side === 'down' || l.side === 'up' ? 0 : l.side === 'right' ? 1 : -1;
      if (!arm) {
        px(ctx, OUT, bx - 2, by - 11, 7, 2); px(ctx, '#5a6070', bx - 1, by - 10, 5, 1);
      } else {
        px(ctx, OUT, bx + arm, by - 11, arm > 0 ? 4 : 1, 2); px(ctx, OUT, bx - (arm < 0 ? 3 : 0), by - 11, arm < 0 ? 4 : 1, 2);
        px(ctx, '#5a6070', bx + arm, by - 10, arm > 0 ? 3 : 1, 1); px(ctx, '#5a6070', bx - (arm < 0 ? 2 : 0), by - 10, arm < 0 ? 3 : 1, 1);
      }
      /* housing */
      px(ctx, OUT, bx - 3, by - 13, 9, 4); px(ctx, '#6a7080', bx - 2, by - 12, 7, 2);
      px(ctx, lit ? '#fff3b0' : '#8a92a6', bx - 2, by - 10, 7, 1);
      if (lit) px(ctx, 'rgba(255,243,176,.3)', bx - 3, by - 9, 9, 1);
    });
  }
  /* street props: bins, hydrants, benches, parked cars */
  function drawProps(cx, cy) {
    var dk = darkness(novaNow()), sa = SHADE * (1 - dk);
    (deco.props || []).forEach(function (q) {
      var sx = q.x * TS - cx, sy = q.y * TS - cy;
      if (sx < -TS || sy < -TS || sx > VW * TS || sy > VH * TS) return;
      var p = pal(q.d), ps = 'rgba(0,0,0,' + sa.toFixed(3) + ')';
      if (q.kind === 'bin') {
        px(ctx, ps, sx + 5 + SH_X, sy + 11 + SH_Y, 7, 2);
        px(ctx, OUT, sx + 5, sy + 4, 7, 9);
        px(ctx, '#5a5a62', sx + 6, sy + 5, 5, 7);
        px(ctx, '#6a6a72', sx + 6, sy + 5, 5, 2);
        px(ctx, '#4a4a52', sx + 6, sy + 10, 5, 1);
        px(ctx, OUT, sx + 5, sy + 3, 7, 2); px(ctx, '#6a6a72', sx + 6, sy + 3, 5, 1);
        px(ctx, p.glow[0], sx + 7, sy + 7, 3, 1);
      } else if (q.kind === 'hydrant') {
        px(ctx, ps, sx + 6 + SH_X, sy + 11 + SH_Y, 5, 2);
        px(ctx, OUT, sx + 6, sy + 5, 5, 8);
        px(ctx, '#c83030', sx + 7, sy + 6, 3, 6);
        px(ctx, '#e84040', sx + 7, sy + 6, 3, 2);
        px(ctx, '#a82020', sx + 7, sy + 10, 3, 1);
        px(ctx, OUT, sx + 7, sy + 3, 3, 3); px(ctx, '#d83838', sx + 8, sy + 4, 1, 1);
        px(ctx, OUT, sx + 5, sy + 7, 1, 2); px(ctx, OUT, sx + 11, sy + 7, 1, 2);
        px(ctx, '#c83030', sx + 5, sy + 7, 1, 1); px(ctx, '#c83030', sx + 11, sy + 7, 1, 1);
      } else if (q.kind === 'bench') {
        px(ctx, ps, sx + 3 + SH_X, sy + 11 + SH_Y, 10, 2);
        var horiz = q.side === 'up' || q.side === 'down';
        if (horiz) {
          px(ctx, OUT, sx + 3, sy + 8, 10, 5);
          px(ctx, '#7a5a3a', sx + 4, sy + 9, 8, 3);
          px(ctx, '#8a6a4a', sx + 4, sy + 9, 8, 1);
          px(ctx, '#6a4a2a', sx + 4, sy + 11, 8, 1);
          px(ctx, OUT, sx + 4, sy + 11, 1, 2); px(ctx, OUT, sx + 11, sy + 11, 1, 2);
          px(ctx, '#4a4a4a', sx + 4, sy + 12, 1, 1); px(ctx, '#4a4a4a', sx + 11, sy + 12, 1, 1);
        } else {
          px(ctx, OUT, sx + 5, sy + 6, 6, 7);
          px(ctx, '#7a5a3a', sx + 6, sy + 7, 4, 5);
          px(ctx, '#8a6a4a', sx + 6, sy + 7, 4, 2);
          px(ctx, '#6a4a2a', sx + 6, sy + 10, 4, 1);
          px(ctx, OUT, sx + 6, sy + 11, 1, 2); px(ctx, OUT, sx + 9, sy + 11, 1, 2);
          px(ctx, '#4a4a4a', sx + 6, sy + 12, 1, 1); px(ctx, '#4a4a4a', sx + 9, sy + 12, 1, 1);
        }
      } else if (q.kind === 'car') {
        var horiz2 = q.side === 'up' || q.side === 'down';
        if (horiz2) {
          px(ctx, ps, sx + 1 + SH_X, sy + 3 + SH_Y, 14, 11);
          px(ctx, OUT, sx + 1, sy + 2, 14, 12);
          var cc = shade(p.roof, 0.9);
          px(ctx, cc, sx + 2, sy + 3, 12, 10);
          px(ctx, shade(cc, 0.85), sx + 2, sy + 10, 12, 3);
          px(ctx, shade(cc, 1.15), sx + 2, sy + 3, 12, 3);
          px(ctx, '#1a2030', sx + 3, sy + 5, 10, 4);
          px(ctx, '#2a3a50', sx + 3, sy + 5, 10, 1);
          px(ctx, OUT, sx + 2, sy + 2, 1, 1); px(ctx, OUT, sx + 13, sy + 2, 1, 1);
          px(ctx, OUT, sx + 2, sy + 13, 1, 1); px(ctx, OUT, sx + 13, sy + 13, 1, 1);
          px(ctx, '#ff4f4f', sx + 3, sy + 11, 3, 1); px(ctx, '#ff4f4f', sx + 10, sy + 11, 3, 1);
        } else {
          px(ctx, ps, sx + 3 + SH_X, sy + 1 + SH_Y, 11, 14);
          px(ctx, OUT, sx + 2, sy + 1, 12, 14);
          var cc2 = shade(p.roof, 0.9);
          px(ctx, cc2, sx + 3, sy + 2, 10, 12);
          px(ctx, shade(cc2, 0.85), sx + 10, sy + 2, 3, 12);
          px(ctx, shade(cc2, 1.15), sx + 3, sy + 2, 3, 12);
          px(ctx, '#1a2030', sx + 5, sy + 3, 4, 10);
          px(ctx, '#2a3a50', sx + 5, sy + 3, 1, 10);
          px(ctx, OUT, sx + 2, sy + 1, 1, 1); px(ctx, OUT, sx + 13, sy + 1, 1, 1);
          px(ctx, OUT, sx + 2, sy + 14, 1, 1); px(ctx, OUT, sx + 13, sy + 14, 1, 1);
          px(ctx, '#ff4f4f', sx + 11, sy + 3, 1, 3); px(ctx, '#ff4f4f', sx + 11, sy + 10, 1, 3);
        }
      }
    });
  }
  /* ── cloud shadows: soft dithered blots that drift over the city by day,
     the same sky for everyone (wall clock), gone under rain or fog when the
     whole sky is one grey lid, and gone at night ── */
  var CLOUD_CELL = [260, 190], cloudArt = {};
  function cloudCanvas(v) {
    if (cloudArt[v]) return cloudArt[v];
    var w = 150 + (v % 3) * 30, h = 80 + (v % 2) * 24, n = w * ART, m = h * ART;
    var c = document.createElement('canvas'); c.width = n; c.height = m;
    var g = c.getContext('2d'), id = g.createImageData(n, m), d = id.data, blobs = [];
    /* a lumpy cloud: a few overlapping ellipses, puffier toward the middle */
    for (var i = 0; i < 5; i++) {
      var hi = hash(v * 11 + i, 77);
      blobs.push([w * (0.22 + 0.56 * (i / 4)) + (hi - 0.5) * 16, h * (0.5 + (hash(v, i * 3) - 0.5) * 0.3), w * (0.18 + 0.1 * hi), h * (0.3 + 0.14 * hash(i, v + 5))]);
    }
    for (var y = 0; y < m; y++) for (var x = 0; x < n; x++) {
      var ux = (x + 0.5) / ART, uy = (y + 0.5) / ART, f = 0;
      blobs.forEach(function (b) { var dx = (ux - b[0]) / b[2], dy = (uy - b[1]) / b[3]; f = Math.max(f, 1 - Math.sqrt(dx * dx + dy * dy)); });
      if (f <= 0) continue;
      /* the edge fades in two dithered steps so it reads as pixel art */
      var lv = Math.min(1, f / 0.35), t = (BAYER[((y >> 1) % 4) * 4 + ((x >> 1) % 4)] + 0.5) / 16;
      var a = lv >= 1 ? 1 : lv > t ? 0.6 : 0;
      if (!a) continue;
      var p = (y * n + x) * 4; d[p] = 14; d[p + 1] = 16; d[p + 2] = 44; d[p + 3] = Math.round(a * 255);
    }
    g.putImageData(id, 0, 0);
    return (cloudArt[v] = c);
  }
  function drawClouds(cx, cy, dk) {
    var lid = Math.min(1, sky.rain * 1.6 + sky.fog), a = 0.24 * (1 - dk) * (1 - lid);
    if (a < 0.01) return;
    var t = Date.now() / 1000, ox = t * 5 % 1e6, oy = t * 1.6 % 1e6, W = VW * TS, Hh = VH * TS;
    var c0 = Math.floor((cx - ox - 220) / CLOUD_CELL[0]), r0 = Math.floor((cy - oy - 140) / CLOUD_CELL[1]);
    ctx.globalAlpha = a;
    for (var r = r0; r * CLOUD_CELL[1] + oy - cy < Hh + 20; r++) for (var c = c0; c * CLOUD_CELL[0] + ox - cx < W + 20; c++) {
      var h = hash(c + 4441, r + 3313);
      if (h > 0.7) continue;
      var v = Math.floor(h * 1000) % 6, cv = cloudCanvas(v), cw = cv.width / ART, ch = cv.height / ART;
      var sx = Math.round(c * CLOUD_CELL[0] + ox + hash(c, r + 9) * 120 - cx), sy = Math.round(r * CLOUD_CELL[1] + oy + hash(r, c + 4) * 90 - cy);
      if (sx > W || sy > Hh || sx + cw < 0 || sy + ch < 0) continue;
      ctx.drawImage(cv, sx, sy, cw, ch);
    }
    ctx.globalAlpha = 1;
  }

  /* ── chimneys: a few roofs carry a brick stack, and it smokes. a roof
     tile is a building tile with more building in front of it (lower on
     screen) that isn't the upper storey's front ── */
  function chimneyAt(x, y) {
    var W = world.W, k = y * W + x, B = T.BUILDING;
    if (y < 1 || y + 1 >= world.H || world.tile[k] !== B || world.tile[k + W] !== B || storey(x, y)) return false;
    if (!world.dist || world.dist[k] < 0) return false;
    if (natId === null) natId = D.findIndex ? D.findIndex(function (d) { return d.id === 'naturia'; }) : -1;
    return world.dist[k] !== natId && hash(x + 311, y + 97) < 0.12;
  }
  function chimneySpot(x, y) { return [x * TS + 4 + Math.floor(hash(x, y + 41) * 7), y * TS + 3 + Math.floor(hash(y, x + 13) * 4)]; }
  function drawChimneys(cx, cy) {
    var x0 = Math.max(0, Math.floor(cx / TS)), y0 = Math.max(0, Math.floor(cy / TS));
    for (var y = y0; y <= y0 + VH && y < world.H; y++) for (var x = x0; x <= x0 + VW && x < world.W; x++) {
      if (!chimneyAt(x, y)) continue;
      var c = chimneySpot(x, y), sx = c[0] - cx, sy = c[1] - cy;
      /* a squat stack: outline, brick, a lit side, a dark mouth, its shadow on the roof */
      ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.fillRect(sx + 4, sy + 5, 3, 2);
      px(ctx, OUT, sx - 1, sy - 1, 6, 8);
      px(ctx, '#6a3430', sx, sy, 4, 6); px(ctx, '#8a4a40', sx, sy, 1, 6);
      px(ctx, '#4a2420', sx, sy + 2, 4, 1); px(ctx, '#4a2420', sx, sy + 4, 4, 1);
      px(ctx, '#3a3a48', sx - 1, sy - 1, 6, 2); px(ctx, '#121018', sx + 1, sy - 1, 2, 1);
    }
  }
  /* rain soaks the city: asphalt and paving go a shade darker and pick up
     a cold sheen, thin glints that slide and shimmer like a film of water.
     not naturia's forest floor, and not out in the wilds */
  var natId = null;
  function drawWet(cx, cy, now) {
    if (sky.rain < 0.1) return;
    if (natId === null) natId = D.findIndex ? D.findIndex(function (d) { return d.id === 'naturia'; }) : -1;
    var a = Math.min(1, (sky.rain - 0.1) / 0.5), dk = darkness(novaNow());
    var x0 = Math.max(0, Math.floor(cx / TS)), y0 = Math.max(0, Math.floor(cy / TS));
    var glint = dk > 0.5 ? '#9aa4e0' : '#dfe6ff', ga = (dk > 0.5 ? 0.2 : 0.34) * a;
    for (var y = y0; y <= y0 + VH && y < world.H; y++) for (var x = x0; x <= x0 + VW && x < world.W; x++) {
      var k = y * world.W + x, t = world.tile[k], dd = world.dist ? world.dist[k] : -1;
      if (dd < 0 || dd === natId || (t !== T.ROAD && t !== T.GROUND)) continue;
      var sx = x * TS - cx, sy = y * TS - cy;
      ctx.fillStyle = 'rgba(8,12,28,' + (0.2 * a).toFixed(3) + ')';
      ctx.fillRect(sx, sy, TS, TS);
      /* two or three glints a tile, each sliding slowly sideways */
      var h = hash(x + 701, y + 307), n = 2 + Math.floor(h * 2);
      for (var i = 0; i < n; i++) {
        var hi = hash(x * 7 + i, y * 13 + 5), gy = Math.floor(hi * 15), len = 3 + Math.floor(hi * 37) % 5;
        var gx = Math.floor((hi * 97 + now / (900 + hi * 700)) % (TS - len));
        var sh = 0.5 + 0.5 * Math.sin(now / (500 + hi * 400) + hi * 31);
        ctx.fillStyle = rgba(glint, (ga * sh).toFixed(3));
        ctx.fillRect(sx + gx, sy + gy, len, 1);
      }
    }
  }
  /* puddles: deterministic spots on roads, visible during rain */
  function drawPuddles(cx, cy, now) {
    if (sky.rain < 0.1) return;
    var x0 = Math.max(0, Math.floor(cx / TS) - 1), y0 = Math.max(0, Math.floor(cy / TS) - 1);
    var a = Math.min(1, sky.rain * 1.2), dk = darkness(novaNow());
    for (var y = y0; y <= y0 + VH + 1 && y < world.H; y++) for (var x = x0; x <= x0 + VW + 1 && x < world.W; x++) {
      var k = y * world.W + x;
      if (world.tile[k] !== T.ROAD || !world.dist || world.dist[k] < 0) continue;
      var h = hash(x + 2003, y + 1997);
      if (h > 0.14) continue;
      var sx = x * TS - cx, sy = y * TS - cy;
      var pw = 4 + Math.floor(h * 30) % 5, ph = 2 + Math.floor(h * 70) % 3;
      var px0 = Math.floor(h * 50) % (TS - pw), py0 = Math.floor(h * 130) % (TS - ph);
      ctx.fillStyle = 'rgba(30,40,60,' + (0.3 * a).toFixed(3) + ')';
      ctx.fillRect(sx + px0, sy + py0, pw, ph);
      if (dk > 0.3) {
        var p = pal(world.dist[k]), gc = p.glow[Math.floor(h * 100) % p.glow.length];
        ctx.fillStyle = rgba(gc, (0.08 * a * dk).toFixed(3));
        ctx.fillRect(sx + px0, sy + py0, pw, 1);
      }
      var ripple = Math.floor(now / 300 + h * 20) % 3;
      if (ripple === 0 && sky.rain > 0.4) {
        ctx.fillStyle = 'rgba(180,190,220,' + (0.4 * a).toFixed(3) + ')';
        ctx.fillRect(sx + px0 + Math.floor(pw / 2), sy + py0, 1, 1);
      }
    }
  }
  /* ── light as pixel art: a light is a disc in bands (bright core, a
     middle ring, a faint edge) with the edges between bands dithered, made
     once per size and colour at the canvas's full resolution (ART), the way
     the mock draws it. alpha 1 at the core; the caller sets globalAlpha ── */
  var BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5], LIGHT_BANDS = [0, 0.22, 0.55, 1], discs = {}, discN = 0;
  function disc(r, col) {
    r = Math.max(2, Math.round(r));
    var key = r + (col || '');
    if (discs[key]) return discs[key];
    if (++discN > 400) { discs = {}; discN = 1; }
    var n = r * 2 * ART, c = document.createElement('canvas'); c.width = c.height = n;
    var g = c.getContext('2d'), id = g.createImageData(n, n), d = id.data, rgb = col ? [parseInt(col.slice(1, 3), 16), parseInt(col.slice(3, 5), 16), parseInt(col.slice(5, 7), 16)] : [0, 0, 0];
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) {
      var dx = x + 0.5 - n / 2, dy = y + 0.5 - n / 2, f = Math.sqrt(dx * dx + dy * dy) / (n / 2);
      if (f >= 1) continue;
      /* the continuous falloff, then down to a band: the next band up wins
         where the falloff is past the Bayer threshold for this pixel */
      var lv = Math.min(3, 3 * (1 - f) / 0.65), b = Math.floor(lv), t = (BAYER[(y % 4) * 4 + (x % 4)] + 0.5) / 16;
      if (lv - b > t) b++;
      var a = LIGHT_BANDS[Math.min(3, b)], p = (y * n + x) * 4;
      d[p] = rgb[0]; d[p + 1] = rgb[1]; d[p + 2] = rgb[2]; d[p + 3] = Math.round(a * 255);
    }
    g.putImageData(id, 0, 0);
    return (discs[key] = c);
  }
  /* ── a bad tube: about a third of the neon signs have one letter that
     buzzes, stutters off in bursts and sometimes sits dark for a beat.
     painted over the cached sign art, so the sign itself stays cached ── */
  function badLetter(m) {
    var sg = markCanvas(m).signs;
    if (!sg || !sg.length || hash(m.x * 3 + m.y, 11) >= 0.35) return null;
    var si = Math.floor(hash(m.x, m.y + 5) * sg.length), s0 = sg[si], li = Math.floor(hash(m.y, m.x + 9) * s0.t.length);
    if (s0.t[li] === ' ') li = 0;
    return { s: s0, i: li };
  }
  function letterOut(m, now) {
    if (!badLetter(m)) return false;
    var burst = hash(m.x + 17, Math.floor(now / 1600) + m.y) < 0.45;
    return hash(m.x * 7 + m.y, Math.floor(now / 60)) < (burst ? 0.5 : 0.06);
  }
  function deadLetter(m, now, sx, sy) {
    var b = badLetter(m);
    if (!b || !letterOut(m, now) || !window.MFMarks) return;
    var f = window.MFMarks.FONT[b.s.t[b.i]], sc = b.s.sc, u = 1 / ART, lx = b.s.x + b.i * 4 * sc;
    if (!f) return;
    /* the tube unlit: a dull glass colour over the bright one */
    ctx.fillStyle = shade(b.s.col, 0.32);
    for (var r = 0; r < 5; r++) for (var c = 0; c < 3; c++) if (f[r * 3 + c] === '1') ctx.fillRect(sx + (lx + c * sc) * u, sy + (b.s.y + r * sc) * u, sc * u, sc * u);
  }
  /* a breath in the cold: every few seconds a small white wisp leaves the
     mouth, drifts the way they face and up, swells and fades. no state:
     the phase comes off the clock and where they stand. faster when you run */
  function breath(p, now, cx, cy, chill) {
    var seed = p.me ? 0 : Math.floor(hash(Math.round(p.x / 4), Math.round(p.y / 4) + 77) * 4000);
    var per = p.me && running() ? 900 : 2600 + (seed % 900), t = ((now + seed) % per) / 1100;
    if (t >= 1) return;
    var d = DIRS[p.d] || [0, 1], up = p.d === 'up';
    /* facing away the mouth is hidden: the wisp shows once it clears the head */
    /* facing you it drifts off to one side of the face, never over it */
    var side = d[0] || (hash(seed, 3) < 0.5 ? -1 : 1), fwd = d[1] > 0;
    var mx = Math.round(p.x - cx) + 8 + (fwd ? side * 6 : d[0] * 7), my = Math.round(p.y - cy) + (up ? -1 : 5);
    var x = mx + side * t * 4 * (up ? 0.3 : 1), y = my - t * 6, r = 0.5 + t * 2.2;
    var a = (0.55 * chill + 0.15) * (t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85);
    ctx.fillStyle = 'rgba(232,238,255,' + a.toFixed(3) + ')';
    ctx.fillRect(Math.round(x - r), Math.round(y - r * 0.7), Math.max(1, Math.round(r * 2)), Math.max(1, Math.round(r * 1.4)));
    if (r > 1.5) { ctx.fillStyle = 'rgba(232,238,255,' + (a * 0.5).toFixed(3) + ')'; ctx.fillRect(Math.round(x + d[0] * 2 - r * 0.6), Math.round(y - r * 1.3), Math.round(r * 1.2), 1); }
  }
  var lightCv = null;
  function night(dk, cx, cy, now, ppx, ppy) {
    var W = VW * TS, Hh = VH * TS, lights = [], nc = novaNow();
    if (!lightCv) lightCv = document.createElement('canvas');
    if (lightCv.width !== W * ART || lightCv.height !== Hh * ART) { lightCv.width = W * ART; lightCv.height = Hh * ART; }
    function add(x, y, r, a, col, ga) { if (x > -r && y > -r && x < W + r && y < Hh + r) lights.push({ x: x, y: y, r: r, a: a, col: col, ga: ga }); }
    /* a helicopter's spotlight */
    helis.forEach(function (h) { add(h.sx - cx, h.sy - cy, 30, 1, '#f4f6ff', 0.4); });
    /* lamps: a warm pool on the road */
    (deco.lamps || []).forEach(function (l) { var h = lampHead(l, cx, cy); add(h[0], h[1] + 10, 40, 0.95, '#ffcf7a', 0.2); });
    /* lit windows and doors on every building front in view */
    var x0 = Math.max(0, Math.floor(cx / TS) - 1), y0 = Math.max(0, Math.floor(cy / TS) - 1);
    for (var y = y0; y <= y0 + VH + 1 && y < world.H; y++) for (var x = x0; x <= x0 + VW + 1 && x < world.W; x++) {
      var k = y * world.W + x;
      if (world.tile[k] !== T.BUILDING) continue;
      var p = pal(world.dist[k]), v = Math.floor(hash(x, y) * 32), tx = x * TS - cx, ty = y * TS - cy;
      if (storey(x, y)) { for (var u = 0; u < 2; u++) lamp(x, y, tx, ty, u, true, v, p); continue; }
      if (y + 1 < world.H && world.tile[k + world.W] === T.BUILDING) continue;
      if (deco.door[k]) { add(tx + 8, ty + 12, 16, 0.75, p.glow[v % p.glow.length], 0.3); continue; }
      for (var i = 0; i < 2; i++) lamp(x, y, tx, ty, i, false, v, p);
    }
    /* a window as the night has it: the tile art bakes one look, so any
       window that's changed gets its glass repainted here, under the dark */
    function lamp(x, y, tx, ty, i, up, v, p) {
      var st = winState(x, y, i, up, v, nc), baked = up ? upperOn(v, i) : !!((v >> (i + 2)) & 1 || (v & 3) === 1);
      var gx = tx + (i ? 9 : 2) + 1, gy = ty + (up ? 5 : 6), gh = up ? 5 : 4;
      var col = up ? p.glow[(v + i + 1) % p.glow.length] : p.glow[(v + i) % p.glow.length], ga = 0.3, a = 0.6;
      if (st === 2) {
        /* a tv: cold light that jumps about */
        var id = x * 4 + i * 2 + (up ? 1 : 0), fl = 0.55 + 0.45 * Math.abs(Math.sin(now / 110 + id) * Math.sin(now / 37 + id * 3));
        col = Math.floor(now / 450 + id) % 3 ? '#7ab8ff' : '#dce3ff'; ga = 0.32 * fl; a = 0.45 + 0.2 * fl;
      }
      if (st !== (baked ? 1 : 0)) {
        px(ctx, st ? col : '#141a2e', gx, gy, 3, gh);
        if (up) px(ctx, OUT, gx, gy + 2, 3, 1); else px(ctx, OUT, gx + 1, gy, 1, gh);
      }
      if (st) add(tx + (i ? 11 : 4), ty + (up ? 7 : 9), 11, a, col, ga);
    }
    /* landmarks' neon, and fires that flicker */
    world.marks.forEach(function (m) {
      var mx = (m.x + m.w / 2) * TS - cx, my = m.y * TS - cy;
      if (m.fire) { var f = 1 + 0.12 * Math.sin(now / 90 + m.x) + 0.08 * Math.sin(now / 37 + m.y); add(mx, my + 8, 34 * f, 0.95, '#ff8a3a', 0.35 * f); return; }
      var col = MARK_GLOW[m.id] || pal(world.dist[m.y * world.W + m.x]).glow[0];
      /* a sign with a bad letter glows a touch less while it's out, and
         now and then the whole sign stutters */
      if (hash(m.x * 3 + m.y, 11) < 0.35 && hash(m.x + m.y, Math.floor(now / 70)) < 0.03) return;
      add(mx, my + m.h * TS * 0.45, Math.max(m.w, m.h) * 11 + 10, letterOut(m, now) ? 0.6 : 0.7, col, letterOut(m, now) ? 0.17 : 0.22);
      if (m.room || m.home) { var dc = doorCols(m); add((dc[0] + dc.length / 2) * TS - cx, (m.y + m.h) * TS - cy - 2, 18, 0.8, '#ffe97c', 0.15); }
    });
    /* the lighthouse sweeps */
    world.marks.forEach(function (m) {
      if (m.id !== 'noorborj') return;
      var a = now / 1400, bx = (m.x + m.w / 2) * TS - cx, by = m.y * TS - cy + 6;
      for (var j = 1; j <= 5; j++) add(bx + Math.cos(a) * j * 22, by + Math.sin(a) * j * 11, 14 + j * 3, 0.5, '#ffe97c', 0.12);
    });
    /* naturia's flora glows: some trees and grass, a slow pulse */
    var nat = D.findIndex ? D.findIndex(function (d) { return d.id === 'naturia'; }) : -1, BIO = ['#3affc8', '#b28cff', '#7cf5ff'];
    if (nat >= 0) for (var by = y0; by <= y0 + VH + 1 && by < world.H; by++) for (var bx = x0; bx <= x0 + VW + 1 && bx < world.W; bx++) {
      var bk = by * world.W + bx, bt = world.tile[bk];
      if (world.dist[bk] !== nat || (bt !== T.TREE && bt !== T.GRASS)) continue;
      var bh = hash(bx + 17, by + 29);
      if (bt === T.GRASS ? bh > 0.18 : bh > 0.6) continue;
      var pulse = 0.8 + 0.2 * Math.sin(now / 900 + bh * 40);
      add(bx * TS - cx + 8, by * TS - cy + (bt === T.TREE ? 6 : 10), (bt === T.TREE ? 18 : 10) * pulse, 0.6, BIO[Math.floor(bh * 97) % 3], 0.4 * pulse);
    }
    /* you can always see your own feet; out in the wilds, only just */
    var out = wild();
    add(ppx - cx + 8, ppy - cy + 8, out ? 14 : 26, out ? 0.4 : 0.55, null, 0);
    var g = lightCv.getContext('2d');
    g.setTransform(ART, 0, 0, ART, 0, 0); g.imageSmoothingEnabled = false;
    g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, W, Hh);
    g.fillStyle = 'rgba(2,3,12,' + ((out ? 0.96 : 0.66) * dk).toFixed(3) + ')'; g.fillRect(0, 0, W, Hh);
    g.globalCompositeOperation = 'destination-out';
    /* the flashlight: a cone the way you face */
    if (torchLit) {
      var fd = DIRS[me.dir], ox = ppx - cx + 8, oy = ppy - cy + 8, ang = Math.atan2(fd[1], fd[0]), R = 104;
      var cg = g.createRadialGradient(ox, oy, 6, ox, oy, R);
      cg.addColorStop(0, 'rgba(0,0,0,.97)'); cg.addColorStop(0.6, 'rgba(0,0,0,.7)'); cg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = cg; g.beginPath(); g.moveTo(ox, oy); g.arc(ox, oy, R, ang - 0.48, ang + 0.48); g.closePath(); g.fill();
    }
    /* each light cuts a banded hole in the dark... */
    lights.forEach(function (l) {
      var r = Math.round(l.r);
      g.globalAlpha = Math.min(1, l.a); g.drawImage(disc(r), Math.round(l.x) - r, Math.round(l.y) - r, r * 2, r * 2);
    });
    g.globalAlpha = 1;
    ctx.drawImage(lightCv, 0, 0, W, Hh);
    /* ...and adds its colour on top, a little smaller */
    ctx.globalCompositeOperation = 'lighter';
    lights.forEach(function (l) {
      if (!l.col) return;
      var r = Math.round(l.r * 0.8);
      ctx.globalAlpha = Math.min(1, l.ga * dk); ctx.drawImage(disc(r, l.col), Math.round(l.x) - r, Math.round(l.y) - r, r * 2, r * 2);
    });
    ctx.globalAlpha = 1;
    /* lights by the water drop a wobbling streak down across it */
    lights.forEach(function (l) {
      if (!l.col || l.r < 11) return;
      var wx = Math.floor((l.x + cx) / TS), wy = Math.floor((l.y + cy) / TS);
      for (var j = 1; j <= 3; j++) {
        if (!M.water(world, wx, wy + j)) continue;
        var top = (wy + j) * TS - cy, fade = 1 - (j - 1) / 3;
        for (var r = 0; r < TS; r += 2) {
          var wob = Math.round(Math.sin(now / 420 + r * 0.6 + wx) * 1.5), wd = 2 + ((r + Math.floor(now / 300)) % 3);
          ctx.fillStyle = rgba(l.col, (0.45 * dk * fade * (l.ga > 0.25 ? 1 : 0.7)).toFixed(3));
          ctx.fillRect(Math.round(l.x) - (wd >> 1) + wob, top + r, wd, 1);
        }
      }
    });
    /* rain wets the asphalt: coloured lights smear a long shimmering band
       straight down the road below them, broken into dashes like a lens */
    if (sky.rain > 0.15) {
      var wet = Math.min(1, (sky.rain - 0.15) / 0.5) * dk;
      lights.forEach(function (l) {
        if (!l.col || l.r < 11) return;
        var wx = Math.floor((l.x + cx) / TS), wy = Math.floor((l.y + cy) / TS), big = l.r >= 24, reach = big ? 6 : 3;
        var w0 = Math.max(2, Math.min(9, Math.round(l.r / 5))), str = (l.ga > 0.2 ? 0.34 : 0.24) * wet;
        for (var j = 1; j <= reach; j++) {
          var ty0 = wy + j;
          if (ty0 < 0 || ty0 >= world.H || wx < 0 || wx >= world.W) continue;
          var tk = ty0 * world.W + wx, tt = world.tile[tk];
          /* asphalt, and the city's paving slabs (not naturia's forest floor) */
          if (tt !== T.ROAD && !(tt === T.GROUND && world.dist[tk] >= 0 && world.dist[tk] !== nat)) continue;
          var top = ty0 * TS - cy, fade = 1 - (j - 1) / reach;
          for (var r = 0; r < TS; r++) {
            var d = (j - 1) * TS + r, ph = now / 260 + d * 0.45 + wx * 1.7;
            /* every few rows the band breaks: ripples catching the light */
            if (((d + Math.floor(now / 180)) % 5) === 4) continue;
            var wob = Math.round(Math.sin(ph) * (0.6 + d / 40)), wd = Math.max(1, Math.round(w0 * (1 - d / (reach * TS * 1.4)) + Math.sin(ph * 1.7)));
            ctx.fillStyle = rgba(l.col, (str * fade * (0.75 + 0.25 * Math.sin(ph * 0.8))).toFixed(3));
            ctx.fillRect(Math.round(l.x) - (wd >> 1) + wob, top + r, wd, 1);
            /* a hot core down the middle of the band */
            if (wd >= 3 && r % 2 === 0) { ctx.fillStyle = rgba('#ffffff', (str * 0.35 * fade).toFixed(3)); ctx.fillRect(Math.round(l.x) + wob, top + r, 1, 1); }
          }
        }
      });
    }
    if (torchLit) {
      var fd2 = DIRS[me.dir], tx2 = ppx - cx + 8, ty2 = ppy - cy + 8, a2 = Math.atan2(fd2[1], fd2[0]);
      var wg = ctx.createRadialGradient(tx2, ty2, 6, tx2, ty2, 104);
      wg.addColorStop(0, rgba('#fff3b0', (0.16 * dk).toFixed(3))); wg.addColorStop(1, rgba('#fff3b0', 0));
      ctx.fillStyle = wg; ctx.beginPath(); ctx.moveTo(tx2, ty2); ctx.arc(tx2, ty2, 104, a2 - 0.48, a2 + 0.48); ctx.closePath(); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  /* a block three or more deep stands two storeys at the front */
  /* how far the road runs from (x, y): [up, down, left, right], up to 6 */
  function roadRun(x, y, at) {
    var r = [0, 0, 0, 0], o = [[0, -1], [0, 1], [-1, 0], [1, 0]];
    for (var i = 0; i < 4; i++) while (r[i] < 6 && at(x + o[i][0] * (r[i] + 1), y + o[i][1] * (r[i] + 1)) === T.ROAD) r[i]++;
    return r;
  }
  /* 1024 centre line along the top (an east-west road), 2048 down the left
     (north-south); 4096 / 8192 a zebra across an east-west / north-south road */
  var LANES = 4;
  function laneMarks(x, y, at) {
    var r = roadRun(x, y, at), m = 0;
    if (r[0] + r[1] + 1 === LANES) {
      var a = roadRun(x - 1, y, at), b = roadRun(x + 1, y, at);
      if ((at(x - 1, y) === T.ROAD && a[0] + a[1] + 1 > LANES) || (at(x + 1, y) === T.ROAD && b[0] + b[1] + 1 > LANES)) m |= 4096;
      else if (r[0] === LANES >> 1) m |= 1024;
    }
    if (r[2] + r[3] + 1 === LANES) {
      var c = roadRun(x, y - 1, at), e = roadRun(x, y + 1, at);
      if ((at(x, y - 1) === T.ROAD && c[2] + c[3] + 1 > LANES) || (at(x, y + 1) === T.ROAD && e[2] + e[3] + 1 > LANES)) m |= 8192;
      else if (r[2] === LANES >> 1) m |= 2048;
    }
    return m;
  }
  function storey(x, y) {
    var B = T.BUILDING, W = world.W;
    return y > 0 && y + 1 < world.H && world.tile[y * W + x] === B && world.tile[(y + 1) * W + x] === B && world.tile[(y - 1) * W + x] === B
      && (y + 2 >= world.H || world.tile[(y + 2) * W + x] !== B);
  }
  /* ── the shoreline, rounded: tiles meet the water on a grid, so the coast
     comes out in stair steps. land jutting into the water gets its corner
     washed away, and water tucked into the land gets its corner filled in,
     each with the foam running along the cut ── */
  var CORNER = [[1, -1, 0, 1], [1, 1, 1, 2], [-1, 1, 2, 3], [-1, -1, 3, 0]];  /* NE SE SW NW: diagonal, the two sides */
  var SIDE = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  function landBase(t, di) {
    if (ART > 1 && window.MFTiles) { if (!TILE_X) TILE_X = { T: T, D: D, pal: pal, OUT: OUT, upperOn: upperOn }; if (t === T.DEEP || t === T.SHALLOW) return null; return window.MFTiles.base(t, di, TILE_X); }
    var p = pal(di);
    return t === T.SAND ? '#5e523c' : t === T.GRASS || t === T.TREE ? p.grass : t === T.GROUND || t === T.STALL ? p.ground : t === T.MAINLAND ? '#14301c' : t === T.ROAD ? p.road : null;
  }
  function seaOf(t) { if (ART > 1 && window.MFTiles) return window.MFTiles.base(t, -1, TILE_X || (TILE_X = { T: T, D: D, pal: pal, OUT: OUT, upperOn: upperOn })); return t === T.DEEP ? '#0a1834' : '#123563'; }
  /* a triangle in corner c of the tile at (sx, sy): pixels within n of the corner */
  function wedge(sx, sy, c, n, col, edge) {
    for (var i = 0; i <= n; i++) {
      var len = n - i, ex = c === 0 || c === 1, ey = c === 1 || c === 2;
      var rx = ex ? sx + TS - 1 - i : sx + i, ry = ey ? sy + TS - len : sy;
      if (len > 0) px(ctx, col, rx, ry, 1, len);
      if (edge) px(ctx, edge, rx, ey ? ry - 1 : sy + len, 1, 1);
    }
  }
  var FOAM = '#7fc4ec', CUT = 4;
  function shores(x0, y0, cx, cy, at, wet) {
    for (var y = y0; y <= y0 + VH && y < world.H; y++) for (var x = x0; x <= x0 + VW && x < world.W; x++) {
      var k = y * world.W + x, t = world.tile[k], sx = x * TS - cx, sy = y * TS - cy;
      for (var c = 0; c < 4; c++) {
        var C = CORNER[c], a = SIDE[C[2]], b = SIDE[C[3]];
        var ta = at(x + a[0], y + a[1]), tb = at(x + b[0], y + b[1]), td = at(x + C[0], y + C[1]);
        if ((t === T.DEEP || t === T.SHALLOW) && ta === tb && ta === td && (ta === T.DEEP || ta === T.SHALLOW) && ta !== t) {
          /* deep tucked into shallow or the other way: round that corner too */
          wedge(sx, sy, c, CUT, seaOf(ta), null);
        } else if (wet(t)) {
          /* water with land on both sides of this corner: fill it in */
          var lc = landBase(ta, world.dist[(y + a[1]) * world.W + x + a[0]]);
          if (!wet(ta) && !wet(tb) && !wet(td) && lc && landBase(tb, 0) && landBase(td, 0)) wedge(sx, sy, c, CUT, lc, FOAM);
        } else if (landBase(t, world.dist[k]) && wet(ta) && wet(tb) && wet(td)) {
          /* land poking out: wash the corner away, and stop the
             neighbours' foam where the new edge takes over */
          var sea = seaOf(td);
          wedge(sx, sy, c, CUT, sea, FOAM);
          var ex = c === 0 || c === 1, ey = c === 1 || c === 2;
          px(ctx, sea, ex ? sx + TS - CUT : sx, ey ? sy + TS : sy - 1, CUT, 1);
          px(ctx, sea, ex ? sx + TS : sx - 1, ey ? sy + TS - CUT : sy, 1, CUT);
        }
      }
    }
  }

  /* ── ambient life: each district has something in the air. particles
     live in world pixels; the glowing kinds draw over the night so they
     shine, the rest under it so they darken with everything else ── */
  var parts = [], partAt = 0, dustAt = 0, splashStep = -1;
  var AMBIENT = { worldwood: 'steam', yucayeque: 'fly', vistadelsol: 'fly', naturia: 'spore', majinryu: 'petal', redrum: 'litter', haven: 'bird' };
  var GLOWS = { fly: 1, spore: 1 };
  function distId(di) { return di >= 0 ? D[di].id : di === -2 ? 'vistadelsol' : ''; }
  function ambient(now, cx, cy, x0, y0, ppx, ppy) {
    var dt = Math.min(0.05, (now - (partAt || now)) / 1000), dk = darkness(novaNow()); partAt = now;
    function tileAt(id, ok) {
      for (var n = 0; n < 8; n++) {
        var tx = x0 + Math.floor(Math.random() * (VW + 1)), ty = y0 + Math.floor(Math.random() * (VH + 1));
        if (tx >= world.W || ty >= world.H) continue;
        var k = ty * world.W + tx;
        if (distId(world.dist[k]) === id && ok(world.tile[k])) return [tx, ty];
      }
      return null;
    }
    function add(kind, x, y, vx, vy, life, col) { if (parts.length < 140) parts.push({ k: kind, x: x, y: y, vx: vx, vy: vy, t0: now, life: life, col: col, seed: Math.random() * 100 }); }
    /* what's on screen: the district underfoot, plus a peek at the corners */
    var near = {};
    [[me.x, me.y], [x0, y0], [x0 + VW, y0], [x0, y0 + VH], [x0 + VW, y0 + VH]].forEach(function (c) {
      if (c[0] < world.W && c[1] < world.H) near[distId(world.dist[c[1] * world.W + c[0]])] = 1;
    });
    Object.keys(near).forEach(function (id) {
      var kind = AMBIENT[id], at;
      if (kind === 'steam') {
        /* a few fixed vents in the road, each breathing */
        for (var y = y0; y <= y0 + VH && y < world.H; y++) for (var x = x0; x <= x0 + VW && x < world.W; x++) {
          var k = y * world.W + x;
          if (world.tile[k] === T.ROAD && distId(world.dist[k]) === id && hash(x + 7, y + 3) < 0.06 && Math.random() < dt * 5)
            add('steam', x * TS + 6 + Math.random() * 4, y * TS + 9, (Math.random() - 0.5) * 3, -9 - Math.random() * 4, 1.6, null);
        }
      } else if (kind === 'fly' && dk > 0.25 && Math.random() < dt * 10) {
        if ((at = tileAt(id, function (t) { return t === T.GRASS || t === T.TREE || t === T.MAINLAND; })))
          add('fly', at[0] * TS + Math.random() * TS, at[1] * TS + Math.random() * TS, 0, 0, 4 + Math.random() * 3, '#ffe97c');
      } else if (kind === 'spore' && Math.random() < dt * 9) {
        if ((at = tileAt(id, function (t) { return t === T.GRASS || t === T.TREE || t === T.GROUND; })))
          add('spore', at[0] * TS + Math.random() * TS, at[1] * TS + Math.random() * TS, 0, -3 - Math.random() * 3, 5, ['#3affc8', '#b28cff', '#7cf5ff'][Math.floor(Math.random() * 3)]);
      } else if (kind === 'petal' && Math.random() < dt * 9) {
        if ((at = tileAt(id, function () { return true; })))
          add('petal', at[0] * TS + Math.random() * TS, at[1] * TS - 20, 5 + Math.random() * 4, 9 + Math.random() * 4, 4.5, Math.random() < 0.5 ? '#ffb7d0' : '#ff8fb8');
      } else if (kind === 'litter' && Math.random() < dt * 0.8) {
        if ((at = tileAt(id, function (t) { return t === T.ROAD; })))
          add('litter', at[0] * TS, at[1] * TS + 4 + Math.random() * 8, 22 + Math.random() * 14, 0, 3, Math.random() < 0.6 ? '#d8d4c8' : '#c8a878');
      } else if (kind === 'bird' && dk < 0.5 && Math.random() < dt * 0.25) {
        add('bird', cx - 8, cy + 10 + Math.random() * (VH * TS * 0.6), 34 + Math.random() * 10, (Math.random() - 0.5) * 6, (VW * TS + 16) / 34, OUT);
      }
    });
    /* dust off your heels when you run */
    if (running() && now - dustAt > 110) {
      dustAt = now;
      var d = DIRS[me.dir];
      for (var j = 0; j < 2; j++) add('dust', ppx + 8 - d[0] * 4 + (j ? 3 : -3), ppy + 14 - d[1] * 2, -d[0] * 6 + (Math.random() - 0.5) * 6, -4 - Math.random() * 4, 0.45, '#a89878');
    }
    /* chimney smoke, leaning the way the clouds drift */
    if (!inside) for (var cy2 = y0; cy2 <= y0 + VH && cy2 < world.H; cy2++) for (var cx2 = x0; cx2 <= x0 + VW && cx2 < world.W; cx2++) {
      if (!chimneyAt(cx2, cy2) || Math.random() > dt * 2.6) continue;
      var cs = chimneySpot(cx2, cy2);
      add('smoke', cs[0] + 2, cs[1] - 1, 2 + Math.random() * 3, -7 - Math.random() * 3, 3 + Math.random(), null);
    }
    /* in the rain every footfall kicks up a splash: a ring on the wet ground
       and a few drops thrown up and out, more of them when you run */
    if (!inside && !me.sail && me.moving && sky.rain > 0.2 && me.step !== splashStep) {
      splashStep = me.step;
      var sd = DIRS[me.dir], fx = ppx + 8 + (me.step ? 3 : -3) - sd[0] * 2, fy = ppy + 15 - sd[1] * 2, nd = running() ? 4 : 2 + (sky.rain > 0.9 ? 1 : 0);
      add('ring', fx, fy, 0, 0, 0.35, '#c8d2ff');
      for (var sj = 0; sj < nd; sj++) add('splash', fx, fy - 1, (Math.random() - 0.5) * 34 - sd[0] * 8, -18 - Math.random() * 22, 0.32 + Math.random() * 0.12, '#d6deff');
    } else if (!me.moving) splashStep = -1;
    parts = parts.filter(function (q) { return (now - q.t0) / 1000 < q.life; });
    parts.forEach(function (q) {
      var age = (now - q.t0) / 1000;
      if (q.k === 'fly') { q.vx += (Math.random() - 0.5) * 40 * dt; q.vy += (Math.random() - 0.5) * 40 * dt; q.vx *= 0.96; q.vy *= 0.96; }
      if (q.k === 'spore' || q.k === 'petal') q.vx += Math.sin(now / 500 + q.seed) * 6 * dt;
      if (q.k === 'litter') q.vy = Math.sin(age * 9 + q.seed) * 6;
      if (q.k === 'splash') q.vy += 160 * dt;
      if (q.k === 'smoke') { q.vx += (4 - q.vx) * dt * 0.5; q.vy *= 1 - dt * 0.25; }
      q.x += q.vx * dt; q.y += q.vy * dt;
    });
  }
  function drawAmbient(now, cx, cy, glows) {
    if (glows) ctx.globalCompositeOperation = 'lighter';
    parts.forEach(function (q) {
      if (!!GLOWS[q.k] !== glows) return;
      var a = (now - q.t0) / 1000 / q.life, x = Math.round(q.x - cx), y = Math.round(q.y - cy);
      if (x < -8 || y < -8 || x > VW * TS + 8 || y > VH * TS + 8) return;
      var fade = Math.min(1, a * 5, (1 - a) * 4);
      if (q.k === 'steam') { var r = 1 + Math.floor(a * 3); ctx.fillStyle = 'rgba(210,214,228,' + (0.5 * (1 - a)).toFixed(3) + ')'; ctx.fillRect(x - r, y - r, r * 2, r * 2); }
      else if (q.k === 'fly') { var bl = 0.5 + 0.5 * Math.sin(now / 180 + q.seed); ctx.fillStyle = rgba(q.col, (0.25 * bl * fade).toFixed(3)); ctx.fillRect(x - 1, y - 1, 3, 3); ctx.fillStyle = rgba(q.col, (0.9 * bl * fade).toFixed(3)); ctx.fillRect(x, y, 1, 1); }
      else if (q.k === 'spore') { ctx.fillStyle = rgba(q.col, (0.3 * fade).toFixed(3)); ctx.fillRect(x - 1, y - 1, 3, 3); ctx.fillStyle = rgba(q.col, (0.95 * fade).toFixed(3)); ctx.fillRect(x, y, 1, 1); }
      else if (q.k === 'petal') { ctx.globalAlpha = fade; var fl = Math.floor(now / 250 + q.seed) % 2; px(ctx, shade(q.col, 0.7), x, y + 1, fl ? 2 : 1, 1); px(ctx, q.col, x, y, fl ? 2 : 1, 1); ctx.globalAlpha = 1; }
      else if (q.k === 'litter') { ctx.globalAlpha = fade; px(ctx, q.col, x, y, 2, Math.floor(now / 120 + q.seed) % 2 ? 2 : 1); ctx.globalAlpha = 1; }
      else if (q.k === 'bird') { var up = Math.floor(now / 160 + q.seed) % 2 ? -1 : 1; px(ctx, q.col, x - 1, y, 3, 1); px(ctx, q.col, x - 2, y + up, 1, 1); px(ctx, q.col, x + 2, y + up, 1, 1); }
      else if (q.k === 'smoke') {
        /* a puff that swells and thins out; darker at night, lit at its edge */
        var sr = 1 + Math.floor(a * 4), dkn = darkness(novaNow()), sv = Math.round(170 - 90 * dkn);
        ctx.fillStyle = 'rgba(' + sv + ',' + sv + ',' + (sv + 14) + ',' + (0.42 * fade * (1 - a * 0.6)).toFixed(3) + ')';
        ctx.fillRect(x - sr, y - sr, sr * 2, sr * 2);
        if (sr > 1) { ctx.fillStyle = 'rgba(' + (sv + 30) + ',' + (sv + 30) + ',' + (sv + 40) + ',' + (0.25 * fade).toFixed(3) + ')'; ctx.fillRect(x - sr + 1, y - sr, sr * 2 - 2, 1); }
      }
      else if (q.k === 'splash') { ctx.fillStyle = rgba(q.col, (0.85 * (1 - a)).toFixed(3)); ctx.fillRect(x, y, 1, 1); }
      else if (q.k === 'ring') {
        var rw = 2 + Math.round(a * 6), rh = Math.max(1, Math.round(rw / 3));
        ctx.fillStyle = rgba(q.col, (0.55 * (1 - a)).toFixed(3));
        ctx.fillRect(x - rw, y, 1, 1); ctx.fillRect(x + rw, y, 1, 1);
        ctx.fillRect(x - rw + 1, y - rh, rw * 2 - 1, 1); ctx.fillRect(x - rw + 1, y + rh, rw * 2 - 1, 1);
      }
      else if (q.k === 'dust') { ctx.fillStyle = 'rgba(190,176,146,' + (0.7 * (1 - a)).toFixed(3) + ')'; ctx.fillRect(x, y, a < 0.4 ? 1 : 2, a < 0.4 ? 1 : 2); }
    });
    ctx.globalCompositeOperation = 'source-over';
  }

  /* ── the camera: it follows you with a little give instead of being
     nailed to you, and leans the way you're going (further when you run
     or sail) so you see what's coming, unless LOOK AHEAD is off in SYS. a jump (a door, a faint, a new
     map) cuts straight there. the picture is still drawn on whole pixels ── */
  var cam = { x: 0, y: 0, lx: 0, ly: 0, at: 0, world: null };
  function camera(now, ppx, ppy) {
    var dt = Math.min(0.05, (now - (cam.at || now)) / 1000), d = DIRS[me.dir];
    var ahead = me.moving && lookAhead ? (me.sail ? 2.5 : running() ? 2 : 1.2) * TS : 0, lean = 1 - Math.exp(-dt * 2.5);
    cam.at = now;
    cam.lx += (d[0] * ahead - cam.lx) * lean; cam.ly += (d[1] * ahead - cam.ly) * lean;
    var tx = ppx + cam.lx, ty = ppy + cam.ly;
    if (cam.world !== world || Math.abs(tx - cam.x) > 6 * TS || Math.abs(ty - cam.y) > 6 * TS) {
      cam.world = world; cam.lx = cam.ly = 0; cam.x = ppx; cam.y = ppy;
      return;
    }
    var k = 1 - Math.exp(-dt * 9);
    cam.x += (tx - cam.x) * k; cam.y += (ty - cam.y) * k;
  }

  /* ── weather: the same sky for everyone, picked per six nova hours from
     the day, so it lasts a while and anyone online sees the same rain.
     the amounts on screen ease toward it, so a shower rolls in and off.
     fog only forms in the morning. s.dev.weather forces one ── */
  var WEATHER = {
    clear:   { icon: '☀', rain: 0, fog: 0, dim: 0 },
    drizzle: { icon: '🌦', rain: 0.35, fog: 0, dim: 0.04 },
    rain:    { icon: '🌧', rain: 0.8, fog: 0, dim: 0.1 },
    storm:   { icon: '⛈', rain: 1.3, fog: 0, dim: 0.18, bolts: 1 },
    fog:     { icon: '🌫', rain: 0, fog: 1, dim: 0.02 }
  };
  function weatherAt(c) {
    if (s.dev && WEATHER[s.dev.weather]) return s.dev.weather;
    var block = Math.floor(c.hour / 6), r = hash(c.day * 4 + block, 9001);
    if (r < 0.42) return 'clear';
    if (r < 0.66) return 'drizzle';
    if (r < 0.84) return 'rain';
    if (r < 0.91) return 'storm';
    return c.hour < 12 ? 'fog' : 'drizzle';
  }
  var sky = { rain: 0, fog: 0, dim: 0, at: 0, bolt: 0, splashes: [] };
  /* the grade, last over every frame: the canvas's own contrast and
     saturation (a css filter, so the gpu does it; rain and fog wash it out),
     neon that still reads by day, and a vignette that closes in at night */
  var vignCv = null, gradeCss = '';
  function grade(now, cx, cy, dk) {
    var W = VW * TS, Hh = VH * TS, wet = inside ? 0 : Math.max(sky.rain, sky.fog), off = s.dev && s.dev.nograde;
    var con = inside ? 1.08 : 1.1 - 0.04 * dk, sat = (inside ? 1.12 : 1.16 + 0.12 * dk) - 0.3 * wet;
    var css = off ? 'none' : 'contrast(' + con.toFixed(2) + ') saturate(' + sat.toFixed(2) + ')';
    if (css !== gradeCss) { gradeCss = css; canvas.style.setProperty('--grade', css); }
    if (off) return;
    /* daylight is warm in the lights and cool in the shade */
    if (!inside && dk < 1) {
      ctx.globalCompositeOperation = 'soft-light';
      ctx.fillStyle = 'rgba(255,196,130,' + (0.22 * (1 - dk) * (1 - wet)).toFixed(3) + ')'; ctx.fillRect(0, 0, W, Hh);
      ctx.globalCompositeOperation = 'source-over';
    }
    if (!inside && dk < 1) {
      ctx.globalCompositeOperation = 'lighter';
      world.marks.forEach(function (m) {
        var col = MARK_GLOW[m.id];
        if (!col || m.fire) return;
        var r = Math.max(m.w, m.h) * 9 + 8, mx = (m.x + m.w / 2) * TS - cx, my = m.y * TS - cy + m.h * TS * 0.35;
        if (mx < -r || my < -r || mx > W + r || my > Hh + r) return;
        ctx.globalAlpha = 0.2 * (1 - dk) * (1 - 0.5 * wet); ctx.drawImage(disc(r, col), Math.round(mx) - r, Math.round(my) - r, r * 2, r * 2);
      });
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    }
    if (!vignCv || vignCv.width !== W * ART || vignCv.height !== Hh * ART) {
      vignCv = document.createElement('canvas'); vignCv.width = W * ART; vignCv.height = Hh * ART;
      var g = vignCv.getContext('2d'), R = Math.sqrt(W * W + Hh * Hh) / 2 * ART;
      var vg = g.createRadialGradient(W * ART / 2, Hh * ART / 2, R * 0.45, W * ART / 2, Hh * ART / 2, R);
      vg.addColorStop(0, 'rgba(6,4,18,0)'); vg.addColorStop(0.6, 'rgba(6,4,18,.45)'); vg.addColorStop(1, 'rgba(6,4,18,1)');
      g.fillStyle = vg; g.fillRect(0, 0, W * ART, Hh * ART);
    }
    ctx.globalAlpha = inside ? 0.6 : 0.45 + 0.25 * dk; ctx.drawImage(vignCv, 0, 0, W, Hh); ctx.globalAlpha = 1;
  }
  function drawWeather(now, cx, cy) {
    var W = VW * TS, Hh = VH * TS, w = WEATHER[weatherAt(novaNow())];
    var dt = Math.min(0.05, (now - (sky.at || now)) / 1000), k = sky.at ? 1 - Math.exp(-dt * 0.6) : 1;
    sky.at = now;
    sky.rain += (w.rain - sky.rain) * k; sky.fog += (w.fog - sky.fog) * k; sky.dim += (w.dim - sky.dim) * k;
    if (sky.dim > 0.005) { ctx.fillStyle = 'rgba(10,12,30,' + sky.dim.toFixed(3) + ')'; ctx.fillRect(0, 0, W, Hh); }
    /* fog: a pale wash and slow banks drifting across */
    if (sky.fog > 0.01) {
      ctx.fillStyle = 'rgba(190,196,216,' + (0.16 * sky.fog).toFixed(3) + ')'; ctx.fillRect(0, 0, W, Hh);
      ctx.fillStyle = 'rgba(206,212,232,' + (0.09 * sky.fog).toFixed(3) + ')';
      for (var b = 0; b < 8; b++) {
        /* each bank a lens of 2px rows, overlapping into a soft edge */
        var bw = 70 + (b * 37) % 60, bh = 14 + (b * 13) % 12;
        var bx = ((b * 97 + now * (0.006 + b * 0.0015) - cx * 0.3) % (W + bw) + W + bw) % (W + bw) - bw;
        var by = ((b * 61 - cy * 0.3) % (Hh + 30) + Hh + 30) % (Hh + 30) - 15;
        for (var row = 0; row < bh; row += 2) {
          var e2 = (row - bh / 2) / (bh / 2), rw = Math.round(bw * Math.sqrt(Math.max(0, 1 - e2 * e2)));
          ctx.fillRect(Math.round(bx + (bw - rw) / 2), Math.round(by) + row, rw, 2);
          ctx.fillRect(Math.round(bx + (bw - rw * 0.6) / 2), Math.round(by) + row, Math.round(rw * 0.6), 2);
        }
      }
    }
    /* rain: more drops, longer and more slanted the harder it comes down */
    if (sky.rain > 0.02) {
      var drops = Math.round(VW * VH / 6 * sky.rain), slant = 0.1 + sky.rain * 0.3, len = 2 + Math.round(sky.rain * 3);
      ctx.fillStyle = 'rgba(159,140,255,' + (0.22 + 0.12 * Math.min(1, sky.rain)).toFixed(3) + ')';
      for (var r = 0; r < drops; r++) {
        var fall = 0.3 + (r % 5) * 0.03, ry = (r * 37 + now * fall) % Hh, rx = ((r * 53 + now * fall * slant) % W + W) % W;
        for (var j = 0; j < len; j++) ctx.fillRect(Math.floor(rx + j * slant), Math.floor(ry + j), 1, 1);
      }
      /* splashes where it lands, held in world pixels so they stay put */
      var n = sky.rain * 45 * dt;
      while (n > 0 && sky.splashes.length < 60) {
        if (n < 1 && Math.random() > n) break;
        sky.splashes.push({ x: cx + Math.random() * W, y: cy + Math.random() * Hh, t0: now }); n--;
      }
    }
    sky.splashes = sky.splashes.filter(function (q) { return now - q.t0 < 240; });
    ctx.fillStyle = 'rgba(190,180,255,.45)';
    sky.splashes.forEach(function (q) {
      var x = Math.round(q.x - cx), y = Math.round(q.y - cy);
      if (now - q.t0 < 110) ctx.fillRect(x, y, 1, 1);
      else { ctx.fillRect(x - 1, y, 1, 1); ctx.fillRect(x + 1, y, 1, 1); ctx.fillRect(x, y - 1, 1, 1); }
    });
    /* a storm throws lightning: a flash, a gap, a smaller flash */
    if (w.bolts && !sky.bolt && Math.random() < dt * 0.15) sky.bolt = now;
    if (sky.bolt) {
      var e = now - sky.bolt, fl = e < 70 ? 0.55 : e < 140 ? 0 : e < 230 ? 0.35 : e < 600 ? 0.35 * (1 - (e - 230) / 370) : -1;
      if (fl < 0) sky.bolt = 0;
      else if (fl > 0) { ctx.fillStyle = 'rgba(230,234,255,' + fl.toFixed(3) + ')'; ctx.fillRect(0, 0, W, Hh); }
    }
  }

  /* ── a little bubble over whatever you're facing that A would use:
     dots for someone to talk to, an A for a thing ── */
  function usable(tx, ty) {
    if (npcs.some(function (n) { return n.x === tx && n.y === ty; })) return 'talk';
    if (L && (!inside || inside.place) && L.list().some(function (o) { return o.x === tx && o.y === ty; })) return 'talk';
    if (world.signs.some(function (sg) { return sg.x === tx && sg.y === ty; })) return 'use';
    var m = markAt(tx, ty);
    if (m && (m.shop || m.store || m.home || (m.room && !inside) || m.game || m.vend || m.fire || m.fountain || m.shut || m.text
      || (inside && (m.kitchen || m.chest)))) return 'use';
    return '';
  }
  var GLYPH_A = ['.#.', '#.#', '###', '#.#'];
  function drawPrompt(now, cx, cy) {
    if (me.moving || talkBox || phone || mini || counter || table || fainting) return;
    var d = DIRS[me.dir], tx = me.x + d[0], ty = me.y + d[1], what = usable(tx, ty);
    if (!what) return;
    var bx = tx * TS - cx + 4, by = ty * TS - cy - 12 - (Math.floor(now / 400) % 2);
    px(ctx, OUT, bx, by, 9, 8); px(ctx, '#f4f6ff', bx + 1, by + 1, 7, 6);
    px(ctx, OUT, bx + 3, by + 8, 3, 1); px(ctx, '#f4f6ff', bx + 4, by + 7, 1, 1);
    if (what === 'talk') { px(ctx, OUT, bx + 2, by + 4, 1, 1); px(ctx, OUT, bx + 4, by + 4, 1, 1); px(ctx, OUT, bx + 6, by + 4, 1, 1); }
    else GLYPH_A.forEach(function (r, yy) { for (var xx = 0; xx < 3; xx++) if (r.charAt(xx) === '#') px(ctx, OUT, bx + 3 + xx, by + 2 + yy, 1, 1); });
  }

  /* which frame: a foot at a time while walking, a slow breath standing */
  function walkFrame(moving, t, foot) { return moving && t > 0.25 && t < 0.75 ? (foot ? 1 : 2) : 0; }
  function idleFrame(now, seed) { return (now + seed * 397) % 2600 < 420 ? 3 : 0; }

  function draw(now) {
    var wave = Math.floor(now / 380) % 4;
    var ppx = (me.moving ? me.fx + (me.x - me.fx) * me.t : me.x) * TS, ppy = (me.moving ? me.fy + (me.y - me.fy) * me.t : me.y) * TS;
    /* a room smaller than the screen sits in the middle of it, in the dark */
    camera(now, ppx, ppy);
    var cx = world.W <= VW ? -Math.floor((VW - world.W) * TS / 2) : Math.round(Math.max(0, Math.min(world.W * TS - VW * TS, cam.x - (VW * TS) / 2 + TS / 2)));
    var cy = world.H <= VH ? -Math.floor((VH - world.H) * TS / 2) : Math.round(Math.max(0, Math.min(world.H * TS - VH * TS, cam.y - (VH * TS) / 2 + TS / 2)));
    if (now < shake.until) { cx += Math.round((Math.random() * 2 - 1) * shake.amp); cy += Math.round((Math.random() * 2 - 1) * shake.amp); }
    lastCam = [cx, cy];
    if (inside) {
      if (!tiles._void) {
        var vc = document.createElement('canvas'); vc.width = vc.height = 16;
        var vg = vc.getContext('2d');
        vg.fillStyle = '#05060b'; vg.fillRect(0, 0, 16, 16);
        vg.fillStyle = '#080a12';
        for (var vy = 0; vy < 16; vy++) for (var vx = 0; vx < 16; vx++) if (hash(vx, vy + 100) < 0.15) vg.fillRect(vx, vy, 1, 1);
        vg.fillStyle = '#030408';
        for (vy = 0; vy < 16; vy++) for (vx = 0; vx < 16; vx++) if (hash(vx + 50, vy + 150) < 0.1) vg.fillRect(vx, vy, 1, 1);
        tiles._void = vc;
      }
      ctx.fillStyle = ctx.createPattern(tiles._void, 'repeat');
      ctx.fillRect(0, 0, VW * TS, VH * TS);
    }
    var x0 = Math.max(0, Math.floor(cx / TS)), y0 = Math.max(0, Math.floor(cy / TS)), x, y;
    function at(xx, yy) { return xx < 0 || yy < 0 || xx >= world.W || yy >= world.H ? T.DEEP : world.tile[yy * world.W + xx]; }
    function wet(tt) { return tt === T.DEEP || tt === T.SHALLOW; }
    for (y = y0; y <= y0 + VH; y++) for (x = x0; x <= x0 + VW; x++) {
      if (x >= world.W || y >= world.H) continue;
      var k = y * world.W + x, t = world.tile[k], di = world.dist[k];
      if (t === T.LANDMARK) { if (!inside && !deco.under[k]) continue; t = inside ? (y ? world.floor || T.FLOOR : world.edge || T.WALL) : T.GROUND; }
      var v = Math.floor(hash(x, y) * 32), m = 0, rv = 0, dr = 0;
      var nb = [at(x, y - 1), at(x + 1, y), at(x, y + 1), at(x - 1, y)];
      for (var b = 0; b < 4; b++) {
        var o = nb[b], hit;
        if (t === T.BUILDING) hit = o === T.BUILDING;
        else if (t === T.ROAD) hit = o === T.ROAD || o === T.BRIDGE;
        else if (t === T.GRASS) hit = !inside && o !== T.GRASS && o !== T.TREE && !wet(o) && o !== T.DEEP;
        else if (wet(t)) hit = !wet(o) && o !== T.BRIDGE;
        else if (t === T.BRIDGE) hit = wet(o);
        else if (t === T.SAND) hit = wet(o);
        else if (t === T.WALL) hit = o === T.WALL;
        if (hit) m |= 1 << b;
      }
      if (t === T.BUILDING || t === T.ROAD || t === T.GRASS) {
        var same = t === T.GRASS ? 0 : 1, dg = [at(x + 1, y - 1), at(x + 1, y + 1), at(x - 1, y + 1), at(x - 1, y - 1)];
        for (var c = 0; c < 4; c++) {
          if (((m >> c) & 1) !== same || ((m >> ((c + 1) % 4)) & 1) !== same) continue;
          var od = dg[c], dHit = t === T.BUILDING ? od !== T.BUILDING : t === T.ROAD ? od !== T.ROAD && od !== T.BRIDGE
            : od !== T.GRASS && od !== T.TREE && !wet(od) && od !== T.DEEP;
          if (dHit) m |= 16 << c;
        }
      }
      /* the wide roads: a centre line between the lanes, a zebra crossing
         where a road meets a junction */
      if (t === T.ROAD && di >= 0) m |=laneMarks(x, y, at) | (hash(x * 5 + 1, y * 3) > 0.25 ? 16384 : 0);
      if (t === T.BUILDING) {
        rv = deco.roof[k]; dr = deco.door[k];
        if (storey(x, y)) m = (m & 15) | 256;
        else if (y > 0 && !(m & 4) && storey(x, y - 1)) m |= 512;
      }
      else if (t !== T.STALL && t !== T.ROAD && t !== T.GROUND && t !== T.SAND && t !== T.MAINLAND) v &= 7;
      var w = wet(t) ? wave : 0;
      var key = t + '.' + di + '.' + v + '.' + m + '.' + w + '.' + rv + dr;
      ctx.drawImage(tileCanvas(key, function (g) { paintTile(g, t, di, v, m, w, rv, dr); }), x * TS - cx, y * TS - cy, TS, TS);
    }
    if (!inside) { shores(x0, y0, cx, cy, at, wet); glints(x0, y0, cx, cy, now); }
    var sunUp = inside ? SHADE * 0.6 : SHADE * (1 - darkness(novaNow())), sl = inside ? 1 : shadowLen(novaNow());
    SH_X = Math.round(4 * sl); SH_Y = Math.round(3 * sl);
    shadows(x0, y0, cx, cy, at, sunUp);
    world.marks.forEach(function (m) {
      if (m.x * TS - cx > VW * TS || (m.x + m.w) * TS - cx < 0 || m.y * TS - cy > VH * TS || (m.y + m.h) * TS - cy < 0) return;
      if (window.MFArt && window.MFArt.draw(ctx, 'mark:' + m.id, m.x * TS - cx, m.y * TS - cy)) return;
      ctx.drawImage(markCanvas(m), m.x * TS - cx, m.y * TS - cy, m.w * TS, m.h * TS);
      deadLetter(m, now, m.x * TS - cx, m.y * TS - cy);
    });
    world.signs.forEach(function (sg) {
      var sx = sg.x * TS - cx, sy = sg.y * TS - cy;
      if (sx < -TS || sy < -TS || sx > VW * TS || sy > VH * TS) return;
      px(ctx, 'rgba(0,0,0,' + (SHADE * (1 - darkness(novaNow()))).toFixed(3) + ')', sx + 2 + SH_X, sy + 2 + SH_Y, 12, 8);
      px(ctx, OUT, sx + 6, sy + 8, 4, 8); px(ctx, '#5a3a22', sx + 7, sy + 9, 2, 6);
      /* the board rocks on its post in the wind, a row at a time: the foot
         stays put, the top leans up to a pixel, further in a storm */
      var gust = (Math.sin(now / 1300 + sg.x * 1.7) * 0.6 + Math.sin(now / 470 + sg.y) * 0.25) * (1 + Math.min(1, sky.rain) * 0.8);
      for (var r = 0; r < 8; r++) {
        var o = Math.round(gust * (8 - r) / 8 * 2) / 2, ry = sy + 2 + r, bx = sx + 2 + o;
        px(ctx, OUT, bx, ry, 12, 1);
        if (r === 0 || r === 7) continue;
        px(ctx, '#c8a878', bx + 1, ry, 10, 1);
        if (r === 3) px(ctx, '#8a6a48', bx + 2, ry, 8, 1);
        if (r === 5) px(ctx, '#8a6a48', bx + 2, ry, 6, 1);
      }
    });
    if (!inside) { drawShoals(cx, cy, now); drawWet(cx, cy, now); drawChimneys(cx, cy); drawLamps(cx, cy); drawProps(cx, cy); drawPuddles(cx, cy, now); drawLoose(cx, cy, now); drawPiles(cx, cy, now); }
    /* the boat's wake: pairs of foam flecks spreading and fading */
    wakes = wakes.filter(function (k) { return now - k.t0 < 1100; });
    wakes.forEach(function (k) {
      var a = (now - k.t0) / 1100, sp = 1 + a * 6, ox = k.d[1] * sp, oy = k.d[0] * sp;
      ctx.fillStyle = 'rgba(216,240,255,' + (0.7 * (1 - a)).toFixed(3) + ')';
      ctx.fillRect(Math.round(k.x - cx + ox), Math.round(k.y - cy + oy), 2, 1);
      ctx.fillRect(Math.round(k.x - cx - ox) - 1, Math.round(k.y - cy - oy), 2, 1);
    });
    if (!inside) drawBodies(cx, cy, now);
    /* people, back to front */
    /* only who's on screen: the whole city's crowd would rebuild sprites every frame */
    function onScreen(wx, wy) { return wx - cx > -TS && wy - cy > -TS && wx - cx < VW * TS && wy - cy < VH * TS + TS; }
    var who = [];
    npcs.forEach(function (n) {
      var nx = (n.moving ? n.fx + (n.x - n.fx) * n.t : n.x) * TS, ny = (n.moving ? n.fy + (n.y - n.fy) * n.t : n.y) * TS;
      if (!onScreen(nx, ny)) return;
      who.push({ x: nx, y: ny, img: sprite(n.look === 'gen' ? crowdLook(n) : LOOKS[n.look] || LOOKS.local, n.dir, n.moving ? walkFrame(true, n.t, n.step) : idleFrame(now, n.hx * 7 + n.hy)), d: n.dir });
    });
    mobs.forEach(function (m) {
      var mx = (m.moving ? m.fx + (m.x - m.fx) * m.t : m.x) * TS, my = (m.moving ? m.fy + (m.y - m.fy) * m.t : m.y) * TS;
      if (!onScreen(mx, my)) return;
      if (now < m.lunge) { var ld = DIRS[m.dir]; mx += ld[0] * 3; my += ld[1] * 3; }
      who.push({ x: mx, y: my, img: sprite(m.look, m.dir, walkFrame(m.moving, m.t, m.step)), mob: m, d: m.dir });
    });
    seaShown(who, onScreen);
    if (encounter && encounter.state !== 'gone') {
      var ex =(encounter.moving ? encounter.fx + (encounter.x - encounter.fx) * encounter.t : encounter.x) * TS;
      var ey = (encounter.moving ? encounter.fy + (encounter.y - encounter.fy) * encounter.t : encounter.y) * TS;
      if (onScreen(ex, ey)) who.push({ x: ex, y: ey, enc: encounter });
    }
    /* trees, so you walk behind a canopy and in front of a trunk */
    for (y = y0; y <= y0 + VH + 1 && y < world.H; y++) for (x = Math.max(0, x0 - 1); x <= x0 + VW + 1 && x < world.W; x++) {
      var tk = y * world.W + x;
      if (world.tile[tk] !== T.TREE) continue;
      var th = hash(x + 101, y + 57), tv = Math.floor(th * 40), tvar = tv % 5 + 5 * ((tv >> 2) & 1);
      who.push({ x: x * TS + ((tv >> 3) % 3) - 1, y: y * TS - 0.5, tree: treeArt(x, y, tk, tvar) });
    }
    if (s.boat && !me.sail && !inside && s.boat.x >= 0 && s.boat.moor !== 'carried' && onScreen(s.boat.x * TS, s.boat.y * TS)) who.push({ x: s.boat.x * TS, y: s.boat.y * TS, moored: 1, ground: s.boat.moor === 'ground', kind: s.boat.kind, d: s.boat.d, look: myLook(), name: s.boat.name, mine: 1 });
    var lean = now < swingFx + 120 ? (COMBO[comboN] === 'thrust' ? 3 : 1) : 0, ld = DIRS[me.dir];
    /* below deck on a sloop or a ship: only the boat shows */
    if (me.sail && s.boat && s.boat.kind !== 'slip') who.push({ x: ppx, y: ppy, hull: s.boat.kind, d: me.dir, me: 1, look: myLook() });
    else if (!me.ride) who.push({ x: ppx + ld[0] * lean, y: ppy + ld[1] * lean, img: sprite(playerLook(), me.dir, me.sail ? 0 : me.moving ? walkFrame(true, me.t, me.step) : idleFrame(now, 0)), me: 1, boat: me.sail, d: me.dir, look: myLook() });
    if (L && (!inside || inside.place)) L.list().forEach(function (o) {
      var ox = (o.t < 1 ? o.fx + (o.x - o.fx) * o.t : o.x) * TS, oy = (o.t < 1 ? o.fy + (o.y - o.fy) * o.t : o.y) * TS;
      if (ox - cx < -TS || oy - cy < -TS || ox - cx > VW * TS || oy - cy > VH * TS) return;
      if (o.boat && o.bk && o.bk !== 'slip') return who.push({ x: ox, y: oy, hull: o.bk, d: o.dir, them: 1, look: theirLook(o) });
      who.push({ x: ox, y: oy, img: sprite(lookOf(o.look), o.dir, o.boat ? 0 : o.t < 1 ? walkFrame(true, o.t, (o.x + o.y) & 1) : idleFrame(now, o.x * 3 + o.y)), them: 1, boat: o.boat, d: o.dir, look: theirLook(o) });
    });
    if (L && !inside) L.list().forEach(function (o) {
      if (!o.moor || o.boat || !onScreen(o.moor.x * TS, o.moor.y * TS)) return;
      who.push({ x: o.moor.x * TS, y: o.moor.y * TS, moored: 1, ground: o.moor.g, kind: o.moor.k, d: o.moor.d, look: theirLook(o), name: o.bv && o.bv.name });
    });
    who.sort(function (a, b) { return a.y - b.y; });
    /* a dash leaves a few pale copies of you behind, fading fast */
    ghosts = ghosts.filter(function (g) { return now - g.t0 < 200; });
    ghosts.forEach(function (g) {
      ctx.globalAlpha = 0.45 * (1 - (now - g.t0) / 200);
      ctx.drawImage(whiteOf(sprite(playerLook(), g.d, walkFrame(true, 0.5, g.step))), Math.round(g.x * TS - cx), Math.round(g.y * TS - cy) - 2, TS, TS);
    });
    ctx.globalAlpha = 1;
    /* breath shows from 12°C down, plainer the colder it gets */
    var chill = inside ? 0 : Math.min(1, (12 - tempNow()) / 10), names = [];
    who.forEach(function (p) {
      if (p.tree) {
        /* the 32px trees (trees.js) say their own size; the old ones are 16px */
        var tc = p.tree, tw = tc.uw || tc.width, thh = tc.uh || tc.height;
        ctx.drawImage(tc, Math.round(p.x - cx) - (tc.ox != null ? tc.ox : 2), Math.round(p.y + 0.5 - cy) + TS - thh + 1, tw, thh);
        return;
      }
      if (p.enc) { drawEncAnimal(ctx, p.enc, Math.round(p.x - cx), Math.round(p.y - cy), now); return; }
      if (p.seaFoe) { drawFoe(p.seaFoe, Math.round(p.x - cx), Math.round(p.y - cy), now); return; }
      /* your boat, tied up and empty, rocking a little */
      if (p.moored) { drawBoat(p.kind, p.d, Math.round(p.x - cx), Math.round(p.y - cy) + (p.ground ? -4 : Math.floor(now / 700) % 2 - 3), p.look); if (p.name) names.push(p); return; }
      if (p.hull) { drawBoat(p.hull, p.d, Math.round(p.x - cx), Math.round(p.y - cy) + Math.floor(now / 450) % 2 - 2, p.look); return; }
      var bob = p.boat ? Math.floor(now / 450) % 2 : 0;
      if (!p.boat) {
        /* a small oval under the feet */
        var fx = Math.round(p.x - cx), fy = Math.round(p.y - cy);
        ctx.drawImage(footShadow(), fx + 2, fy + 12, 12, 4);
      }
      if (p.mob && now < p.mob.flash) { ctx.drawImage(whiteOf(p.img), Math.round(p.x - cx), Math.round(p.y - cy) - 2, TS, TS); return; }
      if (p.mob && now < p.mob.hurt && Math.floor(now / 60) % 2) ctx.globalAlpha = 0.35;
      ctx.drawImage(p.img, Math.round(p.x - cx), Math.round(p.y - cy) - 2 - (p.boat ? 3 : 0) + bob, TS, TS);
      ctx.globalAlpha = 1;
      if (chill > 0 && !p.boat && p.img) breath(p, now, cx, cy, chill);
      /* the skiff over your head, keel up, swaying with your steps */
      if (p.me && carrying() && !inside) {
        var sway = me.moving ? (me.step ? 1 : 0) : 0;
        ctx.save(); ctx.translate(Math.round(p.x - cx), Math.round(p.y - cy) - 6 + sway); ctx.scale(1, -1);
        ctx.drawImage(hull(myLook()), 0, -14); ctx.restore();
      }
      if (p.boat) ctx.drawImage(hull(p.look), Math.round(p.x - cx), Math.round(p.y - cy) + bob);
      /* a real person: a little violet pip over their head */
      if (p.them) { px(ctx, OUT, Math.round(p.x - cx) + 6, Math.round(p.y - cy) - 7, 4, 4); px(ctx, '#b9a8ff', Math.round(p.x - cx) + 7, Math.round(p.y - cy) - 6, 2, 2); }
    });
    boatNames(names, cx, cy);
    /* fishing: a line out to a bobber on the water in front, a '!' on a bite */
    if (mini && mini.fish && !mini.end) {
      var fd = DIRS[me.dir], bx = (me.x + fd[0]) * TS - cx + 7, by = (me.y + fd[1]) * TS - cy + 8, g = mini.g;
      var dip = g.phase === 'bite' ? 2 : g.phase === 'reel' ? Math.floor(now / 120) % 2 : Math.floor(now / 700) % 2 ? 1 : 0;
      ctx.strokeStyle = 'rgba(220,227,255,.7)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(Math.round(ppx - cx) + 8.5, Math.round(ppy - cy) + 6.5); ctx.lineTo(bx + 1.5, by + dip + 0.5); ctx.stroke();
      px(ctx, OUT, bx - 1, by - 1 + dip, 5, 5); px(ctx, '#ff4f5e', bx, by + dip, 3, 2); px(ctx, '#f4f6ff', bx, by + 2 + dip, 3, 1);
      if (g.phase === 'bite') { var hx = Math.round(ppx - cx) + 6, hy = Math.round(ppy - cy) - 12; px(ctx, OUT, hx - 1, hy - 1, 5, 10); px(ctx, '#ffe97c', hx, hy, 3, 5); px(ctx, '#ffe97c', hx, hy + 6, 3, 2); }
    }
    /* the hour's light over everything (night lets the city's lights
       through), and the rain the main page has */
    if (inside) { ctx.fillStyle = 'rgba(5,6,11,.1)'; ctx.fillRect(0, 0, VW * TS, VH * TS); grade(now, cx, cy, 0); return; }
    ambient(now, cx, cy, x0, y0, ppx, ppy);
    drawAmbient(now, cx, cy, false);
    var nc = novaNow(), dk = darkness(nc);
    drawClouds(cx, cy, dk);
    ctx.fillStyle = skyTint(nc); ctx.fillRect(0, 0, VW * TS, VH * TS);
    if (dk > 0) night(dk, cx, cy, now, ppx, ppy);
    drawAmbient(now, cx, cy, true);
    drawPrompt(now, cx, cy);
    drawFight(cx, cy, now, ppx, ppy);
    drawSea(cx, cy, now, ppx, ppy);
    drawAir(cx, cy, now);
    drawWeather(now, cx, cy);
    grade(now, cx, cy, dk);
  }

  function loop(now) {
    if (!active) return;
    update(now); draw(now); drawWipe(now);
    frame++;
    if (frame % 120 === 0 && api && api.save) api.save();
    raf = requestAnimationFrame(loop);
  }

  /* ── input ───────────────────────────────────────────────── */
  var KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', w: 'up', s: 'down', a: 'left', d: 'right',
               W: 'up', S: 'down', A: 'left', D: 'right', x: 'b', X: 'b', Shift: 'b', c: 'start', C: 'start', Tab: 'start' };
  function onKey(e, down) {
    if (!active) return;
    if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if ((e.key === 'f' || e.key === 'F') && !phone) { if (down && !e.repeat) toggleTorch(); e.preventDefault(); return; }
    if ((e.key === 'm' || e.key === 'M') && phone) { if (down && !e.repeat) toggleBig(); e.preventDefault(); return; }
    if (e.key === 'z' || e.key === 'Z' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); held.a = down; if (down && !e.repeat) pressedA = true; return; }
    var k = KEYS[e.key];
    if (!k) return;
    e.preventDefault();
    if (k === 'b' && !(down && e.repeat)) bEdge(down);
    if (k === 'start' && down && !e.repeat) phoneKey();
    held[k] = down;
  }
  document.addEventListener('keydown', function (e) { onKey(e, true); });
  document.addEventListener('keyup', function (e) { onKey(e, false); });
  window.addEventListener('blur', function () { held = {}; });

  /* the on-screen pad: hold a direction, tap A, hold B */
  /* the counter's buttons, for touch */
  function counterButtons() {
    $('wCounterX').addEventListener('click', function () { if (counter) closeCounter(); });
    [].forEach.call($('wCounterTabs').children, function (b) {
      b.addEventListener('click', function () { if (!counter) return; counter.tab = b.getAttribute('data-tab'); counter.sel = 0; drawCounter(); });
    });
  }
  function pad() {
    [].forEach.call(document.querySelectorAll('#wPad [data-k]'), function (b) {
      var k = b.getAttribute('data-k');
      function on(e) { e.preventDefault(); if (k === 'a') pressedA = true; if (k === 'b') bEdge(true); if (k === 'start') phoneKey(); held[k] = true; b.classList.add('down'); }
      function off(e) { if (e) e.preventDefault(); if (k === 'b' && held.b) bEdge(false); held[k] = false; b.classList.remove('down'); }
      b.addEventListener('pointerdown', on);
      b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('pointerleave', off);
      b.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    });
  }

  /* every game pixel is a whole number of screen pixels, or the art goes
     uneven. so the scale is picked first (about twelve tiles across, like
     the old handhelds' ten), then as many tiles as fit at that scale */
  function fit() {
    var scr = canvas.parentNode, main = $('world'), dpr = window.devicePixelRatio || 1;
    var availW = Math.min(main.clientWidth - 16, 1100);
    var top = scr.getBoundingClientRect().top, padH = $('wPad').offsetHeight + $('wHud').offsetHeight;
    var availH = Math.max(160, window.innerHeight - Math.max(0, top) - (padH ? padH + 40 : 40));
    var dw = availW * dpr, dh = availH * dpr;
    /* the canvas is ART times finer than a game unit (art.js), and every
       canvas pixel a whole number of screen pixels: sc is screen pixels per
       canvas pixel, so a game unit is ART * sc of them */
    var A = ART, sc = Math.max(1, Math.floor(dw / (TS * A * 12)));
    while (sc > 1 && Math.floor(dh / (TS * A * sc)) < 8) sc--;
    VW = Math.max(10, Math.min(24, Math.floor(dw / (TS * A * sc))));
    VH = Math.max(7, Math.min(Math.floor(dh / (TS * A * sc)), Math.round(VW * 0.75)));
    if (canvas.width !== VW * TS * A || canvas.height !== VH * TS * A) { canvas.width = VW * TS * A; canvas.height = VH * TS * A; }
    ctx = canvas.getContext('2d'); ctx.imageSmoothingEnabled = false; ctx.setTransform(A, 0, 0, A, 0, 0);
    var cw = VW * TS * A * sc / dpr, ch = VH * TS * A * sc / dpr;
    scr.style.width = cw + 'px'; scr.style.height = ch + 'px';
    scr.setAttribute('data-scale', sc);
  }

  /* ── what ui.js calls ────────────────────────────────────── */
  function show(state, hooks) {
    s = state; api = hooks || {};
    if (s.boat && typeof s.boat !== 'object') s.boat = window.MF.boatNorm(s.boat);
    metHex();
    if (!world) {
      world = city = M.build();
      deco = cityDeco = decorate(world);
      canvas = $('wCanvas');
      fit();
      window.addEventListener('resize', function () { if (active) fit(); });
      /* a touchscreen: the joules and clock go under the screen, out of the way */
      var mq = window.matchMedia && window.matchMedia('(pointer:coarse),(hover:none)');
      function placeHud() {
        var bar = $('wHud'), scr = canvas.parentNode, j = scr.querySelector('.wj') || bar.querySelector('.wj'), b = $('wBody');
        if (mq && mq.matches) { bar.appendChild(j); bar.appendChild(b); } else { scr.insertBefore(b, $('wCard')); scr.insertBefore(j, $('wOn')); }
        if (active) fit();
      }
      if (mq) { placeHud(); if (mq.addEventListener) mq.addEventListener('change', placeHud); }
      npcs = cityNpcs = world.npcs.map(function (n) { var c = {}; for (var k in n) c[k] = n[k]; c.hx = n.x; c.hy = n.y; c.moving = false; c.t = 0; c.step = 0; return c; });
      pad();
      counterButtons();
      tableButtons();
      $('wAlert').addEventListener('click', function (e) { e.preventDefault(); openVitals(); });
      $('wTorch').addEventListener('click', function (e) { e.preventDefault(); toggleTorch(); });
    }
    var at = s.world;
    if (!s.homes) s.homes = {};
    /* hex's key, for anyone who finished her chapter before she handed it out */
    var gift = s.met.hex && !s.flags['hex-key'] && !s.flags['hex-closed'];
    if (gift) { s.homes.redrum = 1; s.flags['hex-key'] = 1; }
    if (inside) { world = city; deco = cityDeco; npcs = cityNpcs; inside = null; }
    var wake = s.wake && s.homes[s.wake] ? doorOf(s.wake) : null;
    me.sail = false; me.ride = null; riders = {}; asking = {}; seaFoes = {}; theirFoes = {};
    /* back where they stood, unless something is standing there now; else
       outside the apartment they last slept in; else the spawn */
    if (at && at.x >= 0 && at.v === M.V && at.in && canBeIn(at.in)) { var dd = doorOf(at.in); me.x = dd.x; me.y = dd.y; me.dir = 'down'; }
    else if (at && at.x >= 0 && at.v === M.V && !at.in && !M.solid(world, at.x, at.y) && !npcs.some(function (n) { return n.x === at.x && n.y === at.y; })) { me.x = at.x; me.y = at.y; me.dir = at.d || 'down'; }
    else if (at && at.v === M.V && at.sail && s.boat && M.water(world, at.x, at.y)) { me.x = at.x; me.y = at.y; me.dir = at.d || 'down'; me.sail = true; s.boat.x = at.x; s.boat.y = at.y; s.boat.moor = 'sea'; }
    else if (wake) { me.x = wake.x; me.y = wake.y; me.dir = 'down'; }
    else { me.x = world.spawn.x; me.y = world.spawn.y; me.dir = world.spawn.dir; }
    me.moving = false; held = {}; talkBox = null; $('wTalk').hidden = true;
    s.world = here();
    $('world').hidden = false;
    fit();
    district = -3; enterDistrict(world.dist[me.y * world.W + me.x]);
    wallet();
    drawBody();
    goOnline();
    /* they saved indoors: back inside, where they stood if it still makes sense */
    if (at && at.in && canBeIn(at.in) && at.v === M.V) {
      var r = M.room(at.in), ok = r && at.x > 0 && at.y > 0 && at.x < r.W && at.y < r.H && !M.solid(r, at.x, at.y) && r.tile[at.y * r.W + at.x] !== T.MAT;
      goIn(at.in, ok ? at : null);
    }
    var j0 = window.MFLaw && window.MFLaw.jailed(s, Date.now());
    if (j0 && (!inside || inside.id !== j0.room)) { var jw0 = j0.room === 'lockup' ? 'redrum' : 'city'; goIn(j0.room, { x: window.MFLaw.JAILS[jw0].cell.x, y: window.MFLaw.JAILS[jw0].cell.y, d: 'down' }); }
    if (!inside) reveal(me.x, me.y);
    placeBoat();
    if (gift) setTimeout(function () { if (active) sayLater('gift', ["there's a key in your pocket you don't remember taking.\nthe tag says, in eyeliner: walk-up, round the back of the arcade. -H"]); }, 1200);
    else nudge();
    if (!active) { active = true; last = 0; raf = requestAnimationFrame(loop); }
    try { $('world').focus(); } catch (e) {}
  }
  /* once there is something to lose, remind them it only lives here: after
     meeting hex if they never backed up, then if the last backup is a week old.
     B says don't remind me; SYS, SAVE REMINDER turns it back on */
  var nudged = false;
  function remindPref() { try { return localStorage.getItem('exiled.t2d.saveRemind') !== '0'; } catch (e) { return true; } }
  function setRemind(on) { try { localStorage.setItem('exiled.t2d.saveRemind', on ? '1' : '0'); } catch (e) {} }
  function nudge() {
    if (nudged || !s.met.hex || !remindPref()) return;
    var at = 0;
    try { at = +(localStorage.getItem('exiled.backupAt') || 0); } catch (e) { return; }
    if (at && Date.now() - at < 7 * 86400000) return;
    nudged = true;
    setTimeout(function () {
      if (!active) return;
      sayLater('nudge', ['your run only lives in this browser. clear the site data and it is gone.\nback it up: phone, SYS, SAVE.'], '',
        function () {}, function () { setRemind(false); }, "A: got it    B: don't remind me");
    }, 3200);
  }
  /* ── the shared streets (lobby.js) ───────────────────────── */
  function offline() { try { return localStorage.getItem('exiled.t2d.offline') === '1'; } catch (e) { return false; } }
  function goOnline() {
    if (!L) return;
    if (offline() || document.hidden) { L.stop(); return; }
    if (L.on) { L.restyle(A ? A.normalize(s.player.look) : s.player.look); return; }
    L.start({ handle: s.player.handle, look: A ? A.normalize(s.player.look) : s.player.look, x: me.x, y: me.y, d: me.dir, m: boatShare() }, lobbyRoom());
  }
  var onShown = -1, onT = 0;
  function online(now) {
    if (now - onT < 500) return;
    onT = now;
    /* the whole game, not just this street: lobby.js counts everyone playing */
    var n = L.on && L.live ? L.count() : -1;
    if (n === onShown) return;
    onShown = n;
    var el = $('wOn');
    el.hidden = n < 0;
    el.textContent = n === 0 ? 'just you online' : n === 1 ? '1 other online' : n + ' others online';
  }
  /* a hidden tab doesn't hold a seat in the street */
  document.addEventListener('visibilitychange', function () { if (active) goOnline(); });
  function setOffline(off) {
    try { if (off) localStorage.setItem('exiled.t2d.offline', '1'); else localStorage.removeItem('exiled.t2d.offline'); } catch (e) {}
    if (active) goOnline();
  }
  function hide() {
    if (L) L.stop();
    if (phone) closePhone();
    active = false; cancelAnimationFrame(raf); held = {};
    $('world').hidden = true;
  }
  /* Chippin' In shows the walking sprite as it is built */
  function preview(look, dir, step) {
    var im = sprite(lookOf(look), dir, step), big = document.createElement('canvas'); big.width = big.height = im.width;
    big.getContext('2d').drawImage(im, 0, 0);
    return big;
  }
  /* after the DEV drawer changes the run: redraw the money and the meters */
  function refresh() { if (!active) return; wallet(); drawBody(); }
  /* the boat's hold, from INV, while you're out on it */
  function openHold() { if (active && atBoat()) openCounter('stash:hold'); }
  window.MFWorld = { show: show, hide: hide, preview: preview, openPhone: openPhone, devFoe: devFoe, devLaw: devLaw, devSea: devSea, get seaFoes() { var out = []; [seaFoes, theirFoes].forEach(function (set, i) { for (var id in set) out.push({ id: id, k: set[id].k, x: set[id].x, y: set[id].y, d: set[id].d, hp: set[id].hp, max: set[id].max, mine: !i }); }); return out; }, seaZone: function (x, y) { return seaZone(x, y); }, seaHit: function (id, dmg) { var f = seaFoes[id]; if (f) foeHit(f, dmg, 'me'); return !!f; }, seaQuiet: function () { seaQuiet = 0; }, seaPut: function (id, x, y, cd) { var f = seaFoes[id]; if (!f) return false; f.x = f.fx = x; f.y = f.fy = y; f.moving = false; f.cd = cd; return true; }, get foes() { return mobs.map(function (m) { return { name: m.f.name, id: m.f.id, hp: m.f.hp, max: m.f.max, level: m.f.level, x: m.x, y: m.y, civ: !!m.civ, foe: !!m.foe, law: m.law || '', armed: !!m.f.armed, leaving: !!m.leaving, spot: !!m.spot }; }); }, get lawSees() { return lawSees(); }, get helis() { return helis.map(function (h) { return { kind: h.kind, leaving: !!h.leaving, sees: heliSees(h) }; }); }, get charges() { return charges.length; }, get bodies() { return bodies.map(function (b) { return { x: b.x, y: b.y, dead: b.dead, kind: b.n.kind }; }); }, get crowd() { return cityNpcs ? cityNpcs.filter(function (n) { return window.MFLaw && window.MFLaw.attackable(n); }).map(function (n) { return { x: n.x, y: n.y, kind: n.kind, run: !!n.run }; }) : []; }, setOffline: setOffline, refresh: refresh, openHold: openHold, get sailing() { return active && me.sail; }, get riding() { return !!(active && me.ride); }, get seatsFree() { return seatsFree(); }, get offline() { return offline(); }, get active() { return active; }, get me() { return { x: me.x, y: me.y, d: me.dir, moving: me.moving }; }, get untouchable() { return performance.now() < dodgeUntil; }, get swings() { return swingLog.slice(); }, get torchLit() { return torchLit; }, get seen() { return seen(); }, get boat() { return s && s.boat ? { crew: (s.boat.crew || []).map(function (c) { return c.role + ':' + c.name + (c.owed ? ':owed' : ''); }), kind: s.boat.kind, x: s.boat.x, y: s.boat.y, moor: s.boat.moor, name: s.boat.name, home: s.boat.home, d: s.boat.d, wood: s.boat.wood, sail: s.boat.sail, sail2: s.boat.sail2, patch: s.boat.patch, guns: s.boat.guns | 0, hull: sea().hull(s.boat), hullMax: sea().hullMax(s.boat) } : null; }, get naming() { return !!naming; }, nameBoat: function (v) { if (naming) naming.close(v); }, fogged: function (x, y) { return fogged(x, y); }, reef: function (x, y) { return reef(x, y); }, walledFrom: function (x, y, nx, ny) { return !novaOpen() && ne(nx, ny) <= WALL_OUT && ne(x, y) > WALL_OUT; }, novaD: function (x, y) { return nd(x, y); }, reefEdge: function (sea) { for (var y = 2; y < world.H - 2; y++) for (var x = 2; x < world.W - 2; x++) { var ok = sea ? M.water(world, x, y) && M.water(world, x + 1, y) : !M.water(world, x, y) && !M.solid(world, x, y) && !M.water(world, x + 1, y) && !M.solid(world, x + 1, y); if (ok && ne(x, y) > WALL_OUT && ne(x + 1, y) <= WALL_OUT && (!sea || reef(x + 1, y))) return [x, y]; } return null; }, treeAt: function (x, y) { var k = y * world.W + x; if (world.tile[k] !== T.TREE) return ''; var kd = treeKind(x, y) || 'old'; return kd === 'banana' && !inside && bananaPicked(k) ? 'banana-bare' : kd; } };
})();
