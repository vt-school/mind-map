import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  openEditor, node, button, typeText, selectNode, buildPlants, fit, fromMenu,
} from './helpers';
import { decodeMap } from '../src/share';
import type { MapNode } from '../src/model';

test.beforeEach(async ({ page }) => {
  await openEditor(page);
});

const root = (page: Page): Promise<MapNode> => page.evaluate(() => JSON.parse(JSON.stringify(window.mindMap.root)));
const byText = (n: MapNode, text: string): MapNode | null =>
  n.text === text ? n : n.children.map((c) => byText(c, text)).find(Boolean) ?? null;

async function sharedMap(page: Page, isMobile: boolean): Promise<MapNode> {
  await fromMenu(page, isMobile, 'Поділитися посиланням');
  const dialog = page.getByRole('dialog', { name: 'Поділитися посиланням' });
  const field = dialog.getByLabel('Посилання на карту');
  await expect(field).toHaveValue(/#m=1\./);
  const map = await decodeMap((await field.inputValue()).split('#m=')[1]);
  await dialog.getByRole('button', { name: 'Закрити' }).click();
  return map;
}

const boxOf = async (page: Page, name: string) => {
  const b = await node(page, name).locator('rect.box').boundingBox();
  if (!b) throw new Error('Немає вузла ' + name);
  return b;
};

// ---------- підпис ----------

test('підпис роботи: під картою, на зображенні, у посиланні', async ({ page, isMobile }) => {
  await buildPlants(page);
  const btn = button(page, 'Підписати роботу');
  const at = await btn.boundingBox();
  await btn.click();
  // поле стоїть на місці кнопки
  const input = page.getByLabel('Імʼя та клас');
  await expect(input).toBeFocused();
  const field = await input.boundingBox();
  expect(Math.abs((field?.x ?? 0) - (at?.x ?? 0))).toBeLessThan(2);
  // на телефоні — нагорі, щоб клавіатура не закрила
  const stage = await page.locator('#stage').boundingBox();
  if (isMobile) expect((field?.y ?? 0) - (stage?.y ?? 0)).toBeLessThan(20);
  await input.fill('Олена Коваль, 7-Б');
  await input.press('Enter');
  await expect(input).toBeHidden();
  await expect(page.getByRole('button', { name: 'Підпис роботи: Олена Коваль, 7-Б. Змінити' })).toBeVisible();
  expect((await root(page)).signature).toBe('Олена Коваль, 7-Б');

  expect((await sharedMap(page, isMobile)).signature).toBe('Олена Коваль, 7-Б');

  const download = page.waitForEvent('download');
  await fromMenu(page, isMobile, 'Зберегти як зображення');
  expect((await download).suggestedFilename()).toBe('Рослини — Олена Коваль, 7-Б.png');

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByRole('button', { name: /Підпис роботи: Олена Коваль/ })).toBeVisible();

  // Escape — без змін
  await page.getByRole('button', { name: /Підпис роботи: Олена Коваль/ }).click();
  await page.getByLabel('Імʼя та клас').fill('інше');
  await page.getByLabel('Імʼя та клас').press('Escape');
  expect((await root(page)).signature).toBe('Олена Коваль, 7-Б');
});

test('підпис — у лівому нижньому куті екрана й не рухається разом з картою', async ({ page }) => {
  await buildPlants(page);
  await page.mouse.click(5, 300); // зняти виділення: на телефоні нижня панель піднімає підпис
  const sign = button(page, 'Підписати роботу');
  const stage = await page.locator('#stage').boundingBox();
  const at = await sign.boundingBox();
  expect((at?.x ?? 0) - (stage?.x ?? 0)).toBeLessThan(24);
  expect((stage?.y ?? 0) + (stage?.height ?? 0) - ((at?.y ?? 0) + (at?.height ?? 0))).toBeLessThan(120);

  // тягнемо карту в лівий нижній кут — підпис лишається на місці
  const c = await boxOf(page, 'Рослини');
  const from = { x: c.x + c.width + 120, y: c.y - 80 }; // порожнє місце
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 500, from.y + 300, { steps: 10 });
  await page.mouse.up();
  expect(await sign.boundingBox()).toEqual(at);
});

test('поділитися без підпису: нагадування й підпис просто з діалогу', async ({ page, isMobile }) => {
  await buildPlants(page);
  await fromMenu(page, isMobile, 'Поділитися посиланням');
  const share = page.getByRole('dialog', { name: 'Поділитися посиланням' });
  await expect(share.getByText('Робота не підписана')).toBeVisible();
  await share.getByRole('button', { name: 'Підписати роботу' }).click();
  await expect(share).toBeHidden();
  await page.getByLabel('Імʼя та клас').fill('Іван, 6-А');
  await page.getByLabel('Імʼя та клас').press('Enter');
  // діалог поділитися відкривається знову — вже з підписаною картою
  await expect(share).toBeVisible();
  await expect(share.getByText('Робота не підписана')).toBeHidden();
  const url = await share.getByLabel('Посилання на карту').inputValue();
  expect((await decodeMap(url.split('#m=')[1])).signature).toBe('Іван, 6-А');
});

// ---------- рамка ----------

test('рамка навколо гілки: охоплює гілку, не налазить на сусідні, іде в посилання', async ({ page, isMobile }) => {
  await buildPlants(page);
  await selectNode(page, 'Будова');
  const toggle = button(page, 'Рамка навколо гілки');
  await toggle.click();
  await button(page, 'Обвести рамкою').click();
  await page.getByLabel('Підпис рамки').press('Enter');
  await expect(page.locator('rect.frame.selected')).toHaveCount(1);
  // рамка пунктирна — і вибрана теж
  expect(await page.locator('rect.frame').evaluate((el) => getComputedStyle(el).strokeDasharray)).not.toBe('none');
  await selectNode(page, 'Будова');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await fit(page);
  const frame = await page.locator('rect.frame').boundingBox();
  if (!frame) throw new Error('Немає рамки');
  for (const name of ['Будова', 'корінь', 'листок']) {
    const b = await boxOf(page, name);
    expect(b.x).toBeGreaterThan(frame.x);
    expect(b.y).toBeGreaterThan(frame.y);
    expect(b.x + b.width).toBeLessThan(frame.x + frame.width);
    expect(b.y + b.height).toBeLessThan(frame.y + frame.height);
  }
  for (const name of ['Рослини', 'Значення', 'кисень']) {
    const b = await boxOf(page, name);
    const inside = b.x < frame.x + frame.width && b.x + b.width > frame.x && b.y < frame.y + frame.height && b.y + b.height > frame.y;
    expect(inside, name).toBe(false);
  }
  expect(byText(await sharedMap(page, isMobile), 'Будова')?.boxed).toBe(true);
  await button(page, 'Скасувати').click();
  await expect(page.locator('rect.frame')).toHaveCount(0);
});

test('підпис рамки: над гілкою, змінюється дотиком, іде в посилання; «Прибрати рамку»', async ({ page, isMobile }) => {
  await buildPlants(page);
  await selectNode(page, 'Будова');
  await button(page, 'Рамка навколо гілки').click();
  await button(page, 'Обвести рамкою').click();
  // поле підпису стоїть на місці підпису, на верхній лінії рамки
  const input = page.getByLabel('Підпис рамки');
  await expect(input).toBeFocused();
  await input.fill('Частини рослини');
  await input.press('Enter');
  await expect(input).toBeHidden();
  const label = page.locator('.frame-label');
  await expect(label).toHaveText('Частини рослини');
  expect(byText(await root(page), 'Будова')?.boxLabel).toBe('Частини рослини');
  expect(byText(await sharedMap(page, isMobile), 'Будова')?.boxLabel).toBe('Частини рослини');

  // підпис не налазить на вузли гілки
  await fit(page);
  const lb = await label.boundingBox();
  for (const name of ['Будова', 'корінь', 'листок']) {
    const b = await boxOf(page, name);
    const overlap = (lb?.x ?? 0) < b.x + b.width && (lb?.x ?? 0) + (lb?.width ?? 0) > b.x
      && (lb?.y ?? 0) < b.y + b.height && (lb?.y ?? 0) + (lb?.height ?? 0) > b.y;
    expect(overlap, name).toBe(false);
  }

  // перший дотик — меню рамки, другий — підпис на місці
  await page.mouse.click(5, 300);
  await label.click();
  await expect(page.getByRole('toolbar', { name: 'Дії з рамкою' })).toBeVisible();
  await label.click();
  await expect(input).toHaveValue('Частини рослини');
  await input.fill('Частини');
  await input.press('Enter');
  await expect(label).toHaveText('Частини');
  await button(page, 'Прибрати рамку').click();
  await expect(page.locator('rect.frame')).toHaveCount(0);
  expect(byText(await root(page), 'Будова')?.boxLabel).toBeUndefined();
  await button(page, 'Скасувати').click();
  await expect(label).toHaveText('Частини');
});

test('білий колір: гілка без кольору, лінія сіра', async ({ page }) => {
  await buildPlants(page);
  await selectNode(page, 'Будова');
  const white = button(page, 'Білий');
  await expect(white).toHaveAttribute('aria-pressed', 'false');
  await white.click();
  await expect(white).toHaveAttribute('aria-pressed', 'true');
  const map = await root(page);
  expect(byText(map, 'Будова')?.color).toBeNull();
  expect(byText(map, 'корінь')?.color).toBeNull();
  const id = byText(map, 'Будова')?.id;
  await expect(page.locator(`.edge[data-to="${id}"]`)).toHaveAttribute('stroke', '#9ca3af');
});

test('у центрального вузла рамки немає', async ({ page }) => {
  await expect(button(page, 'Рамка навколо гілки')).toBeDisabled();
});

// ---------- стрілки ----------

test('стрілка між гілками: з підписом, змінюється, видаляється, іде в посилання', async ({ page, isMobile }) => {
  await buildPlants(page);
  await selectNode(page, 'листок');
  await button(page, 'Стрілка до іншого вузла').click();
  await expect(page.getByText('Торкніться вузла, до якого веде стрілка')).toBeVisible();
  await node(page, 'кисень').click();
  // нова стрілка одразу пропонує підпис — поле посередині стрілки
  const input = page.getByLabel('Підпис стрілки');
  await expect(input).toBeFocused();
  await input.fill('дає');
  await input.press('Enter');
  await expect(page.getByText('Торкніться вузла')).toBeHidden();

  const arrow = page.getByRole('button', { name: 'Стрілка «листок» → «кисень» (дає)' });
  await expect(arrow).toHaveCount(1);
  await expect(page.locator('.link-label text')).toHaveText('дає');

  const shared = await sharedMap(page, isMobile);
  const kysen = byText(shared, 'кисень');
  expect(byText(shared, 'листок')?.links).toEqual([{ to: kysen?.id, label: 'дає' }]);

  // дотик до підпису — меню стрілки; видаляємо, «Скасувати» повертає
  await page.mouse.click(5, 300);
  await page.locator('.link-label').click();
  await expect(page.getByRole('toolbar', { name: 'Дії зі стрілкою' })).toBeVisible();
  await button(page, 'Видалити стрілку').click();
  await expect(arrow).toHaveCount(0);
  await button(page, 'Скасувати').click();
  await expect(arrow).toHaveCount(1);

  // видалили вузол-ціль — стрілка зникає разом з ним
  await selectNode(page, 'кисень');
  await button(page, 'Видалити вузол').click();
  await expect(page.locator('.link')).toHaveCount(0);
  expect(byText(await root(page), 'листок')?.links).toBeUndefined();
});

test('меню стрілки: напрямок, підпис на місці, кілька стрілок від вузла', async ({ page, isMobile }) => {
  await buildPlants(page);
  await selectNode(page, 'листок');
  await button(page, 'Стрілка до іншого вузла').click();
  await node(page, 'кисень').click();
  await page.getByLabel('Підпис стрілки').press('Enter');
  // ще одна стрілка від того самого вузла
  await selectNode(page, 'листок');
  await button(page, 'Стрілка до іншого вузла').click();
  await node(page, 'Значення').click();
  await page.getByLabel('Підпис стрілки').fill('для');
  await page.getByLabel('Підпис стрілки').press('Enter');
  await expect(page.locator('path.link')).toHaveCount(2);

  const tools = page.getByRole('toolbar', { name: 'Дії зі стрілкою' });
  await expect(tools).toBeVisible();
  const line = page.locator('path.link[data-link$="|' + byText(await root(page), 'Значення')?.id + '"]');
  await expect(line).toHaveAttribute('marker-end', /arrow-head/);
  await tools.getByRole('button', { name: 'Стрілка в обидва боки' }).click();
  await expect(line).toHaveAttribute('marker-start', /arrow-head/);
  await expect(line).toHaveAttribute('marker-end', /arrow-head/);
  await tools.getByRole('button', { name: 'Стрілка назад' }).click();
  await expect(line).toHaveAttribute('marker-start', /arrow-head/);
  await expect(line).not.toHaveAttribute('marker-end', /.+/);
  await tools.getByRole('button', { name: 'Лінія без стрілки' }).click();
  await expect(line).not.toHaveAttribute('marker-start', /.+/);
  await expect(tools.getByRole('button', { name: 'Лінія без стрілки' })).toHaveAttribute('aria-pressed', 'true');

  // кнопка «Підпис» відкриває поле на місці
  await tools.getByRole('button', { name: 'Підпис' }).click();
  await expect(page.getByLabel('Підпис стрілки')).toHaveValue('для');
  await page.getByLabel('Підпис стрілки').press('Escape');

  const shared = await sharedMap(page, isMobile);
  const links = byText(shared, 'листок')?.links ?? [];
  expect(links.map((l) => l.dir ?? null)).toEqual([null, 'none']);
  expect(links[1].label).toBe('для');
  await button(page, 'Скасувати').click();
  expect(byText(await root(page), 'листок')?.links?.[1].dir).toBe('back');
});

test('стрілку можна пересунути: кінці лишаються на вузлах, вигин іде в посилання', async ({ page, isMobile }) => {
  await buildPlants(page);
  await selectNode(page, 'листок');
  await button(page, 'Стрілка до іншого вузла').click();
  await node(page, 'кисень').click();
  await page.getByLabel('Підпис стрілки').press('Enter');
  const tools = page.getByRole('toolbar', { name: 'Дії зі стрілкою' });
  await expect(tools).toBeVisible();
  await expect(tools.getByRole('button', { name: 'Звичайна дуга' })).toBeHidden();

  const kysenId = byText(await root(page), 'кисень')?.id;
  const line = page.locator(`path.link[data-link$="|${kysenId}"]`);
  const startOf = async () => (await line.getAttribute('d'))?.match(/^M(\S+) (\S+)/)?.slice(1).map(Number) ?? [];
  const startBefore = await startOf();
  const handle = page.locator('.link-handle');
  const h = await handle.boundingBox();
  if (!h) throw new Error('Немає кружечка стрілки');
  const from = { x: h.x + h.width / 2, y: h.y + h.height / 2 };
  const to = { x: from.x + 40, y: from.y - 70 };
  if (isMobile) {
    // вибрану стрілку тягнуть пальцем без притримування
    const cdp = await page.context().newCDPSession(page);
    const point = (p: { x: number; y: number }) => [{ x: p.x, y: p.y, id: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(from) });
    for (let i = 1; i <= 10; i += 1) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point({ x: from.x + (to.x - from.x) * i / 10, y: from.y + (to.y - from.y) * i / 10 }) });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();
  }

  // середина дуги — там, куди відпустили; стрілка та сама й на тих самих вузлах
  const after = await handle.boundingBox();
  expect(Math.abs(after!.x + after!.width / 2 - to.x)).toBeLessThan(4);
  expect(Math.abs(after!.y + after!.height / 2 - to.y)).toBeLessThan(4);
  const links = byText(await root(page), 'листок')?.links ?? [];
  expect(links).toHaveLength(1);
  expect(links[0].to).toBe(kysenId);
  expect(links[0].bend).toBeDefined();
  // початок лінії лишився біля вузла «листок» (лише ковзнув по його краю)
  const startAfter = await startOf();
  expect(Math.hypot(startAfter[0] - startBefore[0], startAfter[1] - startBefore[1])).toBeLessThan(80);

  expect(byText(await sharedMap(page, isMobile), 'листок')?.links?.[0].bend).toEqual(links[0].bend);

  // «Звичайна дуга» повертає автоматичний вигин, «Скасувати» — знову вигнуту
  await expect(tools.getByRole('button', { name: 'Звичайна дуга' })).toBeVisible();
  await tools.getByRole('button', { name: 'Звичайна дуга' }).click();
  expect(byText(await root(page), 'листок')?.links?.[0].bend).toBeUndefined();
  await button(page, 'Скасувати').click();
  expect(byText(await root(page), 'листок')?.links?.[0].bend).toEqual(links[0].bend);
});

test('зберегти як зображення: вікно вибору місця', async ({ page, isMobile }) => {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.savedPng = null;
    w.showSaveFilePicker = async (opts: { suggestedName: string }) => {
      if (w.cancelSave) throw new DOMException('Скасовано', 'AbortError');
      return {
        createWritable: async () => {
          const parts: Blob[] = [];
          return {
            write: async (b: Blob) => { parts.push(b); },
            close: async () => {
              const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
              w.savedPng = { name: opts.suggestedName, head: String.fromCharCode(...bytes.slice(1, 4)) };
            },
          };
        },
      };
    };
  });
  await page.reload();
  await buildPlants(page);
  await fromMenu(page, isMobile, 'Зберегти як зображення');
  await expect(page.getByText('Зображення збережено')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).savedPng)).toEqual({ name: 'Рослини.png', head: 'PNG' });

  // закрили вікно — нічого не зберігаємо й не кажемо, що збережено
  await page.evaluate(() => { const w = window as unknown as Record<string, unknown>; w.cancelSave = true; w.savedPng = null; });
  const toast = page.locator('#toast');
  await expect(toast).not.toHaveClass(/show/, { timeout: 6000 });
  await fromMenu(page, isMobile, 'Зберегти як зображення');
  await page.waitForTimeout(500);
  await expect(toast).not.toHaveClass(/show/);
  expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).savedPng)).toBeNull();
});

test('режим стрілки скасовується дотиком до порожнього місця', async ({ page }) => {
  await buildPlants(page);
  await selectNode(page, 'листок');
  await button(page, 'Стрілка до іншого вузла').click();
  await expect(page.getByText('Торкніться вузла, до якого веде стрілка')).toBeVisible();
  await page.mouse.click(30, 200);
  await expect(page.getByText('Торкніться вузла, до якого веде стрілка')).toBeHidden();
  await expect(page.locator('.link')).toHaveCount(0);
});

test('стрілка до вузла в згорнутій гілці веде до самої гілки', async ({ page }) => {
  await buildPlants(page);
  await selectNode(page, 'корінь');
  await button(page, 'Стрілка до іншого вузла').click();
  await node(page, 'кисень').click();
  await page.getByLabel('Підпис стрілки').press('Enter');
  await selectNode(page, 'Значення');
  await page.getByRole('button', { name: 'Згорнути гілку «Значення»' }).click();
  await expect(page.getByRole('button', { name: 'Стрілка «корінь» → «кисень»' })).toHaveCount(1);
  await expect(node(page, 'кисень')).toHaveCount(0);
});

// ---------- окремі вузли ----------

test('окремий вузол: без лінії до центру, рухається, прикріплюється перетягуванням', async ({ page, isMobile }) => {
  await buildPlants(page);
  await button(page, 'Додати окремий вузол').click();
  await typeText(page, 'Цікаво');
  const free = byText(await root(page), 'Цікаво');
  expect(free?.free).toBe(true);
  const id = free?.id ?? '';
  await expect(page.locator(`.edge[data-to="${id}"]`)).toHaveCount(0);
  await selectNode(page, 'Цікаво');
  await expect(button(page, 'Додати сусідній вузол')).toBeHidden();
  await button(page, 'Додати дочірній вузол').click();
  await typeText(page, 'факт');

  const shared = await sharedMap(page, isMobile);
  const sharedFree = byText(shared, 'Цікаво');
  expect(sharedFree?.free).toBe(true);
  expect(sharedFree?.pos).toEqual(free?.pos);
  expect(sharedFree?.children.map((c) => c.text)).toEqual(['факт']);

  if (isMobile) return; // перетягування пальцем перевірено в features.spec.ts
  await fit(page);
  const b = await boxOf(page, 'Цікаво');
  const start = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 60, start.y + 40, { steps: 8 });
  await page.mouse.up();
  const moved = byText(await root(page), 'Цікаво');
  expect(moved?.free).toBe(true);
  expect(moved?.pos?.x).not.toBe(free?.pos?.x);

  // кинули на вузол дерева — стає звичайною гілкою
  await fit(page);
  const from = await boxOf(page, 'Цікаво');
  const to = await boxOf(page, 'Значення');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  const attached = byText(await root(page), 'Значення');
  expect(attached?.children.map((c) => c.text)).toEqual(['кисень', 'Цікаво']);
  expect(byText(await root(page), 'Цікаво')?.free).toBeUndefined();
});

test('подвійний клік по порожньому місцю — окремий вузол там', async ({ page, isMobile }) => {
  test.skip(isMobile, 'мишею');
  await page.mouse.click(300, 300);
  await page.mouse.click(300, 300);
  await typeText(page, 'Ідея');
  const b = await boxOf(page, 'Ідея');
  expect(Math.abs(b.x + b.width / 2 - 300)).toBeLessThan(10);
});

// ---------- згортання центру ----------

test('центральний вузол згортає всі гілки, окремі вузли лишаються', async ({ page }) => {
  await buildPlants(page);
  await button(page, 'Додати окремий вузол').click();
  await typeText(page, 'Окремо');
  await selectNode(page, 'Рослини');
  await page.getByRole('button', { name: 'Згорнути усі гілки «Рослини»' }).click();
  await expect(page.getByRole('treeitem')).toHaveCount(2);
  await expect(node(page, 'Окремо')).toHaveCount(1);
  await expect(node(page, 'Рослини')).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: 'Розгорнути усі гілки «Рослини» (5 вузлів)' }).click();
  await expect(page.getByRole('treeitem')).toHaveCount(7);
});

// ---------- шапка на iPad ----------

test('на iPad усі кнопки шапки вміщуються', async ({ page, isMobile }) => {
  test.skip(isMobile, 'розмір вікна задаємо самі');
  for (const width of [744, 820, 1024, 1180]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const name of ['Мої карти', 'Нова карта', 'Зберегти як зображення', 'Поділитися посиланням']) {
      const b = await button(page, name).boundingBox();
      expect(b, `${name} при ${width}`).not.toBeNull();
      expect((b?.x ?? 0) + (b?.width ?? 0), `${name} при ${width}`).toBeLessThanOrEqual(width);
    }
  }
});

// ---------- рамка на кілька вузлів ----------

test('рамка на кілька сусідніх вузлів: вибір дотиками, підсвітка з дочірніми, посилання', async ({ page, isMobile }) => {
  await buildPlants(page);
  await selectNode(page, 'корінь');
  await button(page, 'Рамка навколо гілки').click();
  await expect(page.locator('#group-bar')).toBeVisible();
  await expect(page.getByRole('toolbar', { name: 'Дії з вузлом' })).toBeHidden();
  await node(page, 'листок').click();
  await expect(page.locator('#group-count')).toContainText('Вибрано 2 вузли');
  // повторний дотик знімає вибір, ще один — повертає
  await node(page, 'листок').click();
  await expect(page.locator('#group-count')).toContainText('Вибрано 1 вузол');
  await node(page, 'листок').click();
  await button(page, 'Обвести рамкою').click();
  await page.getByLabel('Підпис рамки').fill('Органи');
  await page.getByLabel('Підпис рамки').press('Enter');
  await expect(page.getByRole('button', { name: 'Рамка навколо «корінь», «листок» (Органи)' })).toHaveCount(1);
  await fit(page);
  const frame = await page.locator('rect.frame').boundingBox();
  if (!frame) throw new Error('Немає рамки');
  for (const name of ['корінь', 'листок']) {
    const b = await boxOf(page, name);
    expect(b.y).toBeGreaterThan(frame.y);
    expect(b.y + b.height).toBeLessThan(frame.y + frame.height);
  }
  for (const name of ['Будова', 'Рослини']) {
    const b = await boxOf(page, name);
    const inside = b.x < frame.x + frame.width && b.x + b.width > frame.x && b.y < frame.y + frame.height && b.y + b.height > frame.y;
    expect(inside, name).toBe(false);
  }
  const shared = byText(await sharedMap(page, isMobile), 'корінь');
  expect(shared?.boxed).toBe(true);
  expect(shared?.boxSpan).toBe(2);
});

test('вибраний вузол підсвічує й свої дочірні; рамка обводить усю гілку', async ({ page }) => {
  await buildPlants(page);
  await selectNode(page, 'Будова');
  await button(page, 'Рамка навколо гілки').click();
  for (const name of ['Будова', 'корінь', 'листок']) await expect(node(page, name)).toHaveClass(/picked/);
  await expect(node(page, 'Значення')).not.toHaveClass(/picked/);
  await button(page, 'Скасувати вибір').click();
  await expect(page.locator('#group-bar')).toBeHidden();
  await expect(node(page, 'корінь')).not.toHaveClass(/picked/);
});

test('вузли з різних гілок однією рамкою не обвести', async ({ page }) => {
  await buildPlants(page);
  await selectNode(page, 'корінь');
  await button(page, 'Рамка навколо гілки').click();
  await node(page, 'кисень').click();
  await button(page, 'Обвести рамкою').click();
  await expect(page.getByText('Однією рамкою можна обвести лише сусідні вузли')).toBeVisible();
  await expect(page.locator('rect.frame')).toHaveCount(0);
  await expect(page.locator('#group-bar')).toBeVisible();
});

test('Ctrl + клік вибирає кілька вузлів', async ({ page, isMobile }) => {
  test.skip(isMobile, 'на телефоні немає клавіатури');
  await buildPlants(page);
  await selectNode(page, 'корінь');
  await node(page, 'листок').click({ modifiers: ['Control'] });
  await expect(page.locator('#group-count')).toContainText('Вибрано 2 вузли');
  await page.keyboard.press('Enter');
  await page.getByLabel('Підпис рамки').press('Enter');
  expect(byText(await root(page), 'корінь')?.boxSpan).toBe(2);
});

test('видалили перший вузол рамки — рамка лишається на решті', async ({ page }) => {
  await buildPlants(page);
  await selectNode(page, 'корінь');
  await button(page, 'Рамка навколо гілки').click();
  await node(page, 'листок').click();
  await button(page, 'Обвести рамкою').click();
  await page.getByLabel('Підпис рамки').press('Enter');
  await selectNode(page, 'корінь');
  await button(page, 'Видалити вузол').click();
  await expect(page.locator('rect.frame')).toHaveCount(1);
  expect(byText(await root(page), 'листок')?.boxed).toBe(true);
});

// ---------- старі дані ----------

test('PNG із рамкою, стрілкою й підписом малюється', async ({ page, isMobile }) => {
  await buildPlants(page);
  await selectNode(page, 'Будова');
  await button(page, 'Рамка навколо гілки').click();
  await button(page, 'Обвести рамкою').click();
  await page.getByLabel('Підпис рамки').fill('Частини');
  await page.getByLabel('Підпис рамки').press('Enter');
  await selectNode(page, 'Будова');
  await button(page, 'Стрілка до іншого вузла').click();
  await node(page, 'Значення').click();
  await page.getByLabel('Підпис стрілки').press('Enter');
  const download = page.waitForEvent('download');
  await fromMenu(page, isMobile, 'Зберегти як зображення');
  const buf = await readFile(await (await download).path());
  expect(buf.subarray(1, 4).toString()).toBe('PNG');
});

// ---------- темна тема ----------

test('темна тема: кнопка вмикає, вибір зберігається; без вибору — як у системі', async ({ page }) => {
  const html = page.locator('html');
  const theme = button(page, 'Темна тема');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await expect(theme).toHaveAttribute('aria-pressed', 'false');
  await theme.click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(theme).toHaveAttribute('aria-pressed', 'true');
  const bg = await page.locator('#stage').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(bg).toBe('rgb(11, 17, 32)');
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await theme.click();
  await expect(html).toHaveAttribute('data-theme', 'light');

  // без власного вибору — за налаштуванням системи
  await page.evaluate(() => localStorage.removeItem('mind-map:theme'));
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).toHaveAttribute('data-theme', 'light');
});

test('PNG у кольорах теми: у темній — темне тло', async ({ page, isMobile }) => {
  await buildPlants(page);
  const corner = async () => {
    const download = page.waitForEvent('download');
    await fromMenu(page, isMobile, 'Зберегти як зображення');
    const b64 = (await readFile(await (await download).path())).toString('base64');
    return page.evaluate(async (data) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + data;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = 4; c.height = 4;
      const g = c.getContext('2d');
      g?.drawImage(img, 0, 0);
      return Array.from(g?.getImageData(1, 1, 1, 1).data ?? []).slice(0, 3);
    }, b64);
  };
  expect(await corner()).toEqual([255, 255, 255]);
  await button(page, 'Темна тема').click();
  expect(await corner()).toEqual([11, 17, 32]);
});
