import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';

const dist = new URL('../dist/', import.meta.url);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' };

async function openDesk(t) {
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname.replace(/^\/$/, '/index.html');
    const file = new URL(`.${path}`, dist);
    try {
      if (!file.href.startsWith(dist.href)) throw new Error('Outside the test site');
      const body = await readFile(file);
      response.setHeader('Content-Type', types[extname(path)] ?? 'application/octet-stream');
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const executablePath = process.env.CHROME_PATH;
  const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.getByRole('button', { name: /Reserve all listed items/ }).waitFor();
  return page;
}

test('opening and hiding a return preview preserves the checkout return date', async (t) => {
  const page = await openDesk(t);
  try {
    const reserve = page.getByRole('button', { name: /Reserve all listed items/ });
    await reserve.waitFor();
    const kit = page.getByRole('combobox', { name: 'Choose a kit' });
    await kit.selectOption('ADAPTER');
    await page.getByRole('heading', { name: /Approved adapter/, level: 2 }).waitFor();
    await reserve.click();
    const reservations = page.locator('#reservations');
    const adapter = reservations.getByRole('listitem').filter({ hasText: 'loan-ADAPTER' });
    await adapter.waitFor();

    await kit.selectOption('DIRECT');
    await page.getByRole('heading', { name: /Direct capture/, level: 2 }).waitFor();
    const date = page.getByLabel('Return date (optional)');
    const dueOn = `${new Date().getFullYear() + 1}-01-01`;
    await date.fill(dueOn);
    await adapter.getByRole('button', { name: 'Preview return impact' }).click();
    const hide = adapter.getByRole('button', { name: 'Hide return preview' });
    await hide.waitFor();
    assert.equal(await date.inputValue(), dueOn, 'opening the preview must retain the date');
    await hide.click();
    await adapter.getByRole('button', { name: 'Preview return impact' }).waitFor();
    assert.equal(await date.inputValue(), dueOn, 'hiding the preview must retain the date');

    await reserve.click();
    await reservations.getByRole('listitem')
      .filter({ hasText: 'loan-DIRECT' }).getByText(`Due: ${dueOn}`).waitFor();
  } finally {
    await page.close();
  }
});

test('a stock CSV preview reports each bad row and applies only after confirmation', async (t) => {
  const page = await openDesk(t);
  const kit = page.getByRole('combobox', { name: 'Choose a kit' });
  await kit.selectOption('ADAPTER');
  await page.getByRole('heading', { name: /Approved adapter/, level: 2 }).waitFor();
  await page.getByRole('button', { name: /Reserve all listed items/ }).click();
  await page.locator('#reservations').getByText(/loan-ADAPTER/).waitFor();
  await kit.selectOption('ANNEX');
  await page.getByRole('heading', { name: /Annex digitization/, level: 2 }).waitFor();
  const decision = page.locator('#decision');
  await decision.getByText('Not ready', { exact: true }).waitFor();
  await page.getByText('Import or export inventory').click();
  const file = page.getByLabel('Choose a JSON or CSV file');
  const check = page.getByRole('button', { name: 'Check CSV / Import JSON' });
  const apply = page.getByRole('button', { name: 'Apply stock CSV' });
  const clean = 'kit_id,item_id,model_id\nANNEX,H-02B,HUB-3';
  const choose = (text) => file.setInputFiles({
    name: 'stock.csv', mimeType: 'text/csv', buffer: Buffer.from(text),
  });
  await choose(clean + '\nmissing,X,HUB-3\nANNEX,Y,missing');
  await check.click();
  await page.getByText('CSV row 3: unknown kit missing.').waitFor();
  await page.getByText('CSV row 4: unknown model missing.').waitFor();
  assert.equal(await apply.isVisible(), false);
  assert.equal(await decision.getByText('Not ready', { exact: true }).isVisible(), true);
  await choose(clean);
  await check.click();
  await page.getByText(/Ready to import: 1 new assets, 1 new kit assignments/).waitFor();
  assert.equal(await decision.getByText('Not ready', { exact: true }).isVisible(), true);
  await apply.click();
  await decision.getByText('Ready', { exact: true }).waitFor();
  await page.locator('#reservations').getByText(/loan-ADAPTER/).waitFor();
});
