import { test, expect } from '@playwright/test';
import { openEditor, node, button, typeText, addChild, fit, selectNode, renameNode, mapOf, buildPlants, newMap, openMyMaps } from './helpers';

test.beforeEach(async ({ page }) => {
  await openEditor(page);
});

test('нова карта: один вузол «Тема», у кореня немає «Сусіднього»', async ({ page }) => {
  await expect(page.getByRole('treeitem')).toHaveCount(1);
  await expect(node(page, 'Тема')).toHaveAttribute('aria-selected', 'true');
  await expect(button(page, 'Додати дочірній вузол')).toBeVisible();
  await expect(button(page, 'Додати сусідній вузол')).toBeHidden();
  await expect(button(page, 'Видалити вузол')).toBeDisabled();
  await expect(page.getByRole('group', { name: 'Колір вузла' }).getByRole('button')).toHaveCount(9); // білий і 8 кольорів
  await expect(button(page, 'Скасувати')).toBeDisabled();
});

test('будуємо карту кнопками: дочірні, сусідні, текст, колір', async ({ page }) => {
  await buildPlants(page);
  expect(await mapOf(page)).toEqual({
    text: 'Рослини', color: null, children: [
      { text: 'Будова', color: 0, children: [
        { text: 'корінь', color: 0, children: [] },
        { text: 'листок', color: 0, children: [] },
      ] },
      { text: 'Значення', color: 1, children: [
        { text: 'кисень', color: 1, children: [] },
      ] },
    ],
  });

  // колір змінюється у всієї гілки
  await selectNode(page, 'Будова');
  await button(page, 'Зелений').click();
  await expect(button(page, 'Зелений')).toHaveAttribute('aria-pressed', 'true');
  const map = await mapOf(page);
  expect(map.children[0].color).toBe(7);
  expect(map.children[0].children.map((c) => c.color)).toEqual([7, 7]);
});

test('гілки розходяться праворуч і ліворуч від центру', async ({ page }) => {
  await buildPlants(page);
  await fit(page);
  const box = async (name: string) => (await node(page, name).boundingBox())!;
  const root = await box('Рослини');
  const right = await box('Будова');
  const left = await box('Значення');
  expect(right.x).toBeGreaterThan(root.x + root.width);
  expect(left.x + left.width).toBeLessThan(root.x);
});

test('видалення, скасувати й повторити', async ({ page }) => {
  await buildPlants(page);
  await selectNode(page, 'Будова');
  await button(page, 'Видалити вузол').click();
  await expect(node(page, 'Будова')).toHaveCount(0);
  await expect(node(page, 'корінь')).toHaveCount(0);

  await button(page, 'Скасувати').click();
  await expect(node(page, 'Будова')).toHaveCount(1);
  await expect(node(page, 'корінь')).toHaveCount(1);

  await button(page, 'Повторити').click();
  await expect(node(page, 'Будова')).toHaveCount(0);
});

test('нова пуста гілка показує «…», текст можна дописати пізніше', async ({ page }) => {
  await button(page, 'Додати дочірній вузол').click();
  await page.getByRole('textbox', { name: 'Текст вузла' }).press('Escape');
  await expect(node(page, 'Порожній вузол')).toHaveCount(1);
  await renameNode(page, 'Порожній вузол', 'Готово');
  await expect(node(page, 'Готово')).toHaveCount(1);
});

test('автозбереження: після перезавантаження карта на місці', async ({ page }) => {
  await buildPlants(page);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByRole('treeitem')).toHaveCount(6);
  await expect(node(page, 'кисень')).toHaveCount(1);
});

test('«Нова карта» відкриває чисту карту, попередня лишається в «Мої карти»', async ({ page, isMobile }) => {
  await buildPlants(page);
  await newMap(page, isMobile);
  await expect(page.getByRole('treeitem')).toHaveCount(1);
  await typeText(page, 'Тварини'); // нова карта одразу просить назву
  await expect(node(page, 'Тварини')).toHaveCount(1);
  const dialog = await openMyMaps(page, isMobile);
  await expect(dialog.getByRole('listitem')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Відкрити карту «Рослини»' }).click();
  await expect(page.getByRole('treeitem')).toHaveCount(6);
});

test('масштаб: «Показати всю карту» вміщує велику карту в екран', async ({ page }) => {
  await renameNode(page, 'Тема', 'Центр');
  for (let i = 1; i <= 12; i += 1) {
    await selectNode(page, 'Центр');
    await addChild(page, `Гілка ${i}`);
    await addChild(page, `Деталь ${i}`);
  }
  await fit(page);
  const stage = (await page.locator('#stage').boundingBox())!;
  for (const name of ['Гілка 1', 'Гілка 12', 'Деталь 11', 'Деталь 12']) {
    const b = (await node(page, name).boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(stage.x);
    expect(b.y).toBeGreaterThanOrEqual(stage.y);
    expect(b.x + b.width).toBeLessThanOrEqual(stage.x + stage.width);
    expect(b.y + b.height).toBeLessThanOrEqual(stage.y + stage.height);
  }
});

test('перетягування полотна зсуває карту', async ({ page }) => {
  const before = (await node(page, 'Тема').boundingBox())!;
  const stage = (await page.locator('#stage').boundingBox())!;
  const sx = stage.x + 60;
  const sy = stage.y + 60;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 120, sy + 80, { steps: 5 });
  await page.mouse.up();
  const after = (await node(page, 'Тема').boundingBox())!;
  expect(after.x - before.x).toBeCloseTo(120, 0);
  expect(after.y - before.y).toBeCloseTo(80, 0);
});

test('клавіатура: Tab, Enter, F2, стрілки, Delete', async ({ page, isMobile }) => {
  test.skip(isMobile, 'на телефоні немає клавіатури');
  const canvas = page.getByRole('tree', { name: 'Карта знань' });
  await canvas.focus();
  await page.keyboard.press('F2');
  await typeText(page, 'Мова');
  await page.keyboard.press('Tab');
  await typeText(page, 'Іменник');
  await page.keyboard.press('Enter');
  await typeText(page, 'Дієслово');
  await expect(node(page, 'Дієслово')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowUp');
  await expect(node(page, 'Іменник')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(node(page, 'Мова')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Delete');
  await expect(node(page, 'Дієслово')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(node(page, 'Дієслово')).toHaveCount(1);
});

test('Delete видаляє вузол і після кліку по кнопці панелі', async ({ page, isMobile }) => {
  test.skip(isMobile, 'на телефоні немає клавіатури');
  await addChild(page, 'Гілка');
  await button(page, 'Курсив').click(); // фокус тепер на кнопці, а не на полотні
  await page.keyboard.press('Delete');
  await expect(node(page, 'Гілка')).toHaveCount(0);
  await button(page, 'Скасувати').click();
  await expect(node(page, 'Гілка')).toHaveCount(1);
});

test('колесо миші: дрібні кроки масштабу, карта лишається по центру', async ({ page, isMobile }) => {
  test.skip(isMobile, 'на телефоні немає миші');
  await addChild(page, 'Гілка');
  await fit(page);
  const view = () => page.evaluate(() => ({ ...window.mindMap.view }));
  const stage = (await page.locator('#stage').boundingBox())!;
  // точка карти посередині видимої частини (без нижньої смуги, як у «Показати всю карту»)
  const atMiddle = (v: { x: number; y: number; k: number }) => ({ x: (stage.width / 2 - v.x) / v.k, y: ((stage.height - 72) / 2 - v.y) / v.k });
  const v0 = await view();
  const k0 = v0.k;
  const m0 = atMiddle(v0);
  // крутимо біля кута — карта не має «з'їжджати» туди
  await page.mouse.move(stage.x + 40, stage.y + 40);
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await view()).k).toBeGreaterThan(k0);
  const k1 = (await view()).k;
  expect(k1 / k0).toBeGreaterThan(1.05);
  expect(k1 / k0).toBeLessThan(1.15);
  // з Ctrl — так само дрібно
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await view()).k).toBeGreaterThan(k1);
  expect((await view()).k / k1).toBeLessThan(1.15);
  // точка карти посередині видимої частини лишається на місці — карта не «з'їжджає» до курсора
  const m = atMiddle(await view());
  expect(Math.abs(m.x - m0.x)).toBeLessThan(1);
  expect(Math.abs(m.y - m0.y)).toBeLessThan(1);
});

test('на телефоні дії з вузлом — нижня панель з підписами', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'лише телефон');
  const tools = page.getByRole('toolbar', { name: 'Дії з вузлом' });
  const vp = page.viewportSize()!;
  const box = (await tools.boundingBox())!;
  expect(box.y + box.height).toBeCloseTo(vp.height, 0);
  await expect(tools.getByText('Дочірній')).toBeVisible();
  await expect(button(page, 'Поділитися посиланням')).toBeHidden();
  await expect(button(page, 'Ще')).toBeVisible();

  // дотиком
  await node(page, 'Тема').tap();
  await expect(page.getByRole('textbox', { name: 'Текст вузла' })).toBeFocused();
  await typeText(page, 'Дотик');
  await button(page, 'Додати дочірній вузол').tap();
  await typeText(page, 'Гілка');
  await expect(node(page, 'Гілка')).toHaveCount(1);
});

test('форматування: жирний, курсив, підкреслений, розмір тексту', async ({ page }) => {
  await buildPlants(page);
  await selectNode(page, 'корінь');
  const before = (await node(page, 'корінь').boundingBox())!;

  await button(page, 'Жирний').click();
  await button(page, 'Курсив').click();
  await button(page, 'Підкреслений').click();
  await button(page, 'Більший текст').click();
  for (const name of ['Жирний', 'Курсив', 'Підкреслений']) {
    await expect(button(page, name)).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(button(page, 'Більший текст')).toBeDisabled();
  const map = await mapOf(page);
  expect(map.children[0].children[0].format).toEqual({ bold: true, italic: true, underline: true, size: 1 });
  // форматується лише цей вузол, не вся гілка
  expect(map.children[0].children[1].format).toBeUndefined();

  const text = node(page, 'корінь').locator('text');
  await expect(text).toHaveAttribute('font-style', 'italic');
  await expect(text).toHaveAttribute('text-decoration', 'underline');
  await expect(text).toHaveAttribute('font-weight', '700');
  const after = (await node(page, 'корінь').boundingBox())!;
  expect(after.height).toBeGreaterThan(before.height);

  // менший → звичайний; скасувати повертає попередній крок
  await button(page, 'Менший текст').click();
  expect((await mapOf(page)).children[0].children[0].format?.size).toBeUndefined();
  await button(page, 'Скасувати').click();
  expect((await mapOf(page)).children[0].children[0].format?.size).toBe(1);
});

test('центр типово жирний: «Жирний» знімає жирність', async ({ page }) => {
  await expect(button(page, 'Жирний')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Жирний').click();
  await expect(button(page, 'Жирний')).toHaveAttribute('aria-pressed', 'false');
  expect((await mapOf(page)).format).toEqual({ bold: false });
  await button(page, 'Жирний').click();
  expect((await mapOf(page)).format).toBeUndefined();
});

test('форматування з клавіатури, і під час набору теж', async ({ page, isMobile }) => {
  test.skip(isMobile, 'на телефоні немає клавіатури');
  await page.getByRole('tree', { name: 'Карта знань' }).focus();
  await page.keyboard.press('Control+i');
  expect((await mapOf(page)).format).toEqual({ italic: true });
  await page.keyboard.press('F2');
  const field = page.getByRole('textbox', { name: 'Текст вузла' });
  await field.fill('Підкреслена тема');
  await page.keyboard.press('Control+u');
  await expect(field).toBeFocused();
  await field.press('Enter');
  const map = await mapOf(page);
  expect(map.text).toBe('Підкреслена тема');
  expect(map.format).toEqual({ italic: true, underline: true });
});
