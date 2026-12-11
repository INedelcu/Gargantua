/* Contents page: chapter overview chips, collapsible chapters (state kept in localStorage) and a live filter. */

var CONTENTS_KEY = 'bh_index_collapsed_v1';
var contentsChapters = [];
var contentsEntries = [];
var contentsQuery = null;

function contentsSetCollapsed(ch, val, silent) {
  ch.classList.toggle('collapsed', val);
  ch.querySelector('.ch-head').setAttribute('aria-expanded', val ? 'false' : 'true');
  if (!silent) {
    contentsSave();
  }
}

function contentsSave() {
  var ids = [];
  var i;
  for (i = 0; i < contentsChapters.length; i++) {
    if (contentsChapters[i].classList.contains('collapsed')) {
      ids.push(contentsChapters[i].id);
    }
  }
  try {
    localStorage.setItem(CONTENTS_KEY, JSON.stringify(ids));
  } catch (e) {
    // storage unavailable: the state just isn't remembered
  }
}

function contentsOnChipClick(e) {
  e.preventDefault();
  var ch = document.getElementById(this.getAttribute('data-ch'));
  contentsSetCollapsed(ch, false);
  ch.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function contentsOnHeadClick() {
  if (document.body.classList.contains('filtering')) {
    return;
  }
  var ch = this.closest('.ch');
  contentsSetCollapsed(ch, !ch.classList.contains('collapsed'));
}

function contentsExpandAll() {
  var i;
  for (i = 0; i < contentsChapters.length; i++) {
    contentsSetCollapsed(contentsChapters[i], false, true);
  }
  contentsSave();
}

function contentsCollapseAll() {
  var i;
  for (i = 0; i < contentsChapters.length; i++) {
    contentsSetCollapsed(contentsChapters[i], true, true);
  }
  contentsSave();
}

function contentsHaystack(e) {
  if (!e._hay) {
    var head = e.querySelector('h3').textContent + ' ' + e.querySelector('.d').textContent;
    var tags = e.querySelectorAll('.tag');
    var t = '';
    var i;
    for (i = 0; i < tags.length; i++) {
      t += ' ' + tags[i].textContent;
    }
    e._hay = (head + t).toLowerCase();
  }
  return e._hay;
}

function contentsRunFilter() {
  var v = contentsQuery.value.trim().toLowerCase();
  var countEl = document.getElementById('count');
  var emptyEl = document.getElementById('empty');
  var i;
  var j;
  if (!v) {
    document.body.classList.remove('filtering');
    for (i = 0; i < contentsEntries.length; i++) {
      contentsEntries[i].classList.remove('hide');
    }
    for (i = 0; i < contentsChapters.length; i++) {
      contentsChapters[i].classList.remove('hide');
    }
    countEl.textContent = '';
    emptyEl.classList.remove('show');
    return;
  }
  document.body.classList.add('filtering');
  var total = 0;
  for (i = 0; i < contentsChapters.length; i++) {
    var c = contentsChapters[i];
    var list = c.querySelectorAll('.entry');
    var vis = 0;
    for (j = 0; j < list.length; j++) {
      var m = contentsHaystack(list[j]).indexOf(v) >= 0;
      list[j].classList.toggle('hide', !m);
      if (m) {
        vis++;
      }
    }
    c.classList.toggle('hide', vis === 0);
    total += vis;
  }
  countEl.textContent = total + (total === 1 ? ' match' : ' matches');
  emptyEl.classList.toggle('show', total === 0);
}

function contentsOnQueryKey(e) {
  if (e.key === 'Escape') {
    contentsQuery.value = '';
    contentsRunFilter();
    contentsQuery.blur();
  }
}

function contentsOnDocKey(e) {
  var tag = document.activeElement ? document.activeElement.tagName : '';
  if (e.key === '/' && document.activeElement !== contentsQuery && tag !== 'INPUT' && tag !== 'TEXTAREA') {
    e.preventDefault();
    contentsQuery.focus();
  }
}

function contentsInit() {
  contentsChapters = [].slice.call(document.querySelectorAll('.ch'));
  contentsEntries = [].slice.call(document.querySelectorAll('.entry'));
  contentsQuery = document.getElementById('q');
  var ov = document.getElementById('overview');
  var i;
  for (i = 0; i < contentsChapters.length; i++) {
    var ch = contentsChapters[i];
    var a = document.createElement('a');
    a.className = 'ov-chip';
    a.href = '#' + ch.id;
    a.setAttribute('data-ch', ch.id);
    a.innerHTML = '<span class="ov-badge">' + ch.querySelector('.ch-badge').textContent + '</span><span>' +
      ch.querySelector('.ch-title').textContent + '</span><span class="ov-n">' + ch.querySelectorAll('.entry').length + '</span>';
    a.addEventListener('click', contentsOnChipClick);
    ov.appendChild(a);
    ch.querySelector('.ch-head').addEventListener('click', contentsOnHeadClick);
  }
  try {
    var stored = JSON.parse(localStorage.getItem(CONTENTS_KEY) || '[]');
    for (i = 0; i < contentsChapters.length; i++) {
      if (stored.indexOf(contentsChapters[i].id) >= 0) {
        contentsSetCollapsed(contentsChapters[i], true, true);
      }
    }
  } catch (e) {
    // ignore a corrupt or missing stored state
  }
  document.getElementById('expandAll').addEventListener('click', contentsExpandAll);
  document.getElementById('collapseAll').addEventListener('click', contentsCollapseAll);
  contentsQuery.addEventListener('input', contentsRunFilter);
  contentsQuery.addEventListener('keydown', contentsOnQueryKey);
  document.addEventListener('keydown', contentsOnDocKey);
  if (location.hash) {
    var el = document.querySelector(location.hash);
    if (el && el.classList.contains('ch')) {
      contentsSetCollapsed(el, false, true);
    }
  }
}

contentsInit();
