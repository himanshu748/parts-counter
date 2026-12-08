import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';

const dist = new URL('../dist/', import.meta.url);
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.wasm': 'application/wasm' };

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
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
  const executablePath = process.env.CHROME_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.getByRole('button', { name: /Reserve all listed items/ }).waitFor();
  return page;
}

test('import a dated plan and inspect a conflicting booking and approved swap', async (t) => {
  const page = await openDesk(t);
  await page.setViewportSize({ width: 390, height: 844 });
  const directEvidence = page.getByRole('link', { name: 'View approval PC-D01', exact: true });
  const linkBox = await directEvidence.boundingBox();
  const dateBox = await page.locator('#decision label').boundingBox();
  assert.ok(dateBox.y - (linkBox.y + linkBox.height) >= 8);
  await page.getByText('Import or export inventory', { exact: true }).click();
  await page.getByLabel('Choose a JSON or CSV file').setInputFiles(new URL('../examples/week-stock.csv', import.meta.url).pathname);
  await page.getByRole('button', { name: 'Check CSV / Import JSON' }).click();
  await page.getByRole('button', { name: 'Apply stock CSV' }).click();
  await page.getByText('Added stock without changing approvals.').waitFor();
  await page.getByLabel('Week starts').fill('2027-01-11');
  await page.locator('#week-status').getByText(/2027-01-11 to 2027-01-17/).waitFor();
  await page.getByLabel('Reservation CSV').setInputFiles(new URL('../examples/week-example.csv', import.meta.url).pathname);
  await page.getByRole('button', { name: 'Import reservation schedule' }).click();
  const annex = page.locator('#week-results article').filter({ hasText: 'Annex archive · ANNEX' });
  await annex.getByText('Intake workshop: H-02').waitFor();
  await annex.getByText('A-05 + H-04 · PC-A01').waitFor();
  const approval = annex.getByRole('link', { name: 'Approval evidence' });
  assert.equal(await approval.getAttribute('href'), './evidence.html?from=desk#pc-a01');
  const preview = page.locator('#week-swap-preview');
  assert.equal(await preview.getAttribute('aria-live'), 'polite');
  assert.equal(await preview.getAttribute('hidden'), null);
  assert.equal(await preview.textContent(), '');
  const previewButton = annex.getByRole('button', { name: 'Preview PC-A01 for Annex archive' });
  await previewButton.press('Enter');
  await preview.getByText(/Before: .*2 with conflicts/).waitFor();
  await preview.getByText(/With PC-A01: .*0 with conflicts/).waitFor();
  assert.equal(await preview.getByRole('heading', { name: 'Swap preview · Annex archive' })
    .evaluate(heading => heading === document.activeElement), true);
  assert.equal(await annex.getByText('Intake workshop: H-02').count(), 1);
  if (process.env.SWAP_SCREENSHOT) await preview.screenshot({ path: process.env.SWAP_SCREENSHOT });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download week conflict receipt' }).click();
  const receiptFile = await download;
  assert.equal(receiptFile.suggestedFilename(), 'parts-counter-week-2027-01-11.json');
  const receipt = JSON.parse(await readFile(await receiptFile.path(), 'utf8'));
  assert.equal(receipt.kind, 'parts-counter-week-conflicts');
  assert.equal(receipt.start, '2027-01-11');
  assert.equal(receipt.due, '2027-01-17');
  const booking = receipt.bookings.find(row => row.id === 'Annex archive');
  assert.deepEqual(booking.conflicts, [{ id: 'Intake workshop', kit: false, items: ['H-02'] }]);
  assert.ok(booking.swaps.some(row => row.capture === 'A-05' && row.adapter === 'H-04' && row.approval === 'PC-A01'));
  assert.equal(await page.locator('#reservations').getByText('Annex archive', { exact: false }).count(), 0);
  assert.ok(await page.evaluate(() => [...document.styleSheets].some((sheet) => sheet.href?.endsWith('/style.css'))));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.PLANNER_SCREENSHOT) await page.locator('#planner').screenshot({ path: process.env.PLANNER_SCREENSHOT });
  const [evidencePage] = await Promise.all([page.waitForEvent('popup'), approval.click()]);
  await evidencePage.getByRole('heading', { name: 'PC-A01', exact: true }).and(evidencePage.locator(':target')).waitFor();
  await evidencePage.getByText(/not claims about real hardware/).waitFor();
  await evidencePage.getByText("the week planner's spare H-04 are separate physical copies of HUB-3").waitFor();
  assert.equal(await evidencePage.getByRole('link', { name: 'Open Parts Counter' }).count(), 0);
  await Promise.all([
    evidencePage.waitForEvent('close'),
    evidencePage.getByRole('button', { name: 'Return to open desk' }).click(),
  ]);
  await preview.getByText(/With PC-A01: .*0 with conflicts/).waitFor();
  await page.goto(new URL('./evidence.html#pc-a01', page.url()).href);
  assert.equal(await page.getByRole('link', { name: 'Open Parts Counter' }).getAttribute('href'), './');
  await page.goto(new URL('./evidence.html?from=desk#pc-a01', page.url()).href);
  const openDeskLink = page.getByRole('link', { name: 'Open Parts Counter' });
  assert.equal(await openDeskLink.getAttribute('href'), './');
  assert.equal(await page.getByRole('button', { name: 'Return to open desk' }).count(), 0);
  await openDeskLink.click();
  await page.getByRole('button', { name: /Reserve all listed items/ }).waitFor();
});

test('approval evidence offers to open the desk if its opener closes', async (t) => {
  const page = await openDesk(t);
  const [evidencePage] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('link', { name: 'View approval PC-D01' }).click(),
  ]);
  const returnToDesk = evidencePage.getByRole('button', { name: 'Return to open desk' });
  await returnToDesk.waitFor();
  await page.close();
  const openDeskLink = evidencePage.getByRole('link', { name: 'Open Parts Counter' });
  await openDeskLink.waitFor();
  assert.equal(await returnToDesk.count(), 0);
  await openDeskLink.click();
  await evidencePage.getByRole('button', { name: /Reserve all listed items/ }).waitFor();
});

test('four checkout weeks show per-week and aggregate approvals with evidence in Chrome', async (t) => {
  const page = await openDesk(t);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: 'Compare weekly allocations' }).click();
  const result = page.locator('#compare-week-results');
  await result.getByText(/4 sampled weeks · 78 → 86 approvals across 100 checkouts/).waitFor();
  await result.getByText(/9 blocked requests recovered; 1 first-come approvals lost/).waitFor();
  await result.getByRole('link', { name: 'BIXI Montréal public checkout records' }).waitFor();
  assert.equal(await result.getByRole('link', { name: 'CC BY 4.0' }).getAttribute('href'), 'CC-BY-4.0.txt');
  const table = result.getByRole('table', { name: 'Weekly approvals and recovered requests' });
  assert.deepEqual(await table.locator('tbody tr').evaluateAll(rows => rows.map(row => [...row.cells].slice(1).map(cell => cell.textContent))),
    [['22', '18', '21', '3'], ['24', '20', '22', '2'], ['24', '19', '20', '1'], ['30', '21', '23', '3']]);
  assert.deepEqual(await table.locator('tfoot td').allTextContents(), ['100', '78', '86', '9']);
  const clock = result.locator('.checkout-timeline');
  assert.equal(await clock.getByLabel('Replay moment (Montréal time)').inputValue(), '2014-04-15 00:01');
  assert.equal(await clock.getByRole('region', {name:'First come'}).getByText(/BIXI #5/).count(), 0);
  await clock.getByRole('region', {name:'With approved swaps'}).getByText(/BIXI #5 · A-05 \+ H-04 · PC-A01/).waitFor();
  if (process.env.FEATURE_SCREENSHOTS) await clock.screenshot({path:`${process.env.FEATURE_SCREENSHOTS}/parts-counter-checkout-clock.png`});
  await clock.getByLabel('Replay moment (Montréal time)').selectOption('2014-04-15 00:11');
  assert.match(await clock.getByRole('status').textContent(), /returns: BIXI #3/);
  assert.equal(await clock.getByRole('region', {name:'First come'}).getByText(/BIXI #3 ·/).count(), 0);
  if (process.env.FEATURE_SCREENSHOTS) {
    await result.screenshot({ path: `${process.env.FEATURE_SCREENSHOTS}/parts-counter-four-bixi-weeks.png` });
  }
  await result.getByText('2014-04-15 to 2014-04-21 · conflict and approval evidence').click();
  const firstWeek = result.locator('details').filter({ has: page.getByText('2014-04-15 to 2014-04-21 · conflict and approval evidence') });
  await firstWeek.getByRole('heading', { name: /3 preventable conflicts/ }).waitFor();
  const receipts = firstWeek.locator('.swap-receipts');
  assert.equal(await receipts.getByRole('article').count(), 3);
  const receipt = receipts.getByRole('article').first();
  await receipt.getByText(/real BIXI checkout: 2014-04-15 \d\d:\d\d → 2014-04-15 \d\d:\d\d/i).waitFor();
  await receipt.getByText(/First come: BIXI #\d+ held H-02.*real checkout.*With swaps:/i).waitFor();
  await receipt.getByText(/Approved.*H-04.*Simulated approval: PC-A01/i).waitFor();
  assert.ok(await receipt.getByRole('link', { name: 'Inspect approval' }).getAttribute('href'));
  if (process.env.FEATURE_SCREENSHOTS) {
    await receipts.screenshot({ path: `${process.env.FEATURE_SCREENSHOTS}/parts-counter-bixi-swap-receipts.png` });
  }
  assert.equal(await firstWeek.getByText(/Preserves PC-A01/).count(), 3);
  await firstWeek.getByText('Inspect every request and outcome').click();
  await firstWeek.getByText(/BIXI #7 · 2014-04-15 00:05.*still blocked/).waitFor();
  if (process.env.FEATURE_SCREENSHOTS) {
    await page.locator('#planner').screenshot({ path: `${process.env.FEATURE_SCREENSHOTS}/parts-counter-four-bixi-weeks-evidence.png` });
  }
});

for (const width of [1280, 390]) {
  test(`one-click judge week demonstrates a computed swap at ${width}px`, async (t) => {
    const page = await openDesk(t);
    await page.setViewportSize({ width, height: 844 });
    const week = page.locator('#judge-week-results');
    await page.getByRole('button', { name: 'Load judge week' }).click();
    await week.getByText('Intake workshop: H-02', { exact: true }).waitFor();
    await week.getByText('Annex archive: A-05 + H-04 · PC-A01', { exact: true }).waitFor();
    await week.getByText(/After swap .*0 with conflicts/).click();
    await week.locator('details').last().getByText('No conflict this week.').first().waitFor();
    assert.equal(await page.locator('#week-results article').count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.FEATURE_SCREENSHOTS) await week.screenshot({ path: `${process.env.FEATURE_SCREENSHOTS}/parts-judge-week-${width}.png` });
    const [evidencePage] = await Promise.all([
      page.waitForEvent('popup'),
      week.locator('article').filter({ hasText: 'Annex archive' })
        .getByRole('link', { name: 'Approval evidence' }).click(),
    ]);
    await evidencePage.getByText("the week planner's spare H-04 are separate physical copies of HUB-3").waitFor();
    await Promise.all([
      evidencePage.waitForEvent('close'),
      evidencePage.getByRole('button', { name: 'Return to open desk' }).click(),
    ]);
    await week.locator('details').last().getByText('No conflict this week.').first().waitFor();
  });
}

test('a header-only schedule clears bookings but leaves active checkouts alone', async (t) => {
  const page = await openDesk(t);
  await page.getByRole('button', { name: /Reserve all listed items/ }).click();
  await page.getByText(/Reserved every required item/).waitFor();
  await page.getByLabel('Week starts').fill('2027-01-11');
  await page.locator('#week-status').getByText(/2027-01-11 to 2027-01-17/).waitFor();
  const file = page.getByLabel('Reservation CSV');
  const importSchedule = page.getByRole('button', { name: 'Import reservation schedule' });
  await file.setInputFiles(new URL('../examples/week-example.csv', import.meta.url).pathname);
  await importSchedule.click();
  await page.locator('#week-results').getByRole('heading', { name: 'Annex archive · ANNEX' }).waitFor();
  await file.setInputFiles({
    name: 'clear.csv', mimeType: 'text/csv',
    buffer: Buffer.from('reservation_id,kit_id,start_on,due_on,capture_id,adapter_id\n'),
  });
  await importSchedule.click();
  await page.locator('#week-status').getByText('Reservation schedule cleared.').waitFor();
  assert.equal(await page.locator('#week-results article').count(), 0);
  await page.reload();
  await page.getByLabel('Week starts').fill('2027-01-11');
  await page.locator('#week-status').getByText(/0 scheduled/).waitFor();
  await page.locator('#reservations li').filter({ hasText: /^loan-/ }).waitFor();
});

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

for (const width of [1280, 390]) {
  test(`the kit graph and its Cypher are explorable at ${width}px`, async (t) => {
    const page = await openDesk(t);
    const missing = [];
    page.on('response', (response) => { if (response.status() >= 400) missing.push(response.url()); });
    await page.setViewportSize({ width, height: 844 });
    const panel = page.locator('#graph-panel');
    await panel.locator('svg.kit-graph').waitFor();
    await page.locator('#kit').selectOption('ANNEX');
    await panel.locator('.node.selected').filter({ hasText: 'ANNEX' }).waitFor();
    await panel.locator('.node').filter({ hasText: 'PC-A01' }).waitFor();
    await panel.locator('.node.label-kit').filter({ hasText: 'ADAPTER' }).waitFor();
    await page.locator('#kit').selectOption('HELD');
    await panel.locator('.node.held').first().waitFor();
    await panel.locator('.edge.rel-holds').first().waitFor();
    await panel.getByText('Show the Cypher and rows').click();
    await panel.getByRole('heading', { name: 'Neighbourhood query' }).waitFor();
    await panel.getByRole('heading', { name: /Decision query/ }).waitFor();
    assert.ok(await panel.locator('#graph-query table').count() >= 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.FEATURE_SCREENSHOTS) await panel.screenshot({ path: `${process.env.FEATURE_SCREENSHOTS}/parts-graph-${width}.png` });
    assert.deepEqual(missing, []);
  });
}
