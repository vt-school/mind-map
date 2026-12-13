import './app.css';
import {
  PALETTE, createMap, findNode, addChild, addSibling, removeNode,
  setText, setColor, setFormat, sanitize, countNodes, defaultBold, walk, type MapNode,
} from './model';
import { layoutMap, edgePath, loadFonts, fontsReady, usesItalic, type MapLayout, type LayoutItem } from './layout';
import { History } from './history';
import { makeShareUrl, decodeMap, readHash, LONG_LINK } from './share';
import { downloadPng, nodeFill } from './png';

const STORAGE_KEY = 'mind-map:v1';
const SVG_NS = 'http://www.w3.org/2000/svg';
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 3;

function $<T extends Element = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Немає елемента #${id}`);
  return el as unknown as T;
}
const button = (id: string) => $<HTMLButtonElement>(id);

const stage = $('stage');
const svg = $<SVGSVGElement>('canvas');
const viewportG = $<SVGGElement>('viewport');
const edgesG = $<SVGGElement>('edges');
const nodesG = $<SVGGElement>('nodes');
const tools = $('node-tools');
const swatches = $('swatches');
const editor = $('editor');
const editorText = $<HTMLTextAreaElement>('editor-text');
const statusEl = $('status');

type View = MindMapView;

interface State {
  root: MapNode;
  selected: string | null;
  editing: { id: string; original: string } | null;
  view: View;
  layout: MapLayout;
}

const state: State = {
  root: createMap(),
  selected: null,
  editing: null,
  view: { x: 0, y: 0, k: 1 },
  layout: { items: [], edges: [], bounds: { x: 0, y: 0, w: 0, h: 0 } },
};
const history = new History();

// ---------- збереження ----------

function save(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ root: state.root }));
    statusEl.textContent = 'Збережено на цьому пристрої';
    statusEl.classList.remove('error');
  } catch {
    statusEl.textContent = 'Не вдалося зберегти на пристрої';
    statusEl.classList.add('error');
  }
}

function loadSaved(): MapNode | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return sanitize(JSON.parse(raw).root);
  } catch { /* пошкоджене збереження — починаємо з нової карти */ }
  return null;
}

// ---------- зміни з історією ----------

const snapshot = (): string => JSON.stringify(state.root);

function change(mutate: () => void): void {
  history.record(snapshot());
  mutate();
  save();
  render();
}

function restore(json: string): void {
  state.root = sanitize(JSON.parse(json));
  if (!state.selected || !findNode(state.root, state.selected)) state.selected = state.root.id;
  save();
  render();
}

function undo(): void {
  finishEdit(true);
  const prev = history.undo(snapshot());
  if (prev) restore(prev);
}

function redo(): void {
  finishEdit(true);
  const next = history.redo(snapshot());
  if (next) restore(next);
}

// ---------- відображення ----------

function svgEl<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function renderNode(it: LayoutItem): SVGGElement {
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
    'font-style': it.style.italic ? 'italic' : 'normal',
    'text-decoration': it.style.underline && !empty ? 'underline' : 'none',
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
}

let loadingItalic = false;

function render(): void {
  const italic = usesItalic(state.root);
  if (italic && !loadingItalic && !fontsReady(true)) {
    // курсив зʼявився вперше — довантажуємо шрифт і перемальовуємо з точними розмірами
    loadingItalic = true;
    void loadFonts(true).then(() => { loadingItalic = false; render(); });
  }
  state.layout = layoutMap(state.root);
  const { items, edges } = state.layout;
  edgesG.replaceChildren(...edges.map((e) => svgEl('path', { class: 'edge', d: edgePath(e.from, e.to).d })));
  nodesG.replaceChildren(...items.map(renderNode));

  if (state.selected) svg.setAttribute('aria-activedescendant', 'node-' + state.selected);
  else svg.removeAttribute('aria-activedescendant');

  button('undo').disabled = !history.canUndo;
  button('redo').disabled = !history.canRedo;
  applyView();
}

function itemOf(id: string): LayoutItem | null {
  return state.layout.items.find((it) => it.node.id === id) ?? null;
}

function applyView(): void {
  const { x, y, k } = state.view;
  viewportG.setAttribute('transform', `translate(${x} ${y}) scale(${k})`);
  $('zoom-level').textContent = Math.round(k * 100) + '%';
  placeTools();
  placeEditor();
}

const isNarrow = (): boolean => window.matchMedia('(max-width: 700px)').matches;

// Дії з вузлом: на компʼютері — біля вузла, на телефоні — нижня панель (CSS).
function placeTools(): void {
  const node = state.selected && !state.editing ? findNode(state.root, state.selected) : null;
  tools.hidden = !node;
  stage.style.setProperty('--tools-h', node && isNarrow() ? tools.offsetHeight + 'px' : '0px');
  if (!node) return;

  const isRoot = node === state.root;
  button('add-sibling').hidden = isRoot;
  button('delete-node').disabled = isRoot;
  for (const sw of swatches.querySelectorAll<HTMLButtonElement>('.swatch')) {
    sw.setAttribute('aria-pressed', String(Number(sw.dataset.color) === node.color));
  }
  const it = itemOf(node.id);
  const f = node.format ?? {};
  button('fmt-bold').setAttribute('aria-pressed', String(it ? it.style.weight === 700 : false));
  button('fmt-italic').setAttribute('aria-pressed', String(Boolean(f.italic)));
  button('fmt-underline').setAttribute('aria-pressed', String(Boolean(f.underline)));
  button('fmt-smaller').disabled = f.size === -1;
  button('fmt-bigger').disabled = f.size === 1;
  if (isNarrow() || !it) return;

  const { x, y, k } = state.view;
  const sw = stage.clientWidth;
  const sh = stage.clientHeight;
  const tw = tools.offsetWidth;
  const th = tools.offsetHeight;
  const clampLeft = (l: number) => Math.min(Math.max(8, l), sw - tw - 8);
  const clampTop = (t: number) => Math.min(Math.max(8, t), sh - th - 8);
  const nodeLeft = x + it.x * k;
  const nodeRight = x + (it.x + it.w) * k;
  const center = clampLeft((nodeLeft + nodeRight) / 2 - tw / 2);
  // зсув від гілок: праворуч від центру — панель тягнеться ліворуч, і навпаки
  const aside = clampLeft(it.side < 0 ? nodeLeft : nodeRight - tw);
  const below = y + (it.y + it.h) * k + 12;
  const above = y + it.y * k - th - 12;
  // Під вузлом або над ним — де панель не закриває інших вузлів.
  const covers = (left: number, top: number) => state.layout.items.some((o) => o !== it
    && x + o.x * k < left + tw && x + (o.x + o.w) * k > left
    && y + o.y * k < top + th && y + (o.y + o.h) * k > top);
  const fits = (top: number) => top >= 8 && top + th <= sh - 72;
  const candidates: [number, number][] = [[center, below], [center, above], [aside, below], [aside, above]];
  const fitting = candidates.filter(([, top]) => fits(top));
  const [left, top] = fitting.find(([l, t]) => !covers(l, t)) ?? fitting[0] ?? [center, clampTop(below)];
  tools.style.left = Math.round(left) + 'px';
  tools.style.top = Math.round(top) + 'px';
}

// ---------- виділення й редагування ----------

function select(id: string | null): void {
  state.selected = id;
  render();
}

function startEdit(id: string, initialText: string | null = null): void {
  const node = findNode(state.root, id);
  if (!node) return;
  state.selected = id;
  state.editing = { id, original: node.text };
  editorText.value = initialText ?? node.text;
  render();
  const it = itemOf(id);
  if (isNarrow() && it) {
    // клавіатура закриє низ екрана — піднімаємо вузол у верхню третину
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

function placeEditor(): void {
  if (!state.editing) { editor.hidden = true; return; }
  const it = itemOf(state.editing.id);
  if (!it) return;
  const { x, y } = state.view;
  const k = Math.max(state.view.k, 0.8);
  editorText.style.fontSize = Math.round(it.style.size * k) + 'px';
  editorText.style.fontWeight = String(it.style.weight);
  editorText.style.background = nodeFill(it.node);
  editorText.classList.toggle('italic', it.style.italic);
  editorText.classList.toggle('underline', it.style.underline);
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

function finishEdit(commit = true): void {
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

function ensureVisible(id: string): void {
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

function addAndEdit(create: (id: string) => MapNode | null): void {
  const id = state.selected;
  if (!id) return;
  let created: MapNode | null = null;
  change(() => { created = create(id); });
  const node = created as MapNode | null;
  if (node) { ensureVisible(node.id); startEdit(node.id); }
}

function doAddChild(): void {
  addAndEdit((id) => addChild(state.root, id));
}

function doAddSibling(): void {
  if (state.selected === state.root.id) { doAddChild(); return; }
  addAndEdit((id) => addSibling(state.root, id));
}

function doDelete(): void {
  const id = state.selected;
  if (!id || id === state.root.id) return;
  change(() => { state.selected = removeNode(state.root, id); });
  toast('Вузол видалено. Повернути — «Скасувати».');
}

function doColor(color: number): void {
  const id = state.selected;
  const node = id ? findNode(state.root, id) : null;
  if (!id || !node || node.color === color) return;
  change(() => setColor(state.root, id, color));
}

type FormatAction = 'bold' | 'italic' | 'underline' | 'smaller' | 'bigger';

function doFormat(action: FormatAction): void {
  const id = state.selected;
  if (!id) return;
  // форматуємо під час набору (Ctrl+B…) — після зміни продовжуємо редагувати
  const editing = state.editing?.id === id ? editorText.value : null;
  finishEdit(true);
  const node = findNode(state.root, id);
  if (!node) return;
  let depth = 0;
  walk(state.root, (n, _p, d) => { if (n.id === id) depth = d; });
  const f = node.format ?? {};
  const size = f.size ?? 0;
  const bold = !(f.bold ?? defaultBold(depth));
  const patch = {
    // збігається з типовим для рівня — зберігаємо як «типово», щоб не роздувати посилання
    bold: { bold: bold === defaultBold(depth) ? undefined : bold },
    italic: { italic: !f.italic },
    underline: { underline: !f.underline },
    smaller: { size: Math.max(-1, size - 1) || undefined },
    bigger: { size: Math.min(1, size + 1) || undefined },
  }[action];
  change(() => setFormat(state.root, id, patch));
  if (editing !== null) startEdit(id, editing);
}

function doNewMap(): void {
  finishEdit(true);
  change(() => {
    state.root = createMap();
    state.selected = state.root.id;
  });
  fitView();
  toast('Нова карта. Попередню поверне кнопка «Скасувати».');
}

async function doPng(): Promise<void> {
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

function zoomAt(factor: number, sx: number, sy: number): void {
  const v = state.view;
  const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.k * factor));
  v.x = sx - (sx - v.x) * (k / v.k);
  v.y = sy - (sy - v.y) * (k / v.k);
  v.k = k;
  applyView();
}

function fitView(): void {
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

interface Point { x: number; y: number }
type Gesture =
  | { type: 'tap' | 'pan'; start: Point; last: Point; nodeId: string | null }
  | { type: 'pinch'; dist: number }
  | { type: 'pan-after-pinch' };

const pointers = new Map<number, Point>();
let gesture: Gesture | null = null;

function pointFromEvent(e: PointerEvent | WheelEvent): Point {
  const r = svg.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

svg.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  // інакше після дотику браузер переведе фокус на полотно й закриє поле тексту
  e.preventDefault();
  svg.setPointerCapture(e.pointerId);
  const p = pointFromEvent(e);
  pointers.set(e.pointerId, p);
  if (pointers.size === 1) {
    const nodeEl = (e.target as Element).closest<SVGGElement>('[data-id]');
    gesture = { type: 'tap', start: p, last: p, nodeId: nodeEl?.dataset.id ?? null };
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    gesture = { type: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  }
});

svg.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId) || !gesture) return;
  const p = pointFromEvent(e);
  pointers.set(e.pointerId, p);
  if (gesture.type === 'pinch') {
    if (pointers.size < 2) return;
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    zoomAt(dist / gesture.dist, (a.x + b.x) / 2, (a.y + b.y) / 2);
    gesture.dist = dist;
    return;
  }
  if (gesture.type === 'pan-after-pinch') return;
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

function endPointer(e: PointerEvent): void {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  svg.classList.remove('panning');
  if (gesture?.type === 'tap' && e.type === 'pointerup') onTap(gesture.nodeId);
  if (pointers.size === 0) gesture = null;
  else if (gesture?.type === 'pinch') gesture = { type: 'pan-after-pinch' };
}
svg.addEventListener('pointerup', endPointer);
svg.addEventListener('pointercancel', endPointer);

// Дотик до виділеного вузла — редагування; до іншого — виділення.
// Тож подвійний клік чи дотик теж відкриває редагування.
function onTap(nodeId: string | null): void {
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

type Arrow = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';

function navigate(key: Arrow): void {
  const id = state.selected ?? state.root.id;
  const it = itemOf(id);
  if (!it) return;
  const items = state.layout.items;
  let target: LayoutItem | null | undefined = null;
  if (key === 'ArrowRight' || key === 'ArrowLeft') {
    const dir = key === 'ArrowRight' ? 1 : -1;
    if (it.depth === 0) target = items.find((x) => x.depth === 1 && x.side === dir);
    else if (it.side === dir) target = items.find((x) => x.parentId === id);
    else if (it.parentId) target = itemOf(it.parentId);
  } else {
    // вгору/вниз — найближчий вузол того самого рівня й боку
    const dir = key === 'ArrowDown' ? 1 : -1;
    target = items
      .filter((x) => x.depth === it.depth && x.side === it.side && x !== it && (x.y - it.y) * dir > 0)
      .sort((a, b) => Math.abs(a.y - it.y) - Math.abs(b.y - it.y))[0];
  }
  if (target) { select(target.node.id); ensureVisible(target.node.id); }
}

const FORMAT_KEYS: Record<string, FormatAction | undefined> = {
  b: 'bold', i: 'italic', u: 'underline', и: 'bold', ш: 'italic', г: 'underline',
};

const NODE_KEYS = ['Tab', 'Enter', 'F2', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];

document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (document.querySelector('dialog[open]')) return;

  // Ctrl+B / I / U — і на виділеному вузлі, і під час набору (форматується весь вузол).
  // На українській розкладці ті самі клавіші дають и, ш, г.
  const formatAction = mod && !e.altKey && !e.shiftKey ? FORMAT_KEYS[e.key.toLowerCase()] : undefined;
  if (formatAction && (e.target === svg || e.target === editorText)) {
    e.preventDefault();
    doFormat(formatAction);
    return;
  }

  if (e.target === editorText) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); finishEdit(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finishEdit(false); }
    else if (e.key === 'Tab') { e.preventDefault(); finishEdit(true); doAddChild(); }
    return;
  }
  if (mod && !e.altKey && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (mod && !e.altKey && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }

  if (e.target !== svg) return;
  if (!state.selected && NODE_KEYS.includes(e.key)) {
    if (e.key === 'Tab') return; // нічого не виділено — Tab веде далі сторінкою
    state.selected = state.root.id;
  }
  const selected = state.selected;
  switch (e.key) {
    case 'Tab': if (!e.shiftKey) { e.preventDefault(); doAddChild(); } return;
    case 'Enter': e.preventDefault(); doAddSibling(); return;
    case 'F2': e.preventDefault(); if (selected) startEdit(selected); return;
    case 'Delete':
    case 'Backspace': e.preventDefault(); doDelete(); return;
    case 'Escape': select(null); return;
    case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown':
      e.preventDefault(); navigate(e.key); return;
    default:
      // друк літери на виділеному вузлі — одразу починаємо писати
      if (selected && e.key.length === 1 && !mod && !e.altKey) {
        e.preventDefault();
        startEdit(selected, e.key);
      }
  }
});

editorText.addEventListener('input', placeEditor);
editorText.addEventListener('blur', () => {
  // кнопка «Готово» сама завершить редагування
  setTimeout(() => { if (state.editing && document.activeElement !== editorText) finishEdit(true); }, 0);
});
button('editor-done').addEventListener('pointerdown', (e) => e.preventDefault());
button('editor-done').addEventListener('click', () => finishEdit(true));

// ---------- кнопки ----------

PALETTE.forEach((c, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'swatch';
  b.dataset.color = String(i);
  b.style.background = c.fill;
  b.setAttribute('aria-label', c.name);
  b.title = c.name;
  b.addEventListener('click', () => doColor(i));
  swatches.append(b);
});

const centerZoom = (factor: number) => () => zoomAt(factor, stage.clientWidth / 2, stage.clientHeight / 2);
const actions: Record<string, () => void> = {
  'add-child': doAddChild,
  'add-sibling': doAddSibling,
  'delete-node': doDelete,
  undo,
  redo,
  'new-map': doNewMap,
  'save-png': () => void doPng(),
  share: () => void openShare(),
  fit: fitView,
  'zoom-in': centerZoom(1.2),
  'zoom-out': centerZoom(1 / 1.2),
  'fmt-bold': () => doFormat('bold'),
  'fmt-italic': () => doFormat('italic'),
  'fmt-underline': () => doFormat('underline'),
  'fmt-smaller': () => doFormat('smaller'),
  'fmt-bigger': () => doFormat('bigger'),
};
for (const [id, fn] of Object.entries(actions)) button(id).addEventListener('click', fn);

const menu = $<HTMLDialogElement>('menu-dialog');
const menuActions: Record<string, () => void> = {
  share: actions.share, png: actions['save-png'], fit: fitView, new: doNewMap,
};
button('more').addEventListener('click', () => { finishEdit(true); menu.showModal(); });
menu.addEventListener('click', (e) => {
  if (e.target === menu) { menu.close(); return; }
  const btn = (e.target as Element).closest<HTMLElement>('[data-action]');
  if (!btn?.dataset.action) return;
  menu.close();
  menuActions[btn.dataset.action]?.();
});

for (const dlg of document.querySelectorAll('dialog')) {
  dlg.addEventListener('click', (e) => { if ((e.target as Element).closest('[data-close]')) dlg.close(); });
  dlg.addEventListener('close', () => svg.focus({ preventScroll: true }));
}

// ---------- поділитися посиланням ----------

const shareDialog = $<HTMLDialogElement>('share-dialog');
const shareInput = $<HTMLInputElement>('share-link');
const shareInfo = $('share-info');

async function openShare(): Promise<void> {
  finishEdit(true);
  const url = await makeShareUrl(state.root);
  shareInput.value = url;
  const len = url.length.toLocaleString('uk-UA');
  shareInfo.textContent = `Довжина посилання — ${len} символів.`;
  const long = url.length > LONG_LINK;
  $('share-warn').hidden = !long;
  $('share-warn-text').textContent = long
    ? `Карта велика: посилання має ${len} символів. Месенджер чи щоденник може його обрізати. Надійніше надіслати зображення.`
    : '';
  button('native-share').hidden = !('share' in navigator);
  shareDialog.showModal();
  shareInput.focus();
  shareInput.select();
}

button('copy-link').addEventListener('click', async () => {
  let ok = false;
  try {
    await navigator.clipboard.writeText(shareInput.value);
    ok = true;
  } catch {
    shareInput.select();
    try { ok = document.execCommand('copy'); } catch { ok = false; }
  }
  shareInfo.textContent = ok
    ? 'Скопійовано. Вставте посилання в повідомлення.'
    : 'Не вдалося скопіювати. Виділіть посилання й скопіюйте вручну.';
});

button('native-share').addEventListener('click', async () => {
  try {
    await navigator.share({ title: state.root.text || 'Карта знань', url: shareInput.value });
  } catch { /* користувач передумав */ }
});

button('share-png').addEventListener('click', () => { shareDialog.close(); void doPng(); });

// ---------- повідомлення ----------

let toastTimer = 0;
function toast(text: string): void {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 3500);
}

// ---------- відкриття посилання ----------

async function importFromHash(): Promise<boolean> {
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

window.addEventListener('hashchange', () => void importFromHash());

let resizeFrame = 0;
window.addEventListener('resize', () => {
  cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(applyView);
});

// ---------- старт ----------

async function init(): Promise<void> {
  await loadFonts();
  const saved = loadSaved();
  if (saved) state.root = saved;
  state.selected = state.root.id;
  render();
  fitView();
  await importFromHash();
  document.documentElement.dataset.ready = 'true';
}

void init();

// Для тестів і рушія запису відео (тип — у global.d.ts).
window.mindMap = {
  get root() { return state.root; },
  get view() { return { ...state.view }; },
};
