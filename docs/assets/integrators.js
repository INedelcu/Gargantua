/* integrators.js: step methods for light in its own plane, u'' = 1.5 u^2 - u with u = 1/r, a prime per angle, r_s = 1
   (lessons A30 to A37). In JavaScript for the drawings (64 bit), and in WGSL for the graphics card (32 bit).

   var s = inStart(11, 3);                 // camera at r = 11, impact parameter 3, on the way in: s.u, s.w = u', s.E = 1/b^2
   IN.rkn4.step(s, 0.1);                   // one step of 0.1 radians
   inPath('rkn4', s, 0.1, 40);             // the points { phi, u, w } of 40 steps, s stays as it is
   inEnd(s.u, s.w);                        // the angle at which the ray is infinitely far away, -1: it falls in
   inError('rkn4', s, total, n);           // the error in the outgoing direction (radians), with n steps

   inRace(names, steps, onRow, onDone);    // times the methods on the graphics card, see lesson A37 */

// ------------------------------------------------------------------ the equation and an accurate reference

function inF(u) {
  return u * (1.5 * u - 1);
}

function inStart(r0, b) {
  var u = 1 / r0;
  var E = 1 / (b * b);
  return { u: u, w: Math.sqrt(Math.max(0, E - u * u + u * u * u)), E: E };
}

function inCopy(s) {
  return { u: s.u, w: s.w, E: s.E };
}

// The coefficients of the Taylor series of u around this point (lesson A34).
function inSeries(u, w, order) {
  var c = [u, w];
  var n;
  var k;
  for (n = 0; n + 2 <= order; n++) {
    var sum = 0;
    for (k = 0; k <= n; k++) {
      sum += c[k] * c[n - k];
    }
    c.push((1.5 * sum - c[n]) / ((n + 1) * (n + 2)));
  }
  return c;
}

function inTaylor(s, d, order) {
  var c = inSeries(s.u, s.w, order);
  var u = 0;
  var w = 0;
  var k;
  for (k = order; k >= 1; k--) {
    u = u * d + c[k];
    w = w * d + k * c[k];
  }
  s.u = u * d + c[0];
  s.w = w;
}

// The angle from here to infinity, or -1 for a ray that falls in.
function inEnd(u, w) {
  var s = { u: u, w: w };
  var phi = 0;
  var i;
  var k;
  for (i = 0; i < 4000; i++) {
    var before = { u: s.u, w: s.w };
    inTaylor(s, 0.05, 20);
    if (s.u < 0) {
      var d = before.u / -before.w;
      for (k = 0; k < 30; k++) {
        var t = { u: before.u, w: before.w };
        inTaylor(t, d, 20);
        d -= t.u / t.w;
      }
      return phi + d;
    }
    phi += 0.05;
    if (s.u > 1) {
      return -1;
    }
  }
  return -1;
}

// The true path, from s, at the angle phi after it.
function inTrue(s, phi) {
  var t = inCopy(s);
  var n = Math.max(1, Math.ceil(Math.abs(phi) / 0.05));
  var i;
  for (i = 0; i < n; i++) {
    inTaylor(t, phi / n, 20);
  }
  return t;
}

// ------------------------------------------------------------------ the methods: step(s, d) changes s.u and s.w

function inStepEuler(s, d) {
  var a = inF(s.u);
  s.u += d * s.w;
  s.w += d * a;
}

function inStepVerlet(s, d) {
  s.w += 0.5 * d * inF(s.u);
  s.u += d * s.w;
  s.w += 0.5 * d * inF(s.u);
}

function inStepRk4(s, d) {
  var u = s.u;
  var w = s.w;
  var a1 = inF(u);
  var w2 = w + 0.5 * d * a1;
  var a2 = inF(u + 0.5 * d * w);
  var w3 = w + 0.5 * d * a2;
  var a3 = inF(u + 0.5 * d * w2);
  var w4 = w + d * a3;
  var a4 = inF(u + d * w3);
  s.u = u + d / 6 * (w + 2 * w2 + 2 * w3 + w4);
  s.w = w + d / 6 * (a1 + 2 * a2 + 2 * a3 + a4);
}

function inStepRkn4(s, d) {
  var u = s.u;
  var w = s.w;
  var a1 = inF(u);
  var a2 = inF(u + 0.5 * d * w + d * d / 8 * a1);
  var a3 = inF(u + d * w + d * d / 2 * a2);
  s.u = u + d * w + d * d / 6 * (a1 + 2 * a2);
  s.w = w + d / 6 * (a1 + 4 * a2 + a3);
}

var IN_P = 1 / (2 - Math.pow(2, 1 / 3));

function inStepYoshida(s, d) {
  inStepVerlet(s, IN_P * d);
  inStepVerlet(s, (1 - 2 * IN_P) * d);
  inStepVerlet(s, IN_P * d);
}

function inStepChin(s, d) {
  s.w += d / 6 * inF(s.u);
  s.u += 0.5 * d * s.w;
  s.w += 2 * d / 3 * inF(s.u) * (1 + d * d / 24 * (3 * s.u - 1));
  s.u += 0.5 * d * s.w;
  s.w += d / 6 * inF(s.u);
}

// Remembers the last change of u and the acceleration before it. The first step comes from a Taylor series.
function inStepNumerov(s, d) {
  if (s.a === undefined) {
    var u0 = s.u;
    s.a = inF(u0);
    inTaylor(s, d, 6);
    s.D = s.u - u0;
    s.c = inF(s.u);
    return;
  }
  var q = d * d / 12;
  var R = s.D + q * (11 * s.c + s.a);
  var B = 1 + q - 3 * q * s.u;
  s.D = 2 * R / (B + Math.sqrt(Math.max(0, B * B - 6 * q * R)));
  s.u += s.D;
  s.a = s.c;
  s.c = inF(s.u);
  s.w = (s.D < 0 ? -1 : 1) * Math.sqrt(Math.max(0, s.E - s.u * s.u + s.u * s.u * s.u));
}

function inStepTaylor6(s, d) {
  inTaylor(s, d, 6);
}

function inStepTaylor8(s, d) {
  inTaylor(s, d, 8);
}

function inStepBs3(s, d) {
  var a1 = inF(s.u);
  var w2 = s.w + 0.5 * d * a1;
  var a2 = inF(s.u + 0.5 * d * s.w);
  var w3 = s.w + 0.75 * d * a2;
  var a3 = inF(s.u + 0.75 * d * w2);
  s.u += d / 9 * (2 * s.w + 3 * w2 + 4 * w3);
  s.w += d / 9 * (2 * a1 + 3 * a2 + 4 * a3);
}

var IN_DP_A = [
  [],
  [1 / 5],
  [3 / 40, 9 / 40],
  [44 / 45, -56 / 15, 32 / 9],
  [19372 / 6561, -25360 / 2187, 64448 / 6561, -212 / 729],
  [9017 / 3168, -355 / 33, 46732 / 5247, 49 / 176, -5103 / 18656]
];
var IN_DP_B = [35 / 384, 0, 500 / 1113, 125 / 192, -2187 / 6784, 11 / 84];

function inStepDp5(s, d) {
  var ku = [];
  var kw = [];
  var i;
  var j;
  for (i = 0; i < 6; i++) {
    var u = s.u;
    var w = s.w;
    for (j = 0; j < i; j++) {
      u += d * IN_DP_A[i][j] * ku[j];
      w += d * IN_DP_A[i][j] * kw[j];
    }
    ku.push(w);
    kw.push(inF(u));
  }
  for (j = 0; j < 6; j++) {
    s.u += d * IN_DP_B[j] * ku[j];
    s.w += d * IN_DP_B[j] * kw[j];
  }
}

// The point (U, W) of the curve w^2 = u^3 - u^2 + E that a path from the center reaches after the angle d (lesson A35).
function inFar(E, d) {
  var x = d * d;
  var c2 = 1 / 240;
  var c3 = (1 / 216 - E / 16) / 28;
  var c4 = c2 * c2 / 3;
  var c5 = 3 * c2 * c3 / 11;
  var c6 = (2 * c2 * c2 * c2 + 3 * c3 * c3) / 39;
  var P = 1 / x + x * (c2 + x * (c3 + x * (c4 + x * (c5 + x * c6))));
  var Q = -2 / (x * d) + d * (2 * c2 + x * (4 * c3 + x * (6 * c4 + x * (8 * c5 + x * 10 * c6))));
  return { U: 4 * P + 1 / 3, W: 4 * Q };
}

function inStepExact(s, d) {
  if (s.d !== d) {
    s.d = d;
    s.far = inFar(s.E, d);
  }
  var m = (s.far.W - s.w) / (s.far.U - s.u);
  var u = m * m + 1 - s.u - s.far.U;
  s.w = -(s.w + m * (u - s.u));
  s.u = u;
}

var IN = {
  euler: { name: 'Euler', looks: 1, order: 1, color: 'var(--orange)', step: inStepEuler },
  verlet: { name: 'Verlet', looks: 1, order: 2, color: 'var(--green)', step: inStepVerlet },
  rk4: { name: 'RK4', looks: 4, order: 4, color: 'var(--blue)', step: inStepRk4 },
  rkn4: { name: 'Nyström', looks: 3, order: 4, color: 'var(--orange)', step: inStepRkn4 },
  yoshida: { name: 'Yoshida', looks: 3, order: 4, color: 'var(--gold)', step: inStepYoshida },
  chin: { name: 'Chin', looks: 2, order: 4, color: 'var(--red)', step: inStepChin },
  numerov: { name: 'Numerov', looks: 1, order: 4, color: 'var(--purple)', step: inStepNumerov },
  bs3: { name: 'Bogacki–Shampine', looks: 3, order: 3, color: 'var(--gold)', step: inStepBs3 },
  dp5: { name: 'Dormand–Prince', looks: 6, order: 5, color: 'var(--muted)', step: inStepDp5 },
  taylor6: { name: 'Taylor 6', looks: 1, order: 6, color: 'var(--ink-gold)', step: inStepTaylor6 },
  taylor8: { name: 'Taylor 8', looks: 1, order: 8, color: 'var(--gold)', step: inStepTaylor8 },
  exact: { name: 'exact step', looks: 1, order: 99, color: 'var(--teal)', step: inStepExact }
};

function inPath(id, start, d, n) {
  var s = inCopy(start);
  var pts = [{ phi: 0, u: s.u, w: s.w }];
  var i;
  for (i = 1; i <= n; i++) {
    IN[id].step(s, d);
    pts.push({ phi: i * d, u: s.u, w: s.w });
  }
  return pts;
}

// total: the true angle to infinity. There the true u is 0, so what is left of u is the error: u / u' in radians.
function inError(id, start, total, n) {
  var s = inCopy(start);
  var i;
  for (i = 0; i < n; i++) {
    IN[id].step(s, total / n);
  }
  var e = Math.abs(s.u) / Math.sqrt(start.E);
  return e < 1 ? e : 1;
}

// ------------------------------------------------------------------ WGSL: init and step of every method

function inNum(x) {
  var t = String(x);
  return /[.e]/.test(t) ? t : t + '.0';
}

function inSumText(coef, prefix, suffix) {
  var out = [];
  var i;
  for (i = 0; i < coef.length; i++) {
    if (coef[i] !== 0) {
      out.push(inNum(coef[i]) + ' * ' + prefix + i + suffix);
    }
  }
  return out.join(' + ');
}

function inDpText() {
  var t = 'let x = (*s).u; let k0u = (*s).w; let k0w = (*s).a;\n';
  var i;
  for (i = 1; i < 6; i++) {
    t += 'let k' + i + 'w = inAcc(x + d * (' + inSumText(IN_DP_A[i], 'k', 'u') + '));\n';
    t += 'let k' + i + 'u = k0u + d * (' + inSumText(IN_DP_A[i], 'k', 'w') + ');\n';
  }
  t += '(*s).u = x + d * (' + inSumText(IN_DP_B, 'k', 'u') + ');\n';
  t += '(*s).w = k0u + d * (' + inSumText(IN_DP_B, 'k', 'w') + ');\n';
  return t + '(*s).a = inAcc((*s).u);';
}

// fn inTaylorN(u, w, d) -> (new u, its change, new w), written out without loops
function inTaylorText(order) {
  var t = 'fn inTaylor' + order + '(c0: f32, c1: f32, d: f32) -> vec3f {\n';
  var n;
  var k;
  for (n = 0; n + 2 <= order; n++) {
    var pairs = [];
    for (k = 0; k < n - k; k++) {
      pairs.push('c' + k + ' * c' + (n - k));
    }
    var sum = pairs.length ? '2.0 * (' + pairs.join(' + ') + ')' : '';
    if (n % 2 === 0) {
      sum += (sum ? ' + ' : '') + 'c' + (n / 2) + ' * c' + (n / 2);
    }
    t += '  let c' + (n + 2) + ' = (1.5 * (' + sum + ') - c' + n + ') * ' + inNum(1 / ((n + 1) * (n + 2))) + ';\n';
  }
  var u = 'c' + order;
  var w = inNum(order) + ' * c' + order;
  for (k = order - 1; k >= 1; k--) {
    u = '(c' + k + ' + d * ' + u + ')';
    w = '(' + inNum(k) + ' * c' + k + ' + d * ' + w + ')';
  }
  return t + '  let e = d * ' + u + ';\n  return vec3f(c0 + e, e, ' + w + ');\n}\n';
}

var IN_LIB = [
  'struct InState { u: f32, w: f32, E: f32, a: f32, b: f32, c: f32, n: f32, pad: f32, };',
  'fn inAcc(u: f32) -> f32 { return u * (1.5 * u - 1.0); }',
  'fn inFar(E: f32, d: f32) -> vec2f {',
  '  let x = d * d;',
  '  let c2 = 1.0 / 240.0;',
  '  let c3 = (1.0 / 216.0 - E / 16.0) / 28.0;',
  '  let c4 = c2 * c2 / 3.0;',
  '  let c5 = 3.0 * c2 * c3 / 11.0;',
  '  let p = 1.0 / x + x * (c2 + x * (c3 + x * (c4 + x * c5)));',
  '  let q = -2.0 / (x * d) + d * (2.0 * c2 + x * (4.0 * c3 + x * (6.0 * c4 + x * 8.0 * c5)));',
  '  return vec2f(4.0 * p + 1.0 / 3.0, 4.0 * q);',
  '}',
  'fn inPull(u: f32, A: f32, E: f32) -> f32 {',
  '  let k = 1.0 / (1.0 - A * u);',
  '  return 2.0 * A * (u * (3.0 * u - 2.0) + A * (2.0 * E - u * u * u)) * k * k;',
  '}',
  ''
].join('\n') + inTaylorText(6) + inTaylorText(8);

var IN_GPU = {
  none: { init: '', step: '(*s).u = -1.0;' },
  verlet: {
    init: '(*s).a = inAcc((*s).u);',
    step: '(*s).w += 0.5 * d * (*s).a; (*s).u += d * (*s).w; (*s).a = inAcc((*s).u); (*s).w += 0.5 * d * (*s).a;'
  },
  rk4: {
    init: '',
    step: 'let x = (*s).u; let w1 = (*s).w; let a1 = inAcc(x);\n' +
      'let w2 = w1 + 0.5 * d * a1; let a2 = inAcc(x + 0.5 * d * w1);\n' +
      'let w3 = w1 + 0.5 * d * a2; let a3 = inAcc(x + 0.5 * d * w2);\n' +
      'let w4 = w1 + d * a3; let a4 = inAcc(x + d * w3);\n' +
      '(*s).u = x + (d / 6.0) * (w1 + 2.0 * w2 + 2.0 * w3 + w4);\n' +
      '(*s).w = w1 + (d / 6.0) * (a1 + 2.0 * a2 + 2.0 * a3 + a4);'
  },
  rkn4: {
    init: '',
    step: 'let x = (*s).u; let w = (*s).w; let a1 = inAcc(x);\n' +
      'let a2 = inAcc(x + d * (0.5 * w + 0.125 * d * a1)); let a3 = inAcc(x + d * (w + 0.5 * d * a2));\n' +
      '(*s).u = x + d * (w + (d / 6.0) * (a1 + 2.0 * a2)); (*s).w = w + (d / 6.0) * (a1 + 4.0 * a2 + a3);'
  },
  yoshida: {
    init: '(*s).a = inAcc((*s).u);',
    step: 'for (var i = 0; i < 3; i++) {\n' +
      'let h = d * select(1.3512072, -1.7024144, i == 1);\n' +
      '(*s).w += 0.5 * h * (*s).a; (*s).u += h * (*s).w; (*s).a = inAcc((*s).u); (*s).w += 0.5 * h * (*s).a; }'
  },
  chin: {
    init: '(*s).a = inAcc((*s).u);',
    step: '(*s).w += (d / 6.0) * (*s).a; (*s).u += 0.5 * d * (*s).w; let f = inAcc((*s).u);\n' +
      '(*s).w += (2.0 / 3.0) * d * f * (1.0 + (d * d / 24.0) * (3.0 * (*s).u - 1.0));\n' +
      '(*s).u += 0.5 * d * (*s).w; (*s).a = inAcc((*s).u); (*s).w += (d / 6.0) * (*s).a;'
  },
  numerov: {
    init: 'let x = (*s).u; (*s).a = inAcc(x); let t = inTaylor6(x, (*s).w, d);\n' +
      '(*s).b = t.y; (*s).u = t.x; (*s).c = inAcc(t.x); (*s).n = 1.0;',
    step: 'let q = d * d / 12.0; let x = (*s).u; let R = (*s).b + q * (11.0 * (*s).c + (*s).a);\n' +
      'let B = 1.0 + q - 3.0 * q * x; let e = 2.0 * R / (B + sqrt(max(B * B - 6.0 * q * R, 0.0)));\n' +
      '(*s).b = e; (*s).a = (*s).c; (*s).u = x + e; (*s).c = inAcc(x + e);'
  },
  dp5: { init: '(*s).a = inAcc((*s).u);', step: '' },
  taylor8: { init: '', step: 'let t = inTaylor8((*s).u, (*s).w, d); (*s).u = t.x; (*s).w = t.z;' },
  exact: {
    init: 'let far = inFar((*s).E, d); let A = 1.0 / far.x; let m = far.y * A; let k = (*s).E * A * A;\n' +
      'let x = (*s).u; let w = (*s).w; let v = 1.0 / (far.x - x); let q = (m * x - w) * v;\n' +
      'let e = 2.0 * v * (x * (x - 1.0 + k) - m * w) + q * q + k;\n' +
      '(*s).a = A; (*s).b = e; (*s).u = x + e; (*s).n = 1.0;',
    step: '(*s).b += inPull((*s).u, (*s).a, (*s).E); (*s).u += (*s).b;'
  }
};
IN_GPU.dp5.step = inDpText();

// fn inRay_NAME(u0, w0, d) -> (angle to infinity or -1, number of steps)
function inRayText(id) {
  var m = IN_GPU[id];
  return 'fn inInit_' + id + '(s: ptr<function, InState>, d: f32) {\n' + m.init + '\n}\n' +
    'fn inStep_' + id + '(s: ptr<function, InState>, d: f32) {\n' + m.step + '\n}\n' +
    'fn inRay_' + id + '(u0: f32, w0: f32, d: f32) -> vec2f {\n' +
    '  var s: InState;\n' +
    '  s.u = u0; s.w = w0; s.E = w0 * w0 + u0 * u0 * (1.0 - u0); s.n = 0.0;\n' +
    '  inInit_' + id + '(&s, d);\n' +
    '  var k = 0u;\n' +
    '  loop {\n' +
    '    if (s.u < 0.0 || s.u > 1.0 || k >= 4000u) { break; }\n' +
    '    inStep_' + id + '(&s, d);\n' +
    '    k++;\n' +
    '  }\n' +
    '  let steps = s.n + f32(k);\n' +
    '  if (s.u > 0.0) { return vec2f(-1.0, steps); }\n' +
    // the ray crossed u = 0 inside the last step: go back to that place with the series around u = 0
    '  let v = sqrt(s.E);\n' +
    '  var t = s.u / v;\n' +
    '  for (var i = 0; i < 3; i++) {\n' +
    '    let q = t * t;\n' +
    '    let f = v * t * (1.0 + q * (-1.0 / 6.0 + t * (v / 8.0) + q * (1.0 / 120.0 - t * v / 48.0))) - s.u;\n' +
    '    t -= f / (v * (1.0 + q * (-0.5 + t * 0.5 * v + q / 24.0)));\n' +
    '  }\n' +
    '  return vec2f(steps * d + t, steps);\n' +
    '}\n';
}

// ------------------------------------------------------------------ the race on the graphics card (lesson A37)

var IN_RACE = { W: 1920, H: 1080, r0: 11, busy: false, gpu: null };

function inRaceShader(id) {
  return 'struct G { d: f32, u0: f32, W: u32, H: u32, };\n' +
    '@group(0) @binding(0) var<uniform> g: G;\n' +
    '@group(0) @binding(1) var<storage, read> rays: array<f32>;\n' +
    '@group(0) @binding(2) var<storage, read_write> res: array<vec2f>;\n' + IN_LIB + inRayText(id) +
    '@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {\n' +
    '  if (id.x >= g.W || id.y >= g.H) { return; }\n' +
    '  let i = id.y * g.W + id.x;\n' +
    '  res[i] = inRay_' + id + '(g.u0, rays[i], g.d);\n' +
    '}\n';
}

// u' at the camera for every pixel, for a camera at r0 that looks at the center, field of view 60 degrees.
function inRaceRays() {
  var W = IN_RACE.W;
  var H = IN_RACE.H;
  var rays = new Float32Array(W * H);
  var z = Math.tan(Math.PI / 6);
  var x;
  var y;
  for (y = 0; y < H; y++) {
    for (x = 0; x < W; x++) {
      var sx = ((x + 0.5) / W * 2 - 1) * z * W / H;
      var sy = (1 - (y + 0.5) / H * 2) * z;
      rays[y * W + x] = 1 / (IN_RACE.r0 * Math.hypot(sx, sy));
    }
  }
  return rays;
}

async function inRaceSetup() {
  if (IN_RACE.gpu) {
    return IN_RACE.gpu;
  }
  if (!navigator.gpu) {
    return null;
  }
  var adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) {
    return null;
  }
  var stamps = adapter.features.has('timestamp-query');
  var device = await adapter.requestDevice({ requiredFeatures: stamps ? ['timestamp-query'] : [] });
  var use = GPUBufferUsage;
  var rays = inRaceRays();
  var g = { device: device, stamps: stamps, rays: rays, pipes: {}, sample: [] };
  g.uni = device.createBuffer({ size: 16, usage: use.UNIFORM | use.COPY_DST });
  g.rayBuf = device.createBuffer({ size: rays.byteLength, usage: use.STORAGE | use.COPY_DST });
  device.queue.writeBuffer(g.rayBuf, 0, rays);
  g.res = device.createBuffer({ size: rays.byteLength * 2, usage: use.STORAGE | use.COPY_SRC });
  g.back = device.createBuffer({ size: rays.byteLength * 2, usage: use.COPY_DST | use.MAP_READ });
  if (stamps) {
    g.set = device.createQuerySet({ type: 'timestamp', count: 2 });
    g.times = device.createBuffer({ size: 16, usage: use.QUERY_RESOLVE | use.COPY_SRC });
    g.timesBack = device.createBuffer({ size: 16, usage: use.COPY_DST | use.MAP_READ });
  }
  // the true end of 3000 pixels, spread over the picture
  var seed = 1;
  var i;
  for (i = 0; i < 3000; i++) {
    seed = seed * 16807 % 2147483647;
    var k = seed % rays.length;
    g.sample.push({ k: k, end: inEnd(Math.fround(1 / IN_RACE.r0), rays[k]) });
  }
  IN_RACE.gpu = g;
  return g;
}

async function inRacePipe(g, id) {
  if (!g.pipes[id]) {
    var mod = g.device.createShaderModule({ code: inRaceShader(id) });
    var pipe = await g.device.createComputePipelineAsync({ layout: 'auto', compute: { module: mod, entryPoint: 'main' } });
    var bind = g.device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: g.uni } }, { binding: 1, resource: { buffer: g.rayBuf } },
        { binding: 2, resource: { buffer: g.res } }
      ]
    });
    g.pipes[id] = { pipe: pipe, bind: bind };
  }
  return g.pipes[id];
}

// Milliseconds for one picture, from reps pictures in a row.
async function inRaceOnce(g, p, reps) {
  var enc = g.device.createCommandEncoder();
  var pass = enc.beginComputePass(g.stamps ? { timestampWrites: { querySet: g.set, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } } : {});
  var i;
  pass.setPipeline(p.pipe);
  pass.setBindGroup(0, p.bind);
  for (i = 0; i < reps; i++) {
    pass.dispatchWorkgroups(IN_RACE.W / 8, IN_RACE.H / 8);
  }
  pass.end();
  if (g.stamps) {
    enc.resolveQuerySet(g.set, 0, 2, g.times, 0);
    enc.copyBufferToBuffer(g.times, 0, g.timesBack, 0, 16);
  }
  var t0 = performance.now();
  g.device.queue.submit([enc.finish()]);
  if (g.stamps) {
    await g.timesBack.mapAsync(GPUMapMode.READ);
    var t = new BigInt64Array(g.timesBack.getMappedRange().slice(0));
    g.timesBack.unmap();
    return Number(t[1] - t[0]) / 1e6 / reps;
  }
  await g.device.queue.onSubmittedWorkDone();
  return (performance.now() - t0) / reps;
}

function inUp(a, b) {
  return a - b;
}

// One method with one step: { id, d, ms, steps, mid, worst, wrong }. Errors in pixels: the middle one, and the one that
// 99 of 100 rays stay below. wrong: rays of the sample that fell in and should not, or the other way around.
async function inRaceMeasure(g, id, d) {
  var p = await inRacePipe(g, id);
  var uni = new ArrayBuffer(16);
  new Float32Array(uni, 0, 2).set([d, 1 / IN_RACE.r0]);
  new Uint32Array(uni, 8, 2).set([IN_RACE.W, IN_RACE.H]);
  g.device.queue.writeBuffer(g.uni, 0, uni);
  await inRaceOnce(g, p, 2);
  var guess = await inRaceOnce(g, p, 2);
  var reps = Math.max(1, Math.min(60, Math.ceil(8 / Math.max(guess, 0.05))));
  var list = [];
  var i;
  for (i = 0; i < 5; i++) {
    list.push(await inRaceOnce(g, p, reps));
  }
  list.sort(inUp);
  var enc = g.device.createCommandEncoder();
  enc.copyBufferToBuffer(g.res, 0, g.back, 0, g.rays.byteLength * 2);
  g.device.queue.submit([enc.finish()]);
  await g.back.mapAsync(GPUMapMode.READ);
  var out = new Float32Array(g.back.getMappedRange().slice(0));
  g.back.unmap();
  var pixel = 2 * Math.tan(Math.PI / 6) / IN_RACE.H;
  var errors = [];
  var wrong = 0;
  var steps = 0;
  for (i = 0; i < g.sample.length; i++) {
    var end = out[2 * g.sample[i].k];
    steps += out[2 * g.sample[i].k + 1];
    if ((end < 0) !== (g.sample[i].end < 0)) {
      wrong++;
    } else if (end >= 0) {
      errors.push(Math.abs(end - g.sample[i].end) / pixel);
    }
  }
  errors.sort(inUp);
  return {
    id: id, d: d, ms: list[2], steps: steps / g.sample.length, wrong: wrong,
    mid: errors[Math.floor(errors.length * 0.5)], worst: errors[Math.floor(errors.length * 0.99)]
  };
}

// names: keys of IN_GPU. steps: angles in radians. onRow(row) after each, onDone(true), or onDone(false) without WebGPU.
async function inRace(names, steps, onRow, onDone) {
  if (IN_RACE.busy) {
    return;
  }
  IN_RACE.busy = true;
  var ok = false;
  try {
    var g = await inRaceSetup();
    if (g) {
      var i;
      var k;
      for (i = 0; i < names.length; i++) {
        for (k = 0; k < steps.length; k++) {
          onRow(await inRaceMeasure(g, names[i], steps[k]));
        }
      }
      ok = true;
    }
  } catch (e) {
    console.error('integrators.js: ' + e.message);
  }
  IN_RACE.busy = false;
  onDone(ok);
}

// ------------------------------------------------------------------ graphs with logarithmic axes

// 0.001 -> 10⁻³
function inPow(v) {
  var e = String(Math.round(Math.log(v) / Math.LN10));
  var t = '10';
  var i;
  for (i = 0; i < e.length; i++) {
    t += FG_SUP[e.charAt(i)];
  }
  return t;
}

// o: { x0, x1, y0, y1, xTicks, yTicks, xFmt, yFmt, xLabel, yLabel }, all plain values. Returns the scales x(v) and y(v).
// Values outside of the range end up on the edge of the box.
function inLogGraph(svg, box, o) {
  function sx(v) {
    return box.x + box.w * fgClamp(Math.log(v / o.x0) / Math.log(o.x1 / o.x0), 0, 1);
  }
  function sy(v) {
    return box.y + box.h * (1 - fgClamp(Math.log(Math.max(v, 1e-300) / o.y0) / Math.log(o.y1 / o.y0), 0, 1));
  }
  fgAxes(svg, box, sx, sy, { xTicks: o.xTicks, yTicks: o.yTicks, xFmt: o.xFmt, yFmt: o.yFmt || inPow, xLabel: o.xLabel, yLabel: o.yLabel });
  return { x: sx, y: sy };
}

// A line with dots through [x, y] values, and a label at one of them: note = { text, at, dx, dy, anchor }.
function inLogLine(svg, g, list, color, note, dash) {
  var pts = [];
  var i;
  for (i = 0; i < list.length; i++) {
    pts.push([g.x(list[i][0]), g.y(list[i][1])]);
  }
  fgPath(svg, pts, { stroke: color, width: 2.2, dash: dash });
  for (i = 0; i < pts.length; i++) {
    fgCircle(svg, pts[i][0], pts[i][1], 3.2, { fill: color });
  }
  if (note) {
    pnSay(svg, pts[note.at][0] + note.dx, pts[note.at][1] + note.dy, note.text, color, note.anchor || 'start', 13);
  }
}

// ------------------------------------------------------------------ a ray in its plane, for drawings with panels.js

// Pixel points of a path { phi, u } in the panel v, the camera on the right. Stops where the ray is farther away than far.
function inPixels(v, path, far) {
  var out = [];
  var i;
  for (i = 0; i < path.length; i++) {
    var u = path[i].u;
    if (!(u > 1 / far) || u > 1.2) {
      if (i > 0) {
        break;
      }
    }
    out.push([pnX(v, Math.cos(path[i].phi) / u), pnY(v, Math.sin(path[i].phi) / u)]);
  }
  return out;
}

// The true path from s up to the angle total, as a fine line for inPixels.
function inFine(s, total) {
  var n = Math.max(20, Math.ceil(total / 0.02));
  return inPath('taylor8', s, total / n, n);
}

function inDots(svg, pts, color, radius) {
  var i;
  for (i = 0; i < pts.length; i++) {
    fgCircle(svg, pts[i][0], pts[i][1], radius || 3.2, { fill: color });
  }
}

// ------------------------------------------------------------------ one ray, several methods, the same number of looks
//
// Expects <svg id="{p}Fig">, sliders {p}B (impact parameter) and {p}N (times 12 looks) and a panel {p}Read.
// methods: [key of IN, color, steps for every 12 looks].

function inDuelRow(label, value) {
  return '<div class="row"><span>' + label + '</span><b>' + value + '</b></div>';
}

function inDuel(p, methods) {
  var svg = document.getElementById(p + 'Fig');
  var W = pnFree(svg, 380);
  var b = fgValue(p + 'B');
  var k = fgValue(p + 'N');
  var start = inStart(11, b);
  var total = inEnd(start.u, start.w);
  var side = W * 0.5;
  var v = pnOwn(side * 0.42, 190, side / 21);
  var g = pnClip(svg, p + 'Clip', 0, 26, side, 350);
  var i;
  var j;
  pnSay(svg, 0, 17, 'The paths', 'var(--ink)', 'start', 14.5);
  pnHole(g, v);
  fgPath(g, inPixels(v, inFine(start, total), 60), { stroke: 'var(--ink)', width: 1.8, dash: '6 5' });
  for (i = 0; i < methods.length; i++) {
    var n = methods[i][2] * k;
    var pts = inPixels(v, inPath(methods[i][0], start, total / n, n), 60);
    fgPath(g, pts, { stroke: methods[i][1], width: 1.4, opacity: 0.7 });
    inDots(g, pts, methods[i][1], methods[i][2] === 12 ? 2.6 : 4);
  }
  fgCircle(g, pnX(v, 11), pnY(v, 0), 5, { fill: 'var(--ink)' });
  pnSay(svg, side - 4, 214, 'camera', 'var(--ink)', 'end', 13);
  pnFrame(svg, 0.7, 26, side - 1.4, 350, 'var(--line)');
  var box = { x: side + 62, y: 40, w: W - side - 74, h: 288 };
  var s = inLogGraph(svg, box, {
    x0: 12, x1: 192, y0: 1e-9, y1: 1, xTicks: [12, 24, 48, 96, 192], yTicks: [1e-9, 1e-7, 1e-5, 1e-3, 0.1], xLabel: 'looks per ray', yLabel: 'error (radians)'
  });
  fgLine(svg, box.x, s.y(1.07e-5), box.x + box.w, s.y(1.07e-5), 'var(--muted)', 1.4, { dash: '3 4' });
  fgLine(svg, s.x(12 * k), box.y, s.x(12 * k), box.y + box.h, 'var(--faint)', 1.6);
  var lines = pnClip(svg, p + 'Graph', box.x - 6, box.y - 6, box.w + 12, box.h + 12);
  var read = '';
  for (i = 0; i < methods.length; i++) {
    var list = [];
    for (j = 1; j <= 16; j++) {
      list.push([12 * j, Math.max(1e-12, inError(methods[i][0], start, total, methods[i][2] * j))]);
    }
    inLogLine(lines, s, list, methods[i][1]);
    var e = list[k - 1][1];
    fgCircle(lines, s.x(12 * k), s.y(e), 6, { fill: 'none', stroke: methods[i][1], width: 2.4 });
    read += inDuelRow(IN[methods[i][0]].name + ', ' + methods[i][2] * k + ' steps of ' + fgFmt(total / (methods[i][2] * k) * 180 / Math.PI, 1) + '°',
      e >= 1 ? 'wrong direction' : fgSci(e / 0.00107, 1) + ' pixels off');
  }
  document.getElementById(p + 'Read').innerHTML = read;
}

// ------------------------------------------------------------------ a picture with a thin disk and any of the methods
//
// WGSL for a FragView (needs FV_LIB and IN_LIB): inPicture(ndc, how, longest) -> light.
// how: 0 Verlet, 1 RK4, 2 the exact step, 3 Chin. longest: the longest step in radians.

var IN_PICTURE = [
  '// The exact step for any angle d (lesson A35). E = 1 / b^2, far: the pin.',
  'fn inExact(q: vec2f, E: f32, far: vec2f) -> vec2f {',
  '  let a = 1.0 / far.x;',
  '  let m0 = far.y * a;',
  '  let k = E * a * a;',
  '  let v = 1.0 / (far.x - q.x);',
  '  let m1 = (m0 * q.x - q.y) * v;',
  '  let e = 2.0 * v * (q.x * (q.x - 1.0 + k) - m0 * q.y) + m1 * m1 + k;',
  '  return vec2f(q.x + e, -(q.y + (m0 + m1) * e));',
  '}',
  'fn inOneStep(q: vec2f, E: f32, far: vec2f, d: f32, how: i32) -> vec2f {',
  '  var u = q.x;',
  '  var w = q.y;',
  '  if (how == 0) {',
  '    w += 0.5 * d * inAcc(u);',
  '    u += d * w;',
  '    w += 0.5 * d * inAcc(u);',
  '  } else if (how == 1) {',
  '    return binetStep(q, d);',
  '  } else if (how == 2) {',
  '    return inExact(q, E, far);',
  '  } else {',
  '    w += d / 6.0 * inAcc(u);',
  '    u += 0.5 * d * w;',
  '    w += d * 0.6666667 * inAcc(u) * (1.0 + d * d / 24.0 * (3.0 * u - 1.0));',
  '    u += 0.5 * d * w;',
  '    w += d / 6.0 * inAcc(u);',
  '  }',
  '  return vec2f(u, w);',
  '}',
  '// The next place on the disk plane: (r, azimuth, phi, 1), or (direction, 2) when the ray leaves, or w = 0 when it falls in.',
  'fn inNextCross(o: ptr<function, Orbit>, how: i32, longest: f32) -> vec4f {',
  '  let E = 1.0 / ((*o).b * (*o).b);',
  '  let falls = E > 4.0 / 27.0 && (*o).q.y > 0.0;',
  '  let gap = (*o).next - (*o).phi;',
  '  let n = max(1.0, ceil(gap / longest - 1e-4));',
  '  let d = gap / n;',
  '  let far = inFar(E, d);',
  '  for (var i = 0; i < 400; i++) {',
  '    if (f32(i) >= n) { break; }',
  '    let q = (*o).q;',
  '    let p = inOneStep(q, E, far, d, how);',
  '    if (p.x > 1.0 || (falls && (p.y < 0.0 || p.x < q.x))) { return vec4f(0.0); }',
  '    if (p.x <= 0.0) {',
  '      // where it is infinitely far away: exact steps from the last place, so that only the way up to here counts',
  '      let Eq = q.y * q.y + q.x * q.x * (1.0 - q.x);',
  '      var s = atan2(q.x, -q.y);',
  '      for (var k = 0; k < 4; k++) {',
  '        let e = inExact(q, Eq, inFar(Eq, s));',
  '        s = clamp(s - e.x / e.y, 1e-3, 2.4);',
  '      }',
  '      let a = (*o).phi + s;',
  '      return vec4f(cos(a) * (*o).X + sin(a) * (*o).Y, 2.0);',
  '    }',
  '    (*o).q = p;',
  '    (*o).phi += d;',
  '  }',
  '  (*o).phi = (*o).next;',
  '  (*o).next += PI;',
  '  let c = cos((*o).phi) * (*o).X + sin((*o).phi) * (*o).Y;',
  '  return vec4f(1.0 / (*o).q.x, atan2(c.z, c.x), (*o).phi, 1.0);',
  '}',
  'fn inPicture(ndc: vec2f, how: i32, longest: f32) -> vec3f {',
  '  let n = normalize(u.camFwd + ndc.x * u.aspect * u.tanHalf * u.camRight + ndc.y * u.tanHalf * u.camUp);',
  '  var o = orbitBegin(u.camPos, n, 0.0);',
  '  var c = vec3f(0.0);',
  '  var t = 1.0;',
  '  for (var k = 0; k < 8; k++) {',
  '    let hit = inNextCross(&o, how, longest);',
  '    if (hit.w > 1.5) {',
  '      c += t * skyDefault(hit.xyz, 1.0);',
  '      break;',
  '    }',
  '    if (hit.w < 0.5) { break; }',
  '    let a = diskAlpha(hit.x, 2.0, 9.0);',
  '    c += t * a * 1.6 * diskLight(hit.x, hit.y, 2.0, 9.0, 1.2);',
  '    t *= 1.0 - a;',
  '    if (t < 0.002) { break; }',
  '  }',
  '  return c;',
  '}'
].join('\n');
