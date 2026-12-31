/* universe.js: the growing universe for the lessons G21 to G24. Times in billions of years, lengths in billions of
   light-years, so light has the speed 1. a: the size of the universe compared with today.

   uniScale(t), uniAge(a): our universe, today at t = UNI.now. uniRate(a, mass, empty): how fast it grows, for any mixture
   (what is missing to 1 is the bend of space). uniWay(a0, a1): how far light gets on the map while the size goes from a0
   to a1. uniSizeAt(way): how large the universe was when the light left that arrives today from that far away.

   UNI_FIELD: WGSL for a FragView. universeLight(d, pixel) follows the light of a pixel back through a space full of
   galaxies. It needs the uniforms of UNI_UNIFORMS. The galaxies are about a thousand times too large. */

var UNI = { mass: 0.3111, empty: 0.6889, hubble: 1 / 14.4516, now: 0, table: null };

// Growth per billion years, as a part of the size.
function uniRate(a, mass, empty) {
  var m = mass === undefined ? UNI.mass : mass;
  var e = empty === undefined ? UNI.empty : empty;
  return UNI.hubble * Math.sqrt(Math.max(0, m / (a * a * a) + (1 - m - e) / (a * a) + e));
}

function uniScale(t) {
  var s = Math.sinh(1.5 * Math.sqrt(UNI.empty) * UNI.hubble * Math.max(0, t));
  return Math.pow(UNI.mass / UNI.empty * s * s, 1 / 3);
}

function uniAge(a) {
  return Math.asinh(Math.sqrt(UNI.empty / UNI.mass) * Math.pow(a, 1.5)) / (1.5 * Math.sqrt(UNI.empty) * UNI.hubble);
}

UNI.now = uniAge(1);

// The sum of dt / a, with q = root of a, so that the steps are fine where a is small.
function uniWay(a0, a1) {
  var q0 = Math.sqrt(a0);
  var d = (Math.sqrt(a1) - q0) / 400;
  var sum = 0;
  var i;
  for (i = 0; i < 400; i++) {
    var q = q0 + (i + 0.5) * d;
    var a = q * q;
    sum += 2 * q * d / (a * a * uniRate(a));
  }
  return sum;
}

// Light that goes on forever after the size a: the farthest place on the map that it reaches.
function uniLastWay(a) {
  var d = 1 / a / 2000;
  var sum = 0;
  var i;
  for (i = 0; i < 2000; i++) {
    sum += d / uniRate(1 / ((i + 0.5) * d));
  }
  return sum;
}

function uniSizeAt(way) {
  var lo = 0;
  var hi = 1;
  var i;
  for (i = 0; i < 50; i++) {
    var m = (lo + hi) / 2;
    if (uniWay(m, 1) > way) {
      lo = m;
    } else {
      hi = m;
    }
  }
  return hi;
}

// mass, empty, hubble: the mixture. aNow: the size when the picture is taken. delay 1: light needs time.
// cell: distance of the galaxies on the map. size: radius of a galaxy. first: the size at which the first galaxies appear.
// bands: 0 eyes, 1 infrared camera. honest 1: with the right brightness, 0: only the color changes.
var UNI_UNIFORMS = ['mass', 'empty', 'hubble', 'aNow', 'delay', 'cell', 'size', 'first', 'bands', 'honest', 'gain'];

var UNI_FIELD = [
  'fn uniRate(a: f32) -> f32 {',
  '  return u.hubble * sqrt(max(0.0, u.mass / (a * a * a) + (1.0 - u.mass - u.empty) / (a * a) + u.empty));',
  '}',
  '',
  '// The size of the universe, a bit farther back along the light. way: a distance on the map.',
  'fn lookBack(a: f32, way: f32) -> f32 {',
  '  let m = max(a - 0.5 * way * a * a * uniRate(a), 0.01);',
  '  return max(a - way * m * m * uniRate(m), 0.01);',
  '}',
  '',
  '// Light of a hot body in three colors (Planck). T in kelvin. 1 for each T at the wavelength 0.55 without any shift.',
  'fn glow(T: f32, shift: f32) -> vec3f {',
  '  let w = select(vec3f(0.61, 0.55, 0.465), vec3f(4.4, 2.8, 1.5), u.bands > 0.5);',
  '  let x = 14388.0 / (w * T / shift);',
  '  let own = exp(14388.0 / (0.55 * T)) - 1.0;',
  '  let c = pow(vec3f(0.55) / w, vec3f(4.0)) * own / (exp(min(x, vec3f(80.0))) - 1.0);',
  '  if (u.honest > 0.5) {',
  '    return c;',
  '  }',
  '  let top = max(c.x, max(c.y, c.z));',
  '  return c / max(top, 1e-30) * mix(1.0, 0.45, clamp((shift - 1.0) / 6.0, 0.0, 1.0));',
  '}',
  '',
  '// A spiral galaxy in its own plane, with the radius 1. x: the arms, y: the old stars in the middle. soft: size of a pixel.',
  'fn galaxyParts(q: vec2f, turn: f32, soft: f32) -> vec2f {',
  '  let r = length(q) * 3.6;',
  '  let a = atan2(q.y, q.x) + turn;',
  '  let sharp = 1.0 / (1.0 + 10.0 * soft);',
  '  let arms = mix(0.45, pow(0.5 + 0.5 * cos(2.0 * a - 5.0 * log(r + 0.12)), 2.0), sharp);',
  '  let spots = mix(0.6, valueNoise3(vec3f(q * 25.0, turn)), sharp);',
  '  let edge = 1.0 - smoothstep(2.4, 3.6, r);',
  '  return vec2f(exp(-1.4 * r) * (0.12 + 1.3 * arms * (0.4 + 1.2 * spots)), exp(-r * r * 16.0) * 1.4 + 0.3 * exp(-r * 4.5)) * edge;',
  '}',
  '',
  '// One galaxy. at: from the camera to its center, r: its radius, in cells. h, k: random numbers.',
  'fn galaxyLight(d: vec3f, at: vec3f, r: f32, h: vec3f, k: vec3f, shift: f32, pixel: f32) -> vec3f {',
  '  let far = dot(at, d);',
  '  let side = at - far * d;',
  '  let b2 = dot(side, side);',
  '  if (b2 > r * r) {',
  '    return vec3f(0.0);',
  '  }',
  '  let soft = pixel * far / r;',
  '  if (k.x < 0.25) {',
  '    let q = sqrt(b2) / (0.7 * r);',
  '    return glow(4300.0, shift) * 2.6 * exp(-4.6 * pow(q + 0.002, 0.6)) * (1.0 - smoothstep(0.6, 1.4, q));',
  '  }',
  '  // The plane of the disk. Seen from the edge it would be infinitely thin, so it is always tilted a little.',
  '  let middle = normalize(at);',
  '  let n0 = normalize(k.yzx - 0.5 + vec3f(0.001, 0.0, 0.0));',
  '  let tilt = dot(middle, n0);',
  '  let n = normalize(n0 + middle * (select(-1.0, 1.0, tilt > 0.0) * max(abs(tilt), 0.17) - tilt));',
  '  let steep = max(abs(dot(middle, n)), 0.1);',
  '  let p = d * (dot(at, n) / dot(d, n)) - at;',
  '  let e1 = normalize(cross(n, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(n.y) > 0.8)));',
  '  let q = vec2f(dot(p, e1), dot(p, cross(n, e1))) / r;',
  '  if (dot(q, q) > 1.0) {',
  '    return vec3f(0.0);',
  '  }',
  '  let s = galaxyParts(q, h.x * 6.3, soft) * min(1.0 / steep, 2.5);',
  '  return glow(8800.0, shift) * s.x + glow(4600.0, shift) * s.y;',
  '}',
  '',
  '// The light of a pixel, followed back through the cells of the map. One galaxy per cell. wide: size of a cell.',
  'fn universeLayer(d: vec3f, wide: f32, pixel: f32, seed: f32) -> vec3f {',
  '  let cam = vec3f(0.5);',
  '  let inv = 1.0 / select(d, vec3f(1e-6), abs(d) < vec3f(1e-6));',
  '  var cell = vec3f(0.0);',
  '  var t = 0.0;',
  '  var a = u.aNow;',
  '  var c = vec3f(0.0);',
  '  for (var i = 0; i < 64; i++) {',
  '    let wall = (cell + step(vec3f(0.0), d) - cam) * inv;',
  '    let next = min(wall.x, min(wall.y, wall.z));',
  '    if (i > 0) {',
  '      let h = hash33(cell + 40.0 + seed);',
  '      let k = hash33(cell + 71.0 + seed);',
  '      let middle = cell + 0.5 - cam;',
  '      var size = a;',
  '      if (u.delay > 0.5) {',
  '        size = lookBack(a, max(dot(middle, d) - t, 0.0) * wide);',
  '      }',
  '      let r = min(u.size / size / wide * (0.6 + 0.4 * h.y), 0.5);',
  '      let at = middle + (h - 0.5) * 2.0 * max(0.0, 0.5 - r) * 0.8;',
  '      let born = smoothstep(u.first, u.first * 1.5, size);',
  '      if (born > 0.0) {',
  '        c += galaxyLight(d, at, r, h, k, u.aNow / size, pixel) * born;',
  '      }',
  '    }',
  '    if (u.delay > 0.5) {',
  '      a = lookBack(a, (next - t) * wide);',
  '    }',
  '    if (a < u.first || t > 60.0) {',
  '      break;',
  '    }',
  '    t = next;',
  '    cell += sign(d) * step(wall, vec3f(next));',
  '  }',
  '  return c;',
  '}',
  '',
  '// Two grids of galaxies, turned against each other, so that no rows are visible.',
  'fn universeLight(d: vec3f, pixel: f32) -> vec3f {',
  '  let e = vec3f(dot(d, vec3f(0.36, 0.48, -0.8)), dot(d, vec3f(-0.8, 0.6, 0.0)), dot(d, vec3f(0.48, 0.64, 0.6)));',
  '  let f = vec3f(dot(d, vec3f(0.6, 0.0, 0.8)), dot(d, vec3f(0.48, 0.8, -0.36)), dot(d, vec3f(-0.64, 0.6, 0.48)));',
  '  return (universeLayer(e, 1.26 * u.cell, pixel, 0.0) + universeLayer(f, 1.26 * u.cell, pixel, 19.0)) * u.gain;',
  '}',
  ''
].join('\n');
