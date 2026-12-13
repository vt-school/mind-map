// Кілька карт на пристрої (localStorage).
//   mind-map:maps       — список карт [{ id, title, updated, nodes }]
//   mind-map:map:<id>   — сама карта { root }
//   mind-map:current    — id відкритої карти
// Перша версія мала одну карту під ключем mind-map:v1 — її переносимо в список.

import { sanitize, countNodes, newId, type MapNode } from './model';

const LIST_KEY = 'mind-map:maps';
const CURRENT_KEY = 'mind-map:current';
const LEGACY_KEY = 'mind-map:v1';
const mapKey = (id: string) => 'mind-map:map:' + id;

export interface MapInfo {
  id: string;
  title: string;
  /** Час останньої зміни, мс. */
  updated: number;
  nodes: number;
}

function readList(): MapInfo[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LIST_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((m): m is MapInfo => m && typeof m.id === 'string')
      .map((m) => ({ id: m.id, title: String(m.title ?? ''), updated: Number(m.updated) || 0, nodes: Number(m.nodes) || 1 }));
  } catch {
    return [];
  }
}

function writeList(list: MapInfo[]): void {
  localStorage.setItem(LIST_KEY, JSON.stringify(list));
}

const titleOf = (root: MapNode) => root.text.trim() || 'Без назви';

/** Карти, найновіші першими. */
export function listMaps(): MapInfo[] {
  return readList().sort((a, b) => b.updated - a.updated);
}

export function loadMap(id: string): MapNode | null {
  try {
    const raw = localStorage.getItem(mapKey(id));
    return raw ? sanitize(JSON.parse(raw).root) : null;
  } catch {
    return null;
  }
}

/** Зберігає карту й оновлює список. Кидає помилку, якщо місця немає. */
export function saveMap(id: string, root: MapNode): void {
  localStorage.setItem(mapKey(id), JSON.stringify({ root }));
  const list = readList().filter((m) => m.id !== id);
  list.push({ id, title: titleOf(root), updated: Date.now(), nodes: countNodes(root) });
  writeList(list);
}

export function deleteMap(id: string): void {
  localStorage.removeItem(mapKey(id));
  writeList(readList().filter((m) => m.id !== id));
}

export function newMapId(): string {
  return 'm' + newId();
}

export function getCurrentId(): string | null {
  try { return localStorage.getItem(CURRENT_KEY); } catch { return null; }
}

export function setCurrentId(id: string): void {
  try { localStorage.setItem(CURRENT_KEY, id); } catch { /* приватний режим — не страшно */ }
}

/** Переносить карту з першої версії (один ключ) у список. */
export function migrateLegacy(): void {
  try {
    const raw = localStorage.getItem(LEGACY_KEY);
    if (!raw) return;
    const root = sanitize(JSON.parse(raw).root);
    const id = newMapId();
    saveMap(id, root);
    if (!getCurrentId()) setCurrentId(id);
    localStorage.removeItem(LEGACY_KEY);
  } catch { /* пошкоджене — пропускаємо */ }
}
