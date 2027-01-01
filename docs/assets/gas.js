/* gas.js: the living gas of chapter H, as WGSL for the live figures. Needs figures.js, fragview.js and computeview.js.
   Lengths are in r_s and times in r_s / c. The disk reaches from r = 2 to r = 10, and gas at the radius r turns with
   omega(r) = 1 / sqrt(2 r^3): 1/4 at r = 2, 1/32 at r = 8.

   GAS_LIB     orbits, random numbers, puffs that live and die (H3), swirls (H4), colors, and two pictures of the disk. The
               page must define fn gasAt(r: f32, phi: f32) -> f32, the density of the gas.
                 gasTop(ndc, size)   the disk from above, without bent light; size: the half height of the picture
                 gasBent(ndc)        the disk through the curved space around the hole, for the camera of the view
   GAS_GRID    the grid that fits the disk (H6), rings that turn by themselves (H8), paint (H7, H9).
   GAS_FLOW    swirls with pressure (H10 to H12) on a grid with half as many cells.
   GasDisk     a CompView with all of it; see its comment below. */

var GAS_LIB = [
  'const R_IN = 2.0;',
  'const R_OUT = 10.0;',
  'const TURN = 6.28318531;',
  '',
  'fn omega(r: f32) -> f32 {',
  '  return 0.70710678 / (r * sqrt(r));',
  '}',
  '',
  '// Four random numbers from 0 to 1 for a cell.',
  'fn gasHash(x: i32, y: i32, z: i32, w: i32) -> vec4f {',
  '  var v = vec4u(bitcast<u32>(x), bitcast<u32>(y), bitcast<u32>(z), bitcast<u32>(w));',
  '  v = v * 1664525u + 1013904223u;',
  '  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;',
  '  v ^= v >> vec4u(16u);',
  '  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;',
  '  return vec4f(v >> vec4u(8u)) / 16777216.0;',
  '}',
  '',
  'fn wrapCell(j: i32, n: i32) -> i32 {',
  '  return ((j % n) + n) % n;',
  '}',
  '',
  '// Noise in cells that repeats after n cells along x, from about -1 to 1. Every corner has a random slope.',
  'fn ringNoise(p: vec2f, n: i32, seed: i32) -> f32 {',
  '  let c = floor(p);',
  '  let f = p - c;',
  '  let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);',
  '  var v: array<f32, 4>;',
  '  for (var k = 0; k < 4; k++) {',
  '    let d = vec2i(k & 1, k >> 1);',
  '    let q = vec2i(c) + d;',
  '    let h = gasHash(wrapCell(q.x, n), q.y, seed, 7).x * TURN;',
  '    v[k] = dot(vec2f(cos(h), sin(h)), f - vec2f(d));',
  '  }',
  '  return 1.5 * mix(mix(v[0], v[1], w.x), mix(v[2], v[3], w.x), w.y);',
  '}',
  '',
  '// Four octaves, for n cells around the disk. x: turns, y: ln(r / 2) in turns.',
  'fn ringClouds(x: f32, y: f32, n: i32, seed: i32) -> f32 {',
  '  var s = 0.0;',
  '  var a = 1.0;',
  '  var k = n;',
  '  for (var i = 0; i < 4; i++) {',
  '    s += a * ringNoise(vec2f(x, y) * f32(k), k, seed + i * 31);',
  '    a *= 0.6;',
  '    k *= 2;',
  '  }',
  '  return s;',
  '}',
  '',
  '// Lesson H3. Puffs in rows; every row has its own clock. around: puffs around the disk, life: in turns of the row.',
  '// The average is 0 and the spread does not change while old puffs are replaced.',
  'fn gasPuffs(r: f32, phi: f32, t: f32, around: i32, life: f32, seed: i32) -> f32 {',
  '  let size = TURN / f32(around);',
  '  let y = log(r / R_IN) / size;',
  '  var sum = 0.0;',
  '  for (var k = -1; k <= 1; k++) {',
  '    let row = i32(floor(y)) + k;',
  '    let period = TURN / omega(R_IN * exp((f32(row) + 0.5) * size));',
  '    let clock = t / (life * period) + gasHash(row, 1, 2, seed).x;',
  '    for (var m = 0; m < 2; m++) {',
  '      let c = clock + 0.5 * f32(m);',
  '      let birth = floor(c);',
  '      let age = c - birth;',
  '      let x = fract((phi - omega(r) * age * life * period) / TURN) * f32(around);',
  '      let col = i32(floor(x));',
  '      var layer = 0.0;',
  '      for (var d = -1; d <= 1; d++) {',
  '        let h = gasHash(wrapCell(col + d, around), row, i32(birth) * 2 + m, seed);',
  '        let e = vec2f(x - f32(col + d) - h.x, y - f32(row) - h.y);',
  '        let f = max(0.0, 1.0 - dot(e, e));',
  '        layer += (2.0 * h.z - 1.0) * f * f * f;',
  '      }',
  '      sum += layer * sin(PI * age);',
  '    }',
  '  }',
  '  return sum * 2.6;',
  '}',
  '',
  '// Lesson H4. The swirling part of the velocity, in parts of the orbital speed: x outward, y along the orbit.',
  'fn gasSwirl(r: f32, phi: f32, t: f32, around: i32, life: f32, seed: i32) -> vec2f {',
  '  let e = 0.1 * TURN / f32(around);',
  '  let out1 = gasPuffs(r * exp(e), phi, t, around, life, seed);',
  '  let out0 = gasPuffs(r * exp(-e), phi, t, around, life, seed);',
  '  let on1 = gasPuffs(r, phi + e, t, around, life, seed);',
  '  let on0 = gasPuffs(r, phi - e, t, around, life, seed);',
  '  return vec2f(on1 - on0, -(out1 - out0)) * 2.5;',
  '}',
  '',
  '// Color of glowing gas at the radius r, without its density.',
  'fn gasGlow(r: f32) -> vec3f {',
  '  let v = clamp((r - R_IN) / (R_OUT - R_IN), 0.0, 1.0);',
  '  let ramp = vec3f(3.5, 3.0 * exp(-2.0 * v), 2.8 * exp(-5.0 * v));',
  '  let x = min(R_IN / r, 36.0 / 49.0);',
  '  let b = x * x * x * (1.0 - sqrt(x)) / 0.0566528;',
  '  return ramp * pow(b, u.falloff);',
  '}',
  '',
  'fn gasEdge(r: f32) -> f32 {',
  '  return smoothstep(R_IN, R_IN * 1.04, r) * (1.0 - smoothstep(R_OUT * 0.72, R_OUT, r));',
  '}',
  '',
  'fn gasTop(ndc: vec2f, size: f32) -> vec3f {',
  '  let p = ndc * vec2f(u.aspect, 1.0) * size;',
  '  let r = length(p);',
  '  if (r < 1.0) {',
  '    return vec3f(0.0);',
  '  }',
  '  if (r < R_IN || r > R_OUT) {',
  '    return vec3f(0.004);',
  '  }',
  '  let q = max(0.0, gasAt(r, atan2(p.y, p.x))) * gasEdge(r);',
  '  return gasGlow(r) * (1.0 - exp(-u.thick * q)) * (0.35 + 0.65 * q);',
  '}',
  '',
  'fn gasBent(ndc: vec2f) -> vec3f {',
  '  let dir = normalize(u.camFwd + u.tanHalf * (ndc.x * u.aspect * u.camRight + ndc.y * u.camUp));',
  '  var o = orbitBegin(u.camPos, dir, 1.0);',
  '  var c = vec3f(0.0);',
  '  var open = 1.0;',
  '  for (var k = 0; k < 4; k++) {',
  '    let hit = orbitCross(&o);',
  '    if (hit.w < 0.5) {',
  '      return c;',
  '    }',
  '    if (hit.w > 1.5) {',
  '      return c + open * skyDefault(hit.xyz, 0.0) * 0.5;',
  '    }',
  '    if (hit.x > R_IN && hit.x < R_OUT) {',
  '      let q = max(0.0, gasAt(hit.x, -hit.y)) * gasEdge(hit.x);',
  '      let a = 1.0 - exp(-u.thick * q);',
  '      c += open * a * gasGlow(hit.x) * (0.35 + 0.65 * q);',
  '      open *= 1.0 - a;',
  '    }',
  '  }',
  '  return c;',
  '}',
  ''
].join('\n');

/* Lesson H16: the grid also carries the place where its gas was when a clock started, for two clocks. With opts.carry of
   GasDisk. drift holds, for each clock, how far the swirls have carried the gas since then: along the orbit and outward,
   both in radians. The turning of the rings is left out, because it has a formula. Needs the number period. */
var GAS_CARRY_LIB = [
  'fn clockAge(m: f32) -> f32 {',
  '  return fract(u.clock / u.period + 0.5 * m) * u.period;',
  '}',
  '',
  'fn clockWeight(m: f32) -> f32 {',
  '  return sin(PI * fract(u.clock / u.period + 0.5 * m));',
  '}',
  '',
  'fn clockRound(m: f32) -> f32 {',
  '  return floor(u.clock / u.period + 0.5 * m) * 2.0 + m;',
  '}',
  '',
  'fn driftCell(row: i32, col: i32, part: i32) -> vec4f {',
  '  return drift[(part * FR + clamp(row, 0, FR - 1)) * FN + wrapCell(col, FN)];',
  '}',
  '',
  'fn driftRing(row: i32, x: f32, part: i32) -> vec4f {',
  '  let i = clamp(row, 0, FR - 1);',
  '  let a = x - flowTurn[i] * f32(FN);',
  '  let col = floor(a);',
  '  return mix(driftCell(i, i32(col), part), driftCell(i, i32(col) + 1, part), a - col);',
  '}',
  '',
  'fn driftRead(y: f32, x: f32, part: i32) -> vec4f {',
  '  let row = floor(y);',
  '  return mix(driftRing(i32(row), x, part), driftRing(i32(row) + 1, x, part), y - row);',
  '}',
  '',
  'fn driftReadSharp(y: f32, x: f32, part: i32) -> vec4f {',
  '  let row = floor(y);',
  '  let wy = cubicWeights(y - row);',
  '  var sum = vec4f(0.0);',
  '  for (var k = 0; k < 4; k++) {',
  '    let i = clamp(i32(row) + k - 1, 0, FR - 1);',
  '    let a = x - flowTurn[i] * f32(FN);',
  '    let col = floor(a);',
  '    let wx = cubicWeights(a - col);',
  '    for (var m = 0; m < 4; m++) {',
  '      sum += wy[k] * wx[m] * driftCell(i, i32(col) + m - 1, part);',
  '    }',
  '  }',
  '  return sum;',
  '}',
  '',
  '// Where was this gas when each clock started? (angle, ln(r / 2)) for clock 0 in xy and for clock 1 in zw.',
  'fn startPlaces(r: f32, phi: f32) -> vec4f {',
  '  let s = log(r / R_IN);',
  '  let d = driftRead(s / FD - 0.5, phi / FD, i32(u.turns + 1.0) & 1);',
  '  return vec4f(phi - omega(r) * clockAge(0.0) - d.x, s - d.y, phi - omega(r) * clockAge(1.0) - d.z, s - d.w);',
  '}',
  ''
].join('\n');

var GAS_CARRY_STEP = [
  '@compute @workgroup_size(8, 8) fn carryPlaces(@builtin(global_invocation_id) id: vec3u) {',
  '  if (id.x >= u32(FN) || id.y >= u32(FR)) {',
  '    return;',
  '  }',
  '  let part = i32(u.turns) & 1;',
  '  let cell = ((1 - part) * FR + i32(id.y)) * FN + i32(id.x);',
  '  let r = ringRadius(f32(id.y), FD);',
  '  let x = f32(id.x) + flowTurn[id.y] * f32(FN);',
  '  let w = flowRead(f32(id.y), x, 1 - part) * u.dt / (r * r);',                  // outward, along; in radians
  '  var d = driftReadSharp(f32(id.y) - w.x / FD, x - w.y / FD, part);',
  '  let late = 1.5 * omega(r) * w.x;',                                             // it was on a faster or slower ring before
  '  d += vec4f(w.y + late * clockAge(0.0), w.x, w.y + late * clockAge(1.0), w.x);',
  '  for (var m = 0; m < 2; m++) {',
  '    if (clockAge(f32(m)) < u.dt || u.turns < 0.5) {',
  '      if (m == 0) {',
  '        d = vec4f(0.0, 0.0, d.zw);',
  '      } else {',
  '        d = vec4f(d.xy, 0.0, 0.0);',
  '      }',
  '    }',
  '  }',
  '  drift[cell] = d;',
  '}',
  ''
].join('\n');

// A cube of small puffs that repeats in all directions: 64 x 64 x 64 numbers, 8 puffs along each side and finer ones with half
// the size on top. It is filled once, in the first step of a GasDisk with opts.carry; the average is 0 and the spread 1.
var GAS_PUFF_STEP = [
  'fn puffNoise(p: vec3f, n: i32, seed: i32) -> f32 {',
  '  let c = floor(p);',
  '  let f = p - c;',
  '  let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);',
  '  var v: array<f32, 8>;',
  '  for (var k = 0; k < 8; k++) {',
  '    let d = vec3i(k & 1, (k >> 1) & 1, k >> 2);',
  '    let q = vec3i(c) + d;',
  '    let h = gasHash(wrapCell(q.x, n), wrapCell(q.y, n), wrapCell(q.z, n), seed).xyz * 2.0 - 1.0;',
  '    v[k] = dot(h, f - vec3f(d));',
  '  }',
  '  let a = mix(vec4f(v[0], v[2], v[4], v[6]), vec4f(v[1], v[3], v[5], v[7]), w.x);',
  '  let b = mix(a.xz, a.yw, w.y);',
  '  return mix(b.x, b.y, w.z);',
  '}',
  '',
  '@compute @workgroup_size(64) fn bakePuffs(@builtin(global_invocation_id) id: vec3u) {',
  '  if (u.turns > 0.5 || id.x >= 4096u) {',
  '    return;',
  '  }',
  '  let p = vec3f(f32(id.x & 63u), f32(id.x >> 6u), f32(id.y)) + 0.5;',
  '  puffCube[id.y * 4096u + id.x] = 4.43 * (puffNoise(p / 8.0, 8, 11) + 0.6 * puffNoise(p / 4.0, 16, 12));',
  '}',
  ''
].join('\n');

var GAS_PUFF_LIB = [
  '// A place in the cube, in cubes; blended between the eight numbers around it.',
  'fn puffAt(p: vec3f) -> f32 {',
  '  let q = fract(p) * 64.0 - 0.5;',
  '  let c = floor(q);',
  '  let f = q - c;',
  '  let a = vec3i(c) & vec3i(63);',
  '  let b = (vec3i(c) + 1) & vec3i(63);',
  '  let y0 = a.y * 64 + a.z * 4096;',
  '  let y1 = b.y * 64 + a.z * 4096;',
  '  let y2 = a.y * 64 + b.z * 4096;',
  '  let y3 = b.y * 64 + b.z * 4096;',
  '  let s = mix(vec4f(puffCube[y0 + a.x], puffCube[y1 + a.x], puffCube[y2 + a.x], puffCube[y3 + a.x]),',
  '    vec4f(puffCube[y0 + b.x], puffCube[y1 + b.x], puffCube[y2 + b.x], puffCube[y3 + b.x]), f.x);',
  '  let e = mix(s.xz, s.yw, f.y);',
  '  return mix(e.x, e.y, f.z);',
  '}',
  ''
].join('\n');

/* Lessons H15 to H17: the disk with a height, for bent light. The page must define
     fn cloudAt(r: f32, phi: f32, y: f32, h: f32) -> vec2f   x: how dense the gas is, y: how brightly it glows (0 to 1);
                                                             h: the height H at this radius
     fn cloudTop() -> f32                                     there is no gas above this many H
   and it needs the numbers ratio (H / r), stride (length of a step in H) and thick (how opaque a column is). */
var GAS_CLOUD = [
  '// Like gridAt, but with the fewest reads: two rings, two cells in each.',
  'fn gridFast(r: f32, phi: f32) -> f32 {',
  '  let y = clamp(log(r / R_IN) / GD - 0.5, 0.0, f32(GR) - 1.001);',
  '  let row = i32(y);',
  '  let base = (i32(u.turns + 1.0) & 1) * GR;',
  '  let x0 = phi / GD - ringTurn[row] * f32(GN);',
  '  let x1 = phi / GD - ringTurn[row + 1] * f32(GN);',
  '  let c0 = floor(x0);',
  '  let c1 = floor(x1);',
  '  let a = (base + row) * GN;',
  '  let b = a + GN;',
  '  let inner = mix(gas[a + wrapCell(i32(c0), GN)], gas[a + wrapCell(i32(c0) + 1, GN)], x0 - c0);',
  '  let outer = mix(gas[b + wrapCell(i32(c1), GN)], gas[b + wrapCell(i32(c1) + 1, GN)], x1 - c1);',
  '  return mix(inner, outer, y - f32(row));',
  '}',
  '',
  'fn gasCloud(ndc: vec2f, px: vec2f) -> vec3f {',
  '  let dir = normalize(u.camFwd + u.tanHalf * (ndc.x * u.aspect * u.camRight + ndc.y * u.camUp));',
  '  var o = orbitBegin(u.camPos, dir, 1.0);',
  '  let highest = cloudTop();',
  '  var at = u.camPos;',
  '  var c = vec3f(0.0);',
  '  var open = 1.0;',
  '  var left = fract(52.9829189 * fract(dot(px, vec2f(0.06711056, 0.00583715))));',   // the first step starts at a place of its own
  '  for (var i = 0; i < 500; i++) {',
  '    let turn = min(0.04, 0.1 * o.q.x / max(abs(o.q.y), 1e-6));',   // short steps for rays that go nearly straight in
  '    let q1 = binetStep(o.q, turn);',
  '    if (q1.x > 1.0 && q1.y > 0.0) {',
  '      return c;',
  '    }',
  '    if (q1.x <= 0.02) {',
  '      let a = o.phi + turn * o.q.x / max(o.q.x - q1.x, 1e-6);',
  '      return c + open * skyDefault(cos(a) * o.X + sin(a) * o.Y, 0.0) * 0.5;',
  '    }',
  '    o.q = q1;',
  '    o.phi += turn;',
  '    let to = (cos(o.phi) * o.X + sin(o.phi) * o.Y) / q1.x;',
  '    let far = length(to - at);',
  '    let way = (to - at) / max(far, 1e-6);',
  '    var s = 0.0;',
  '    for (var k = 0; k < 400; k++) {',
  '      let p = at + way * s;',
  '      let r = length(p.xz);',
  '      let h = u.ratio * r;',
  '      var gap = abs(p.y) - highest * h;',                       // how far above the gas
  '      gap = max(gap, max(R_IN - r, r - R_OUT));',
  '      if (gap > 0.0) {',
  '        s += max(gap * 0.8, 0.05 * h);',
  '        if (s >= far) { break; }',
  '        continue;',
  '      }',
  '      let d = u.stride * h;',
  '      let t = s + left * d;',
  '      if (t >= far) {',
  '        left -= (far - s) / d;',
  '        break;',
  '      }',
  '      let g = at + way * t;',
  '      let gr = length(g.xz);',
  '      let m = cloudAt(gr, atan2(-g.z, g.x), g.y, u.ratio * gr);',
  '      let q = m.x * gasEdge(gr);',
  '      if (q > 0.0) {',
  '        let a = 1.0 - exp(-u.thick * q * u.stride);',
  '        c += open * a * gasGlow(gr) * m.y;',
  '        open *= 1.0 - a;',
  '        if (open < 0.003) {',
  '          return c;',
  '        }',
  '      }',
  '      s = t;',
  '      left = 1.0;',
  '    }',
  '    at = to;',
  '  }',
  '  return c;',
  '}',
  ''
].join('\n');

// Buffers of a GasDisk. Everything that moves has two halves: the steps read one and write the other.
var GAS_BUFFERS = [
  { name: 'gas', count: 2 * 1024 * 262, type: 'f32' },
  { name: 'ringTurn', count: 262, type: 'f32' },
  { name: 'flow', count: 2 * 512 * 131, type: 'vec2f' },
  { name: 'flowTurn', count: 131, type: 'f32' },
  { name: 'press', count: 2 * 512 * 131, type: 'f32' },
  { name: 'divg', count: 512 * 131, type: 'f32' }
];

var GAS_GRID = [
  'const GN = 1024;',
  'const GR = 262;',
  'const FN = 512;',
  'const FR = 131;',
  'const GD = 0.00613592315;',
  'const FD = 0.0122718463;',
  '',
  'fn ringRadius(row: f32, d: f32) -> f32 {',
  '  return R_IN * exp((row + 0.5) * d);',
  '}',
  '',
  '// Weights of four neighbors for a place f between the two in the middle (lesson H7).',
  'fn cubicWeights(f: f32) -> vec4f {',
  '  let g = 1.0 - f;',
  '  return vec4f(-0.5 * f * g * g, 1.0 + f * f * (1.5 * f - 2.5), 1.0 + g * g * (1.5 * g - 2.5), -0.5 * g * f * f);',
  '}',
  '',
  'fn lineWeights(f: f32) -> vec4f {',
  '  return vec4f(0.0, 1.0 - f, f, 0.0);',
  '}',
  '',
  'fn gasCell(row: i32, col: i32, part: i32) -> f32 {',
  '  return gas[(part * GR + clamp(row, 0, GR - 1)) * GN + wrapCell(col, GN)];',
  '}',
  '',
  '// The paint at a place of the disk. y: rows, x: cells around the disk, counted from the angle 0.',
  'fn gasRead(y: f32, x: f32, part: i32, method: f32) -> f32 {',
  '  let row = floor(y);',
  '  let wy = select(lineWeights(y - row), cubicWeights(y - row), method > 0.5);',
  '  var sum = 0.0;',
  '  var low = 1e9;',
  '  var high = -1e9;',
  '  for (var k = 0; k < 4; k++) {',
  '    if (wy[k] == 0.0) {',
  '      continue;',
  '    }',
  '    let i = clamp(i32(row) + k - 1, 0, GR - 1);',
  '    let a = x - ringTurn[i] * f32(GN);',     // this ring has turned by so many cells
  '    let col = floor(a);',
  '    let wx = select(lineWeights(a - col), cubicWeights(a - col), method > 0.5);',
  '    for (var m = 0; m < 4; m++) {',
  '      let v = gasCell(i, i32(col) + m - 1, part);',
  '      sum += wy[k] * wx[m] * v;',
  '      if ((k == 1 || k == 2) && (m == 1 || m == 2)) {',
  '        low = min(low, v);',
  '        high = max(high, v);',
  '      }',
  '    }',
  '  }',
  '  return select(sum, clamp(sum, low, high), method > 1.5);',
  '}',
  '',
  'fn flowCell(row: i32, col: i32, part: i32) -> vec2f {',
  '  return flow[(part * FR + clamp(row, 0, FR - 1)) * FN + wrapCell(col, FN)];',
  '}',
  '',
  'fn flowRing(row: i32, x: f32, part: i32) -> vec2f {',
  '  let i = clamp(row, 0, FR - 1);',
  '  let a = x - flowTurn[i] * f32(FN);',
  '  let col = floor(a);',
  '  return mix(flowCell(i, i32(col), part), flowCell(i, i32(col) + 1, part), a - col);',
  '}',
  '',
  '// The swirls, times r. x and y in cells of the flow grid.',
  'fn flowRead(y: f32, x: f32, part: i32) -> vec2f {',
  '  let row = floor(y);',
  '  return mix(flowRing(i32(row), x, part), flowRing(i32(row) + 1, x, part), y - row);',
  '}',
  '',
  'fn flowReadSharp(y: f32, x: f32, part: i32) -> vec2f {',
  '  let row = floor(y);',
  '  let wy = cubicWeights(y - row);',
  '  var sum = vec2f(0.0);',
  '  for (var k = 0; k < 4; k++) {',
  '    let i = clamp(i32(row) + k - 1, 0, FR - 1);',
  '    let a = x - flowTurn[i] * f32(FN);',
  '    let col = floor(a);',
  '    let wx = cubicWeights(a - col);',
  '    for (var m = 0; m < 4; m++) {',
  '      sum += wy[k] * wx[m] * flowCell(i, i32(col) + m - 1, part);',
  '    }',
  '  }',
  '  return sum;',
  '}',
  '',
  '// The density of the grid at the radius r and the angle phi.',
  'fn gridAt(r: f32, phi: f32) -> f32 {',
  '  return gasRead(log(r / R_IN) / GD - 0.5, phi / GD, i32(u.turns + 1.0) & 1, 0.0);',
  '}',
  '',
  'fn flowAt(r: f32, phi: f32) -> vec2f {',
  '  return flowRead(log(r / R_IN) / FD - 0.5, phi / FD, i32(u.turns + 1.0) & 1);',
  '}',
  '',
  '// Spin of the swirls at a place, in parts of omega. Positive: they turn like the disk (lesson H11).',
  'fn spinAt(r: f32, phi: f32) -> f32 {',
  '  let y = log(r / R_IN) / FD - 0.5;',
  '  let x = phi / FD;',
  '  let h = i32(u.turns + 1.0) & 1;',
  '  let a = flowRead(y + 1.0, x, h).y - flowRead(y - 1.0, x, h).y;',
  '  let b = flowRead(y, x + 1.0, h).x - flowRead(y, x - 1.0, h).x;',
  '  return (a - b) / (2.0 * FD * r * r * omega(r));',
  '}',
  ''
].join('\n');

// The steps. The page must define fn freshGas(r, phi, t) -> f32, and fn startSwirl(r, phi) -> f32, a stream function.
var GAS_STEPS = [
  '// Paint: where did the gas of this cell come from? (H7 to H9)',
  '@compute @workgroup_size(8, 8) fn paint(@builtin(global_invocation_id) id: vec3u) {',
  '  if (id.x >= u32(GN) || id.y >= u32(GR)) {',
  '    return;',
  '  }',
  '  let part = i32(u.turns) & 1;',
  '  let r = ringRadius(f32(id.y), GD);',
  '  let x = f32(id.x) + ringTurn[id.y] * f32(GN);',
  '  let step = omega(r) * u.dt;',
  '  let phi = x * GD + step;',
  '  let cell = ((1 - part) * GR + i32(id.y)) * GN + i32(id.x);',
  '  if (u.turns < 0.5) {',
  '    gas[cell] = freshGas(r, phi, u.clock);',
  '    return;',
  '  }',
  '  let w = flowRead((f32(id.y) + 0.5) * GD / FD - 0.5, x * GD / FD, 1 - part) * u.dt / (r * r * GD);',
  '  var source = vec2f(x - w.y, f32(id.y) - w.x);',
  '  if (u.rings < 0.5) {',
  '    source.x -= step / GD;',
  '  }',
  '  var q = gasRead(source.y, source.x, part, u.method);',
  '  if (u.fade > 0.0) {',
  '    let keep = exp(-step / (TURN * u.fade));',
  '    q = mix(freshGas(r, phi, u.clock), q, keep);',
  '  }',
  '  gas[cell] = feedGas(q, r, phi);',
  '}',
  '',
  '@compute @workgroup_size(64) fn turnGas(@builtin(global_invocation_id) id: vec3u) {',
  '  if (id.x < u32(GR) && u.rings > 0.5) {',
  '    ringTurn[id.x] = fract(ringTurn[id.x] + omega(ringRadius(f32(id.x), GD)) * u.dt / TURN);',
  '  }',
  '}',
  '',
  '@compute @workgroup_size(64) fn turnFlow(@builtin(global_invocation_id) id: vec3u) {',
  '  if (id.x < u32(FR)) {',
  '    flowTurn[id.x] = fract(flowTurn[id.x] + omega(ringRadius(f32(id.x), FD)) * u.dt / TURN);',
  '  }',
  '}',
  '',
  '// Swirls from the formula of H4, without any memory.',
  '@compute @workgroup_size(8, 8) fn swirlFormula(@builtin(global_invocation_id) id: vec3u) {',
  '  if (id.x >= u32(FN) || id.y >= u32(FR)) {',
  '    return;',
  '  }',
  '  let part = i32(u.turns) & 1;',
  '  let r = ringRadius(f32(id.y), FD);',
  '  let phi = (f32(id.x) / f32(FN) + flowTurn[id.y]) * TURN;',
  '  var v = vec2f(0.0);',
  '  if (u.stir > 0.0) {',
  '    v = u.stir * r * omega(r) * (gasSwirl(r, phi, u.clock, i32(u.swirls), u.swirlLife, 91) + 0.5 * gasSwirl(r, phi, u.clock, 2 * i32(u.swirls), u.swirlLife, 92));',
  '  }',
  '  flow[((1 - part) * FR + i32(id.y)) * FN + i32(id.x)] = v * r * gasEdge(r);',
  '}',
  '',
  '// Swirls that move by themselves (H10): carry them along, let them swing, stir.',
  '@compute @workgroup_size(8, 8) fn moveSwirls(@builtin(global_invocation_id) id: vec3u) {',
  '  if (id.x >= u32(FN) || id.y >= u32(FR)) {',
  '    return;',
  '  }',
  '  let part = i32(u.turns) & 1;',
  '  let y = f32(id.y);',
  '  let r = ringRadius(y, FD);',
  '  let x = f32(id.x) + flowTurn[id.y] * f32(FN);',
  '  let phi = x * FD;',
  '  let cell = ((1 - part) * FR + i32(id.y)) * FN + i32(id.x);',
  '  if (u.turns < 0.5) {',
  '    let e = 0.5 * FD;',
  '    flow[cell] = vec2f(startSwirl(r, phi + e) - startSwirl(r, phi - e), startSwirl(r * exp(-e), phi) - startSwirl(r * exp(e), phi)) / FD;',
  '    return;',
  '  }',
  '  let w = flowCell(i32(id.y), i32(id.x), part) * u.dt / (r * r * FD);',
  '  let old = flowReadSharp(y - w.x, x - w.y, part);',
  '  var v = old / ringRadius(clamp(y - w.x, 0.0, f32(FR) - 1.0), FD);',
  '  let bend = w.y * FD;',
  '  v = vec2f(v.x * cos(bend) + v.y * sin(bend), v.y * cos(bend) - v.x * sin(bend));',
  '  let a = omega(r) * u.dt;',
  '  let i = i32(id.y);',
  '  let j = i32(id.x);',
  '  let near = flowCell(i, j + 1, part) + flowCell(i, j - 1, part) + flowRing(i + 1, x, part) + flowRing(i - 1, x, part);',
  '  v += u.rub * a * (near - 4.0 * flowCell(i, j, part)) / r;',
  '  v = vec2f(v.x * cos(a) + 2.0 * v.y * sin(a), v.y * cos(a) - 0.5 * v.x * sin(a));',
  '  if (u.stir > 0.0) {',
  '    v += u.stir * r * omega(r) * a * gasSwirl(r, phi, u.clock, i32(u.swirls), u.swirlLife, 91);',
  '  }',
  '  v += a * pushSwirl(r, phi);',
  '  v *= exp(-a * (u.calm + 2.0 * (1.0 - smoothstep(0.0, 6.0, min(y, f32(FR) - 1.0 - y)))));',
  '  if (u.limit > 0.0) {',
  '    v *= min(1.0, u.limit * r * omega(r) / max(length(v), 1e-6));',
  '  }',
  '  flow[cell] = v * r;',
  '}',
  '',
  'fn pressRing(row: i32, x: f32, part: i32) -> f32 {',
  '  let i = clamp(row, 0, FR - 1);',
  '  let a = x - flowTurn[i] * f32(FN);',
  '  let col = floor(a);',
  '  let base = (part * FR + i) * FN;',
  '  return mix(press[base + wrapCell(i32(col), FN)], press[base + wrapCell(i32(col) + 1, FN)], a - col);',
  '}',
  '',
  '// How much more gas leaves each cell than comes in.',
  '@compute @workgroup_size(8, 8) fn findPiles(@builtin(global_invocation_id) id: vec3u) {',
  '  if (id.x >= u32(FN) || id.y >= u32(FR)) {',
  '    return;',
  '  }',
  '  let h = 1 - (i32(u.turns) & 1);',
  '  let i = i32(id.y);',
  '  let j = i32(id.x);',
  '  let x = f32(j) + flowTurn[i] * f32(FN);',
  '  let here = flowCell(i, j, h).x;',
  '  let up = select(flowRing(i + 1, x, h).x, -here, i == FR - 1);',
  '  let down = select(flowRing(i - 1, x, h).x, -here, i == 0);',
  '  divg[i * FN + j] = 0.5 * (up - down + flowCell(i, j + 1, h).y - flowCell(i, j - 1, h).y);',
  '}',
  '',
  'fn sweep(id: vec3u, part: i32) {',
  '  if (id.x >= u32(FN) || id.y >= u32(FR)) {',
  '    return;',
  '  }',
  '  let i = i32(id.y);',
  '  let j = i32(id.x);',
  '  let x = f32(j) + flowTurn[i] * f32(FN);',
  '  let base = (part * FR + i) * FN;',
  '  let around = press[base + wrapCell(j + 1, FN)] + press[base + wrapCell(j - 1, FN)];',
  '  let sides = pressRing(i + 1, x, part) + pressRing(i - 1, x, part);',
  '  press[((1 - part) * FR + i) * FN + j] = 0.25 * (around + sides - divg[i * FN + j]);',
  '}',
  '',
  '@compute @workgroup_size(8, 8) fn sweepA(@builtin(global_invocation_id) id: vec3u) {',
  '  sweep(id, 0);',
  '}',
  '',
  '@compute @workgroup_size(8, 8) fn sweepB(@builtin(global_invocation_id) id: vec3u) {',
  '  sweep(id, 1);',
  '}',
  '',
  '// The pressure pushes the gas away from the piles.',
  '@compute @workgroup_size(8, 8) fn push(@builtin(global_invocation_id) id: vec3u) {',
  '  if (id.x >= u32(FN) || id.y >= u32(FR)) {',
  '    return;',
  '  }',
  '  let h = 1 - (i32(u.turns) & 1);',
  '  let i = i32(id.y);',
  '  let j = i32(id.x);',
  '  let x = f32(j) + flowTurn[i] * f32(FN);',
  '  let out = pressRing(i + 1, x, 0) - pressRing(i - 1, x, 0);',
  '  let along = press[i * FN + wrapCell(j + 1, FN)] - press[i * FN + wrapCell(j - 1, FN)];',
  '  flow[(h * FR + i) * FN + j] -= 0.5 * vec2f(out, along);',
  '}',
  ''
].join('\n');

/* new GasDisk(hostDiv, {
     code: '... fn gasAt, fn shade ...',      // what the picture shows
     fresh: 'return ...;',                    // body of freshGas(r, phi, t): the new gas
     feed: 'return q;',                       // body of feedGas(q, r, phi): a last change of each cell, for example a new cloud
     start: 'return ...;',                    // body of startSwirl(r, phi): swirls at the beginning, a stream function
     push: 'return vec2f(0.0);',              // body of pushSwirl(r, phi): a speed that is added per radian of the orbit
     fluid: true,                             // swirls with pressure instead of the formula
     carry: true,                             // also carries the places of the noise (H16)
     values: { ... }                          // dt, stir, fade, ... ; see GAS_VALUES
     uniforms: [ ... ]                        // more of them
   })
   It runs with a fixed step dt, so often that the inner edge turns once in `seconds` (default 10). */
var GAS_VALUES = {
  clock: 0, dt: 0.04, rings: 1, method: 2, fade: 0.5, stir: 0, swirls: 12, swirlLife: 0.4, calm: 0.1, rub: 1, sweeps: 10, life: 0.3,
  thick: 6, falloff: 1.5, bent: 0, period: 16, limit: 0
};

function GasDisk(host, opts) {
  var names = [];
  var values = {};
  var k;
  for (k in GAS_VALUES) {
    if (Object.prototype.hasOwnProperty.call(GAS_VALUES, k)) {
      names.push(k);
      values[k] = GAS_VALUES[k];
    }
  }
  names = names.concat(opts.uniforms || []);
  for (k in opts.values) {
    if (Object.prototype.hasOwnProperty.call(opts.values, k)) {
      values[k] = opts.values[k];
    }
  }
  var steps = [];
  var fg = [64, 17, 1];
  if (opts.fluid) {
    steps.push({ entry: 'moveSwirls', groups: fg });
    steps.push({ entry: 'findPiles', groups: fg });
    for (k = 0; k < 20; k++) {
      steps.push({ entry: 'sweepA', groups: fg, from: ['sweeps', 2 * k + 2] });
      steps.push({ entry: 'sweepB', groups: fg, from: ['sweeps', 2 * k + 2] });
    }
    steps.push({ entry: 'push', groups: fg, from: ['sweeps', 2] });
  } else {
    steps.push({ entry: 'swirlFormula', groups: fg });
  }
  steps.push({ entry: 'paint', groups: [128, 33, 1] });
  if (opts.carry) {
    steps.push({ entry: 'carryPlaces', groups: fg });
    steps.push({ entry: 'bakePuffs', groups: [64, 64, 1] });
  }
  steps.push({ entry: 'turnGas', groups: [5, 1, 1] });
  steps.push({ entry: 'turnFlow', groups: [3, 1, 1] });
  this.seconds = opts.seconds || 10;
  this.wait = 0;
  this.lastTime = 0;
  this.running = true;
  var grid = GAS_GRID + (opts.carry ? GAS_CARRY_LIB + GAS_PUFF_LIB : '');
  var buffers = opts.carry ? GAS_BUFFERS.concat([{ name: 'drift', count: 2 * 512 * 131, type: 'vec4f' }, { name: 'puffCube', count: 262144, type: 'f32' }]) : GAS_BUFFERS;
  var compute = GAS_LIB + grid + 'fn gasAt(r: f32, phi: f32) -> f32 {\n  return 0.0;\n}\n' +
    'fn freshGas(r: f32, phi: f32, t: f32) -> f32 {\n' + (opts.fresh || 'return 0.5;') + '\n}\n' +
    'fn pushSwirl(r: f32, phi: f32) -> vec2f {\n' + (opts.push || 'return vec2f(0.0);') + '\n}\n' +
    'fn feedGas(q: f32, r: f32, phi: f32) -> f32 {\n' + (opts.feed || 'return q;') + '\n}\n' +
    'fn startSwirl(r: f32, phi: f32) -> f32 {\n' + (opts.start || 'return 0.0;') + '\n}\n' + GAS_STEPS + (opts.carry ? GAS_CARRY_STEP + GAS_PUFF_STEP : '');
  CompView.call(this, host, {
    aspect: opts.aspect || 16 / 9, uniforms: names, values: values, code: GAS_LIB + grid + opts.code, compute: compute,
    buffers: buffers, steps: steps, onStep: gasOnStep, key: opts.key, moves: opts.moves, camera: opts.camera, maxWidth: opts.maxWidth,
    tone: opts.tone
  });
  var self = this;
  function step(seconds) {
    return self.tick(seconds);
  }
  this.stepBound = step;
  this.animate(step);
}

GasDisk.prototype = Object.create(CompView.prototype);
GasDisk.prototype.constructor = GasDisk;

function gasOnStep(view) {
  view.v.clock += view.v.dt;
}

GasDisk.prototype.tick = function gasTick(seconds) {
  var d = this.lastTime ? Math.min(0.1, seconds - this.lastTime) : 0;
  this.lastTime = seconds;
  if (!this.running) {
    this.hold = true;
    return true;
  }
  this.wait += d * 25.1327 / this.seconds / this.v.dt;
  var n = Math.min(4, Math.floor(this.wait));
  this.wait = Math.min(1, this.wait - n);
  this.hold = n === 0;
  this.opts.substeps = n;
  return true;
};

// Starts again from the first step.
GasDisk.prototype.begin = function gasBegin() {
  this.v.clock = 0;
  this.recount();
};

/* A small box of gas that moves with the disk (H12, H14): a flat cut, x outward, z up, and both edges are joined, so what
   leaves on the right comes back on the left. Omega = 1, speed of sound = 1, the box is 1 by 1.
   Six numbers per cell: ln(density), the three parts of the velocity (without the known shear), the magnetic potential A
   (its contour lines are the field lines) and the magnetic field along the orbit.
   Uniforms: shear (1.5 for a disk), field (the steady vertical field, as the speed of its waves), wave (a field that
   changes its sign across the box), rub and leak (viscosity and resistance), dt, kick (the first disturbance). */
var BOX_N = 256;
var BOX_BUFFERS = [
  { name: 'box', count: 6 * BOX_N * BOX_N, type: 'f32' },
  { name: 'rate', count: 6 * BOX_N * BOX_N, type: 'f32' }
];

var BOX_LIB = [
  'const BN = 256;',
  'const BD = 256.0;',
  '',
  'fn boxCell(k: i32, x: i32, z: i32) -> i32 {',
  '  return (k * BN + (z & (BN - 1))) * BN + (x & (BN - 1));',
  '}',
  ''
].join('\n');

var BOX_STEPS = [
  'var<private> g0: array<f32, 6>;',
  'var<private> gx: array<f32, 6>;',
  'var<private> gz: array<f32, 6>;',
  'var<private> g2: array<f32, 6>;',
  '',
  '// Values, slopes and curvatures of all six numbers, from two neighbors on each side.',
  'fn look(x: i32, z: i32) {',
  '  for (var k = 0; k < 6; k++) {',
  '    let c = box[boxCell(k, x, z)];',
  '    let e1 = box[boxCell(k, x + 1, z)];',
  '    let w1 = box[boxCell(k, x - 1, z)];',
  '    let n1 = box[boxCell(k, x, z + 1)];',
  '    let s1 = box[boxCell(k, x, z - 1)];',
  '    let e2 = box[boxCell(k, x + 2, z)];',
  '    let w2 = box[boxCell(k, x - 2, z)];',
  '    let n2 = box[boxCell(k, x, z + 2)];',
  '    let s2 = box[boxCell(k, x, z - 2)];',
  '    g0[k] = c;',
  '    gx[k] = (8.0 * (e1 - w1) - (e2 - w2)) * BD / 12.0;',
  '    gz[k] = (8.0 * (n1 - s1) - (n2 - s2)) * BD / 12.0;',
  '    g2[k] = (16.0 * (e1 + w1 + n1 + s1) - (e2 + w2 + n2 + s2) - 60.0 * c) * BD * BD / 12.0;',
  '  }',
  '}',
  '',
  'fn change(id: vec3u, keep: f32) {',
  '  let x = i32(id.x);',
  '  let z = i32(id.y);',
  '  look(x, z);',
  '  let v = vec3f(g0[1], g0[2], g0[3]);',
  '  let b = vec3f(-gz[4], g0[5], gx[4] + u.field);',
  '  let curl = vec3f(-gz[5], -g2[4], gx[5]);',
  '  let force = cross(curl, b) * exp(-g0[0]);',
  '  let open = gx[1] + gz[3];',
  '  var d: array<f32, 6>;',
  '  d[0] = -(v.x * gx[0] + v.z * gz[0]) - open;',
  '  d[1] = -(v.x * gx[1] + v.z * gz[1]) + 2.0 * v.y - gx[0] + force.x + u.rub * g2[1];',
  '  d[2] = -(v.x * gx[2] + v.z * gz[2]) - (2.0 - u.shear) * v.x + force.y + u.rub * g2[2];',
  '  d[3] = -(v.x * gx[3] + v.z * gz[3]) - gz[0] + force.z + u.rub * g2[3];',
  '  d[4] = v.z * b.x - v.x * b.z + u.leak * g2[4];',
  '  d[5] = -(v.x * gx[5] + v.z * gz[5]) + b.x * gx[2] + b.z * gz[2] - b.y * open - u.shear * b.x + u.leak * g2[5];',
  '  d[0] += 0.5 * u.rub * g2[0];',
  '  for (var k = 0; k < 6; k++) {',
  '    let c = boxCell(k, x, z);',
  '    rate[c] = keep * rate[c] + u.dt * d[k];',
  '  }',
  '}',
  '',
  'fn add(id: vec3u, part: f32) {',
  '  for (var k = 0; k < 6; k++) {',
  '    let c = boxCell(k, i32(id.x), i32(id.y));',
  '    box[c] += part * rate[c];',
  '  }',
  '}',
  '',
  '@compute @workgroup_size(8, 8) fn change1(@builtin(global_invocation_id) id: vec3u) {',
  '  change(id, 0.0);',
  '}',
  '@compute @workgroup_size(8, 8) fn change2(@builtin(global_invocation_id) id: vec3u) {',
  '  change(id, -5.0 / 9.0);',
  '}',
  '@compute @workgroup_size(8, 8) fn change3(@builtin(global_invocation_id) id: vec3u) {',
  '  change(id, -153.0 / 128.0);',
  '}',
  '@compute @workgroup_size(8, 8) fn add1(@builtin(global_invocation_id) id: vec3u) {',
  '  if (u.turns < 0.5) {',
  '    let p = vec2f(id.xy) / BD;',
  '    for (var k = 0; k < 6; k++) {',
  '      box[boxCell(k, i32(id.x), i32(id.y))] = 0.0;',
  '    }',
  '    var a = vec3f(0.0);',
  '    for (var k = 1; k <= 6; k++) {',
  '      for (var m = -3; m <= 3; m++) {',
  '        let h = hash33(vec3f(f32(k), f32(m) + 9.0, u.seed + 2.5));',
  '        a += (h.zxy - 0.5) * sin(2.0 * PI * (f32(k) * p.y + f32(m) * p.x) + 40.0 * h);',
  '      }',
  '    }',
  '    box[boxCell(1, i32(id.x), i32(id.y))] = u.kick * a.x;',
  '    box[boxCell(2, i32(id.x), i32(id.y))] = u.kick * a.y;',
  '    box[boxCell(4, i32(id.x), i32(id.y))] = -u.wave * cos(2.0 * PI * p.x) / (2.0 * PI);',
  '    return;',
  '  }',
  '  add(id, 1.0 / 3.0);',
  '}',
  '@compute @workgroup_size(8, 8) fn add2(@builtin(global_invocation_id) id: vec3u) {',
  '  if (u.turns > 0.5) {',
  '    add(id, 15.0 / 16.0);',
  '  }',
  '}',
  '@compute @workgroup_size(8, 8) fn add3(@builtin(global_invocation_id) id: vec3u) {',
  '  if (u.turns > 0.5) {',
  '    add(id, 8.0 / 15.0);',
  '  }',
  '}',
  ''
].join('\n');

var BOX_VALUES = { clock: 0, dt: 0.0015, shear: 1.5, field: 0.0774, wave: 0, rub: 0.0002, leak: 0.0002, kick: 0.001, seed: 0 };

// new GasBox(hostDiv, { code: 'fn shade ...', values, uniforms, seconds: 4 }): one turn of the box takes so many seconds.
function GasBox(host, opts) {
  var names = [];
  var values = {};
  var k;
  for (k in BOX_VALUES) {
    if (Object.prototype.hasOwnProperty.call(BOX_VALUES, k)) {
      names.push(k);
      values[k] = BOX_VALUES[k];
    }
  }
  names = names.concat(opts.uniforms || []);
  for (k in opts.values) {
    if (Object.prototype.hasOwnProperty.call(opts.values, k)) {
      values[k] = opts.values[k];
    }
  }
  var steps = [];
  for (k = 1; k <= 3; k++) {
    steps.push({ entry: 'change' + k, groups: [32, 32, 1] });
    steps.push({ entry: 'add' + k, groups: [32, 32, 1] });
  }
  this.seconds = opts.seconds || 6;
  this.wait = 0;
  this.lastTime = 0;
  this.running = true;
  CompView.call(this, host, {
    aspect: opts.aspect || 1, uniforms: names, values: values, code: BOX_LIB + opts.code, compute: BOX_LIB + BOX_STEPS,
    buffers: BOX_BUFFERS, steps: steps, onStep: gasOnStep, key: false, moves: false, maxWidth: opts.maxWidth,
    tone: opts.tone === undefined ? 0 : opts.tone
  });
  var self = this;
  function step(seconds) {
    return self.tick(seconds);
  }
  this.stepBound = step;
  this.animate(step);
}

GasBox.prototype = Object.create(CompView.prototype);
GasBox.prototype.constructor = GasBox;
GasBox.prototype.begin = GasDisk.prototype.begin;

GasBox.prototype.tick = function boxTick(seconds) {
  var d = this.lastTime ? Math.min(0.1, seconds - this.lastTime) : 0;
  this.lastTime = seconds;
  if (!this.running) {
    this.hold = true;
    return true;
  }
  this.wait += d * 6.2831853 / this.seconds / this.v.dt;
  var n = Math.min(40, Math.floor(this.wait));
  this.wait = Math.min(1, this.wait - n);
  this.hold = n === 0;
  this.opts.substeps = n;
  return true;
};

// ------------------------------------------------------------------ small things for the pages

// Lets the number `clock` of a FragView run: once around the inner edge in `seconds`. view.running = false stops it.
function gasPlay(view, seconds, after) {
  view.seconds = seconds;
  view.running = true;
  view.lastTime = 0;
  function step(now) {
    var d = view.lastTime ? Math.min(0.1, now - view.lastTime) : 0;
    view.lastTime = now;
    if (view.running) {
      view.v.clock += d * 25.1327 / view.seconds;
      if (after) {
        after(view);
      }
    }
    return true;
  }
  view.animate(step);
}

// A button that stops and goes on.
function gasPause(id, view) {
  var b = document.getElementById(id);
  function click() {
    view.running = !view.running;
    b.textContent = view.running ? 'pause' : 'go on';
  }
  b.addEventListener('click', click);
}

// One line of the small table under a picture.
function gasRow(label, value) {
  return '<div class="row"><span>' + label + '</span><b>' + value + '</b></div>';
}

// A picture of the disk from a formula. code: fn gasAt and what it needs; the rest as for FragView.
function gasShow(id, code, names, values, camera) {
  var all = { clock: 0, bent: 0, thick: 6, falloff: 1.5 };
  var k;
  for (k in values) {
    if (Object.prototype.hasOwnProperty.call(values, k)) {
      all[k] = values[k];
    }
  }
  return new FragView(document.getElementById(id), {
    aspect: 16 / 9, uniforms: ['clock', 'bent', 'thick', 'falloff'].concat(names), values: all,
    code: GAS_LIB + code + GAS_SHADE, camera: camera || GAS_CAMERA, moves: gasIsBent
  });
}

var GAS_CAMERA = { yaw: 0.3, pitch: 0.16, dist: 14, fov: 50, minDist: 3, maxDist: 40 };

// The view from above has no camera. Only the view with bent light has one.
function gasIsBent(v) {
  return v.bent > 0.5;
}

var GAS_SHADE = [
  'fn shade(ndc: vec2f, px: vec2f) -> vec3f {',
  '  if (u.bent > 0.5) {',
  '    return gasBent(ndc);',
  '  }',
  '  return gasTop(ndc, 10.4);',
  '}'
].join('\n');

// New gas for the grid: the disk of lesson H3, a little stronger, because the grid mixes it. Needs the number life.
var GAS_FRESH = 'return clamp(0.5 + 0.6 * (gasPuffs(r, phi, t, 14, u.life, 1) + 0.6 * gasPuffs(r, phi, t, 28, u.life, 2)' +
  ' + 0.36 * gasPuffs(r, phi, t, 56, u.life, 3) + 0.22 * gasPuffs(r, phi, t, 112, u.life, 4)), 0.0, 1.5);';

// The picture of a GasDisk: what lies on its grid.
var GAS_ON_GRID = 'fn gasAt(r: f32, phi: f32) -> f32 {\n  return gridAt(r, phi);\n}\n' + GAS_SHADE;

// Measures the gas on the grid: fn({ mean, spread, sharp }). sharp is the typical step between two neighbors.
function gasMeasure(view, fn) {
  function got(g) {
    var base = (view.passes & 1) * 262 * 1024;
    var n = 262 * 1024;
    var s = 0;
    var s2 = 0;
    var d2 = 0;
    var i;
    for (i = 0; i < n; i++) {
      var v = g[base + i];
      var next = g[base + (i % 1024 === 1023 ? i - 1023 : i + 1)];
      s += v;
      s2 += v * v;
      d2 += (next - v) * (next - v);
    }
    fn({ mean: s / n, spread: Math.sqrt(Math.max(0, s2 / n - s * s / n / n)), sharp: Math.sqrt(d2 / n) });
  }
  view.read('gas', got);
}
