/* fragview.js: a live figure made of one fragment shader (WebGPU), for the lessons whose picture the renderer in
   bhrender.js cannot draw: a falling camera, a wormhole, light that needs time, several rays per pixel.

   var v = new FragView(hostDiv, {
     aspect: 16 / 9,
     code: '... fn shade(ndc: vec2f, px: vec2f) -> vec3f { ... }',   // linear light; ndc.x and ndc.y from -1 to 1, y up
     uniforms: ['radius', 'mode'],                                   // floats, read as u.radius in the shader
     values: { radius: 5, mode: 0 },
     camera: { yaw: 0, pitch: 0.1, dist: 10, fov: 60, minDist: 2, maxDist: 40 },   // orbits the origin
     look: true,                                                     // drag turns the view instead of the position
     accumulate: 0,                                                  // > 1: average this many frames (u.frame counts)
     tone: 1                                                         // 0: show the colors as they are (sRGB values)
   });
   v.set({ radius: 3 });  v.onCamera = fn;  v.animate(fn);

   Every shader gets u.res, u.time, u.frame, u.tanHalf, u.aspect, the camera (u.camPos, u.camRight, u.camUp, u.camFwd)
   and the functions of FV_LIB below: noise, a sky with stars and a grid, the colors of the disk, and light paths around a
   black hole without spin (r_s = 1). */

var FV = { state: 'init', device: null, format: null, views: [], sampler: null };

var FV_LIB = [
  'const PI = 3.14159265;',
  '',
  'fn hash13(p3in: vec3f) -> f32 {',
  '  var p3 = fract(p3in * 0.1031);',
  '  p3 += dot(p3, p3.zyx + 31.32);',
  '  return fract((p3.x + p3.y) * p3.z);',
  '}',
  '',
  'fn hash33(p3in: vec3f) -> vec3f {',
  '  var p3 = fract(p3in * vec3f(0.1031, 0.1030, 0.0973));',
  '  p3 += dot(p3, p3.yxz + 33.33);',
  '  return fract((p3.xxy + p3.yxx) * p3.zyx);',
  '}',
  '',
  'fn valueNoise3(p: vec3f) -> f32 {',
  '  let i = floor(p);',
  '  let f = fract(p);',
  '  let w = f * f * (3.0 - 2.0 * f);',
  '  let a = mix(mix(hash13(i), hash13(i + vec3f(1.0, 0.0, 0.0)), w.x), mix(hash13(i + vec3f(0.0, 1.0, 0.0)), hash13(i + vec3f(1.0, 1.0, 0.0)), w.x), w.y);',
  '  let b = mix(mix(hash13(i + vec3f(0.0, 0.0, 1.0)), hash13(i + vec3f(1.0, 0.0, 1.0)), w.x), mix(hash13(i + vec3f(0.0, 1.0, 1.0)), hash13(i + vec3f(1.0, 1.0, 1.0)), w.x), w.y);',
  '  return mix(a, b, w.z);',
  '}',
  '',
  'fn fbm3(pin: vec3f) -> f32 {',
  '  var p = pin;',
  '  var s = 0.0;',
  '  var a = 0.5;',
  '  for (var i = 0; i < 4; i++) {',
  '    s += a * valueNoise3(p);',
  '    p = p * 2.03 + vec3f(1.7, 9.2, 3.4);',
  '    a *= 0.5;',
  '  }',
  '  return s;',
  '}',
  '',
  '// Stars on the six faces of a cube, n cells along each edge.',
  'fn skyStars(d: vec3f, n: f32) -> vec3f {',
  '  let a = abs(d);',
  '  var uv: vec2f;',
  '  var face: f32;',
  '  if (a.x >= a.y && a.x >= a.z) {',
  '    uv = d.yz / a.x; face = select(1.0, 0.0, d.x > 0.0);',
  '  } else if (a.y >= a.z) {',
  '    uv = d.xz / a.y; face = select(3.0, 2.0, d.y > 0.0);',
  '  } else {',
  '    uv = d.xy / a.z; face = select(5.0, 4.0, d.z > 0.0);',
  '  }',
  '  let g = uv * n;',
  '  let cell = floor(g);',
  '  var c = vec3f(0.0);',
  '  for (var j = -1; j <= 1; j++) {',
  '    for (var i = -1; i <= 1; i++) {',
  '      let cc = cell + vec2f(f32(i), f32(j));',
  '      let h = hash33(vec3f(cc, face * 17.0 + 3.0));',
  '      if (h.z < 0.16) {',
  '        let sp = cc + 0.2 + 0.6 * h.xy;',
  '        let dist = length(g - sp);',
  '        let bright = pow(fract(h.z * 13.7 + h.x), 7.0) * 9.0 + 0.15;',
  '        let tint = mix(vec3f(1.0, 0.78, 0.6), vec3f(0.7, 0.82, 1.0), fract(h.y * 7.3));',
  '        c += tint * bright * exp(-dist * dist / 0.05);',
  '      }',
  '    }',
  '  }',
  '  return c;',
  '}',
  '',
  'fn skyNebula(d: vec3f, tintA: vec3f, tintB: vec3f, seed: f32) -> vec3f {',
  '  let n1 = fbm3(d * 2.1 + vec3f(3.0, 1.0, 7.0) + seed);',
  '  let n2 = fbm3(d * 4.3 + vec3f(11.0, 5.0, 2.0) + seed);',
  '  return smoothstep(0.45, 0.85, n1) * mix(tintA, tintB, n2) + vec3f(0.006, 0.007, 0.010);',
  '}',
  '',
  '// Lines every 15 degrees; the equator is brighter.',
  'fn skyGrid(d: vec3f, lineA: vec3f, lineB: vec3f, equator: vec3f) -> vec3f {',
  '  let lat = asin(clamp(d.y, -1.0, 1.0)) * 180.0 / PI;',
  '  let lon = atan2(d.z, d.x) * 180.0 / PI;',
  '  let w = 0.25;',
  '  let dl = abs(fract(lat / 15.0 + 0.5) - 0.5) * 15.0;',
  '  let dn = abs(fract(lon / 15.0 + 0.5) - 0.5) * 15.0 * cos(lat * PI / 180.0);',
  '  let gl = 1.0 - smoothstep(0.0, w, dl);',
  '  let gn = 1.0 - smoothstep(0.0, w, dn);',
  '  let eq = 1.0 - smoothstep(0.0, w * 1.8, abs(lat));',
  '  return lineA * gl * 0.7 + lineB * gn * 0.7 + equator * eq;',
  '}',
  '',
  'fn skyDefault(d: vec3f, grid: f32) -> vec3f {',
  '  var c = skyNebula(d, vec3f(0.16, 0.064, 0.144), vec3f(0.048, 0.096, 0.19), 0.0) + skyStars(d, 150.0);',
  '  if (grid > 0.5) {',
  '    c += skyGrid(d, vec3f(0.25, 0.5, 1.0), vec3f(0.3, 0.9, 0.45), vec3f(1.0, 0.85, 0.3));',
  '  }',
  '  return c;',
  '}',
  '',
  '// Red below g = 1, white at 1, blue above (range in powers of 2).',
  'fn shiftColor(g: f32, range: f32) -> vec3f {',
  '  let t = clamp(log2(max(g, 1e-6)) / range, -1.0, 1.0);',
  '  let w = vec3f(0.96, 0.95, 0.93);',
  '  if (t >= 0.0) {',
  '    return mix(mix(w, vec3f(0.42, 0.66, 1.0), clamp(t * 2.0, 0.0, 1.0)), vec3f(0.12, 0.25, 0.85), clamp(t * 2.0 - 1.0, 0.0, 1.0));',
  '  }',
  '  return mix(mix(w, vec3f(1.0, 0.62, 0.38), clamp(-t * 2.0, 0.0, 1.0)), vec3f(0.78, 0.12, 0.08), clamp(-t * 2.0 - 1.0, 0.0, 1.0));',
  '}',
  '',
  '// A thin glowing disk (chapter C): color ramp, brightness falling outward, streaks along the orbits. phi in radians.',
  'fn diskStreaks(r: f32, phi: f32) -> f32 {',
  '  let a = vec3f(cos(phi) * 1.3, sin(phi) * 1.3, r * 2.6);',
  '  let b = vec3f(cos(phi) * 4.0, sin(phi) * 4.0, r * 8.0 + 5.0);',
  '  let n = 0.6 * valueNoise3(a + 7.0) + 0.4 * valueNoise3(b);',
  '  return mix(0.46, 1.0, clamp((n - 0.2) / 0.6, 0.0, 1.0));',
  '}',
  '',
  'fn diskLight(r: f32, phi: f32, rIn: f32, rOut: f32, falloff: f32) -> vec3f {',
  '  let v = clamp((r - rIn) / (rOut - rIn), 0.0, 1.0);',
  '  let ramp = vec3f(3.5, 3.0 * exp(-2.0 * v), 2.8 * exp(-5.0 * v));',
  '  let x = min(rIn / r, 36.0 / 49.0);',
  '  let b = pow(x * x * x * (1.0 - sqrt(x)) / 0.0566528, falloff);',
  '  let s = diskStreaks(r, phi);',
  '  return ramp * b * s * s;',
  '}',
  '',
  'fn diskAlpha(r: f32, rIn: f32, rOut: f32) -> f32 {',
  '  let v = (r - rIn) / (rOut - rIn);',
  '  if (v < 0.0 || v > 1.0) {',
  '    return 0.0;',
  '  }',
  '  return (1.0 - exp(-50.0 * v)) * (1.0 - smoothstep(0.25, 1.0, v));',
  '}',
  '',
  '// One RK4 step of the orbit equation d2u/dphi2 = 1.5 u^2 - u (lesson C12), s = (u, du/dphi).',
  'fn binetStep(s: vec2f, h: f32) -> vec2f {',
  '  let k1 = vec2f(s.y, s.x * (1.5 * s.x - 1.0));',
  '  let s2 = s + 0.5 * h * k1;',
  '  let k2 = vec2f(s2.y, s2.x * (1.5 * s2.x - 1.0));',
  '  let s3 = s + 0.5 * h * k2;',
  '  let k3 = vec2f(s3.y, s3.x * (1.5 * s3.x - 1.0));',
  '  let s4 = s + h * k3;',
  '  let k4 = vec2f(s4.y, s4.x * (1.5 * s4.x - 1.0));',
  '  return s + (h / 6.0) * (k1 + 2.0 * k2 + 2.0 * k3 + k4);',
  '}',
  '',
  '// A light path in its own plane (lesson C12): X points to the camera, Y to the side of the ray, phi is the angle from X.',
  'struct Orbit { X: vec3f, phi: f32, Y: vec3f, next: f32, q: vec2f, b: f32, pad: f32, };',
  '',
  '// pos: the camera, n: the direction of the pixel. hover = 1: n is what a hovering camera measures (lesson B10),',
  '// hover = 0: n is a direction on the map.',
  'fn orbitBegin(pos: vec3f, n: vec3f, hover: f32) -> Orbit {',
  '  var o: Orbit;',
  '  let r0 = length(pos);',
  '  o.X = pos / r0;',
  '  let c = -dot(n, o.X);',
  '  let side = n + c * o.X;',
  '  let s = max(length(side), 1e-5);',
  '  o.Y = side / s;',
  '  let f = 1.0 - 1.0 / r0;',
  '  o.b = r0 * s / sqrt(mix(c * c + f * s * s, f, hover));',
  '  let u0 = 1.0 / r0;',
  '  let w = sqrt(max(0.0, 1.0 / (o.b * o.b) - u0 * u0 + u0 * u0 * u0));',
  '  o.q = vec2f(u0, select(-w, w, c > 0.0));',
  '  o.phi = 0.0;',
  '  o.next = atan2(-o.X.y, o.Y.y);',
  '  if (o.next <= 1e-4) {',
  '    o.next += PI;',
  '  }',
  '  return o;',
  '}',
  '',
  '// Follows the path to its next crossing of the disk plane y = 0. w = 1: a crossing, with (r, azimuth, phi).',
  '// w = 0: the ray fell in. w = 2: it left, xyz is its final direction.',
  'fn orbitCross(o: ptr<function, Orbit>) -> vec4f {',
  '  for (var i = 0; i < 600; i++) {',
  '    var h = 0.04;',
  '    var at = false;',
  '    if ((*o).phi + h >= (*o).next) {',
  '      h = (*o).next - (*o).phi;',
  '      at = true;',
  '    }',
  '    let q1 = binetStep((*o).q, h);',
  '    if (q1.x > 1.0 && q1.y > 0.0) {',
  '      return vec4f(0.0);',
  '    }',
  '    if (q1.x <= 0.0) {',
  '      let a = (*o).phi + h * (*o).q.x / ((*o).q.x - q1.x);',
  '      return vec4f(cos(a) * (*o).X + sin(a) * (*o).Y, 2.0);',
  '    }',
  '    (*o).q = q1;',
  '    (*o).phi += h;',
  '    if (at) {',
  '      (*o).next += PI;',
  '      let p = cos((*o).phi) * (*o).X + sin((*o).phi) * (*o).Y;',
  '      return vec4f(1.0 / q1.x, atan2(p.z, p.x), (*o).phi, 1.0);',
  '    }',
  '  }',
  '  return vec4f(0.0);',
  '}'
].join('\n');

var FV_SHOW = [
  'struct SP { exposure: f32, tone: f32, pad0: f32, pad1: f32, };',
  '@group(0) @binding(0) var src: texture_2d<f32>;',
  '@group(0) @binding(1) var<uniform> S: SP;',
  '@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {',
  '  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, 1.0 - f32(i & 2u) * 2.0, 0.0, 1.0);',
  '}',
  'fn hable(x: vec3f) -> vec3f {',
  '  return ((x * (0.15 * x + 0.05) + 0.004) / (x * (0.15 * x + 0.5) + 0.06)) - 0.02 / 0.3;',
  '}',
  '@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {',
  '  var c = textureLoad(src, vec2i(p.xy), 0).rgb;',
  '  if (S.tone > 0.5) {',
  '    c = hable(max(c, vec3f(0.0)) * S.exposure * 2.0) / hable(vec3f(11.2));',
  '    c = clamp(c, vec3f(0.0), vec3f(1.0));',
  '    c = select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));',
  '  }',
  '  return vec4f(clamp(c, vec3f(0.0), vec3f(1.0)), 1.0);',
  '}'
].join('\n');

var FV_BASE = ['resX', 'resY', 'time', 'frame', 'tanHalf', 'aspect', 'basePad0', 'basePad1'];

function fvStart() {
  if (FV.state !== 'init') {
    return;
  }
  FV.state = 'pending';
  if (!navigator.gpu) {
    fvFail();
    return;
  }
  navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }).then(fvOnAdapter, fvFail);
}

function fvOnAdapter(adapter) {
  if (!adapter) {
    fvFail();
    return;
  }
  adapter.requestDevice().then(fvOnDevice, fvFail);
}

function fvFail() {
  FV.state = 'none';
  var i;
  for (i = 0; i < FV.views.length; i++) {
    FV.views[i].showNoGpu();
  }
}

function fvOnDevice(device) {
  FV.device = device;
  FV.format = navigator.gpu.getPreferredCanvasFormat();
  device.addEventListener('uncapturederror', fvOnError);
  var mod = device.createShaderModule({ code: FV_SHOW });
  FV.show = device.createRenderPipeline({
    layout: 'auto', vertex: { module: mod, entryPoint: 'vs' },
    fragment: { module: mod, entryPoint: 'fs', targets: [{ format: FV.format }] },
    primitive: { topology: 'triangle-list' }
  });
  FV.state = 'gpu';
  var i;
  for (i = 0; i < FV.views.length; i++) {
    FV.views[i].initGpu();
  }
}

function fvOnError(e) {
  if (window.console) {
    console.error('fragview WebGPU error: ' + (e.error && e.error.message));
  }
}

function fvCross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function FragView(host, opts) {
  this.host = host;
  this.opts = opts;
  this.names = opts.uniforms || [];
  this.v = {};
  var i;
  for (i = 0; i < this.names.length; i++) {
    this.v[this.names[i]] = 0;
  }
  this.setValues(opts.values || {});
  var c = opts.camera || {};
  this.cam0 = {
    yaw: c.yaw || 0, pitch: c.pitch || 0, dist: c.dist || 10, fov: c.fov || 60,
    minDist: c.minDist || 1.5, maxDist: c.maxDist || 40
  };
  this.cam = { yaw: this.cam0.yaw, pitch: this.cam0.pitch, dist: this.cam0.dist, fov: this.cam0.fov };
  this.aspect = opts.aspect || 16 / 9;
  this.exposure = opts.exposure || 1;
  this.tone = opts.tone === undefined ? 1 : opts.tone;
  this.accumulate = opts.accumulate || 0;
  this.maxWidth = opts.maxWidth || 1400;
  this.count = 0;
  this.time = 0;
  this.onScreen = false;
  this.pending = false;
  this.animFn = null;
  this.gpu = null;
  this.drag = null;
  host.classList.add('fig3d');
  this.canvas = document.createElement('canvas');
  host.appendChild(this.canvas);
  if (opts.key !== false) {
    this.hint = document.createElement('div');
    this.hint.className = 'fig3d-key';
    this.hint.innerHTML = opts.key || (opts.look ? '<b>drag</b> to look around · <b>double-click</b> to reset' :
      '<b>drag</b> to orbit · <b>scroll</b> to zoom · <b>double-click</b> to reset');
    host.appendChild(this.hint);
  }
  this.showHint();
  this.bindEvents();
  var self = this;
  this.frameBound = function fvFrameBound(t) {
    self.frame(t);
  };
  this.resize();
  if (typeof ResizeObserver !== 'undefined') {
    this.ro = new ResizeObserver(function fvOnResize() {
      self.resize();
    });
    this.ro.observe(host);
  }
  if (typeof IntersectionObserver !== 'undefined') {
    this.io = new IntersectionObserver(function fvOnIntersect(entries) {
      var k;
      for (k = 0; k < entries.length; k++) {
        self.onScreen = entries[k].isIntersecting;
      }
      self.requestDraw();
    }, { rootMargin: '150px' });
    this.io.observe(host);
  } else {
    this.onScreen = true;
  }
  FV.views.push(this);
  if (FV.state === 'gpu') {
    this.initGpu();
  } else if (FV.state === 'none') {
    this.showNoGpu();
  } else {
    fvStart();
  }
}

FragView.prototype.setValues = function fvSetValues(obj) {
  var k;
  for (k in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, k)) {
      this.v[k] = obj[k];
    }
  }
  this.showHint();
};

// Does dragging change the picture? opts.moves: false if it never does, or a function that looks at the values.
FragView.prototype.cameraWorks = function fvCameraWorks() {
  if (typeof this.opts.moves === 'function') {
    return this.opts.moves(this.v);
  }
  return this.opts.moves !== false;
};

// The hand of the mouse is only there while dragging does something, and so is the hint (with moves: false, key is a plain label).
FragView.prototype.showHint = function fvShowHint() {
  if (!this.canvas) {
    return;
  }
  var on = this.cameraWorks();
  if (this.hint) {
    this.hint.hidden = !on && this.opts.moves !== false;
  }
  this.canvas.style.cursor = on ? '' : 'default';
  this.canvas.style.touchAction = on ? '' : 'auto';
};

FragView.prototype.set = function fvSet(obj) {
  this.setValues(obj);
  this.restart();
};

// Starts the average again and draws.
FragView.prototype.restart = function fvRestart() {
  this.count = 0;
  this.requestDraw();
};

FragView.prototype.showNoGpu = function fvShowNoGpu() {
  if (this.noGpuShown) {
    return;
  }
  this.noGpuShown = true;
  var note = document.createElement('div');
  note.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:20px;color:var(--muted);font-size:14px';
  note.textContent = 'This live picture needs a browser with WebGPU (a recent Chrome, Edge or Safari).';
  this.host.appendChild(note);
};

FragView.prototype.changed = function fvChanged() {
  this.restart();
  if (this.onCamera) {
    this.onCamera(this.cam);
  }
};

FragView.prototype.bindEvents = function fvBindEvents() {
  var self = this;
  function down(e) {
    if (!self.cameraWorks()) {
      return;
    }
    self.drag = { x: e.clientX, y: e.clientY, yaw: self.cam.yaw, pitch: self.cam.pitch };
    self.canvas.setPointerCapture(e.pointerId);
  }
  function move(e) {
    if (!self.drag) {
      return;
    }
    var s = self.opts.look ? 0.004 : 0.006;
    var up = self.opts.look ? 1 : 1;
    self.cam.yaw = self.drag.yaw - (e.clientX - self.drag.x) * s * (self.opts.look ? -1 : 1);
    self.cam.pitch = fvClamp(self.drag.pitch + (e.clientY - self.drag.y) * s * up, -1.55, 1.55);
    self.changed();
  }
  function release() {
    self.drag = null;
  }
  function wheel(e) {
    if (self.opts.look || !self.cameraWorks()) {
      return;
    }
    e.preventDefault();
    self.cam.dist = fvClamp(self.cam.dist * Math.exp(e.deltaY * 0.0012), self.cam0.minDist, self.cam0.maxDist);
    self.changed();
  }
  function dbl() {
    if (!self.cameraWorks()) {
      return;
    }
    self.cam.yaw = self.cam0.yaw;
    self.cam.pitch = self.cam0.pitch;
    self.cam.dist = self.cam0.dist;
    self.changed();
  }
  this.canvas.addEventListener('pointerdown', down);
  this.canvas.addEventListener('pointermove', move);
  this.canvas.addEventListener('pointerup', release);
  this.canvas.addEventListener('pointercancel', release);
  this.canvas.addEventListener('wheel', wheel, { passive: false });
  this.canvas.addEventListener('dblclick', dbl);
};

function fvClamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

// Orbiting camera: at dist from the origin, looking at it. With look: at the origin, looking along yaw and pitch
// (yaw 0 looks along -z, as the orbiting camera does).
FragView.prototype.basis = function fvBasis() {
  var c = this.cam;
  var cp = Math.cos(c.pitch);
  var out = [cp * Math.sin(c.yaw), Math.sin(c.pitch), cp * Math.cos(c.yaw)];
  var fwd = [-out[0], -out[1], -out[2]];
  var right = fvCross(fwd, [0, 1, 0]);
  var l = Math.hypot(right[0], right[1], right[2]);
  right = [right[0] / l, right[1] / l, right[2] / l];
  var d = this.opts.look ? 0 : c.dist;
  return { pos: [out[0] * d, out[1] * d, out[2] * d], right: right, up: fvCross(right, fwd), fwd: fwd };
};

FragView.prototype.resize = function fvResize() {
  var w = this.host.clientWidth || 600;
  this.host.style.height = Math.round(w / this.aspect) + 'px';
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  var W = Math.min(Math.round(w * dpr * (this.opts.scale || 1)), this.maxWidth);
  var H = Math.round(W / this.aspect);
  if (W !== this.W || H !== this.H) {
    this.W = W;
    this.H = H;
    this.canvas.width = W;
    this.canvas.height = H;
    if (this.gpu) {
      this.makeTarget();
    }
  }
  this.restart();
};

FragView.prototype.shaderCode = function fvShaderCode() {
  var s = 'struct U {\n  resX: f32, resY: f32, time: f32, frame: f32, tanHalf: f32, aspect: f32, basePad0: f32, basePad1: f32,\n' +
    '  camPos: vec3f, p0: f32, camRight: vec3f, p1: f32, camUp: vec3f, p2: f32, camFwd: vec3f, p3: f32,\n';
  var i;
  for (i = 0; i < this.names.length; i++) {
    s += '  ' + this.names[i] + ': f32,\n';
  }
  s += '};\n@group(0) @binding(0) var<uniform> u: U;\n\n';
  s += FV_LIB + '\n\n' + this.opts.code + '\n\n';
  s += '@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {\n' +
    '  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, 1.0 - f32(i & 2u) * 2.0, 0.0, 1.0);\n}\n' +
    '@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {\n' +
    '  let ndc = vec2f(p.x / u.resX * 2.0 - 1.0, 1.0 - p.y / u.resY * 2.0);\n' +
    '  return vec4f(shade(ndc, p.xy), 1.0);\n}\n';
  return s;
};

FragView.prototype.initGpu = function fvInitGpu() {
  if (this.gpu) {
    return;
  }
  var device = FV.device;
  var ctx = this.canvas.getContext('webgpu');
  ctx.configure({ device: device, format: FV.format, alphaMode: 'opaque' });
  var mod = device.createShaderModule({ code: this.shaderCode() });
  var blend = {
    color: { srcFactor: 'constant', dstFactor: 'one-minus-constant', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'zero', operation: 'add' }
  };
  this.size = 24 + this.names.length;
  while (this.size % 4 !== 0) {
    this.size++;
  }
  this.gpu = {
    ctx: ctx,
    pipe: device.createRenderPipeline({
      layout: 'auto', vertex: { module: mod, entryPoint: 'vs' },
      fragment: { module: mod, entryPoint: 'fs', targets: [{ format: 'rgba16float', blend: blend }] },
      primitive: { topology: 'triangle-list' }
    }),
    ubuf: device.createBuffer({ size: this.size * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    sbuf: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  };
  this.gpu.bind = device.createBindGroup({
    layout: this.gpu.pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.gpu.ubuf } }]
  });
  this.makeTarget();
  this.restart();
};

FragView.prototype.makeTarget = function fvMakeTarget() {
  var g = this.gpu;
  if (g.tex) {
    g.tex.destroy();
  }
  g.tex = FV.device.createTexture({
    size: [this.W, this.H], format: 'rgba16float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
  });
  g.showBind = FV.device.createBindGroup({
    layout: FV.show.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: g.tex.createView() }, { binding: 1, resource: { buffer: g.sbuf } }]
  });
};

FragView.prototype.requestDraw = function fvRequestDraw() {
  if (this.pending || !this.gpu || !this.onScreen) {
    return;
  }
  this.pending = true;
  requestAnimationFrame(this.frameBound);
};

// fn(seconds) runs before every frame, until it returns false.
FragView.prototype.animate = function fvAnimate(fn) {
  this.animFn = fn;
  this.requestDraw();
};

FragView.prototype.frame = function fvFrame(t) {
  this.pending = false;
  if (!this.gpu || !this.onScreen) {
    return;
  }
  var again = false;
  if (this.animFn) {
    this.count = this.accumulate > 1 ? this.count : 0;
    if (this.animFn(t / 1000) === false) {
      this.animFn = null;
    } else {
      again = true;
    }
  }
  this.render();
  if (this.accumulate > 1 && this.count < this.accumulate) {
    again = true;
  }
  if (again) {
    this.requestDraw();
  }
};

FragView.prototype.render = function fvRender() {
  var g = this.gpu;
  var q = FV.device.queue;
  var B = this.basis();
  var d = new Float32Array(this.size);
  var base = [this.W, this.H, this.time, this.count, Math.tan(this.cam.fov * Math.PI / 360), this.W / this.H, 0, 0];
  var vecs = [B.pos, B.right, B.up, B.fwd];
  var i;
  for (i = 0; i < 8; i++) {
    d[i] = base[i];
  }
  for (i = 0; i < 4; i++) {
    d[8 + i * 4] = vecs[i][0];
    d[9 + i * 4] = vecs[i][1];
    d[10 + i * 4] = vecs[i][2];
  }
  for (i = 0; i < this.names.length; i++) {
    d[24 + i] = this.v[this.names[i]];
  }
  q.writeBuffer(g.ubuf, 0, d);
  q.writeBuffer(g.sbuf, 0, new Float32Array([this.exposure, this.tone, 0, 0]));
  var weight = this.accumulate > 1 ? 1 / (this.count + 1) : 1;
  if (this.blendFloor && this.count > 0) {
    weight = Math.max(weight, this.blendFloor);
  }
  var enc = FV.device.createCommandEncoder();
  var pass = enc.beginRenderPass({
    colorAttachments: [{ view: g.tex.createView(), loadOp: 'load', storeOp: 'store' }]
  });
  pass.setPipeline(g.pipe);
  pass.setBindGroup(0, g.bind);
  pass.setBlendConstant([weight, weight, weight, 1]);
  pass.draw(3);
  pass.end();
  var sp = enc.beginRenderPass({
    colorAttachments: [{ view: g.ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }]
  });
  sp.setPipeline(FV.show);
  sp.setBindGroup(0, g.showBind);
  sp.draw(3);
  sp.end();
  q.submit([enc.finish()]);
  this.count++;
  if (this.onFrame) {
    this.onFrame(this.count);
  }
};

// Milliseconds per frame, from n frames drawn as fast as possible.
FragView.prototype.timeIt = function fvTimeIt(n, fn) {
  if (!this.gpu) {
    return;
  }
  var t0 = performance.now();
  var i;
  for (i = 0; i < n; i++) {
    this.render();
  }
  function finished() {
    fn((performance.now() - t0) / n);
  }
  FV.device.queue.onSubmittedWorkDone().then(finished);
};
