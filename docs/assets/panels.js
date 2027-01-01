/* panels.js: static drawings of worked examples, on top of figures.js. A drawing is a row of panels, side by side.
   pnViews: panels that show a piece of the plane, all at one scale, so lengths can be compared by eye.
   pnBoxes: plain boxes in pixels, for graphs with fgAxes. Both set the height of the svg themselves. */

var PN_TITLE_H = 28;

// spans: the range of x in each panel. All panels show the heights y0 to y1.
function pnViews(svg, spans, y0, y1, gap) {
  var W = Math.max(200, svg.parentNode.clientWidth || 600);
  var total = 0;
  var i;
  for (i = 0; i < spans.length; i++) {
    total += spans[i][1] - spans[i][0];
  }
  var unit = (W - gap * (spans.length - 1)) / total;
  fgSetup(svg, W / (PN_TITLE_H + (y1 - y0) * unit));
  var views = [];
  var left = 0;
  for (i = 0; i < spans.length; i++) {
    views.push({
      unit: unit, ox: left - spans[i][0] * unit, oy: PN_TITLE_H + y1 * unit,
      x0: spans[i][0], x1: spans[i][1], y0: y0, y1: y1
    });
    left += (spans[i][1] - spans[i][0]) * unit + gap;
  }
  return views;
}

// shares: relative widths. h: height of the boxes. Leaves room for a title above and tick labels around each box.
function pnBoxes(svg, shares, h, gap) {
  var W = Math.max(200, svg.parentNode.clientWidth || 600);
  var total = 0;
  var i;
  for (i = 0; i < shares.length; i++) {
    total += shares[i];
  }
  fgSetup(svg, W / (PN_TITLE_H + h + 40));
  var boxes = [];
  var left = 0;
  for (i = 0; i < shares.length; i++) {
    var w = (W - gap * (shares.length - 1)) * shares[i] / total;
    boxes.push({ x: left + 40, y: PN_TITLE_H + 4, w: w - 52, h: h, left: left });
    left += w + gap;
  }
  return boxes;
}

function pnX(v, x) {
  return v.ox + x * v.unit;
}

function pnY(v, y) {
  return v.oy - y * v.unit;
}

function pnLine(svg, v, x1, y1, x2, y2, color, width, attrs) {
  return fgLine(svg, pnX(v, x1), pnY(v, y1), pnX(v, x2), pnY(v, y2), color, width, attrs);
}

function pnArrow(svg, v, x1, y1, x2, y2, color, width, head, opacity) {
  var g = fgArrow(svg, pnX(v, x1), pnY(v, y1), pnX(v, x2), pnY(v, y2), color, width, head);
  if (opacity) {
    g.setAttribute('opacity', opacity);
  }
  return g;
}

// Polyline through points of the plane; attrs as for fgPath.
function pnPath(svg, v, pts, attrs) {
  var out = [];
  var i;
  for (i = 0; i < pts.length; i++) {
    out.push([pnX(v, pts[i][0]), pnY(v, pts[i][1])]);
  }
  return fgPath(svg, out, attrs);
}

// A label at (x, y) of the panel, moved by (dx, dy) pixels.
function pnLabel(svg, v, x, y, dx, dy, str, color, size, anchor, weight) {
  return fgText(svg, pnX(v, x) + dx, pnY(v, y) + dy, str, { fill: color, size: size, anchor: anchor, weight: weight, halo: true });
}

function pnDot(svg, v, x, y, radius, color) {
  return fgCircle(svg, pnX(v, x), pnY(v, y), radius, { fill: color });
}

// The title of a panel (from pnViews) or of a box (from pnBoxes). A box made by hand has no left: its title starts at 0.
function pnTitle(svg, v, str, color) {
  var x = v.left || 0;
  if (v.left === undefined && v.ox !== undefined) {
    x = pnX(v, v.x0);
  }
  fgText(svg, x, 17, str, { fill: color, size: 14.5, weight: 700 });
}

// Squares with sides of 1, or of the given step.
function pnPaper(svg, v, step) {
  var s = step || 1;
  var i;
  for (i = Math.ceil(v.x0 / s - 1e-9); i * s <= v.x1 + 1e-9; i++) {
    pnLine(svg, v, i * s, v.y0, i * s, v.y1, 'var(--faint)', 1, { opacity: 0.5 });
  }
  for (i = Math.ceil(v.y0 / s - 1e-9); i * s <= v.y1 + 1e-9; i++) {
    pnLine(svg, v, v.x0, i * s, v.x1, i * s, 'var(--faint)', 1, { opacity: 0.5 });
  }
}

// Pixel points on a circle around the origin (or around c), from angle a0 to a1, for fgPath.
function pnArc(v, r, a0, a1, c) {
  var cx = c ? c[0] : 0;
  var cy = c ? c[1] : 0;
  var pts = [];
  var i;
  for (i = 0; i <= 60; i++) {
    var a = a0 + (a1 - a0) * i / 60;
    pts.push([pnX(v, cx + r * Math.cos(a)), pnY(v, cy + r * Math.sin(a))]);
  }
  return pts;
}

// A unit ball cut through its axis and seen from the side: the part of it that lies inside the panel.
function pnBall(svg, v) {
  var ball = pnArc(v, 1, Math.asin(Math.max(-1, v.y0)), Math.acos(Math.max(-1, v.x0)));
  var area = ball.slice();
  area.push([pnX(v, v.x0), pnY(v, v.y0)]);
  fgPath(svg, area, { close: true, fill: 'var(--muted)', fillOpacity: 0.1, stroke: 'none', width: 0 });
  fgPath(svg, ball, { stroke: 'var(--muted)', width: 1.8 });
  pnLine(svg, v, 0, v.y0, 0, v.y1, 'var(--muted)', 1.3, { dash: '6 4' });
  pnLabel(svg, v, 0, v.y1, -8, 14, 'axis', 'var(--muted)', 13, 'end');
}

// A graph in a box from pnBoxes: title, axes, and the two scales as x and y.
function pnGraph(svg, box, title, x0, x1, y0, y1, xTicks, yTicks, xLabel, color) {
  var s = { x: fgScale(x0, x1, box.x, box.x + box.w), y: fgScale(y0, y1, box.y + box.h, box.y) };
  pnTitle(svg, box, title, color || 'var(--ink)');
  fgAxes(svg, box, s.x, s.y, { xTicks: xTicks, yTicks: yTicks, xFmt: pnMinus, yFmt: pnMinus, xLabel: xLabel });
  return s;
}

function pnMinus(v) {
  return String(v).replace('-', '−');
}

// Pixel points of the curve f from a to b, for fgPath.
function pnCurve(s, f, a, b) {
  var pts = [];
  var i;
  for (i = 0; i <= 100; i++) {
    var x = a + (b - a) * i / 100;
    pts.push([s.x(x), s.y(f(x))]);
  }
  return pts;
}

// The area between the curve and the axis from a to b.
function pnArea(svg, s, f, a, b, color, opacity) {
  var pts = pnCurve(s, f, a, b);
  pts.push([s.x(b), s.y(0)]);
  pts.push([s.x(a), s.y(0)]);
  fgPath(svg, pts, { close: true, fill: color, fillOpacity: opacity, stroke: 'none', width: 0 });
}

// A bold label at the place (x, y) of a graph, moved by (dx, dy) pixels.
function pnNote(svg, s, x, y, dx, dy, str, color, anchor, size) {
  fgText(svg, s.x(x) + dx, s.y(y) + dy, str, { fill: color, size: size || 14, weight: 700, anchor: anchor, halo: true });
}

// ---------------------------------------------------------------- free drawings: everything in pixels

// Clears the svg and gives it the height h. Returns its width.
function pnFree(svg, h) {
  var W = Math.max(200, svg.parentNode.clientWidth || 600);
  fgSetup(svg, W / h);
  return W;
}

// A bold label.
function pnSay(svg, x, y, str, color, anchor, size) {
  return fgText(svg, x, y, str, { fill: color, size: size || 14, weight: 700, anchor: anchor, halo: true });
}

// A plain remark.
function pnHint(svg, x, y, str, anchor, color) {
  return fgText(svg, x, y, str, { fill: color || 'var(--muted)', size: 13, anchor: anchor, halo: true });
}

// A label on a dark or colored area, without the light edge around the letters.
function pnOn(svg, x, y, str, color, anchor, size) {
  return fgText(svg, x, y, str, { fill: color || '#fff', size: size || 14, weight: 700, anchor: anchor });
}

function pnRect(svg, x, y, w, h, color, opacity) {
  return fgEl('rect', { x: x, y: y, width: Math.max(0, w), height: Math.max(0, h), fill: color, opacity: opacity }, svg);
}

// A rectangle with an edge and without a filling.
function pnFrame(svg, x, y, w, h, color, width) {
  return fgEl('rect', { x: x, y: y, width: w, height: h, fill: 'none', stroke: color, 'stroke-width': width || 1.4 }, svg);
}

// A length: a line from (x1, y1) to (x2, y2) with small marks across its ends.
function pnSpan(svg, x1, y1, x2, y2, color, width) {
  var L = Math.hypot(x2 - x1, y2 - y1) || 1;
  var nx = -(y2 - y1) / L * 5;
  var ny = (x2 - x1) / L * 5;
  fgLine(svg, x1, y1, x2, y2, color, width || 2);
  fgLine(svg, x1 - nx, y1 - ny, x1 + nx, y1 + ny, color, width || 2);
  fgLine(svg, x2 - nx, y2 - ny, x2 + nx, y2 + ny, color, width || 2);
}

// A group that shows only what lies inside the rectangle.
function pnClip(svg, id, x, y, w, h) {
  var clip = fgEl('clipPath', { id: id }, fgEl('defs', {}, svg));
  fgEl('rect', { x: x, y: y, width: w, height: h }, clip);
  return fgEl('g', { 'clip-path': 'url(#' + id + ')' }, svg);
}

// A panel with a scale of its own: unit pixels per length, the origin at the pixel (ox, oy).
function pnOwn(ox, oy, unit) {
  return { unit: unit, ox: ox, oy: oy };
}

// ---------------------------------------------------------------- black holes, with r_s = 1

function pnHole(svg, v, radius) {
  return fgCircle(svg, pnX(v, 0), pnY(v, 0), (radius || 1) * v.unit, { fill: '#000', stroke: 'var(--muted)', width: 1.4 });
}

// A ray of light in its plane. It starts at the distance r0 from the hole, at the angle alpha from the direction to the hole,
// and goes up. side: -1 if it starts to the left of the hole, 1 to the right. It ends at the horizon or at the distance far.
// RK4 for u'' = 1.5 u^2 - u. Returns the points and the values at the end.
function pnLight(r0, alpha, far, side) {
  var u = 1 / r0;
  var w = Math.cos(alpha) / (r0 * Math.sin(alpha));
  var phi = 0;
  var d = 0.004;
  var pts = [[side * r0, 0]];
  while (u < 1 && u * far >= 1 && phi < 40) {
    var k1 = 1.5 * u * u - u;
    var u2 = u + d / 2 * w;
    var w2 = w + d / 2 * k1;
    var k2 = 1.5 * u2 * u2 - u2;
    var u3 = u + d / 2 * w2;
    var w3 = w + d / 2 * k2;
    var k3 = 1.5 * u3 * u3 - u3;
    var u4 = u + d * w3;
    var w4 = w + d * k3;
    var k4 = 1.5 * u4 * u4 - u4;
    u += d / 6 * (w + 2 * w2 + 2 * w3 + w4);
    w += d / 6 * (k1 + 2 * k2 + 2 * k3 + k4);
    phi += d;
    if (u > 0) {
      pts.push([side * Math.cos(phi) / u, Math.sin(phi) / u]);
    }
  }
  return { pts: pts, fell: u >= 1, phi: phi };
}

// Draws the ray with an arrow head at its end, or with a dot if it fell in. up: -1 turns the picture upside down.
// If the panel has edges (x0 to y1), the ray ends where it leaves the panel.
function pnBeam(svg, v, ray, up, color, width, dash) {
  var pts = [];
  var i;
  for (i = 0; i < ray.pts.length; i++) {
    var x = ray.pts[i][0];
    var y = up * ray.pts[i][1];
    if (v.x0 !== undefined && (x < v.x0 || x > v.x1 || y < v.y0 || y > v.y1)) {
      break;
    }
    pts.push([pnX(v, x), pnY(v, y)]);
  }
  var end = pts[pts.length - 1];
  if (ray.fell && pts.length === ray.pts.length) {
    fgPath(svg, pts, { stroke: color, width: width, dash: dash });
    fgCircle(svg, end[0], end[1], width + 2, { fill: color });
    return end;
  }
  // the head replaces the last pixels of the line
  i = pts.length - 1;
  while (i > 0 && Math.hypot(pts[i][0] - end[0], pts[i][1] - end[1]) < 12) {
    i--;
  }
  fgPath(svg, pts.slice(0, i + 1), { stroke: color, width: width, dash: dash });
  fgArrow(svg, pts[i][0], pts[i][1], end[0], end[1], color, width, 11);
  return end;
}
