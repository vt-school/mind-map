import {
  PALETTE, createMap, findNode, findParent, addChild, addSibling, removeNode,
  setText, setColor, sanitize, countNodes,
} from './model.js';
import { layoutMap, edgePath, loadFonts } from './layout.js';
import { History } from './history.js';
import { makeShareUrl, decodeMap, readHash, LONG_LINK } from './share.js';
import { downloadPng, nodeFill } from './png.js';

const STORAGE_KEY = 'mind-map:v1';
const SVG_NS = 'http://www.w3.org/2000/svg';
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 3;

const $ = (id) => document.getElementById(id);
const stage = $('stage');
const svg = $('canvas');
const viewportG = $('viewport');
const edgesG = $('edges');
const nodesG = $('nodes');
const tools = $('node-tools');
const editor = $('editor');
const editorText = $('editor-text');

const state = {
  root: createMap(),
  selected: null,
  editing: null, // { id, original }
  view: { x: 0, y: 0, k: 1 },
  layout: null,
};
const history = new History();

// ---------- збереження ----------

function save() {
  const status = $('status');
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ root: state.root }));
    status.textContent = 'Збережено на цьому пристрої';
    status.classList.remove('error');
  } catch {
    status.textContent = 'Не вдалося зберегти на пристрої';
    status.classList.add('error');
  }
}

function loadSaved() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return sanitize(JSON.parse(raw).root);
  } catch { /* пошкоджене збереження — починаємо з нової карти */ }
  return null;
}

// ---------- зміни з історією ----------

function snapshot() {
  return JSON.stringify(state.root);
}

function change(mutate) {
  history.record(snapshot());
  mutate();
  save();
  render();
}

function restore(json) {
  state.root = sanitize(JSON.parse(json));
  if (!state.selected || !findNode(state.root, state.selected)) state.selected = state.root.id;
  save();
  render();
}

function undo() {
  finishEdit(true);
  const prev = history.undo(snapshot());
  if (prev) restore(prev);
}

function redo() {
  finishEdit(true);
  const next = history.redo(snapshot());
  if (next) restore(next);
}

// ---------- відображення ----------

function svgEl(name, attrs = {}) {
  const el = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

function render() {
  state.layout = layoutMap(state.root);
  const { items, edges } = state.layout;

  edgesG.replaceChildren(...edges.map((e) => svgEl('path', { class: 'edge', d: edgePath(e.from, e.to).d })));

  nodesG.replaceChildren(...items.map((it) => {
    const selected = it.node.id === state.selected;
    const g = svgEl('g', {
      class: 'node' + (it.depth === 0 ? ' root' : '') + (selected ? ' selected' : ''),
      id: 'node-' + it.node.id,
      'data-id': it.node.id,
      role: 'treeitem',
      'aria-level': it.depth + 1,
      'aria-selected': selected ? 'true' : 'false',
      'aria-label': it.node.text.trim() || 'Порожній вузол',
    });
    g.append(svgEl('rect', { class: 'halo', x: it.x - 4, y: it.y - 4, width: it.w + 8, height: it.h + 8, rx: it.style.radius + 4 }));
    g.append(svgEl('rect', { class: 'box', x: it.x, y: it.y, width: it.w, height: it.h, rx: it.style.radius, fill: nodeFill(it.node) }));
    const empty = !it.node.text.trim();
    const text = svgEl('text', {
      'text-anchor': 'middle', 'font-size': it.style.size, 'font-weight': it.style.weight,
      class: empty ? 'empty' : '',
    });
    const lines = empty ? ['…'] : it.lines;
    const top = it.y + (it.h - lines.length * it.style.lineHeight) / 2;
    lines.forEach((line, i) => {
      const t = svgEl('tspan', { x: it.x + it.w / 2, y: top + it.style.lineHeight * (i + 0.5), 'dominant-baseline': 'central' });
      t.textContent = line;
      text.append(t);
    });
    g.append(text);
    return g;
  }));

  if (state.selected) svg.setAttribute('aria-activedescendant', 'node-' + state.selected);
  else svg.removeAttribute('aria-activedescendant');

  $('undo').disabled = !history.canUndo;
  $('redo').disabled = !history.canRedo;
  applyView();
}

function itemOf(id) {
  return state.layout?.items.find((it) => it.node.id === id) || null;
}

function applyView() {
  const { x, y, k } = state.view;
  viewportG.setAttribute('transform', `translate(${x} ${y}) scale(${k})`);
  $('zoom-level').textContent = Math.round(k * 100) + '%';
  placeTools();
  placeEditor();
}

const isNarrow = () => window.matchMedia('(max-width: 700px)').matches;

// Дії з вузлом: на компʼютері — під вузлом, на телефоні — нижня панель (CSS).
function placeTools() {
  const node = state.selected && !state.editing ? findNode(state.root, state.selected) : null;
  tools.hidden = !node;
  stage.style.setProperty('--tools-h', node && isNarrow() ? tools.offsetHeight + 'px' : '0px');
  if (!node) return;

  const isRoot = node === state.root;
  $('add-sibling').hidden = isRoot;
  $('delete-node').disabled = isRoot;
  for (const sw of $('swatches').children) {
    sw.setAttribute('aria-pressed', String(Number(sw.dataset.color) === node.color));
  }
  if (isNarrow()) return;

  const it = itemOf(node.id);
  const { x, y, k } = state.view;
  const sw = stage.clientWidth;
  const sh = stage.clientHeight;
  const tw = tools.offsetWidth;
  const th = tools.offsetHeight;
  const clampLeft = (l) => Math.min(Math.max(8, l), sw - tw - 8);
  const clampTop = (t) => Math.min(Math.max(8, t), sh - th - 8);
  const nodeLeft = x + it.x * k;
  const nodeRight = x + (it.x + it.w) * k;
  const center = clampLeft((nodeLeft + nodeRight) / 2 - tw / 2);
  // зсув від гілок: праворуч від центру — панель тягнеться ліворуч, і навпаки
  const aside = clampLeft(it.side < 0 ? nodeLeft : nodeRight - tw);
  const below = y + (it.y + it.h) * k + 12;
  const above = y + it.y * k - th - 12;
  const covers = (left, top) => state.layout.items.some((o) => o !== it
    && x + o.x * k < left + tw && x + (o.x + o.w) * k > left
    && y + o.y * k < top + th && y + (o.y + o.h) * k > top);
  const fits = (top) => top >= 8 && top + th <= sh - 72;
  const candidates = [[center, below], [center, above], [aside, below], [aside, above]]
    .filter(([, top]) => fits(top));
  const [left, top] = candidates.find(([l, t]) => !covers(l, t)) || candidates[0] || [center, clampTop(below)];
  tools.style.left = Math.round(left) + 'px';
  tools.style.top = Math.round(top) + 'px';
}

// ---------- виділення й редагування ----------

function select(id) {
  state.selected = id;
  render();
}

function startEdit(id, initialText = null) {
  const node = findNode(state.root, id);
  if (!node) return;
  state.selected = id;
  state.editing = { id, original: node.text };
  editorText.value = initialText ?? node.text;
  render();
  if (isNarrow()) {
    // клавіатура закриє низ екрана — піднімаємо вузол у верхню третину
    const it = itemOf(id);
    state.view.x = stage.clientWidth / 2 - (it.x + it.w / 2) * state.view.k;
    state.view.y = stage.clientHeight * 0.25 - (it.y + it.h / 2) * state.view.k;
    applyView();
  }
  editor.hidden = false;
  placeEditor();
  editorText.focus({ preventScroll: true });
  const end = editorText.value.length;
  editorText.setSelectionRange(initialText != null ? end : 0, end);
}

function placeEditor() {
  if (!state.editing) { editor.hidden = true; return; }
  const it = itemOf(state.editing.id);
  if (!it) return;
  const { x, y } = state.view;
  const k = Math.max(state.view.k, 0.8);
  const fontSize = Math.round(it.style.size * k);
  editorText.style.fontSize = fontSize + 'px';
  editorText.style.fontWeight = it.style.weight;
  editorText.style.background = nodeFill(it.node);
  const width = Math.max(180, Math.min(it.w * k + 40, stage.clientWidth - 120));
  editorText.style.width = width + 'px';
  editorText.style.height = 'auto';
  editorText.style.height = editorText.scrollHeight + 6 + 'px';
  const cx = x + (it.x + it.w / 2) * state.view.k;
  const cy = y + (it.y + it.h / 2) * state.view.k;
  const left = Math.min(Math.max(8, cx - width / 2), stage.clientWidth - width - 100);
  editor.style.left = Math.round(left) + 'px';
  editor.style.top = Math.round(Math.max(8, cy - editorText.offsetHeight / 2)) + 'px';
}

function finishEdit(commit = true) {
  const ed = state.editing;
  if (!ed) return;
  state.editing = null;
  editor.hidden = true;
  const text = editorText.value.replace(/\s+$/, '');
  if (commit && text !== ed.original && findNode(state.root, ed.id)) {
    change(() => setText(state.root, ed.id, text));
  } else {
    render();
  }
  svg.focus({ preventScroll: true });
}

// ---------- дії ----------

function ensureVisible(id) {
  const it = itemOf(id);
  if (!it) return;
  const { x, y, k } = state.view;
  const margin = 48;
  const bottomReserve = isNarrow() ? tools.offsetHeight + 16 : 80;
  const left = x + it.x * k;
  const right = x + (it.x + it.w) * k;
  const top = y + it.y * k;
  const bottom = y + (it.y + it.h) * k;
  let dx = 0;
  let dy = 0;
  if (left < margin) dx = margin - left;
  else if (right > stage.clientWidth - margin) dx = stage.clientWidth - margin - right;
  if (top < margin) dy = margin - top;
  else if (bottom > stage.clientHeight - bottomReserve) dy = stage.clientHeight - bottomReserve - bottom;
  if (dx || dy) {
    state.view.x += dx;
    state.view.y += dy;
    applyView();
  }
}

function doAddChild() {
  const id = state.selected;
  if (!id) return;
  let created = null;
  change(() => { created = addChild(state.root, id); });
  if (created) { ensureVisible(created.id); startEdit(created.id); }
}

function doAddSibling() {
  const id = state.selected;
  if (!id) return;
  if (id === state.root.id) { doAddChild(); return; }
  let created = null;
  change(() => { created = addSibling(state.root, id); });
  if (created) { ensureVisible(created.id); startEdit(created.id); }
}

function doDelete() {
  const id = state.selected;
  if (!id || id === state.root.id) return;
  change(() => { state.selected = removeNode(state.root, id); });
  toast('Вузол видалено. Повернути — «Скасувати».');
}

function doColor(color) {
  const id = state.selected;
  if (!id) return;
  const node = findNode(state.root, id);
  if (node.color === color) return;
  change(() => setColor(state.root, id, color));
}

function doNewMap() {
  finishEdit(true);
  change(() => {
    state.root = createMap();
    state.selected = state.root.id;
  });
  fitView();
  toast('Нова карта. Попередню поверне кнопка «Скасувати».');
}

async function doPng() {
  finishEdit(true);
  try {
    await downloadPng(state.root);
    toast('Зображення збережено');
  } catch (err) {
    console.error(err);
    toast('Не вдалося створити зображення');
  }
}

// ---------- масштаб і перетягування ----------

function zoomAt(factor, sx, sy) {
  const v = state.view;
  const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.k * factor));
  v.x = sx - (sx - v.x) * (k / v.k);
  v.y = sy - (sy - v.y) * (k / v.k);
  v.k = k;
  applyView();
}

function fitView() {
  if (!state.layout) state.layout = layoutMap(state.root);
  const b = state.layout.bounds;
  const pad = 32;
  const availW = stage.clientWidth;
  const availH = stage.clientHeight - (isNarrow() ? 170 : 72);
  const k = Math.min(1.25, Math.max(MIN_ZOOM, Math.min((availW - pad * 2) / b.w, (availH - pad * 2) / b.h)));
  state.view = {
    k,
    x: availW / 2 - (b.x + b.w / 2) * k,
    y: availH / 2 - (b.y + b.h / 2) * k,
  };
  applyView();
}

const pointers = new Map();
let gesture = null;

function pointFromEvent(e) {
  const r = svg.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

svg.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  // інакше після дотику браузер переведе фокус на полотно й закриє поле тексту
  e.preventDefault();
  svg.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, pointFromEvent(e));
  if (pointers.size === 1) {
    const p = pointers.get(e.pointerId);
    const nodeEl = e.target.closest('[data-id]');
    gesture = { type: 'tap', start: p, last: p, nodeId: nodeEl?.dataset.id || null };
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    gesture = { type: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  }
});

svg.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId) || !gesture) return;
  const p = pointFromEvent(e);
  pointers.set(e.pointerId, p);
  if (gesture.type === 'pinch' && pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    zoomAt(dist / gesture.dist, (a.x + b.x) / 2, (a.y + b.y) / 2);
    gesture.dist = dist;
    return;
  }
  if (gesture.type === 'tap' && Math.hypot(p.x - gesture.start.x, p.y - gesture.start.y) > 6) {
    gesture.type = 'pan';
    svg.classList.add('panning');
  }
  if (gesture.type === 'pan') {
    state.view.x += p.x - gesture.last.x;
    state.view.y += p.y - gesture.last.y;
    applyView();
  }
  gesture.last = p;
});

function endPointer(e) {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  svg.classList.remove('panning');
  if (gesture?.type === 'tap' && e.type === 'pointerup') onTap(gesture.nodeId);
  if (pointers.size === 0) gesture = null;
  else if (gesture?.type === 'pinch') gesture = { type: 'pan-after-pinch', last: [...pointers.values()][0] };
}
svg.addEventListener('pointerup', endPointer);
svg.addEventListener('pointercancel', endPointer);

// Дотик до виділеного вузла — редагування; до іншого — виділення.
// Тож подвійний клік чи дотик теж відкриває редагування.
function onTap(nodeId) {
  if (state.editing) { finishEdit(true); if (!nodeId) return; }
  if (!nodeId) { select(null); return; }
  if (nodeId === state.selected) { startEdit(nodeId); return; }
  select(nodeId);
  svg.focus({ preventScroll: true });
}

svg.addEventListener('wheel', (e) => {
  e.preventDefault();
  const p = pointFromEvent(e);
  const mouseWheel = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 40 && Number.isInteger(e.deltaY));
  if (e.ctrlKey || mouseWheel) {
    const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015) * (e.deltaMode ? 30 : 1));
    zoomAt(factor, p.x, p.y);
  } else {
    // двопальцеве гортання на тачпаді — рух полотна
    state.view.x -= e.deltaX;
    state.view.y -= e.deltaY;
    applyView();
  }
}, { passive: false });

// Safari на iPad шле власні жести масштабу — гасимо, щоб не збільшувалася вся сторінка.
for (const type of ['gesturestart', 'gesturechange']) {
  document.addEventListener(type, (e) => e.preventDefault());
}

// ---------- клавіатура ----------

function navigate(key) {
  const id = state.selected || state.root.id;
  const it = itemOf(id);
  const parent = findParent(state.root, id);
  const items = state.layout.items;
  let target = null;
  if (key === 'ArrowRight' || key === 'ArrowLeft') {
    const dir = key === 'ArrowRight' ? 1 : -1;
    if (it.depth === 0) target = items.find((x) => x.depth === 1 && x.side === dir);
    else if (it.side === dir) target = items.find((x) => x.parentId === id);
    else target = itemOf(parent.id);
  } else {
    // вгору/вниз — найближчий вузол того самого рівня й боку
    const dir = key === 'ArrowDown' ? 1 : -1;
    const peers = items.filter((x) => x.depth === it.depth && x.side === it.side && x !== it)
      .filter((x) => (x.y - it.y) * dir > 0)
      .sort((a, b) => Math.abs(a.y - it.y) - Math.abs(b.y - it.y));
    target = peers[0];
  }
  if (target) { select(target.node.id); ensureVisible(target.node.id); }
}

document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (document.querySelector('dialog[open]')) return;

  if (e.target === editorText) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); finishEdit(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finishEdit(false); }
    else if (e.key === 'Tab') { e.preventDefault(); finishEdit(true); doAddChild(); }
    return;
  }
  if (mod && !e.altKey && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (mod && !e.altKey && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }

  if (e.target !== svg) return;
  if (!state.selected && ['Tab', 'Enter', 'F2', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
    if (e.key === 'Tab') return; // нічого не виділено — Tab веде далі сторінкою
    state.selected = state.root.id;
  }
  switch (e.key) {
    case 'Tab': if (!e.shiftKey) { e.preventDefault(); doAddChild(); } return;
    case 'Enter': e.preventDefault(); doAddSibling(); return;
    case 'F2': e.preventDefault(); startEdit(state.selected); return;
    case 'Delete':
    case 'Backspace': e.preventDefault(); doDelete(); return;
    case 'Escape': select(null); return;
    case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown':
      e.preventDefault(); navigate(e.key); return;
    default:
      // друк літери на виділеному вузлі — одразу починаємо писати
      if (state.selected && e.key.length === 1 && !mod && !e.altKey) {
        e.preventDefault();
        startEdit(state.selected, e.key);
      }
  }
});

editorText.addEventListener('input', placeEditor);
editorText.addEventListener('blur', () => {
  // кнопка «Готово» сама завершить редагування
  setTimeout(() => { if (state.editing && document.activeElement !== editorText) finishEdit(true); }, 0);
});
$('editor-done').addEventListener('pointerdown', (e) => e.preventDefault());
$('editor-done').addEventListener('click', () => finishEdit(true));

// ---------- кнопки ----------

for (const [i, c] of PALETTE.entries()) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'swatch';
  b.dataset.color = i;
  b.style.background = c.fill;
  b.setAttribute('aria-label', c.name);
  b.title = c.name;
  b.addEventListener('click', () => doColor(i));
  $('swatches').append(b);
}

$('add-child').addEventListener('click', doAddChild);
$('add-sibling').addEventListener('click', doAddSibling);
$('delete-node').addEventListener('click', doDelete);
$('undo').addEventListener('click', undo);
$('redo').addEventListener('click', redo);
$('new-map').addEventListener('click', doNewMap);
$('save-png').addEventListener('click', doPng);
$('share').addEventListener('click', openShare);
$('fit').addEventListener('click', fitView);
$('zoom-in').addEventListener('click', () => zoomAt(1.2, stage.clientWidth / 2, stage.clientHeight / 2));
$('zoom-out').addEventListener('click', () => zoomAt(1 / 1.2, stage.clientWidth / 2, stage.clientHeight / 2));

const menu = $('menu-dialog');
$('more').addEventListener('click', () => { finishEdit(true); menu.showModal(); });
menu.addEventListener('click', (e) => {
  if (e.target === menu) { menu.close(); return; }
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  menu.close();
  ({ share: openShare, png: doPng, fit: fitView, new: doNewMap })[btn.dataset.action]();
});

for (const dlg of document.querySelectorAll('dialog')) {
  dlg.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) dlg.close(); });
  dlg.addEventListener('close', () => svg.focus({ preventScroll: true }));
}

// ---------- поділитися посиланням ----------

const shareDialog = $('share-dialog');

async function openShare() {
  finishEdit(true);
  const url = await makeShareUrl(state.root);
  const input = $('share-link');
  input.value = url;
  const len = url.length.toLocaleString('uk-UA');
  $('share-info').textContent = `Довжина посилання — ${len} символів.`;
  const long = url.length > LONG_LINK;
  $('share-warn').hidden = !long;
  $('share-warn-text').textContent = long
    ? `Карта велика: посилання має ${len} символів. Месенджер чи щоденник може його обрізати. Надійніше надіслати зображення.`
    : '';
  $('native-share').hidden = !navigator.share;
  shareDialog.showModal();
  input.focus();
  input.select();
}

$('copy-link').addEventListener('click', async () => {
  const input = $('share-link');
  let ok = false;
  try {
    await navigator.clipboard.writeText(input.value);
    ok = true;
  } catch {
    input.select();
    try { ok = document.execCommand('copy'); } catch { ok = false; }
  }
  $('share-info').textContent = ok
    ? 'Скопійовано. Вставте посилання в повідомлення.'
    : 'Не вдалося скопіювати. Виділіть посилання й скопіюйте вручну.';
});

$('native-share').addEventListener('click', async () => {
  try {
    await navigator.share({ title: state.root.text || 'Карта знань', url: $('share-link').value });
  } catch { /* користувач передумав */ }
});

$('share-png').addEventListener('click', () => { shareDialog.close(); doPng(); });

// ---------- повідомлення ----------

let toastTimer = 0;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3500);
}

// ---------- відкриття посилання ----------

async function importFromHash() {
  const data = readHash();
  if (!data) return false;
  try {
    const root = await decodeMap(data);
    finishEdit(true);
    history.record(snapshot());
    state.root = root;
    state.selected = root.id;
    save();
    render();
    fitView();
    toast(`Відкрито карту з посилання (${countNodes(root)} вузл.). Вашу попередню карту поверне «Скасувати».`);
  } catch (err) {
    console.error(err);
    toast('Посилання пошкоджене: карту не вдалося відкрити.');
  }
  window.history.replaceState(null, '', location.pathname + location.search);
  return true;
}

window.addEventListener('hashchange', importFromHash);

let resizeFrame = 0;
window.addEventListener('resize', () => {
  cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(applyView);
});

// ---------- старт ----------

async function init() {
  await loadFonts();
  const saved = loadSaved();
  if (saved) state.root = saved;
  state.selected = state.root.id;
  render();
  fitView();
  await importFromHash();
  document.documentElement.dataset.ready = 'true';
}

init();

// Для тестів і рушія запису відео.
window.mindMap = {
  get root() { return state.root; },
  get view() { return { ...state.view }; },
};
