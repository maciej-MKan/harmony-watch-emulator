import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { startServer } from '../dist/index.js';
import { SHOWCASE, tempDir } from './helpers.mjs';

test('GUI: dotyk, czujniki, inspektor, telefon i konsola', { timeout: 60_000 }, async (t) => {
  const browser = await chromium.launch({ channel: 'chrome' }).catch((e) => e);
  if (browser instanceof Error) {
    if (process.env.CI) throw browser;
    t.skip('Google Chrome is not installed');
    return;
  }
  t.after(() => browser.close());
  const server = await startServer({ dataDir: tempDir(t), app: SHOWCASE });
  t.after(() => server.close());
  const page = await browser.newPage({ locale: 'en-US' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(server.url);
  await page.getByText('showcase created').waitFor();
  const screen = await page.locator('#screen').boundingBox();
  await page.getByRole('tab', { name: 'Inspector' }).click();
  await page.locator('#tree').getByText('"Sensors"').waitFor();
  await page.mouse.click(screen.x + 204, screen.y + 245);
  await page.waitForTimeout(300);
  await page.getByRole('tab', { name: 'Sensors' }).click();
  await page.getByRole('spinbutton', { name: 'Heart rate' }).fill('123');
  await page.keyboard.press('Enter');
  await page.getByRole('tab', { name: 'Inspector' }).click();
  await page.locator('#tree').getByText('"Heart 123"').waitFor();
  await page.getByRole('button', { name: 'Record' }).click();
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(500);
  const [video] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Stop recording' }).click()]);
  const bytes = readFileSync(await video.path());
  assert.ok(bytes.length > 1000 && bytes.readUInt32BE(0) === 0x1a45dfa3, 'nagranie jest plikiem WebM');
  await page.locator('#device').selectOption('gt5-46');
  await page.waitForFunction(() => document.getElementById('screen').width === 466);
  assert.deepEqual(errors, []);
});
