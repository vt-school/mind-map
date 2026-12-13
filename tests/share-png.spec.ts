import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { openEditor, node, button, buildPlants, mapOf, renameNode, openMyMaps } from './helpers';
import { encodeMap, decodeMap } from '../src/share';
import { makeNode, type MapNode } from '../src/model';

async function openShareDialog(page: Page, isMobile: boolean) {
  if (isMobile) {
    await button(page, 'Ще').click();
    await page.getByRole('dialog', { name: 'Ще' }).getByRole('button', { name: /Поділитися посиланням/ }).click();
  } else {
    await button(page, 'Поділитися посиланням').click();
  }
  const dialog = page.getByRole('dialog', { name: 'Поділитися посиланням' });
  await expect(dialog).toBeVisible();
  return dialog;
}

// Кодування працює й у Node (CompressionStream є і там), тож браузер не потрібен.
test('кодування посилання: туди й назад без втрат', async () => {
  const strip = (n: MapNode): unknown => ({ text: n.text, color: n.color, side: n.side, format: n.format, children: n.children.map(strip) });
  const root = makeNode('Україна — ґанок, їжак, є! 😀 "лапки" & <теги>', null, []);
  for (let i = 0; i < 6; i += 1) {
    const branch = makeNode(`Гілка ${i + 1}`, i, []);
    branch.side = i < 4 ? 1 : -1;
    if (i === 2) branch.format = { bold: false, italic: true, underline: true, size: -1 };
    if (i === 3) branch.format = { size: 1 };
    for (let j = 0; j < 5; j += 1) branch.children.push(makeNode(`Підпункт ${i + 1}.${j + 1} про щось`, i, []));
    root.children.push(branch);
  }
  const data = await encodeMap(root);
  const back = await decodeMap(data);
  expect(strip(back)).toEqual(strip(root));
  expect(data).toMatch(/^[\w.-]+$/);
  // 37 вузлів — у межах 1–2 тис. символів, як і планували
  expect(data.length).toBeLessThan(2000);
});

// Посилання, створене першою версією (до форматування), має відкриватися й далі.
const OLD_LINK = '1.LcxBCsJADEDRu2SdQnOeIXdxdOFGEDe69QilVBgqmTP83EimuH3wfxHe9Kx8aQRNdDItRXjkhY3OyiI6H7TT85RPIm-is2uRUWXNM519kKsd_CJY8sqHIPIuav9ByzpwDMxdJ3P3Hw';

test('старе посилання відкривається, а карта без форматування дає те саме посилання', async () => {
  const root = await decodeMap(OLD_LINK);
  const plain = (n: MapNode): unknown => ({ text: n.text, color: n.color, side: n.side, format: n.format, children: n.children.map(plain) });
  expect(plain(root)).toEqual({
    text: 'Рослини', color: null, children: [
      { text: 'Будова', color: 0, side: 1, children: [
        { text: 'корінь', color: 0, children: [] }, { text: 'листок', color: 0, children: [] },
      ] },
      { text: 'Значення', color: 1, side: -1, children: [{ text: 'кисень', color: 1, children: [] }] },
    ],
  });
  expect(await encodeMap(root)).toBe(OLD_LINK);
});

test('пошкоджене посилання не ламає редактор', async ({ page }) => {
  await openEditor(page, '/#m=1.zzzz');
  await expect(page.getByRole('status').filter({ hasText: 'Посилання пошкоджене' })).toBeVisible();
  await expect(node(page, 'Тема')).toHaveCount(1);
});

test('поділитися посиланням: інший відкриває карту й може її змінювати', async ({ page, browser, isMobile }, testInfo) => {
  await openEditor(page);
  await buildPlants(page);
  const dialog = await openShareDialog(page, isMobile);
  const url = await dialog.getByLabel('Посилання на карту').inputValue();
  expect(url).toMatch(/#m=1\./);
  await expect(dialog.getByText(/Довжина посилання/)).toBeVisible();
  await expect(dialog.getByText(/Карта велика/)).toBeHidden();
  const original = await mapOf(page);

  // «учитель» зі своєю картою відкриває посилання
  const teacher = await browser.newContext(testInfo.project.use);
  const tp = await teacher.newPage();
  await openEditor(tp);
  await renameNode(tp, 'Тема', 'План уроку');
  await openEditor(tp, url);
  expect(await mapOf(tp)).toEqual(original);
  await expect(tp).not.toHaveURL(/#m=/);
  // копію можна змінювати, а власна карта вчителя лишилася в «Мої карти»
  await node(tp, 'кисень').click();
  await button(tp, 'Видалити вузол').click();
  await expect(node(tp, 'кисень')).toHaveCount(0);
  const maps = await openMyMaps(tp, isMobile);
  await expect(maps.getByRole('listitem')).toHaveCount(2);
  await maps.getByRole('button', { name: 'Відкрити карту «План уроку»' }).click();
  await expect(node(tp, 'План уроку')).toHaveCount(1);
  await expect(tp.getByRole('treeitem')).toHaveCount(1);
  await teacher.close();

  // карта учня не змінилася
  expect(await mapOf(page)).toEqual(original);
});

test('велика карта: попередження й кнопка зображення', async ({ page, isMobile }) => {
  await openEditor(page);
  const words = 'сонце вода земля повітря рослина тварина клітина енергія річка гора ліс поле'.split(' ');
  const root = makeNode('Велика карта', null, []);
  let seed = 7;
  const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
  for (let i = 0; i < 8; i += 1) {
    const b = makeNode(`${words[i]} ${i}`, i, []);
    for (let j = 0; j < 40; j += 1) {
      b.children.push(makeNode(Array.from({ length: 6 }, () => words[Math.floor(rnd() * words.length)] + Math.floor(rnd() * 1000)).join(' '), i, []));
    }
    root.children.push(b);
  }
  // ключ першої версії (одна карта) — заодно перевіряємо перенесення в «Мої карти»
  await page.evaluate((json) => localStorage.setItem('mind-map:v1', json), JSON.stringify({ root }));
  await openEditor(page);
  const dialog = await openShareDialog(page, isMobile);
  await expect(dialog.getByText(/Карта велика/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Зберегти як зображення' })).toBeVisible();
});

test('зберегти як зображення: PNG усієї карти', async ({ page, isMobile }) => {
  await openEditor(page);
  await buildPlants(page);
  const downloadPromise = page.waitForEvent('download');
  if (isMobile) {
    await button(page, 'Ще').click();
    await page.getByRole('dialog', { name: 'Ще' }).getByRole('button', { name: /Зберегти як зображення/ }).click();
  } else {
    await button(page, 'Зберегти як зображення').click();
  }
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('Рослини.png');
  const bytes = await readFile(await download.path());
  expect(bytes.subarray(1, 4).toString()).toBe('PNG');
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  // карта ширша, ніж висока, і намальована вдвічі щільніше
  expect(width).toBeGreaterThan(height);
  expect(width).toBeGreaterThan(800);

  // зображення справді містить кольорові вузли (не порожнє біле поле)
  const colored = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let yellow = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] === 0xfd && d[i + 1] === 0xe6 && d[i + 2] === 0x8a) yellow += 1;
    return yellow;
  }, bytes.toString('base64'));
  expect(colored).toBeGreaterThan(1000);
});
