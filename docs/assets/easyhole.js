/* Pictures of a black hole with a thin glowing disk, calculated on the processor (no graphics card needed).
   Used by the introduction. Lengths in radii of the hole (r_s = 1). The camera is so far away that its rays are parallel.

   One path table does the work: every ray stays in one plane, so its distance r depends only on how far it aims past
   the hole (b) and on the angle phi around the hole. A flat disk cuts this plane at phi1, phi1 + 180 degrees, ... */

var EH_BC = 1.5 * Math.sqrt(3);   // rays that aim closer than this are caught
var EH_ROWS = 700;                // rows of the table on each side of EH_BC
var EH_LOG = 12;                  // range of the logarithmic spacing
var EH_NEAR = 1e-4;
var EH_DPHI = 0.02;
var EH_COLS = 480;                // a bit more than one and a half turns
var EH_SKY = 14;                  // the stars are on a large ball with this radius around the hole
var EH_TEX_W = 512;
var EH_TEX_H = 128;

// What a pixel shows: the near side of the disk, its far side from above, the far side from below, the thin ring.
var EH_FRONT = 0;
var EH_FAR = 1;
var EH_UNDER = 2;
var EH_RING = 3;
var EH_COLORS = [[0.36, 0.64, 0.90], [0.98, 0.56, 0.25], [0.24, 0.74, 0.46], [0.70, 0.50, 1.0]];

var ehPaths = null;
var ehEnds = null;      // the angle at which a ray that gets away meets the ball of stars
var ehGas = null;

function ehAimOfRow(i) {
  if (i < EH_ROWS) {
    return EH_BC * (1 - Math.exp(-EH_LOG * i / EH_ROWS));
  }
  return EH_BC + EH_NEAR * (Math.exp(EH_LOG * (i - EH_ROWS) / EH_ROWS) - 1) + 1e-7;
}

function ehRowOfAim(b) {
  if (b < EH_BC) {
    return Math.min(EH_ROWS - 1, -Math.log(1 - b / EH_BC) * EH_ROWS / EH_LOG);
  }
  return Math.min(2 * EH_ROWS - 1.001, EH_ROWS + Math.log(1 + (b - EH_BC) / EH_NEAR) * EH_ROWS / EH_LOG);
}

// u = 1 / r for all rays and angles: RK4 for u'' = 1.5 u^2 - u.
function ehBuildPaths() {
  ehPaths = new Float32Array(2 * EH_ROWS * EH_COLS);
  ehEnds = new Float32Array(2 * EH_ROWS);
  var d = EH_DPHI;
  var i;
  var j;
  for (i = 0; i < 2 * EH_ROWS; i++) {
    var u = 0;
    var w = 1 / Math.max(ehAimOfRow(i), 1e-4);
    var state = 0;            // 1: fell in, 2: got away
    for (j = 0; j < EH_COLS; j++) {
      ehPaths[i * EH_COLS + j] = state === 1 ? 2 : u;
      if (state === 0) {
        var k1 = 1.5 * u * u - u;
        var u2 = u + 0.5 * d * w;
        var w2 = w + 0.5 * d * k1;
        var k2 = 1.5 * u2 * u2 - u2;
        var u3 = u + 0.5 * d * w2;
        var w3 = w + 0.5 * d * k2;
        var k3 = 1.5 * u3 * u3 - u3;
        var u4 = u + d * w3;
        var w4 = w + d * k3;
        var k4 = 1.5 * u4 * u4 - u4;
        var next = u + d / 6 * (w + 2 * w2 + 2 * w3 + w4);
        w += d / 6 * (k1 + 2 * k2 + 2 * k3 + k4);
        if (next >= 1) {
          state = 1;
        } else if (next <= 0) {
          state = 2;
        }
        if (next < 1 / EH_SKY && u >= 1 / EH_SKY) {
          ehEnds[i] = d * (j + (u - 1 / EH_SKY) / (u - next));
        }
        u = next;
      } else if (state === 2) {
        u = Math.max(u + d * w, -0.5);
      }
    }
  }
}

function ehRand(seed) {
  var s = Math.sin(seed * 127.1 + 11.7) * 43758.5453;
  return s - Math.floor(s);
}

function ehNoise(x, y, wrap, seed) {
  var x0 = Math.floor(x);
  var y0 = Math.floor(y);
  var fx = x - x0;
  var fy = y - y0;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  var xa = ((x0 % wrap) + wrap) % wrap;
  var xb = (xa + 1) % wrap;
  var a = ehRand(xa + 57 * y0 + seed);
  var b = ehRand(xb + 57 * y0 + seed);
  var c = ehRand(xa + 57 * (y0 + 1) + seed);
  var e = ehRand(xb + 57 * (y0 + 1) + seed);
  return (a + (b - a) * fx) * (1 - fy) + (c + (e - c) * fx) * fy;
}

// The streaks of the gas: once around the disk in x, from the inner to the outer edge in y.
function ehBuildGas() {
  ehGas = new Float32Array(EH_TEX_W * EH_TEX_H);
  var x;
  var y;
  for (y = 0; y < EH_TEX_H; y++) {
    for (x = 0; x < EH_TEX_W; x++) {
      var s = x / EH_TEX_W;
      var t = y / EH_TEX_H;
      var v = 0.45 * ehNoise(s * 5, t * 9, 5, 3) + 0.30 * ehNoise(s * 10, t * 22, 10, 71) + 0.25 * ehNoise(s * 18, t * 50, 18, 191);
      ehGas[y * EH_TEX_W + x] = Math.min(1, Math.max(0, (v - 0.25) / 0.5));
    }
  }
}

function ehGasAt(turn, t) {
  var x = (turn - Math.floor(turn)) * EH_TEX_W;
  var y = Math.min(EH_TEX_H - 1.001, Math.max(0, t * EH_TEX_H));
  var x0 = Math.floor(x) % EH_TEX_W;
  var y0 = Math.floor(y);
  var x1 = (x0 + 1) % EH_TEX_W;
  var fx = x - Math.floor(x);
  var fy = y - y0;
  var a = ehGas[y0 * EH_TEX_W + x0];
  var b = ehGas[y0 * EH_TEX_W + x1];
  var c = ehGas[(y0 + 1) * EH_TEX_W + x0];
  var e = ehGas[(y0 + 1) * EH_TEX_W + x1];
  return (a + (b - a) * fx) * (1 - fy) + (c + (e - c) * fx) * fy;
}

function ehPrepare() {
  if (!ehPaths) {
    ehBuildPaths();
    ehBuildGas();
  }
}

// Calculates a picture of w x h pixels into a Float32Array with 3 numbers per pixel (light, not yet a screen color).
// o.span:     width of the picture in radii of the hole
// o.tilt:     0 = from straight above the disk, 90 = from its edge, in degrees
// o.straight: true = light flies in straight lines
// o.look:     'gas' (default), 'map' (one color for each part), or the number of one part, which is lit alone
// o.beam:     true = the side that comes toward us is brighter
// o.rIn, o.rOut: edges of the disk
// o.noDisk:   true = the hole alone
// o.noHole:   true = only the sky
// o.fall:     how fast the gas gets darker with the distance (default 2.5)
// o.sky:      a picture of the stars from ehNightSky
// o.roll:     turns the camera, in degrees
// o.midX, o.midY: the middle of the picture, for a close-up
function ehTrace(w, h, o) {
  ehPrepare();
  var out = new Float32Array(3 * w * h);
  var tilt = Math.min(o.tilt === undefined ? 80 : o.tilt, 89.7) * Math.PI / 180;
  var ci = Math.cos(tilt);
  var si = Math.sin(tilt);
  var roll = (o.roll || 0) * Math.PI / 180;
  var cr = Math.cos(roll);
  var sr = Math.sin(roll);
  var rIn = o.rIn || 3;
  var rOut = o.rOut || 9;
  var scale = o.span / w;
  var look = o.look === undefined ? 'gas' : o.look;
  var sky = o.sky;
  var fall = o.fall || 2.5;
  var seen = [0, 0, 0];
  var mx = o.midX || 0;
  var my = o.midY || 0;
  var px;
  var py;
  for (py = 0; py < h; py++) {
    for (px = 0; px < w; px++) {
      var xs = (px + 0.5 - w / 2) * scale + mx;
      var ys = (h / 2 - py - 0.5) * scale + my;
      var x = cr * xs + sr * ys;
      var y = -sr * xs + cr * ys;
      var b = Math.sqrt(x * x + y * y) + 1e-9;
      var row = o.straight ? 0 : ehRowOfAim(b);
      var i0 = Math.floor(row);
      var fr = row - i0;
      var R = 0;
      var G = 0;
      var B = 0;
      var through = 1;
      var k;
      var phi1 = Math.atan2(ci, -si * y / b);
      for (k = 0; k < 3 && !o.noDisk; k++) {
        var phi = phi1 + k * Math.PI;
        var u;
        if (o.straight) {
          if (k > 0 || (b < 1 && phi > Math.asin(b))) {
            break;
          }
          u = Math.sin(phi) / b;
        } else {
          var col = phi / EH_DPHI;
          var j0 = Math.floor(col);
          if (j0 >= EH_COLS - 1) {
            break;
          }
          var fc = col - j0;
          var n0 = i0 * EH_COLS + j0;
          var n1 = n0 + (i0 === EH_ROWS - 1 ? 0 : EH_COLS);
          u = (ehPaths[n0] * (1 - fc) + ehPaths[n0 + 1] * fc) * (1 - fr) + (ehPaths[n1] * (1 - fc) + ehPaths[n1 + 1] * fc) * fr;
        }
        if (u <= 0 || u > 1) {
          if (u > 1) {
            break;
          }
          continue;
        }
        var r = 1 / u;
        if (r < rIn || r > rOut) {
          continue;
        }
        // the place on the disk: one axis to the right, the other one away from the camera
        var cp = Math.cos(phi);
        var sp = Math.sin(phi);
        var ax = sp * x / b;
        var ay = sp * y / b * ci - cp * si;
        var t = (r - rIn) / (rOut - rIn);
        var turn = Math.atan2(ay, ax) / (2 * Math.PI);
        var gas = ehGasAt(turn + 0.30 * Math.log(r), t);
        var edge = Math.min(1, (r - rIn) / 0.12) * Math.min(1, (1 - t) / 0.30);
        var cover = Math.min(1, edge * (1.15 - 0.35 * t * (1 - gas)));
        var part = k === 0 ? (cp > 0 ? EH_FRONT : EH_FAR) : (k === 1 && cp < 0 ? EH_UNDER : EH_RING);
        var e0;
        var e1;
        var e2;
        if (look === 'gas') {
          var light = 7.5 * Math.pow(rIn / r, fall) * (0.22 + 1.0 * gas * gas);
          e0 = light;
          e1 = light * 0.44;
          e2 = light * 0.155;
          if (o.beam) {
            // the gas on circles: energy of the light at the camera / at the gas
            var g = Math.sqrt(1 - 1.5 / r) / (1 + Math.sqrt(0.5 / (r * r * r)) * x * si);
            var g4 = g * g * g * g * 1.5;
            e0 *= g4;
            e1 *= g4 * Math.pow(g, 0.7);
            e2 *= g4 * Math.pow(g, 1.6);
          }
        } else {
          var shade = 0.45 + 0.75 * gas;
          var c = EH_COLORS[part];
          if (look !== 'map' && look !== part) {
            c = [0.16, 0.16, 0.17];
          }
          e0 = c[0] * shade;
          e1 = c[1] * shade;
          e2 = c[2] * shade;
        }
        R += through * cover * e0;
        G += through * cover * e1;
        B += through * cover * e2;
        through *= 1 - cover;
        if (through < 0.01) {
          break;
        }
      }
      if (sky && through > 0.01) {
        var turnTo = 0;
        if (o.straight) {
          turnTo = (b > 1 || o.noHole) && b < EH_SKY ? Math.PI - Math.asin(b / EH_SKY) : 0;
        } else if (b > EH_BC) {
          turnTo = ehEnds[i0] * (1 - fr) + ehEnds[Math.min(i0 + 1, 2 * EH_ROWS - 1)] * fr;
        }
        if (turnTo > 0) {
          ehSkyAt(sky, Math.sin(turnTo) * xs / b, Math.sin(turnTo) * ys / b, -Math.cos(turnTo), seen);
          R += through * seen[0];
          G += through * seen[1];
          B += through * seen[2];
        }
      }
      var at = 3 * (py * w + px);
      out[at] = R;
      out[at + 1] = G;
      out[at + 2] = B;
    }
  }
  return out;
}

function ehBlurLine(src, dst, n, step, start, rad) {
  var c;
  var i;
  var norm = 1 / (2 * rad + 1);
  for (c = 0; c < 3; c++) {
    var s = 0;
    for (i = -rad; i <= rad; i++) {
      s += (i >= 0 && i < n) ? src[start + i * step + c] : 0;
    }
    for (i = 0; i < n; i++) {
      dst[start + i * step + c] = s * norm;
      if (i + rad + 1 < n) {
        s += src[start + (i + rad + 1) * step + c];
      }
      if (i - rad >= 0) {
        s -= src[start + (i - rad) * step + c];
      }
    }
  }
}

// Almost a Gaussian blur: three box blurs in each direction. sigma in pixels.
function ehBlur(buf, w, h, sigma) {
  var rad = Math.max(1, Math.round(0.5 * (Math.sqrt(4 * sigma * sigma + 1) - 1)));
  var a = new Float32Array(buf);
  var b = new Float32Array(buf.length);
  var pass;
  var i;
  for (pass = 0; pass < 3; pass++) {
    for (i = 0; i < h; i++) {
      ehBlurLine(a, b, w, 3, 3 * i * w, rad);
    }
    for (i = 0; i < w; i++) {
      ehBlurLine(b, a, h, 3 * w, 3 * i, rad);
    }
  }
  return a;
}

// Adds the glow that bright light makes in an eye or a lens. The glow is soft, so a quarter of the size is enough for it.
function ehGlow(buf, w, h, sigma, amount) {
  if (amount <= 0) {
    return;
  }
  var q = 4;
  var sw = Math.ceil(w / q);
  var sh = Math.ceil(h / q);
  var small = new Float32Array(3 * sw * sh);
  var x;
  var y;
  var c;
  for (y = 0; y < h; y++) {
    for (x = 0; x < w; x++) {
      var to = 3 * ((y >> 2) * sw + (x >> 2));
      var from = 3 * (y * w + x);
      small[to] += buf[from] / (q * q);
      small[to + 1] += buf[from + 1] / (q * q);
      small[to + 2] += buf[from + 2] / (q * q);
    }
  }
  small = ehBlur(small, sw, sh, sigma / q);
  for (y = 0; y < h; y++) {
    var gy = Math.min(sh - 1.001, Math.max(0, (y + 0.5) / q - 0.5));
    var y0 = Math.floor(gy);
    var fy = gy - y0;
    for (x = 0; x < w; x++) {
      var gx = Math.min(sw - 1.001, Math.max(0, (x + 0.5) / q - 0.5));
      var x0 = Math.floor(gx);
      var fx = gx - x0;
      var s = 3 * (y0 * sw + x0);
      var at = 3 * (y * w + x);
      for (c = 0; c < 3; c++) {
        buf[at + c] += amount * ((small[s + c] * (1 - fx) + small[s + 3 + c] * fx) * (1 - fy) +
          (small[s + 3 * sw + c] * (1 - fx) + small[s + 3 * sw + 3 + c] * fx) * fy);
      }
    }
  }
}

// Light to screen color, 4 bytes per pixel. flat: true for the colored maps.
function ehToBytes(buf, bytes, flat) {
  var n = buf.length / 3;
  var i;
  var c;
  for (i = 0; i < n; i++) {
    for (c = 0; c < 3; c++) {
      var v = buf[3 * i + c];
      v = flat ? Math.min(1, v) : Math.pow(1 - Math.exp(-v), 0.85);
      bytes[4 * i + c] = Math.round(255 * v);
    }
    bytes[4 * i + 3] = 255;
  }
}

// A night sky with the band of the Milky Way, for o.sky. The band is the equator of the map, size pixels long.
function ehNightSky(size) {
  var H = size >> 1;
  var data = new Float32Array(3 * size * H);
  var x;
  var y;
  var i;
  for (y = 0; y < H; y++) {
    var lat = 0.5 - (y + 0.5) / H;
    var up = lat * 180 / 7;
    for (x = 0; x < size; x++) {
      var s = x / size;
      var at = 3 * (y * size + x);
      var band = Math.exp(-up * up);
      if (band > 0.004) {
        var cloud = 0.6 * ehNoise(s * 40, lat * 30 + 50, 40, 5) + 0.4 * ehNoise(s * 110, lat * 80 + 90, 110, 31);
        var dust = ehNoise(s * 30, lat * 60 + 70, 30, 77);
        var rift = (up - 0.8 * (ehNoise(s * 14, 3.5, 14, 9) - 0.5)) * 3.2;
        band *= 0.35 + 1.1 * cloud;
        band *= 1 - 0.85 * Math.exp(-rift * rift) * Math.min(1, dust * 1.7);
      }
      data[at] = 0.030 + 0.80 * band;
      data[at + 1] = 0.045 + 0.68 * band;
      data[at + 2] = 0.100 + 0.66 * band;
    }
  }
  for (i = 0; i < 9000; i++) {
    var sx = Math.floor(ehRand(i * 3.1 + 1) * (size - 2));
    var sy = Math.floor((0.5 + 0.47 * (2 * ehRand(i * 7.7 + 2) - 1)) * (H - 2));
    var power = 0.25 + 3 * Math.pow(ehRand(i * 1.3 + 3), 9);
    var warm = ehRand(i * 5.9 + 4);
    var q = 3 * (sy * size + sx);
    data[q] += power * (0.7 + 0.3 * warm);
    data[q + 1] += power * 0.85;
    data[q + 2] += power * (1.1 - 0.4 * warm);
  }
  return { data: data, size: size };
}

// The light of the sky in a direction: x to the right, y up, z away from the camera. The band is a little slanted,
// and it passes a little above the hole.
function ehSkyAt(sky, x, y, z, out) {
  var a = 0.956 * x + 0.292 * y;
  var b = -0.292 * x + 0.956 * y;
  var up = 0.990 * b - 0.139 * z;
  var on = 0.139 * b + 0.990 * z;
  var W = sky.size;
  var H = W >> 1;
  var tx = (Math.atan2(a, on) / (2 * Math.PI) + 0.5) * W - 0.5;
  var ty = (0.5 - Math.asin(Math.max(-1, Math.min(1, up))) / Math.PI) * H - 0.5;
  tx = (tx + W) % W;
  ty = Math.max(0, Math.min(H - 1.001, ty));
  var x0 = Math.floor(tx);
  var y0 = Math.floor(ty);
  var fx = tx - x0;
  var fy = ty - y0;
  var x1 = (x0 + 1) % W;
  var c;
  for (c = 0; c < 3; c++) {
    out[c] = (sky.data[3 * (y0 * W + x0) + c] * (1 - fx) + sky.data[3 * (y0 * W + x1) + c] * fx) * (1 - fy) +
      (sky.data[3 * ((y0 + 1) * W + x0) + c] * (1 - fx) + sky.data[3 * ((y0 + 1) * W + x1) + c] * fx) * fy;
  }
}

// The thin rings are narrower than a pixel. So every pixel near the edge of the shadow gets 16 rays instead of one.
function ehSmoothRings(buf, w, h, o) {
  var n = 4;
  var scale = o.span / w;
  var wide = 0.05 + scale;
  var one = Object.assign({}, o, { span: scale });
  var x;
  var y;
  var i;
  for (y = 0; y < h; y++) {
    for (x = 0; x < w; x++) {
      one.midX = (x + 0.5 - w / 2) * scale + (o.midX || 0);
      one.midY = (h / 2 - y - 0.5) * scale + (o.midY || 0);
      if (Math.abs(Math.sqrt(one.midX * one.midX + one.midY * one.midY) - EH_BC) > wide) {
        continue;
      }
      var part = ehTrace(n, n, one);
      var at = 3 * (y * w + x);
      buf[at] = 0;
      buf[at + 1] = 0;
      buf[at + 2] = 0;
      for (i = 0; i < part.length; i++) {
        buf[at + i % 3] += part[i] / (n * n);
      }
    }
  }
}

// Draws a picture into a canvas that is cssW pixels wide on the page. fine: pixels of the picture per page pixel.
// o.glow: how much glow (0 = none). o.blur: blurs the whole picture, in radii of the hole. o.gain: makes it brighter.
function ehShow(canvas, cssW, aspect, o, fine) {
  var w = Math.max(2, Math.round(cssW * fine));
  var h = Math.max(2, Math.round(cssW * fine / aspect));
  var buf = ehTrace(w, h, o);
  if (fine >= 1 && !o.straight && !o.blur) {
    ehSmoothRings(buf, w, h, o);
  }
  var flat = o.look !== undefined && o.look !== 'gas';
  var i;
  if (o.blur) {
    buf = ehBlur(buf, w, h, o.blur * w / o.span);
  } else if (!flat) {
    ehGlow(buf, w, h, 0.4 * w / o.span, o.glow === undefined ? 0.45 : o.glow);
  }
  if (o.gain) {
    for (i = 0; i < buf.length; i++) {
      buf[i] *= o.gain;
    }
  }
  canvas.width = w;
  canvas.height = h;
  var ctx = canvas.getContext('2d');
  var img = ctx.createImageData(w, h);
  ehToBytes(buf, img.data, flat);
  ctx.putImageData(img, 0, 0);
}
