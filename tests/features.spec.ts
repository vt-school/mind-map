import { test, expect, type Page } from '@playwright/test';
import {
  openEditor, node, button, typeText, selectNode, mapOf, buildPlants, newMap, openMyMaps, fit, fromMenu,
} from './helpers';
import { readFile } from 'node:fs/promises';
import { decodeMap } from '../src/share';
import type { MapNode } from '../src/model';

test.beforeEach(async ({ page }) => {
  await openEditor(page);
});

const center = async (page: Page, name: string) => {
  const b = await node(page, name).locator('rect.box').boundingBox();
  if (!b) throw new Error('Немає вузла ' + name);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, top: b.y, h: b.height };
};

// Мишею: натиснути, повести кроками, відпустити.
async function mouseDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

// Пальцем: притримати, повести, відпустити (через CDP — справжні дотики).
async function touchDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  const cdp = await page.context().newCDPSession(page);
  const point = (p: { x: number; y: number }) => [{ x: p.x, y: p.y, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(from) });
  await page.waitForTimeout(600);
  for (let i = 1; i <= 12; i += 1) {
    const p = { x: from.x + (to.x - from.x) * i / 12, y: from.y + (to.y - from.y) * i / 12 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(p) });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

const drag = (page: Page, isMobile: boolean, from: { x: number; y: number }, to: { x: number; y: number }) =>
  (isMobile ? touchDrag(page, from, to) : mouseDrag(page, from, to));

const childrenOf = (map: { text: string; children: { text: string }[] }, text: string): string[] => {
  const find = (n: typeof map): typeof map | null => (n.text === text ? n : n.children.map((c) => find(c as typeof map)).find(Boolean) ?? null);
  return find(map)?.children.map((c) => c.text) ?? [];
};

async function shareUrl(page: Page) {
  const field = page.getByLabel('Посилання на карту');
  await expect(field).toHaveValue(/#m=1\./);
  return field.inputValue();
}

// ---------- мої карти ----------

test('мої карти: відкрити, зробити копію, видалити', async ({ page, isMobile }) => {
  await buildPlants(page);
  await newMap(page, isMobile);
  await typeText(page, 'Тварини');

  let dialog = await openMyMaps(page, isMobile);
  await expect(dialog.getByRole('listitem')).toHaveCount(2);
  await expect(dialog.getByRole('button', { name: 'Відкрити карту «Тварини»' })).toHaveAttribute('aria-current', 'true');
  await expect(dialog.getByText('6 вузлів')).toBeVisible();

  await dialog.getByRole('button', { name: 'Копія карти «Рослини»' }).click();
  await expect(dialog.getByRole('listitem')).toHaveCount(3);
  await dialog.getByRole('button', { name: 'Відкрити карту «Рослини (копія)»' }).click();
  await expect(page.getByRole('treeitem')).toHaveCount(6);
  await expect(button(page, 'Скасувати')).toBeDisabled(); // у кожної карти своя історія

  // видаляємо відкриту карту — відкривається інша
  dialog = await openMyMaps(page, isMobile);
  page.once('dialog', (d) => void d.accept());
  await dialog.getByRole('button', { name: 'Видалити карту «Рослини (копія)»' }).click();
  await expect(dialog.getByRole('listitem')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Закрити' }).click();
  await expect(node(page, 'Рослини (копія)')).toHaveCount(0);

  // після перезавантаження відкривається та сама карта
  const opened = await page.evaluate(() => window.mindMap.mapId);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  expect(await page.evaluate(() => window.mindMap.mapId)).toBe(opened);
});

test('незмінена нова карта не засмічує список', async ({ page, isMobile }) => {
  await buildPlants(page);
  await newMap(page, isMobile);
  await page.keyboard.press('Escape');
  await newMap(page, isMobile); // ще раз — та сама порожня карта
  await page.keyboard.press('Escape');
  const dialog = await openMyMaps(page, isMobile);
  await expect(dialog.getByRole('listitem')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Відкрити карту «Рослини»' }).click();
  const again = await openMyMaps(page, isMobile);
  await expect(again.getByRole('listitem')).toHaveCount(1);
});

// ---------- згортання ----------

test('згортання гілки: кружечок з числом, зберігається й іде в посилання', async ({ page, isMobile }) => {
  await buildPlants(page);
  await selectNode(page, 'Будова');
  await expect(node(page, 'Будова')).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('button', { name: 'Згорнути гілку «Будова»' }).click();
  await expect(page.getByRole('treeitem')).toHaveCount(4);
  await expect(node(page, 'Будова')).toHaveAttribute('aria-expanded', 'false');
  const unfold = page.getByRole('button', { name: 'Розгорнути гілку «Будова» (2 вузли)' });
  await expect(unfold).toBeVisible();

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByRole('treeitem')).toHaveCount(4);

  await fromMenu(page, isMobile, 'Поділитися посиланням');
  const url = await shareUrl(page);
  const shared: MapNode = await decodeMap(url.split('#m=')[1]);
  expect(shared.children.find((c) => c.text === 'Будова')?.collapsed).toBe(true);
  await page.getByRole('dialog', { name: 'Поділитися посиланням' }).getByRole('button', { name: 'Закрити' }).click();

  await unfold.click();
  await expect(page.getByRole('treeitem')).toHaveCount(6);
  await button(page, 'Скасувати').click();
  await expect(page.getByRole('treeitem')).toHaveCount(4);
});

test('пробіл згортає й розгортає виділену гілку', async ({ page, isMobile }) => {
  test.skip(isMobile, 'клавіатура — лише на компʼютері');
  await buildPlants(page);
  await selectNode(page, 'Значення');
  await page.keyboard.press(' ');
  await expect(node(page, 'кисень')).toHaveCount(0);
  await page.keyboard.press(' ');
  await expect(node(page, 'кисень')).toHaveCount(1);
});

test('PNG малює й згорнуті гілки', async ({ page, isMobile }) => {
  await buildPlants(page);
  const full = await pngSize(page, isMobile);
  await selectNode(page, 'Будова');
  await page.getByRole('button', { name: 'Згорнути гілку «Будова»' }).click();
  expect(await pngSize(page, isMobile)).toEqual(full);
});

async function pngSize(page: Page, isMobile: boolean) {
  const download = page.waitForEvent('download');
  await fromMenu(page, isMobile, 'Зберегти як зображення');
  const buf = await readFile(await (await download).path());
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

// ---------- кольорові лінії ----------

test('лінії гілок мають колір гілки й тоншають від центру', async ({ page }) => {
  await buildPlants(page);
  await selectNode(page, 'Будова');
  await button(page, 'Синій').click();
  const edges = await page.evaluate(() => {
    const byText = (t: string) => document.querySelector(`[role=treeitem][aria-label="${t}"]`)?.getAttribute('data-id');
    const edge = (t: string) => document.querySelector(`.edge[data-to="${byText(t)}"]`);
    return ['Будова', 'корінь', 'Значення'].map((t) => ({ stroke: edge(t)?.getAttribute('stroke'), width: edge(t)?.getAttribute('stroke-width') }));
  });
  expect(edges[0]).toEqual({ stroke: '#2563eb', width: '6' });
  expect(edges[1]).toEqual({ stroke: '#2563eb', width: '3.5' });
  expect(edges[2].stroke).not.toBe('#2563eb');
});

// ---------- перетягування ----------

test('перетягнути вузол на інший — стає його дочірнім і бере колір гілки', async ({ page, isMobile }) => {
  await buildPlants(page);
  await selectNode(page, 'Будова');
  await button(page, 'Зелений').click();
  await fit(page);
  await drag(page, isMobile, await center(page, 'листок'), await center(page, 'Значення'));
  const map = await mapOf(page);
  expect(childrenOf(map, 'Значення')).toEqual(['кисень', 'листок']);
  expect(childrenOf(map, 'Будова')).toEqual(['корінь']);
  const target = map.children.find((c) => c.text === 'Значення');
  expect(target?.children[1].color).toBe(target?.color); // колір нової гілки
  await button(page, 'Скасувати').click();
  expect(childrenOf(await mapOf(page), 'Будова')).toEqual(['корінь', 'листок']);
});

test('перетягнути на верхній край вузла — стає перед ним', async ({ page, isMobile }) => {
  await buildPlants(page);
  await fit(page);
  const target = await center(page, 'корінь');
  await drag(page, isMobile, await center(page, 'листок'), { x: target.x, y: target.top + target.h * 0.1 });
  expect(childrenOf(await mapOf(page), 'Будова')).toEqual(['листок', 'корінь']);
});

test('перетягнути на порожнє місце — вузол стоїть там разом з гілкою, «Розкласти автоматично» повертає', async ({ page, isMobile }) => {
  await buildPlants(page);
  await fit(page);
  const autoLayout = isMobile ? null : button(page, 'Розкласти автоматично');
  if (autoLayout) await expect(autoLayout).toBeHidden();
  const before = { b: await center(page, 'Будова'), k: await center(page, 'корінь') };
  // пересуваємо вгору на вільне місце
  const to = { x: before.b.x, y: Math.max(before.b.y - 90, 70) };
  await drag(page, isMobile, before.b, to);
  const after = { b: await center(page, 'Будова'), k: await center(page, 'корінь') };
  expect(after.b.y).toBeLessThan(before.b.y - 30);
  // гілка поїхала разом із вузлом
  expect(after.k.y - after.b.y).toBeCloseTo(before.k.y - before.b.y, 0);
  expect(childrenOf(await mapOf(page), 'Рослини')).toEqual(['Будова', 'Значення']);

  // у посилання ручні зсуви не йдуть: там карта розкладається автоматично
  await fromMenu(page, isMobile, 'Поділитися посиланням');
  const url = await shareUrl(page);
  expect(JSON.stringify(await decodeMap(url.split('#m=')[1]))).not.toContain('offset');
  await page.getByRole('dialog', { name: 'Поділитися посиланням' }).getByRole('button', { name: 'Закрити' }).click();

  await fromMenu(page, isMobile, 'Розкласти автоматично');
  await fit(page);
  const back = await center(page, 'Будова');
  expect(back.y).toBeCloseTo(before.b.y, 0);
});

test('під час перетягування лінія від батька тягнеться за вузлом і не перетинає його', async ({ page, isMobile }) => {
  test.skip(isMobile, 'мишею');
  await buildPlants(page);
  await fit(page);
  const id = await page.evaluate(() => document.querySelector('[role=treeitem][aria-label="Значення"]')?.getAttribute('data-id'));
  const edge = page.locator(`.edge[data-to="${id}"]`);
  const before = await edge.getAttribute('d');
  const c = await center(page, 'Значення');
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x - 20, c.y - 160, { steps: 10 }); // високо над центром
  const during = await edge.getAttribute('d');
  expect(during).not.toBe(before);
  // лінія закінчується на краю вузла, а не всередині
  const end = during?.trim().split(/[ ,MC]+/).filter(Boolean).map(Number).slice(-2) ?? [];
  const box = await node(page, 'Значення').locator('rect.box').boundingBox();
  const view = await page.evaluate(() => window.mindMap.view);
  const svgBox = await page.locator('#canvas').boundingBox();
  const sx = (svgBox?.x ?? 0) + view.x + end[0] * view.k;
  const sy = (svgBox?.y ?? 0) + view.y + end[1] * view.k;
  const onEdge = Math.abs(sy - ((box?.y ?? 0) + (box?.height ?? 0))) < 3 || Math.abs(sy - (box?.y ?? 0)) < 3
    || Math.abs(sx - (box?.x ?? 0)) < 3 || Math.abs(sx - ((box?.x ?? 0) + (box?.width ?? 0))) < 3;
  expect(onEdge).toBe(true);
  await page.mouse.up();
  // після відпускання лінія так само йде до нового місця
  expect(await edge.getAttribute('d')).toBe(during);
});

test('Alt+↑/↓ переставляє вузол серед сусідніх', async ({ page, isMobile }) => {
  test.skip(isMobile, 'клавіатура — лише на компʼютері');
  await buildPlants(page);
  await selectNode(page, 'листок');
  await page.keyboard.press('Alt+ArrowUp');
  expect(childrenOf(await mapOf(page), 'Будова')).toEqual(['листок', 'корінь']);
  await page.keyboard.press('Alt+ArrowUp'); // вище нікуди — нічого не міняється
  await page.keyboard.press('Alt+ArrowDown');
  expect(childrenOf(await mapOf(page), 'Будова')).toEqual(['корінь', 'листок']);
});

test('корінь не перетягується: рух від нього зсуває полотно', async ({ page, isMobile }) => {
  test.skip(isMobile, 'мишею');
  await buildPlants(page);
  const before = await page.evaluate(() => window.mindMap.view);
  const c = await center(page, 'Рослини');
  await mouseDrag(page, c, { x: c.x + 80, y: c.y + 40 });
  const after = await page.evaluate(() => window.mindMap.view);
  expect(after.x - before.x).toBeCloseTo(80, -1);
});

// ---------- без інтернету ----------

test('без інтернету сайт відкривається з карти, збереженої на пристрої', async ({ page, context }) => {
  await buildPlants(page);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload(); // тепер сторінкою керує service worker
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByRole('treeitem')).toHaveCount(6);
  await context.setOffline(false);
});

test('сайт не пропонує встановлення: без маніфесту', async ({ page }) => {
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
});
