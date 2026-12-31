/* river.js: light in any spacetime that can be described as a river (lessons G26, G28, G29).

   ds^2 = -A^2 dt^2 + m^2 |dx - V dt|^2. For the path of light, only two things matter: the river V (three numbers) and
   the speed w = A / m with which light swims through it. E = w |p| + V.p is the energy, and its slopes are the motion:
   dx/dt = w p / |p| + V,   dp/dt = -|p| grad w - (p.x grad Vx + p.y grad Vy + p.z grad Vz).

   A number that knows its slopes is a vec4f: xyz = the slopes in x, y and z, w = the value. So + and - work by themselves.

   RV_CODE needs a function that the page supplies (or that rvSpacetime builds from formulas):
     fn spacetime(X: vec4f, Y: vec4f, Z: vec4f) -> River
   The tracer follows light backward in time, from the eye to its source. For this it lets the river flow backward. */

var RV_CODE = [
  'struct River { w: vec4f, x: vec4f, y: vec4f, z: vec4f, };',
  '',
  'fn dnum(c: f32) -> vec4f { return vec4f(0.0, 0.0, 0.0, c); }',
  'fn dmul(a: vec4f, b: vec4f) -> vec4f { return vec4f(a.xyz * b.w + b.xyz * a.w, a.w * b.w); }',
  '// A function of a: its value f and its slope g at this place.',
  'fn dfun(a: vec4f, f: f32, g: f32) -> vec4f { return vec4f(a.xyz * g, f); }',
  'fn ddiv(a: vec4f, b: vec4f) -> vec4f { return dmul(a, dfun(b, 1.0 / b.w, -1.0 / (b.w * b.w))); }',
  'fn dsqrt(a: vec4f) -> vec4f { let s = sqrt(max(a.w, 1e-12)); return dfun(a, s, 0.5 / s); }',
  'fn dexp(a: vec4f) -> vec4f { let e = exp(a.w); return dfun(a, e, e); }',
  'fn dlog(a: vec4f) -> vec4f { let q = max(a.w, 1e-12); return dfun(a, log(q), 1.0 / q); }',
  'fn dsin(a: vec4f) -> vec4f { return dfun(a, sin(a.w), cos(a.w)); }',
  'fn dcos(a: vec4f) -> vec4f { return dfun(a, cos(a.w), -sin(a.w)); }',
  'fn dtanh(a: vec4f) -> vec4f { let t = tanh(clamp(a.w, -30.0, 30.0)); return dfun(a, t, 1.0 - t * t); }',
  'fn dabs(a: vec4f) -> vec4f { return a * select(1.0, -1.0, a.w < 0.0); }',
  'fn dpow(a: vec4f, n: f32) -> vec4f { let q = max(a.w, 1e-12); let f = pow(q, n); return dfun(a, f, n * f / q); }',
  '// For whole numbers n: a may be negative.',
  'fn dpown(a: vec4f, n: i32) -> vec4f {',
  '  var f = 1.0;',
  '  for (var i = 1; i < n; i++) {',
  '    f *= a.w;',
  '  }',
  '  return dfun(a, f * a.w, f32(n) * f);',
  '}',
  '',
  'fn riverAt(x: vec3f) -> River {',
  '  return spacetime(vec4f(1.0, 0.0, 0.0, x.x), vec4f(0.0, 1.0, 0.0, x.y), vec4f(0.0, 0.0, 1.0, x.z));',
  '}',
  '',
  'struct Rates { x: vec3f, p: vec3f, };',
  '',
  '// The two rules, with the river turned around.',
  'fn riverRates(x: vec3f, p: vec3f) -> Rates {',
  '  let r = riverAt(x);',
  '  let size = length(p);',
  '  var o: Rates;',
  '  o.x = r.w.w * p / size - vec3f(r.x.w, r.y.w, r.z.w);',
  '  o.p = p.x * r.x.xyz + p.y * r.y.xyz + p.z * r.z.xyz - size * r.w.xyz;',
  '  return o;',
  '}',
  '',
  'struct Ray { x: vec3f, dt: f32, p: vec3f, bend: f32, };',
  '',
  '// One RK4 step. It moves by at most the part "reach" of the distance "size", and turns by at most "turn".',
  'fn riverStep(ray: Ray, size: f32, reach: f32, turn: f32) -> Ray {',
  '  let a = riverRates(ray.x, ray.p);',
  '  let h = min(reach * size / max(length(a.x), 1e-6), turn * length(ray.p) / max(length(a.p), 1e-9));',
  '  let b = riverRates(ray.x + 0.5 * h * a.x, ray.p + 0.5 * h * a.p);',
  '  let c = riverRates(ray.x + 0.5 * h * b.x, ray.p + 0.5 * h * b.p);',
  '  let d = riverRates(ray.x + h * c.x, ray.p + h * c.p);',
  '  return Ray(ray.x + (h / 6.0) * (a.x + 2.0 * b.x + 2.0 * c.x + d.x), h, ray.p + (h / 6.0) * (a.p + 2.0 * b.p + 2.0 * c.p + d.p), ray.bend);',
  '}',
  '',
  '// The direction of a pixel for a camera that stands still on the map, seen by somebody who drifts with the river',
  '// (lesson G2). The camera swims against the river with the speed |V| / w.',
  'fn holdStill(n: vec3f, r: River) -> vec3f {',
  '  let b = -vec3f(r.x.w, r.y.w, r.z.w) / r.w.w;',
  '  let s = min(length(b), 0.999);',
  '  if (s < 1e-5) {',
  '    return n;',
  '  }',
  '  let e = normalize(b);',
  '  let c = dot(n, e);',
  '  return normalize((n - c * e) * sqrt(1.0 - s * s) + (c - s) * e);',
  '}',
  '',
  '// The way back: the direction for somebody who stands still.',
  'fn letDrift(n: vec3f, r: River) -> vec3f {',
  '  let b = vec3f(r.x.w, r.y.w, r.z.w);',
  '  return holdStill(n, River(r.w, vec4f(0.0, 0.0, 0.0, -b.x), vec4f(0.0, 0.0, 0.0, -b.y), vec4f(0.0, 0.0, 0.0, -b.z)));',
  '}'
].join('\n');

// ---------------------------------------------------------------- a small reader for formulas

var RV_VARS = { x: 'X', y: 'Y', z: 'Z', r: 'R', s: 'S' };
var RV_FUNCS = ['sqrt', 'exp', 'log', 'sin', 'cos', 'tanh', 'abs'];

function rvFail(message) {
  throw new Error(message);
}

// '1/(1 + 1/r^2)' -> ['1', '/', '(', ...]
function rvTokens(text) {
  var out = text.toLowerCase().replace(/−/g, '-').match(/\d+\.?\d*(e-?\d+)?|\.\d+|[a-z]+|[-+*/^()]|[^\s]/g) || [];
  if (out.length === 0) {
    rvFail('a formula is empty');
  }
  if (out.length > 200) {
    rvFail('this formula is too long');
  }
  return out;
}

// The grammar: sum = product (+|- product)*, product = sign (*|/ sign)*, sign = -sign | power, power = atom (^ sign)?
// Every function returns { code, num }: num is the value if the part is a plain number.
function rvSum(q) {
  var a = rvProduct(q);
  while (q.t[q.i] === '+' || q.t[q.i] === '-') {
    var op = q.t[q.i++];
    var b = rvProduct(q);
    a = { code: '(' + a.code + ' ' + op + ' ' + b.code + ')', num: rvBoth(a, b, op) };
  }
  return a;
}

function rvProduct(q) {
  var a = rvSign(q);
  while (q.t[q.i] === '*' || q.t[q.i] === '/') {
    var op = q.t[q.i++];
    var b = rvSign(q);
    a = { code: (op === '*' ? 'dmul(' : 'ddiv(') + a.code + ', ' + b.code + ')', num: rvBoth(a, b, op) };
  }
  return a;
}

function rvSign(q) {
  if (q.t[q.i] === '-') {
    q.i++;
    var a = rvSign(q);
    return { code: '(-' + a.code + ')', num: a.num === undefined ? undefined : -a.num };
  }
  if (q.t[q.i] === '+') {
    q.i++;
    return rvSign(q);
  }
  return rvPower(q);
}

function rvPower(q) {
  var a = rvAtom(q);
  if (q.t[q.i] !== '^') {
    return a;
  }
  q.i++;
  var n = rvSign(q).num;
  if (n === undefined) {
    rvFail('the exponent must be a number');
  }
  if (n === Math.round(n) && n >= 1 && n <= 12) {
    return { code: 'dpown(' + a.code + ', ' + n + ')', num: a.num === undefined ? undefined : Math.pow(a.num, n) };
  }
  return { code: 'dpow(' + a.code + ', ' + rvFloat(n) + ')', num: a.num === undefined ? undefined : Math.pow(a.num, n) };
}

function rvAtom(q) {
  var t = q.t[q.i++];
  var a;
  if (t === undefined) {
    rvFail('the formula ends too early');
  }
  if (t === '(') {
    a = rvSum(q);
    if (q.t[q.i++] !== ')') {
      rvFail('a bracket is not closed');
    }
    return a;
  }
  if (/^[\d.]/.test(t)) {
    var v = parseFloat(t);
    return { code: 'dnum(' + rvFloat(v) + ')', num: v };
  }
  if (t === 'pi') {
    return { code: 'dnum(3.14159265)', num: Math.PI };
  }
  if (RV_VARS[t]) {
    return { code: RV_VARS[t] };
  }
  if (RV_FUNCS.indexOf(t) >= 0) {
    if (q.t[q.i] !== '(') {
      rvFail('after ' + t + ' comes a bracket');
    }
    q.i++;
    a = rvSum(q);
    if (q.t[q.i++] !== ')') {
      rvFail('a bracket is not closed');
    }
    return { code: 'd' + t + '(' + a.code + ')' };
  }
  rvFail('I do not know "' + t + '"');
  return a;
}

function rvBoth(a, b, op) {
  if (a.num === undefined || b.num === undefined) {
    return undefined;
  }
  switch (op) {
    case '+': {
      return a.num + b.num;
    }
    case '-': {
      return a.num - b.num;
    }
    case '*': {
      return a.num * b.num;
    }
    default: {
      return a.num / b.num;
    }
  }
}

function rvFloat(v) {
  var s = String(v);
  return /[.e]/.test(s) ? s : s + '.0';
}

function rvFormula(text) {
  var q = { t: rvTokens(text), i: 0 };
  var a = rvSum(q);
  if (q.i < q.t.length) {
    rvFail('I do not understand "' + q.t[q.i] + '"');
  }
  return a.code;
}

// The function "spacetime" from three formulas: the swimming speed, the river outward and the river around the y axis.
function rvSpacetime(speed, outward, around) {
  return [
    'fn spacetime(X: vec4f, Y: vec4f, Z: vec4f) -> River {',
    '  let S2 = dmul(X, X) + dmul(Z, Z);',
    '  let S = dsqrt(S2 + dnum(1e-8));',
    '  let R = dsqrt(S2 + dmul(Y, Y) + dnum(1e-8));',
    '  let radial = ddiv(' + rvFormula(outward) + ', R);',
    '  let turning = ddiv(' + rvFormula(around) + ', S);',
    '  return River(' + rvFormula(speed) + ', dmul(radial, X) + dmul(turning, Z), dmul(radial, Y), dmul(radial, Z) - dmul(turning, X));',
    '}'
  ].join('\n');
}

// Gives a live figure a new shader.
function rvRebuild(view, code) {
  view.opts.code = code;
  if (view.gpu) {
    view.gpu.tex.destroy();
    view.gpu.ubuf.destroy();
    view.gpu.sbuf.destroy();
    view.gpu = null;
    view.initGpu();
  }
}
