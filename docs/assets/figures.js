/* figures.js: helpers for the 2D SVG figures. Figures are drawn at their real pixel size and redrawn when
   their box changes size, so text stays readable on phones. Colors are CSS variables (var(--blue) ...),
   so SVG figures follow the theme without a redraw. */

var FG_NS = 'http://www.w3.org/2000/svg';

function fgEl(tag, attrs, parent) {
  var e = document.createElementNS(FG_NS, tag);
  var k;
  if (attrs) {
    for (k in attrs) {
      if (attrs[k] !== undefined && attrs[k] !== null) {
        e.setAttribute(k, attrs[k]);
      }
    }
  }
  if (parent) {
    parent.appendChild(e);
  }
  return e;
}

// Text with a tiny markup: *italic*, _{subscript}, ^{superscript}. Example: '*e*_{r}' or '*r*^{2}'.
function fgText(parent, x, y, str, attrs) {
  var a = attrs || {};
  var t = fgEl('text', {
    x: x, y: y,
    'text-anchor': a.anchor || 'start',
    fill: a.fill || 'var(--ink)',
    'font-size': a.size || 13,
    'font-weight': a.weight,
    'font-style': a.italic ? 'italic' : undefined,
    'dominant-baseline': a.baseline,
    class: a.cls,
    opacity: a.opacity
  }, parent);
  fgTextRuns(t, String(str), a.size || 13);
  if (a.halo) {
    t.setAttribute('paint-order', 'stroke');
    t.setAttribute('stroke', 'var(--card)');
    t.setAttribute('stroke-width', '4');
    t.setAttribute('stroke-linejoin', 'round');
  }
  return t;
}

function fgTextRuns(t, s, size) {
  var i = 0;
  var italic = false;
  var buf = '';
  var pendingDy = 0;
  function flush(dy, small) {
    if (!buf) {
      return;
    }
    var span = fgEl('tspan', {}, t);
    if (italic) {
      span.setAttribute('font-style', 'italic');
    }
    var total = dy + pendingDy;
    if (total) {
      span.setAttribute('dy', total.toFixed(2));
    }
    pendingDy = 0;
    if (small) {
      span.setAttribute('font-size', Math.round(size * 0.74));
    }
    span.textContent = buf;
    buf = '';
  }
  while (i < s.length) {
    var ch = s.charAt(i);
    if (ch === '*') {
      flush(0, false);
      italic = !italic;
      i++;
    } else if ((ch === '_' || ch === '^') && s.charAt(i + 1) === '{') {
      flush(0, false);
      var end = s.indexOf('}', i + 2);
      var dy = ch === '_' ? size * 0.3 : -size * 0.42;
      // *italic* also works inside the script; only its first run moves off the baseline
      var inner = s.slice(i + 2, end);
      var moved = false;
      var k;
      for (k = 0; k < inner.length; k++) {
        if (inner.charAt(k) === '*') {
          if (buf) {
            flush(moved ? 0 : dy, true);
            moved = true;
          }
          italic = !italic;
        } else {
          buf += inner.charAt(k);
        }
      }
      if (buf) {
        flush(moved ? 0 : dy, true);
        moved = true;
      }
      // the next run goes back to the baseline
      if (moved) {
        pendingDy = -dy;
      }
      i = end + 1;
    } else {
      buf += ch;
      i++;
    }
  }
  flush(0, false);
}

// Clears the svg and sizes it to its box: width from the container, height = width / aspect (clamped).
function fgSetup(svg, aspect, opts) {
  var o = opts || {};
  var box = svg.parentNode;
  var W = Math.max(200, Math.round(box.clientWidth || 600));
  var H = Math.round(W / aspect);
  if (o.minH) {
    H = Math.max(H, o.minH);
  }
  if (o.maxH) {
    H = Math.min(H, o.maxH);
  }
  while (svg.firstChild) {
    svg.removeChild(svg.firstChild);
  }
  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  svg.setAttribute('width', W);
  svg.setAttribute('height', H);
  return { W: W, H: H };
}

var fgResizeList = [];
var fgResizePending = false;

function fgFlushResize() {
  fgResizePending = false;
  var i;
  for (i = 0; i < fgResizeList.length; i++) {
    var r = fgResizeList[i];
    var w = r.el.clientWidth;
    if (w !== r.lastW) {
      r.lastW = w;
      r.fn();
    }
  }
}

function fgOnResizeEvent() {
  if (!fgResizePending) {
    fgResizePending = true;
    requestAnimationFrame(fgFlushResize);
  }
}

// Calls fn now and whenever el's width changes.
function fgOnResize(el, fn) {
  var rec = { el: el, fn: fn, lastW: el.clientWidth };
  fgResizeList.push(rec);
  if (fgResizeList.length === 1) {
    if (typeof ResizeObserver !== 'undefined') {
      var ro = new ResizeObserver(fgOnResizeEvent);
      ro.observe(document.body);
    } else {
      window.addEventListener('resize', fgOnResizeEvent);
    }
  }
  fn();
}

function fgLine(parent, x1, y1, x2, y2, stroke, width, attrs) {
  var a = attrs || {};
  return fgEl('line', {
    x1: x1, y1: y1, x2: x2, y2: y2, stroke: stroke || 'var(--ink)', 'stroke-width': width || 1.5,
    'stroke-dasharray': a.dash, 'stroke-linecap': a.cap || 'round', opacity: a.opacity, class: a.cls
  }, parent);
}

// Polyline through [[x, y], ...].
function fgPath(parent, pts, attrs) {
  var a = attrs || {};
  var d = '';
  var i;
  var pen = false;
  for (i = 0; i < pts.length; i++) {
    var p = pts[i];
    if (!p || !isFinite(p[0]) || !isFinite(p[1])) {
      pen = false;
      continue;
    }
    d += (pen ? 'L' : 'M') + p[0].toFixed(2) + ',' + p[1].toFixed(2);
    pen = true;
  }
  if (a.close) {
    d += 'Z';
  }
  return fgEl('path', {
    d: d, fill: a.fill || 'none', stroke: a.stroke || 'var(--ink)', 'stroke-width': a.width || 2,
    'stroke-dasharray': a.dash, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', opacity: a.opacity,
    'fill-opacity': a.fillOpacity, class: a.cls
  }, parent);
}

function fgCircle(parent, x, y, r, attrs) {
  var a = attrs || {};
  return fgEl('circle', {
    cx: x, cy: y, r: r, fill: a.fill || 'var(--ink)', stroke: a.stroke, 'stroke-width': a.width,
    opacity: a.opacity, class: a.cls, 'fill-opacity': a.fillOpacity, 'stroke-dasharray': a.dash
  }, parent);
}

// An arrow from (x1, y1) to (x2, y2) with a filled head.
function fgArrow(parent, x1, y1, x2, y2, color, width, head) {
  var w = width || 2;
  var hl = head || Math.max(8, w * 4);
  var dx = x2 - x1;
  var dy = y2 - y1;
  var L = Math.hypot(dx, dy);
  var g = fgEl('g', {}, parent);
  if (L < 1e-6) {
    return g;
  }
  var ux = dx / L;
  var uy = dy / L;
  var hlen = Math.min(hl, L * 0.6);
  var bx = x2 - ux * hlen;
  var by = y2 - uy * hlen;
  fgLine(g, x1, y1, bx + ux * 1, by + uy * 1, color, w, { cap: 'butt' });
  var hw = hlen * 0.42;
  fgEl('path', {
    d: 'M' + x2 + ',' + y2 + 'L' + (bx - uy * hw) + ',' + (by + ux * hw) + 'L' + (bx + uy * hw) + ',' + (by - ux * hw) + 'Z',
    fill: color || 'var(--ink)'
  }, g);
  return g;
}

// Linear scale [d0, d1] -> [r0, r1].
function fgScale(d0, d1, r0, r1) {
  function scale(v) {
    return r0 + (v - d0) / (d1 - d0) * (r1 - r0);
  }
  scale.invert = function scaleInvert(r) {
    return d0 + (r - r0) / (r1 - r0) * (d1 - d0);
  };
  return scale;
}

// Number formatting with a real minus sign.
function fgFmt(v, digits) {
  if (!isFinite(v)) {
    return '∞';
  }
  var s = v.toFixed(digits === undefined ? 2 : digits);
  if (s.charAt(0) === '-') {
    s = '−' + s.slice(1);
    if (/^−0(\.0+)?$/.test(s)) {
      s = s.slice(1);
    }
  }
  return s;
}

var FG_SUP = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻' };

// 1.2e-5 -> "1.2×10⁻⁵"
function fgSci(v, digits) {
  if (v === 0) {
    return '0';
  }
  if (!isFinite(v)) {
    return '∞';
  }
  var e = Math.floor(Math.log10(Math.abs(v)));
  if (e >= -2 && e <= 3) {
    return fgFmt(v, Math.max(0, (digits === undefined ? 2 : digits) - e));
  }
  var m = v / Math.pow(10, e);
  var es = String(e);
  var sup = '';
  var i;
  for (i = 0; i < es.length; i++) {
    sup += FG_SUP[es.charAt(i)];
  }
  return fgFmt(m, digits === undefined ? 1 : digits) + '×10' + sup;
}

// Axes inside box {x, y, w, h}. o: { xTicks: [...], yTicks: [...], xFmt, yFmt, xLabel, yLabel, grid }
function fgAxes(parent, box, sx, sy, o) {
  var g = fgEl('g', {}, parent);
  var i;
  var xf = o.xFmt || fgFmt0;
  var yf = o.yFmt || fgFmt0;
  if (o.xTicks) {
    for (i = 0; i < o.xTicks.length; i++) {
      var x = sx(o.xTicks[i]);
      if (o.grid !== false) {
        fgLine(g, x, box.y, x, box.y + box.h, 'var(--grid)', 1);
      }
      fgLine(g, x, box.y + box.h, x, box.y + box.h + 4, 'var(--axis)', 1);
      fgText(g, x, box.y + box.h + 17, xf(o.xTicks[i]), { anchor: 'middle', fill: 'var(--muted)', size: 11.5 });
    }
  }
  if (o.yTicks) {
    for (i = 0; i < o.yTicks.length; i++) {
      var y = sy(o.yTicks[i]);
      if (o.grid !== false) {
        fgLine(g, box.x, y, box.x + box.w, y, 'var(--grid)', 1);
      }
      fgLine(g, box.x - 4, y, box.x, y, 'var(--axis)', 1);
      fgText(g, box.x - 7, y + 4, yf(o.yTicks[i]), { anchor: 'end', fill: 'var(--muted)', size: 11.5 });
    }
  }
  fgLine(g, box.x, box.y + box.h, box.x + box.w, box.y + box.h, 'var(--axis)', 1.2);
  fgLine(g, box.x, box.y, box.x, box.y + box.h, 'var(--axis)', 1.2);
  if (o.xLabel) {
    fgText(g, box.x + box.w, box.y + box.h + 32, o.xLabel, { anchor: 'end', fill: 'var(--muted)', size: 12.5 });
  }
  if (o.yLabel) {
    fgText(g, box.x, box.y - 8, o.yLabel, { anchor: 'start', fill: 'var(--muted)', size: 12.5 });
  }
  return g;
}

function fgFmt0(v) {
  return fgFmt(v, Math.abs(v) < 10 && v !== Math.round(v) ? 1 : 0);
}

// Binds <input type=range id=...> to an output <b id=...Out> and a callback fn(value).
function fgRange(id, fmt, fn) {
  var input = document.getElementById(id);
  var out = document.getElementById(id + 'Out');
  function update() {
    var v = parseFloat(input.value);
    if (out) {
      out.textContent = fmt ? fmt(v) : String(v);
    }
    if (fn) {
      fn(v);
    }
  }
  input.addEventListener('input', update);
  if (out) {
    out.textContent = fmt ? fmt(parseFloat(input.value)) : input.value;
  }
  return input;
}

function fgValue(id) {
  return parseFloat(document.getElementById(id).value);
}

// Mutually exclusive buttons: ids -> fn(index). The first gets 'sel' unless initial is given.
function fgButtons(ids, fn, initial) {
  var i;
  var els = [];
  function select(k) {
    var j;
    for (j = 0; j < els.length; j++) {
      els[j].classList.toggle('sel', j === k);
    }
    fn(k);
  }
  function makeHandler(k) {
    function onClick() {
      select(k);
    }
    return onClick;
  }
  for (i = 0; i < ids.length; i++) {
    els.push(document.getElementById(ids[i]));
    els[i].addEventListener('click', makeHandler(i));
  }
  for (i = 0; i < els.length; i++) {
    els[i].classList.toggle('sel', i === (initial || 0));
  }
  return select;
}

// Converts a pointer event to svg user coordinates.
function fgSvgPoint(svg, e) {
  var r = svg.getBoundingClientRect();
  var vb = svg.viewBox.baseVal;
  var sx = vb && vb.width ? vb.width / r.width : 1;
  var sy = vb && vb.height ? vb.height / r.height : 1;
  return { x: (e.clientX - r.left) * sx, y: (e.clientY - r.top) * sy };
}

// Makes svg draggable: onDrag(x, y, phase) with phase 'down' | 'move' | 'up', in svg coordinates.
// hitTest(x, y) decides whether a press starts a drag (default: always).
function fgDrag(svg, onDrag, hitTest) {
  var active = false;
  function down(e) {
    var p = fgSvgPoint(svg, e);
    if (hitTest && !hitTest(p.x, p.y)) {
      return;
    }
    active = true;
    svg.setPointerCapture(e.pointerId);
    e.preventDefault();
    onDrag(p.x, p.y, 'down');
  }
  function move(e) {
    if (!active) {
      return;
    }
    var p = fgSvgPoint(svg, e);
    onDrag(p.x, p.y, 'move');
  }
  function up(e) {
    if (!active) {
      return;
    }
    active = false;
    var p = fgSvgPoint(svg, e);
    onDrag(p.x, p.y, 'up');
  }
  svg.addEventListener('pointerdown', down);
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerup', up);
  svg.addEventListener('pointercancel', up);
}

// Hover tooltips: any element inside 'box' with a data-tip attribute shows it.
function fgTips(box) {
  var tip = document.createElement('div');
  tip.className = 'tip';
  box.appendChild(tip);
  function over(e) {
    var t = e.target.closest ? e.target.closest('[data-tip]') : null;
    if (!t) {
      tip.style.display = 'none';
      return;
    }
    tip.innerHTML = t.getAttribute('data-tip');
    tip.style.display = 'block';
    var br = box.getBoundingClientRect();
    var x = e.clientX - br.left + 12;
    var y = e.clientY - br.top - 34;
    var tw = tip.offsetWidth;
    if (x + tw > br.width - 4) {
      x = e.clientX - br.left - tw - 12;
    }
    tip.style.left = Math.max(2, x) + 'px';
    tip.style.top = Math.max(2, y) + 'px';
  }
  function out() {
    tip.style.display = 'none';
  }
  box.addEventListener('pointermove', over);
  box.addEventListener('pointerleave', out);
}

function fgClamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}
