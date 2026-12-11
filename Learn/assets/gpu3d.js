/* gpu3d.js: a small 3D scene for the figures, drawn with WebGPU (4x MSAA, screen-space thick lines,
   lit meshes, HTML labels). Without WebGPU the same scene is drawn with Canvas 2D (painter's algorithm).

   var s = new Scene3D(hostDiv, { aspect: 1.6, up: 'z', dist: 4, yaw: 0.6, pitch: 0.35 });
   var c = s.lines([[0,0,0],[1,0,0]], { color: 'blue', width: 2.5 });   // polyline
   var m = s.mesh(g3Sphere([0,0,0], 1, 24, 48), { color: 'faint', alpha: 0.5 });
   s.label([1,0,0], 'x', { color: 'blue' });
   c.set(newPoints); s.requestDraw();

   Colors are CSS variable names ('blue', 'muted', ...) or hex strings, resolved at draw time so the theme switch works. */

// ------------------------------------------------------------------ vector helpers

function v3add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function v3sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function v3scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function v3dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function v3cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function v3len(a) { return Math.sqrt(v3dot(a, a)); }
function v3norm(a) { var l = v3len(a); return l > 0 ? v3scale(a, 1 / l) : [0, 0, 0]; }
function v3lerp(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

// Any unit vector perpendicular to n.
function v3perp(n) {
  var a = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return v3norm(v3cross(n, a));
}

// Rotates v around the unit axis k by angle t (Rodrigues).
function v3rotate(v, k, t) {
  var c = Math.cos(t);
  var s = Math.sin(t);
  return v3add(v3add(v3scale(v, c), v3scale(v3cross(k, v), s)), v3scale(k, v3dot(k, v) * (1 - c)));
}

// ------------------------------------------------------------------ 4x4 matrices (column-major, as WGSL expects)

function m4mul(a, b) {
  var o = new Float32Array(16);
  var c;
  var r;
  for (c = 0; c < 4; c++) {
    for (r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return o;
}

function m4perspective(fovY, aspect, near, far) {
  var f = 1 / Math.tan(fovY / 2);
  var o = new Float32Array(16);
  o[0] = f / aspect;
  o[5] = f;
  o[10] = far / (near - far);
  o[11] = -1;
  o[14] = near * far / (near - far);
  return o;
}

function m4lookAt(eye, target, up) {
  var z = v3norm(v3sub(eye, target));
  var x = v3norm(v3cross(up, z));
  var y = v3cross(z, x);
  var o = new Float32Array(16);
  o[0] = x[0]; o[4] = x[1]; o[8] = x[2];
  o[1] = y[0]; o[5] = y[1]; o[9] = y[2];
  o[2] = z[0]; o[6] = z[1]; o[10] = z[2];
  o[12] = -v3dot(x, eye);
  o[13] = -v3dot(y, eye);
  o[14] = -v3dot(z, eye);
  o[15] = 1;
  return o;
}

function m4apply(m, p) {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
    m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]
  ];
}

// ------------------------------------------------------------------ geometry builders

// A mesh is { pos: Float32Array (xyz), nrm: Float32Array (xyz), idx: Uint32Array }.

// Parametric surface f(u, v) -> [x, y, z] on a nu x nv grid; normals from finite differences.
function g3Parametric(f, u0, u1, nu, v0, v1, nv) {
  var pos = new Float32Array((nu + 1) * (nv + 1) * 3);
  var nrm = new Float32Array((nu + 1) * (nv + 1) * 3);
  var idx = new Uint32Array(nu * nv * 6);
  var du = (u1 - u0) / nu;
  var dv = (v1 - v0) / nv;
  var eu = du * 0.01;
  var ev = dv * 0.01;
  var i;
  var j;
  var k = 0;
  for (i = 0; i <= nu; i++) {
    for (j = 0; j <= nv; j++) {
      var u = u0 + du * i;
      var v = v0 + dv * j;
      var p = f(u, v);
      var pu = v3sub(f(u + eu, v), f(u - eu, v));
      var pv = v3sub(f(u, v + ev), f(u, v - ev));
      var n = v3norm(v3cross(pu, pv));
      if (v3len(n) === 0) {
        n = v3norm(p);
      }
      pos[k] = p[0]; pos[k + 1] = p[1]; pos[k + 2] = p[2];
      nrm[k] = n[0]; nrm[k + 1] = n[1]; nrm[k + 2] = n[2];
      k += 3;
    }
  }
  k = 0;
  for (i = 0; i < nu; i++) {
    for (j = 0; j < nv; j++) {
      var a = i * (nv + 1) + j;
      var b = a + nv + 1;
      idx[k++] = a; idx[k++] = b; idx[k++] = a + 1;
      idx[k++] = a + 1; idx[k++] = b; idx[k++] = b + 1;
    }
  }
  return { pos: pos, nrm: nrm, idx: idx };
}

var g3SphereCenter = null;
var g3SphereRadius = 1;

function g3SpherePoint(th, ph) {
  var s = Math.sin(th);
  return [g3SphereCenter[0] + g3SphereRadius * s * Math.cos(ph),
          g3SphereCenter[1] + g3SphereRadius * s * Math.sin(ph),
          g3SphereCenter[2] + g3SphereRadius * Math.cos(th)];
}

// Sphere around c (poles on the z axis).
function g3Sphere(c, r, nLat, nLon) {
  g3SphereCenter = c;
  g3SphereRadius = r;
  var m = g3Parametric(g3SpherePoint, 0, Math.PI, nLat || 24, 0, 2 * Math.PI, nLon || 48);
  // exact outward normals
  var i;
  for (i = 0; i < m.pos.length; i += 3) {
    var n = v3norm([m.pos[i] - c[0], m.pos[i + 1] - c[1], m.pos[i + 2] - c[2]]);
    m.nrm[i] = n[0]; m.nrm[i + 1] = n[1]; m.nrm[i + 2] = n[2];
  }
  return m;
}

// Cone with its base centered at 'base', pointing along unit 'dir'.
function g3Cone(base, dir, len, radius, n) {
  n = n || 18;
  var a = v3perp(dir);
  var b = v3cross(dir, a);
  var tip = v3add(base, v3scale(dir, len));
  var pos = [];
  var nrm = [];
  var idx = [];
  var i;
  var slope = radius / len;
  for (i = 0; i < n; i++) {
    var t0 = 2 * Math.PI * i / n;
    var t1 = 2 * Math.PI * (i + 1) / n;
    var r0 = v3add(v3scale(a, Math.cos(t0)), v3scale(b, Math.sin(t0)));
    var r1 = v3add(v3scale(a, Math.cos(t1)), v3scale(b, Math.sin(t1)));
    var n0 = v3norm(v3add(r0, v3scale(dir, slope)));
    var n1 = v3norm(v3add(r1, v3scale(dir, slope)));
    var nt = v3norm(v3add(n0, n1));
    var base0 = v3add(base, v3scale(r0, radius));
    var base1 = v3add(base, v3scale(r1, radius));
    var k = pos.length / 3;
    pos.push(base0[0], base0[1], base0[2], base1[0], base1[1], base1[2], tip[0], tip[1], tip[2]);
    nrm.push(n0[0], n0[1], n0[2], n1[0], n1[1], n1[2], nt[0], nt[1], nt[2]);
    idx.push(k, k + 1, k + 2);
    k = pos.length / 3;
    pos.push(base0[0], base0[1], base0[2], base[0], base[1], base[2], base1[0], base1[1], base1[2]);
    nrm.push(-dir[0], -dir[1], -dir[2], -dir[0], -dir[1], -dir[2], -dir[0], -dir[1], -dir[2]);
    idx.push(k, k + 1, k + 2);
  }
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), idx: new Uint32Array(idx) };
}

// Joins several meshes into one.
function g3Merge(list) {
  var np = 0;
  var ni = 0;
  var i;
  for (i = 0; i < list.length; i++) {
    np += list[i].pos.length;
    ni += list[i].idx.length;
  }
  var pos = new Float32Array(np);
  var nrm = new Float32Array(np);
  var idx = new Uint32Array(ni);
  var op = 0;
  var oi = 0;
  for (i = 0; i < list.length; i++) {
    var m = list[i];
    pos.set(m.pos, op);
    nrm.set(m.nrm, op);
    var base = op / 3;
    var j;
    for (j = 0; j < m.idx.length; j++) {
      idx[oi + j] = m.idx[j] + base;
    }
    op += m.pos.length;
    oi += m.idx.length;
  }
  return { pos: pos, nrm: nrm, idx: idx };
}

// Points of a circle around c in the plane with unit normal n.
function g3Circle(c, n, r, count) {
  var a = v3perp(n);
  var b = v3cross(n, a);
  var pts = [];
  var i;
  count = count || 96;
  for (i = 0; i <= count; i++) {
    var t = 2 * Math.PI * i / count;
    pts.push(v3add(c, v3add(v3scale(a, r * Math.cos(t)), v3scale(b, r * Math.sin(t)))));
  }
  return pts;
}

// ------------------------------------------------------------------ colors from CSS variables

var g3ColorCache = {};

function g3ParseColor(str) {
  str = str.trim();
  if (str.charAt(0) === '#') {
    var h = str.slice(1);
    if (h.length === 3) {
      h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
    }
    return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
  }
  var m = str.match(/rgba?\(([^)]+)\)/);
  if (m) {
    var parts = m[1].split(',');
    return [parseFloat(parts[0]) / 255, parseFloat(parts[1]) / 255, parseFloat(parts[2]) / 255];
  }
  return [0.5, 0.5, 0.5];
}

// 'blue' -> value of --blue; '#rrggbb' as is. Linear-ish sRGB floats (the canvas is sRGB, no conversion).
function g3Color(spec) {
  if (Array.isArray(spec)) {
    return spec;
  }
  if (g3ColorCache[spec]) {
    return g3ColorCache[spec];
  }
  var v = spec;
  if (spec.charAt(0) !== '#') {
    v = getComputedStyle(document.documentElement).getPropertyValue('--' + spec);
  }
  var c = g3ParseColor(v || '#888888');
  g3ColorCache[spec] = c;
  return c;
}

function g3ClearColorCache() {
  g3ColorCache = {};
}

// ------------------------------------------------------------------ WebGPU device and pipelines (shared)

var G3 = {
  state: 'init',      // 'init' | 'pending' | 'gpu' | 'none'
  device: null,
  format: null,
  meshLayout: null,
  lineLayout: null,
  pipes: null,
  scenes: [],
  waiting: []
};

var G3_MESH_WGSL = [
  'struct MeshU { vp: mat4x4f, color: vec4f, light: vec4f, opts: vec4f, eye: vec4f };',
  '@group(0) @binding(0) var<uniform> u: MeshU;',
  'struct VO { @builtin(position) pos: vec4f, @location(0) n: vec3f, @location(1) wp: vec3f };',
  '@vertex fn vs(@location(0) p: vec3f, @location(1) n: vec3f) -> VO {',
  '  var o: VO;',
  '  o.pos = u.vp * vec4f(p, 1.0);',
  '  o.n = n;',
  '  o.wp = p;',
  '  return o;',
  '}',
  '@fragment fn fs(i: VO) -> @location(0) vec4f {',
  '  var c = u.color.rgb;',
  '  if (u.opts.x < 0.5) {',
  '    var n = normalize(i.n);',
  '    let v = normalize(u.eye.xyz - i.wp);',
  '    if (dot(n, v) < 0.0) { n = -n; }',
  '    let l = normalize(u.light.xyz);',
  '    let d = max(dot(n, l), 0.0);',
  '    let h = normalize(l + v);',
  '    let s = pow(max(dot(n, h), 0.0), 48.0) * u.opts.z;',
  '    c = c * (u.light.w + (1.0 - u.light.w) * d) + vec3f(s);',
  '  }',
  '  return vec4f(c * u.color.a, u.color.a);',
  '}'
].join('\n');

var G3_LINE_WGSL = [
  'struct LineU { vp: mat4x4f, color: vec4f, params: vec4f, view: vec4f, eye: vec4f };',
  '@group(0) @binding(0) var<uniform> u: LineU;',
  '@group(0) @binding(1) var<storage, read> seg: array<vec4f>;',
  'struct LO { @builtin(position) pos: vec4f, @location(0) s: f32 };',
  'fn toClip(p: vec3f) -> vec4f {',
  '  let toEye = u.eye.xyz - p;',
  '  let d = max(length(toEye), 1e-6);',
  '  return u.vp * vec4f(p + toEye * (u.params.w / d), 1.0);',
  '}',
  '@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> LO {',
  '  var corners = array<vec2f, 6>(vec2f(0.0, -1.0), vec2f(1.0, -1.0), vec2f(0.0, 1.0), vec2f(0.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0));',
  '  let cn = corners[vi];',
  '  let a = seg[ii * 2u];',
  '  let b = seg[ii * 2u + 1u];',
  '  var ca = toClip(a.xyz);',
  '  var cb = toClip(b.xyz);',
  '  var o: LO;',
  '  let nearW = u.view.z;',
  '  if (ca.w < nearW && cb.w < nearW) {',
  '    o.pos = vec4f(2.0, 2.0, 2.0, 1.0);',
  '    o.s = 0.0;',
  '    return o;',
  '  }',
  '  if (ca.w < nearW) { ca = mix(ca, cb, (nearW - ca.w) / (cb.w - ca.w)); }',
  '  if (cb.w < nearW) { cb = mix(cb, ca, (nearW - cb.w) / (ca.w - cb.w)); }',
  '  let sa = ca.xy / ca.w * u.view.xy * 0.5;',
  '  let sb = cb.xy / cb.w * u.view.xy * 0.5;',
  '  var dir = sb - sa;',
  '  let len = length(dir);',
  '  if (len > 1e-5) { dir = dir / len; } else { dir = vec2f(1.0, 0.0); }',
  '  let nrm = vec2f(-dir.y, dir.x);',
  '  let hw = u.params.x * 0.5;',
  '  let atB = cn.x > 0.5;',
  '  var c = select(ca, cb, atB);',
  '  let along = select(-1.0, 1.0, atB);',
  '  let off = nrm * cn.y * hw + dir * along * hw;',
  '  c = vec4f(c.xy + off * 2.0 / u.view.xy * c.w, c.z, c.w);',
  '  o.pos = c;',
  '  o.s = select(a.w, b.w, atB);',
  '  return o;',
  '}',
  '@fragment fn fs(i: LO) -> @location(0) vec4f {',
  '  if (u.params.y > 0.0) {',
  '    let period = u.params.y + u.params.z;',
  '    let m = i.s - floor(i.s / period) * period;',
  '    if (m > u.params.y) { discard; }',
  '  }',
  '  return vec4f(u.color.rgb * u.color.a, u.color.a);',
  '}'
].join('\n');

function g3BlendState() {
  return {
    color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }
  };
}

function g3MakePipelines() {
  var dev = G3.device;
  var meshModule = dev.createShaderModule({ code: G3_MESH_WGSL });
  var lineModule = dev.createShaderModule({ code: G3_LINE_WGSL });
  G3.meshLayout = dev.createBindGroupLayout({
    entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }]
  });
  G3.lineLayout = dev.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } }
    ]
  });
  var meshPL = dev.createPipelineLayout({ bindGroupLayouts: [G3.meshLayout] });
  var linePL = dev.createPipelineLayout({ bindGroupLayouts: [G3.lineLayout] });
  var vbuf = [{
    arrayStride: 24,
    attributes: [
      { shaderLocation: 0, offset: 0, format: 'float32x3' },
      { shaderLocation: 1, offset: 12, format: 'float32x3' }
    ]
  }];
  function meshPipe(depthWrite) {
    return dev.createRenderPipeline({
      layout: meshPL,
      vertex: { module: meshModule, entryPoint: 'vs', buffers: vbuf },
      fragment: { module: meshModule, entryPoint: 'fs', targets: [{ format: G3.format, blend: g3BlendState() }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: depthWrite, depthCompare: 'less' },
      multisample: { count: 4 }
    });
  }
  function linePipe(overlay) {
    return dev.createRenderPipeline({
      layout: linePL,
      vertex: { module: lineModule, entryPoint: 'vs' },
      fragment: { module: lineModule, entryPoint: 'fs', targets: [{ format: G3.format, blend: g3BlendState() }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: !overlay, depthCompare: overlay ? 'always' : 'less' },
      multisample: { count: 4 }
    });
  }
  G3.pipes = {
    meshOpaque: meshPipe(true),
    meshBlend: meshPipe(false),
    line: linePipe(false),
    lineOverlay: linePipe(true)
  };
}

function g3OnDeviceLost(info) {
  if (info && info.reason === 'destroyed') {
    return;
  }
  g3FallBackAll();
}

function g3FallBackAll() {
  G3.state = 'none';
  var i;
  for (i = 0; i < G3.scenes.length; i++) {
    G3.scenes[i].useCanvas2D();
  }
}

function g3OnDevice(device) {
  G3.device = device;
  G3.format = navigator.gpu.getPreferredCanvasFormat();
  device.lost.then(g3OnDeviceLost);
  try {
    g3MakePipelines();
  } catch (e) {
    g3FallBackAll();
    return;
  }
  G3.state = 'gpu';
  var i;
  for (i = 0; i < G3.scenes.length; i++) {
    G3.scenes[i].useWebGPU();
  }
}

function g3OnAdapter(adapter) {
  if (!adapter) {
    g3FallBackAll();
    return;
  }
  adapter.requestDevice().then(g3OnDevice, g3FallBackAll);
}

function g3StartDevice() {
  if (G3.state !== 'init') {
    return;
  }
  G3.state = 'pending';
  if (!navigator.gpu) {
    g3FallBackAll();
    return;
  }
  navigator.gpu.requestAdapter().then(g3OnAdapter, g3FallBackAll);
}

// ------------------------------------------------------------------ scene objects

function G3Lines(scene, pts, style) {
  this.scene = scene;
  this.kind = 'lines';
  this.style = style || {};
  this.visible = true;
  this.gpu = null;
  this.set(pts);
}

// pts: array of [x, y, z]. style.segments = true draws separate pairs instead of a strip.
// A null entry in a polyline breaks it (no segment to or from it).
G3Lines.prototype.set = function g3LinesSet(pts) {
  this.pts = pts;
  var segs = this.style.segments ? Math.floor(pts.length / 2) : Math.max(pts.length - 1, 0);
  var data = new Float32Array(Math.max(segs, 1) * 8);
  var s = 0;
  var n = 0;
  var i;
  for (i = 0; i < segs; i++) {
    var a = this.style.segments ? pts[2 * i] : pts[i];
    var b = this.style.segments ? pts[2 * i + 1] : pts[i + 1];
    if (!a || !b) {
      s = 0;
      continue;
    }
    var l = v3len(v3sub(b, a));
    if (this.style.segments) {
      s = 0;
    }
    data[n * 8] = a[0]; data[n * 8 + 1] = a[1]; data[n * 8 + 2] = a[2]; data[n * 8 + 3] = s;
    data[n * 8 + 4] = b[0]; data[n * 8 + 5] = b[1]; data[n * 8 + 6] = b[2]; data[n * 8 + 7] = s + l;
    s += l;
    n++;
  }
  this.segData = data;
  this.segCount = n;
  this.dirty = true;
  this.scene.requestDraw();
};

function G3Mesh(scene, mesh, style) {
  this.scene = scene;
  this.kind = 'mesh';
  this.style = style || {};
  this.visible = true;
  this.gpu = null;
  this.set(mesh);
}

G3Mesh.prototype.set = function g3MeshSet(mesh) {
  this.mesh = mesh;
  var n = mesh.pos.length / 3;
  var inter = new Float32Array(n * 6);
  var i;
  var cx = 0;
  var cy = 0;
  var cz = 0;
  for (i = 0; i < n; i++) {
    inter[i * 6] = mesh.pos[i * 3];
    inter[i * 6 + 1] = mesh.pos[i * 3 + 1];
    inter[i * 6 + 2] = mesh.pos[i * 3 + 2];
    inter[i * 6 + 3] = mesh.nrm[i * 3];
    inter[i * 6 + 4] = mesh.nrm[i * 3 + 1];
    inter[i * 6 + 5] = mesh.nrm[i * 3 + 2];
    cx += mesh.pos[i * 3];
    cy += mesh.pos[i * 3 + 1];
    cz += mesh.pos[i * 3 + 2];
  }
  this.center = n > 0 ? [cx / n, cy / n, cz / n] : [0, 0, 0];
  this.vertData = inter;
  this.dirty = true;
  this.scene.requestDraw();
};

function G3Label(scene, pos, html, style) {
  this.scene = scene;
  this.kind = 'label';
  this.style = style || {};
  this.visible = true;
  this.el = document.createElement('div');
  this.el.className = 'lbl3d' + (this.style.cls ? ' ' + this.style.cls : '');
  this.el.style.color = 'var(--' + (this.style.color || 'ink') + ')';
  if (this.style.bold) {
    this.el.style.fontWeight = '600';
  }
  if (this.style.size) {
    this.el.style.fontSize = this.style.size + 'px';
  }
  scene.labelLayer.appendChild(this.el);
  this.set(pos, html);
}

G3Label.prototype.set = function g3LabelSet(pos, html) {
  this.pos = pos;
  if (html !== undefined && html !== this.html) {
    this.html = html;
    this.el.innerHTML = html;
  }
  this.scene.requestDraw();
};

// ------------------------------------------------------------------ the scene

function Scene3D(host, opts) {
  this.host = host;
  this.opts = opts || {};
  this.aspect = this.opts.aspect || 1.6;
  this.up = this.opts.up || 'z';
  this.target = this.opts.target || [0, 0, 0];
  this.yaw0 = this.opts.yaw !== undefined ? this.opts.yaw : 0.6;
  this.pitch0 = this.opts.pitch !== undefined ? this.opts.pitch : 0.35;
  this.dist0 = this.opts.dist || 4;
  this.yaw = this.yaw0;
  this.pitch = this.pitch0;
  this.dist = this.dist0;
  this.fov = (this.opts.fov || 40) * Math.PI / 180;
  this.minDist = this.opts.minDist || this.dist0 * 0.35;
  this.maxDist = this.opts.maxDist || this.dist0 * 3;
  this.minPitch = this.opts.minPitch !== undefined ? this.opts.minPitch : -1.5;
  this.maxPitch = this.opts.maxPitch !== undefined ? this.opts.maxPitch : 1.5;
  this.objects = [];
  this.labels = [];
  this.mode = 'pending';
  this.pending = false;
  this.anim = null;
  this.animStart = 0;
  this.visibleOnScreen = true;
  this.pointers = {};
  this.onBeforeDraw = this.opts.onBeforeDraw || null;
  this.lightAmbient = this.opts.ambient !== undefined ? this.opts.ambient : 0.42;

  host.classList.add('fig3d');
  this.canvas = document.createElement('canvas');
  host.appendChild(this.canvas);
  this.labelLayer = document.createElement('div');
  this.labelLayer.style.position = 'absolute';
  this.labelLayer.style.left = '0';
  this.labelLayer.style.top = '0';
  this.labelLayer.style.width = '100%';
  this.labelLayer.style.height = '100%';
  this.labelLayer.style.pointerEvents = 'none';
  this.labelLayer.style.overflow = 'hidden';
  host.appendChild(this.labelLayer);
  if (this.opts.key) {
    var key = document.createElement('div');
    key.className = 'fig3d-key';
    key.innerHTML = this.opts.key;
    host.appendChild(key);
  }

  this.bindEvents();
  this.resize();
  G3.scenes.push(this);
  if (typeof ResizeObserver !== 'undefined') {
    this.ro = new ResizeObserver(this.onResizeBound);
    this.ro.observe(host);
  }
  if (typeof IntersectionObserver !== 'undefined') {
    this.io = new IntersectionObserver(this.onIntersectBound, { rootMargin: '100px' });
    this.io.observe(host);
  }
  if (typeof learnOnThemeChange === 'function') {
    learnOnThemeChange(this.onThemeBound);
  }
  if (G3.state === 'gpu') {
    this.useWebGPU();
  } else if (G3.state === 'none') {
    this.useCanvas2D();
  } else {
    g3StartDevice();
  }
}

Scene3D.prototype.bindEvents = function scene3dBindEvents() {
  var self = this;
  function onDown(e) { self.onPointerDown(e); }
  function onMove(e) { self.onPointerMove(e); }
  function onUp(e) { self.onPointerUp(e); }
  function onWheel(e) { self.onWheel(e); }
  function onDbl() { self.resetView(); }
  function onResize() { self.resize(); }
  function onIntersect(entries) { self.onIntersect(entries); }
  function onTheme() { g3ClearColorCache(); self.requestDraw(); }
  function onFrame(t) { self.frame(t); }
  this.onResizeBound = onResize;
  this.onIntersectBound = onIntersect;
  this.onThemeBound = onTheme;
  this.onFrameBound = onFrame;
  this.canvas.addEventListener('pointerdown', onDown);
  this.canvas.addEventListener('pointermove', onMove);
  this.canvas.addEventListener('pointerup', onUp);
  this.canvas.addEventListener('pointercancel', onUp);
  this.canvas.addEventListener('dblclick', onDbl);
  if (this.opts.zoom !== false) {
    this.canvas.addEventListener('wheel', onWheel, { passive: false });
  }
};

Scene3D.prototype.onPointerDown = function scene3dOnPointerDown(e) {
  this.pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
  this.canvas.setPointerCapture(e.pointerId);
};

Scene3D.prototype.pinchDistance = function scene3dPinchDistance() {
  var ids = Object.keys(this.pointers);
  if (ids.length < 2) {
    return 0;
  }
  var a = this.pointers[ids[0]];
  var b = this.pointers[ids[1]];
  return Math.hypot(a.x - b.x, a.y - b.y);
};

Scene3D.prototype.onPointerMove = function scene3dOnPointerMove(e) {
  var p = this.pointers[e.pointerId];
  if (!p) {
    return;
  }
  var n = Object.keys(this.pointers).length;
  if (n >= 2) {
    var before = this.pinchDistance();
    p.x = e.clientX;
    p.y = e.clientY;
    var after = this.pinchDistance();
    if (before > 0 && after > 0) {
      this.dist = Math.max(this.minDist, Math.min(this.maxDist, this.dist * before / after));
    }
  } else {
    var dx = e.clientX - p.x;
    var dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    this.yaw -= dx * 0.008;
    this.pitch = Math.max(this.minPitch, Math.min(this.maxPitch, this.pitch + dy * 0.008));
  }
  this.requestDraw();
};

Scene3D.prototype.onPointerUp = function scene3dOnPointerUp(e) {
  delete this.pointers[e.pointerId];
};

Scene3D.prototype.onWheel = function scene3dOnWheel(e) {
  e.preventDefault();
  this.dist = Math.max(this.minDist, Math.min(this.maxDist, this.dist * Math.exp(e.deltaY * 0.0011)));
  this.requestDraw();
};

Scene3D.prototype.resetView = function scene3dResetView() {
  this.yaw = this.yaw0;
  this.pitch = this.pitch0;
  this.dist = this.dist0;
  this.requestDraw();
};

Scene3D.prototype.onIntersect = function scene3dOnIntersect(entries) {
  var i;
  for (i = 0; i < entries.length; i++) {
    this.visibleOnScreen = entries[i].isIntersecting;
  }
  if (this.visibleOnScreen && this.anim) {
    this.requestDraw();
  }
};

Scene3D.prototype.resize = function scene3dResize() {
  var w = this.host.clientWidth || 600;
  var h = Math.round(w / this.aspect);
  if (this.opts.maxHeight) {
    h = Math.min(h, this.opts.maxHeight);
  }
  this.host.style.height = h + 'px';
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  this.cssW = w;
  this.cssH = h;
  this.dpr = dpr;
  var pw = Math.max(1, Math.round(w * dpr));
  var ph = Math.max(1, Math.round(h * dpr));
  if (this.canvas.width !== pw || this.canvas.height !== ph) {
    this.canvas.width = pw;
    this.canvas.height = ph;
    this.targetsDirty = true;
  }
  this.requestDraw();
};

// ---- adding objects

Scene3D.prototype.lines = function scene3dLines(pts, style) {
  var o = new G3Lines(this, pts, style);
  this.objects.push(o);
  return o;
};

Scene3D.prototype.mesh = function scene3dMesh(mesh, style) {
  var o = new G3Mesh(this, mesh, style);
  this.objects.push(o);
  return o;
};

Scene3D.prototype.label = function scene3dLabel(pos, html, style) {
  var o = new G3Label(this, pos, html, style);
  this.labels.push(o);
  return o;
};

// An arrow from 'from' to 'to': a line plus a cone. Returns { line, head, set(from, to) }.
Scene3D.prototype.arrow = function scene3dArrow(from, to, style) {
  style = style || {};
  var scene = this;
  var headLen = style.head || 0.12;
  var headRad = style.headRadius || headLen * 0.38;
  var arrow = { line: null, head: null };
  function shaft(a, b) {
    var d = v3sub(b, a);
    var L = v3len(d);
    var dir = L > 0 ? v3scale(d, 1 / L) : [0, 0, 1];
    var hl = Math.min(headLen, L * 0.45);
    return { end: v3sub(b, v3scale(dir, hl * 0.9)), dir: dir, hl: hl };
  }
  function setArrow(a, b) {
    var s = shaft(a, b);
    arrow.line.set([a, s.end]);
    arrow.head.set(g3Cone(v3sub(b, v3scale(s.dir, s.hl)), s.dir, s.hl, headRad * s.hl / headLen, 16));
    arrow.from = a;
    arrow.to = b;
  }
  var s0 = shaft(from, to);
  arrow.line = this.lines([from, s0.end], { color: style.color, width: style.width || 2.5, overlay: style.overlay, alpha: style.alpha });
  arrow.head = this.mesh(g3Cone(v3sub(to, v3scale(s0.dir, s0.hl)), s0.dir, s0.hl, headRad * s0.hl / headLen, 16),
    { color: style.color, alpha: style.alpha, unlit: style.unlit });
  arrow.set = setArrow;
  arrow.setVisible = function arrowSetVisible(v) {
    arrow.line.visible = v;
    arrow.head.visible = v;
    scene.requestDraw();
  };
  arrow.from = from;
  arrow.to = to;
  return arrow;
};

Scene3D.prototype.remove = function scene3dRemove(o) {
  var i = this.objects.indexOf(o);
  if (i >= 0) {
    this.objects.splice(i, 1);
    g3FreeGpu(o);
  }
  i = this.labels.indexOf(o);
  if (i >= 0) {
    this.labels.splice(i, 1);
    o.el.remove();
  }
  this.requestDraw();
};

// fn(tSeconds) is called every frame while the figure is on screen; returning false stops it.
Scene3D.prototype.animate = function scene3dAnimate(fn) {
  this.anim = fn;
  this.animStart = performance.now();
  this.requestDraw();
};

Scene3D.prototype.requestDraw = function scene3dRequestDraw() {
  if (this.pending) {
    return;
  }
  this.pending = true;
  requestAnimationFrame(this.onFrameBound || scene3dNoop);
};

function scene3dNoop() {
}

Scene3D.prototype.frame = function scene3dFrame(t) {
  this.pending = false;
  if (this.anim && this.visibleOnScreen) {
    var keep = this.anim((t - this.animStart) / 1000);
    if (keep === false) {
      this.anim = null;
    }
  }
  this.draw();
  if (this.anim && this.visibleOnScreen) {
    this.requestDraw();
  }
};

// ---- camera

Scene3D.prototype.eye = function scene3dEye() {
  var cp = Math.cos(this.pitch);
  var sp = Math.sin(this.pitch);
  var off;
  if (this.up === 'y') {
    off = [cp * Math.sin(this.yaw), sp, cp * Math.cos(this.yaw)];
  } else {
    off = [cp * Math.cos(this.yaw), cp * Math.sin(this.yaw), sp];
  }
  return v3add(this.target, v3scale(off, this.dist));
};

Scene3D.prototype.matrices = function scene3dMatrices() {
  var eye = this.eye();
  var up = this.up === 'y' ? [0, 1, 0] : [0, 0, 1];
  var near = this.dist * 0.02;
  var far = this.dist * 60;
  var view = m4lookAt(eye, this.target, up);
  var proj = m4perspective(this.fov, this.cssW / this.cssH, near, far);
  var fwd = v3norm(v3sub(this.target, eye));
  var right = v3norm(v3cross(fwd, up));
  var upv = v3cross(right, fwd);
  // light from the viewer's upper left
  var light = v3norm(v3add(v3add(v3scale(fwd, -1), v3scale(upv, 0.65)), v3scale(right, -0.35)));
  return { vp: m4mul(proj, view), eye: eye, near: near, light: light };
};

// Projects a world point to CSS pixels; returns null behind the camera.
Scene3D.prototype.project = function scene3dProject(p, vp) {
  var c = m4apply(vp, p);
  if (c[3] <= 1e-6) {
    return null;
  }
  return { x: (c[0] / c[3] * 0.5 + 0.5) * this.cssW, y: (0.5 - c[1] / c[3] * 0.5) * this.cssH, w: c[3] };
};

Scene3D.prototype.placeLabels = function scene3dPlaceLabels(vp) {
  var i;
  for (i = 0; i < this.labels.length; i++) {
    var L = this.labels[i];
    var p = L.visible ? this.project(L.pos, vp) : null;
    if (!p) {
      L.el.style.display = 'none';
      continue;
    }
    L.el.style.display = '';
    var dx = L.style.dx || 0;
    var dy = L.style.dy || 0;
    L.el.style.left = (p.x + dx) + 'px';
    L.el.style.top = (p.y + dy) + 'px';
  }
};

Scene3D.prototype.draw = function scene3dDraw() {
  if (this.onBeforeDraw) {
    this.onBeforeDraw(this);
  }
  var M = this.matrices();
  if (this.mode === 'gpu') {
    this.drawGpu(M);
  } else if (this.mode === '2d') {
    this.draw2D(M);
  }
  this.placeLabels(M.vp);
};

// ---- WebGPU path

Scene3D.prototype.useWebGPU = function scene3dUseWebGPU() {
  var ctx = this.canvas.getContext('webgpu');
  if (!ctx) {
    this.useCanvas2D();
    return;
  }
  this.ctx = ctx;
  ctx.configure({ device: G3.device, format: G3.format, alphaMode: 'premultiplied' });
  this.mode = 'gpu';
  this.targetsDirty = true;
  this.requestDraw();
};

Scene3D.prototype.useCanvas2D = function scene3dUseCanvas2D() {
  if (this.mode === '2d') {
    return;
  }
  if (this.mode === 'gpu') {
    // a canvas that had a webgpu context cannot get a 2d one: replace it
    var fresh = document.createElement('canvas');
    this.host.replaceChild(fresh, this.canvas);
    this.canvas = fresh;
    this.bindEvents();
    this.resize();
  }
  this.ctx2d = this.canvas.getContext('2d');
  this.mode = '2d';
  var note = document.createElement('div');
  note.className = 'nogpu';
  note.textContent = 'WebGPU unavailable: simplified drawing';
  this.host.appendChild(note);
  this.requestDraw();
};

function g3FreeGpu(o) {
  if (!o.gpu) {
    return;
  }
  var k;
  for (k in o.gpu) {
    if (o.gpu[k] && o.gpu[k].destroy) {
      o.gpu[k].destroy();
    }
  }
  o.gpu = null;
}

Scene3D.prototype.ensureTargets = function scene3dEnsureTargets() {
  if (!this.targetsDirty && this.msaa) {
    return;
  }
  if (this.msaa) {
    this.msaa.destroy();
    this.depth.destroy();
  }
  var size = [this.canvas.width, this.canvas.height];
  this.msaa = G3.device.createTexture({ size: size, sampleCount: 4, format: G3.format, usage: GPUTextureUsage.RENDER_ATTACHMENT });
  this.depth = G3.device.createTexture({ size: size, sampleCount: 4, format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
  this.targetsDirty = false;
};

Scene3D.prototype.uploadObject = function scene3dUploadObject(o) {
  var dev = G3.device;
  if (!o.gpu) {
    o.gpu = { ubo: dev.createBuffer({ size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }) };
  }
  if (!o.dirty) {
    return;
  }
  if (o.kind === 'lines') {
    var bytes = o.segData.byteLength;
    if (!o.gpu.sbo || o.gpu.sboSize < bytes) {
      if (o.gpu.sbo) {
        o.gpu.sbo.destroy();
      }
      o.gpu.sbo = dev.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      o.gpu.sboSize = bytes;
      o.gpu.bg = dev.createBindGroup({
        layout: G3.lineLayout,
        entries: [{ binding: 0, resource: { buffer: o.gpu.ubo } }, { binding: 1, resource: { buffer: o.gpu.sbo } }]
      });
    }
    dev.queue.writeBuffer(o.gpu.sbo, 0, o.segData);
  } else {
    var vb = o.vertData.byteLength;
    var ib = o.mesh.idx.byteLength;
    if (!o.gpu.vbo || o.gpu.vboSize < vb) {
      if (o.gpu.vbo) {
        o.gpu.vbo.destroy();
      }
      o.gpu.vbo = dev.createBuffer({ size: Math.max(vb, 16), usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      o.gpu.vboSize = vb;
    }
    if (!o.gpu.ibo || o.gpu.iboSize < ib) {
      if (o.gpu.ibo) {
        o.gpu.ibo.destroy();
      }
      o.gpu.ibo = dev.createBuffer({ size: Math.max(ib, 16), usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
      o.gpu.iboSize = ib;
    }
    if (vb > 0) {
      dev.queue.writeBuffer(o.gpu.vbo, 0, o.vertData);
    }
    if (ib > 0) {
      dev.queue.writeBuffer(o.gpu.ibo, 0, o.mesh.idx);
    }
    if (!o.gpu.bg) {
      o.gpu.bg = dev.createBindGroup({ layout: G3.meshLayout, entries: [{ binding: 0, resource: { buffer: o.gpu.ubo } }] });
    }
  }
  o.dirty = false;
};

Scene3D.prototype.writeUniforms = function scene3dWriteUniforms(o, M) {
  var u = new Float32Array(32);
  u.set(M.vp, 0);
  var c = g3Color(o.style.color || 'ink');
  var a = o.style.alpha !== undefined ? o.style.alpha : 1;
  u[16] = c[0]; u[17] = c[1]; u[18] = c[2]; u[19] = a;
  if (o.kind === 'lines') {
    var dash = o.style.dash || null;
    u[20] = (o.style.width || 2) * this.dpr;
    u[21] = dash ? dash[0] : 0;
    u[22] = dash ? dash[1] : 0;
    u[23] = (o.style.bias !== undefined ? o.style.bias : 0.004) * this.dist;
    u[24] = this.canvas.width; u[25] = this.canvas.height; u[26] = M.near; u[27] = 0;
  } else {
    u[20] = M.light[0]; u[21] = M.light[1]; u[22] = M.light[2];
    u[23] = o.style.ambient !== undefined ? o.style.ambient : this.lightAmbient;
    u[24] = o.style.unlit ? 1 : 0;
    u[25] = 1;
    u[26] = o.style.specular !== undefined ? o.style.specular : 0.18;
    u[27] = 0;
  }
  u[28] = M.eye[0]; u[29] = M.eye[1]; u[30] = M.eye[2]; u[31] = 1;
  G3.device.queue.writeBuffer(o.gpu.ubo, 0, u);
};

Scene3D.prototype.drawGpu = function scene3dDrawGpu(M) {
  if (!this.cssW || !this.ctx) {
    return;
  }
  this.ensureTargets();
  var dev = G3.device;
  var opaqueMeshes = [];
  var blendMeshes = [];
  var lines = [];
  var overlays = [];
  var i;
  for (i = 0; i < this.objects.length; i++) {
    var o = this.objects[i];
    if (!o.visible) {
      continue;
    }
    if (o.kind === 'lines' && o.segCount === 0) {
      continue;
    }
    this.uploadObject(o);
    this.writeUniforms(o, M);
    if (o.kind === 'lines') {
      if (o.style.overlay) {
        overlays.push(o);
      } else {
        lines.push(o);
      }
    } else if (o.style.alpha !== undefined && o.style.alpha < 1) {
      o.sortDepth = v3len(v3sub(o.center, M.eye));
      blendMeshes.push(o);
    } else {
      opaqueMeshes.push(o);
    }
  }
  blendMeshes.sort(g3FarthestFirst);
  var enc = dev.createCommandEncoder();
  var pass = enc.beginRenderPass({
    colorAttachments: [{
      view: this.msaa.createView(),
      resolveTarget: this.ctx.getCurrentTexture().createView(),
      clearValue: { r: 0, g: 0, b: 0, a: 0 },
      loadOp: 'clear',
      storeOp: 'discard'
    }],
    depthStencilAttachment: {
      view: this.depth.createView(),
      depthClearValue: 1,
      depthLoadOp: 'clear',
      depthStoreOp: 'discard'
    }
  });
  pass.setPipeline(G3.pipes.meshOpaque);
  for (i = 0; i < opaqueMeshes.length; i++) {
    g3DrawMesh(pass, opaqueMeshes[i]);
  }
  pass.setPipeline(G3.pipes.line);
  for (i = 0; i < lines.length; i++) {
    pass.setBindGroup(0, lines[i].gpu.bg);
    pass.draw(6, lines[i].segCount);
  }
  pass.setPipeline(G3.pipes.meshBlend);
  for (i = 0; i < blendMeshes.length; i++) {
    g3DrawMesh(pass, blendMeshes[i]);
  }
  pass.setPipeline(G3.pipes.lineOverlay);
  for (i = 0; i < overlays.length; i++) {
    pass.setBindGroup(0, overlays[i].gpu.bg);
    pass.draw(6, overlays[i].segCount);
  }
  pass.end();
  dev.queue.submit([enc.finish()]);
};

function g3DrawMesh(pass, o) {
  if (o.mesh.idx.length === 0) {
    return;
  }
  pass.setBindGroup(0, o.gpu.bg);
  pass.setVertexBuffer(0, o.gpu.vbo);
  pass.setIndexBuffer(o.gpu.ibo, 'uint32');
  pass.drawIndexed(o.mesh.idx.length);
}

function g3FarthestFirst(a, b) {
  return b.sortDepth - a.sortDepth;
}

// ---- Canvas 2D fallback: painter's algorithm over triangles and line segments

function g3Shade(c, n, M, eyeDir, ambient) {
  var d = Math.max(v3dot(n, M.light), 0);
  var k = ambient + (1 - ambient) * d;
  return [c[0] * k, c[1] * k, c[2] * k];
}

function g3Css(c, a) {
  return 'rgba(' + Math.round(Math.min(1, c[0]) * 255) + ',' + Math.round(Math.min(1, c[1]) * 255) + ',' +
    Math.round(Math.min(1, c[2]) * 255) + ',' + a + ')';
}

Scene3D.prototype.draw2D = function scene3dDraw2D(M) {
  var ctx = this.ctx2d;
  if (!ctx) {
    return;
  }
  var dpr = this.dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, this.cssW, this.cssH);
  var items = [];
  var overlay = [];
  var i;
  var j;
  for (i = 0; i < this.objects.length; i++) {
    var o = this.objects[i];
    if (!o.visible) {
      continue;
    }
    var col = g3Color(o.style.color || 'ink');
    var alpha = o.style.alpha !== undefined ? o.style.alpha : 1;
    if (o.kind === 'mesh') {
      var P = [];
      var n = o.mesh.pos.length / 3;
      for (j = 0; j < n; j++) {
        P.push(this.project([o.mesh.pos[j * 3], o.mesh.pos[j * 3 + 1], o.mesh.pos[j * 3 + 2]], M.vp));
      }
      var idx = o.mesh.idx;
      for (j = 0; j < idx.length; j += 3) {
        var a = P[idx[j]];
        var b = P[idx[j + 1]];
        var c = P[idx[j + 2]];
        if (!a || !b || !c) {
          continue;
        }
        var nn = [0, 0, 0];
        var t;
        for (t = 0; t < 3; t++) {
          var vi = idx[j + t];
          nn = v3add(nn, [o.mesh.nrm[vi * 3], o.mesh.nrm[vi * 3 + 1], o.mesh.nrm[vi * 3 + 2]]);
        }
        nn = v3norm(nn);
        var p0 = [o.mesh.pos[idx[j] * 3], o.mesh.pos[idx[j] * 3 + 1], o.mesh.pos[idx[j] * 3 + 2]];
        var toEye = v3norm(v3sub(M.eye, p0));
        if (v3dot(nn, toEye) < 0) {
          nn = v3scale(nn, -1);
        }
        var shade = o.style.unlit ? col : g3Shade(col, nn, M, toEye, this.lightAmbient);
        items.push({ tri: [a, b, c], depth: (a.w + b.w + c.w) / 3, fill: g3Css(shade, alpha) });
      }
    } else if (o.kind === 'lines') {
      var stroke = g3Css(col, alpha);
      var w = o.style.width || 2;
      for (j = 0; j < o.segCount; j++) {
        var d = o.segData;
        var pa = this.project([d[j * 8], d[j * 8 + 1], d[j * 8 + 2]], M.vp);
        var pb = this.project([d[j * 8 + 4], d[j * 8 + 5], d[j * 8 + 6]], M.vp);
        if (!pa || !pb) {
          continue;
        }
        var it = { seg: [pa, pb], depth: (pa.w + pb.w) / 2 - this.dist * 0.01, stroke: stroke, width: w, dash: !!o.style.dash };
        if (o.style.overlay) {
          overlay.push(it);
        } else {
          items.push(it);
        }
      }
    }
  }
  items.sort(g3FarthestItemFirst);
  items = items.concat(overlay);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (i = 0; i < items.length; i++) {
    var q = items[i];
    if (q.tri) {
      ctx.beginPath();
      ctx.moveTo(q.tri[0].x, q.tri[0].y);
      ctx.lineTo(q.tri[1].x, q.tri[1].y);
      ctx.lineTo(q.tri[2].x, q.tri[2].y);
      ctx.closePath();
      ctx.fillStyle = q.fill;
      ctx.strokeStyle = q.fill;
      ctx.lineWidth = 0.6;
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(q.seg[0].x, q.seg[0].y);
      ctx.lineTo(q.seg[1].x, q.seg[1].y);
      ctx.strokeStyle = q.stroke;
      ctx.lineWidth = q.width;
      ctx.setLineDash(q.dash ? [5, 4] : []);
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);
};

function g3FarthestItemFirst(a, b) {
  return b.depth - a.depth;
}
