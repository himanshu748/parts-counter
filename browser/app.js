import { checkoutTimeline, recoveryReceipts, summarizeWeek, summarizeWeeks } from './bixi.js';
import { layoutGraph, renderGraphSvg } from './graph.js';

const $ = (id) => document.getElementById(id);
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const pending = new Map();
let next = 0;
let busy = false;
let canUseDesk = false;
let stockDraft = null;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function act(label, action) {
  const button = el('button', label);
  button.type = 'button';
  button.addEventListener('click', action);
  return button;
}

function downloadJson(name, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const download = el('a');
  download.href = url;
  download.download = name;
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

worker.onmessage = ({ data: { id, result, error } }) => {
  const request = pending.get(id);
  if (!request) return;
  pending.delete(id);
  if (error) request.reject(new Error(error));
  else request.resolve(result);
};
worker.onerror = () => {
  for (const request of pending.values()) request.reject(new Error('The Relate worker stopped. Reload this page to reopen the desk.'));
  pending.clear();
};

function request(op, value, kit) {
  return new Promise((resolve, reject) => {
    const id = ++next;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, op, value, kit });
  });
}

function evidenceLink(value, label) {
  const fixture = /^fixtures\/evidence\.md#(pc-[a-z]\d+)$/i.exec(value);
  let href;
  if (fixture) href = './evidence.html?from=desk#' + fixture[1].toLowerCase();
  else {
    try {
      const link = new URL(value);
      if (['https:', 'http:'].includes(link.protocol)) href = link.href;
    } catch {}
  }
  if (!href) return null;
  const anchor = el('a', label);
  anchor.href = href;
  anchor.target = '_blank';
  anchor.rel = fixture ? 'opener' : 'noopener';
  return anchor;
}

function renderRoute(card, route, heading) {
  card.append(el(heading, route.route === 'direct' ? 'Approved direct fit' : 'Approved adapter fit'));
  const path = el('ol', null, 'path');
  path.append(el('li', `${route.part} · ${route.capture}`));
  if (route.adapter_model) path.append(el('li', `${route.adapter_name} · ${route.adapter ?? 'not stocked'}`));
  path.append(el('li', `${route.host} → ${route.capability}`));
  card.append(path, el('p', `${route.approval} · ${route.summary}`));
  const link = evidenceLink(route.evidence, `View approval ${route.approval}`);
  const source = el('p');
  source.append(link ?? `Evidence: ${route.evidence}`);
  card.append(source);
  for (const reason of route.blocked) card.append(el('p', reason, 'blocker'));
}

function renderReservations(reservations, returnPreview) {
  $('reservations').replaceChildren(...reservations.map(({ id, items, dueOn, overdue }) => {
    const row = el('li', `${id} · ${items.join(', ')} `);
    row.append(el('p', dueOn ? `${overdue ? 'Overdue' : 'Due'}: ${dueOn}` : 'No return date'));
    const opened = returnPreview?.loan === id;
    const preview = act(opened ? 'Hide return preview' : 'Preview return impact', () => {
      if (opened) renderReservations(reservations, null);
      else void perform('previewReturn', id);
    });
    preview.setAttribute('aria-expanded', String(opened));
    row.append(preview, act('Return / release', () => perform('release', id)));
    if (opened) {
      row.append(el('p', 'Preview only. No stock has been released.'));
      if (returnPreview.readyKits.length) {
        row.append(el('p', 'Kits that would become ready:'));
        const list = el('ul');
        for (const { name, items, approval } of returnPreview.readyKits) {
          list.append(el('li', `${name} · ${items.join(', ')} · ${approval}`));
        }
        row.append(list);
      } else {
        row.append(el('p', 'No additional kits would become ready.'));
      }
    }
    return row;
  }));
  if (!reservations.length) $('reservations').append(el('li', 'No active reservations.'));
}

function render({ kits, selected, reservations, decision, persistent }) {
  $('storage').textContent = persistent ? 'Relate 1.4.0 · Saved in this browser' : 'Relate 1.4.0 · Temporary session (OPFS unavailable)';
  $('kit').replaceChildren(...kits.map(({ id, name }) => new Option(name, id)));
  $('kit').value = selected?.id ?? '';
  renderReservations(reservations, null);
  if (!decision) {
    $('decision').replaceChildren(el('p', 'No kits. Import a catalog or restore the sample.'));
    return;
  }
  const { status, route, alternatives, items, sharing, loan } = decision;
  const card = el('article', null, status);
  card.append(el('small', { ready: 'Ready', 'not-ready': 'Not ready', unknown: 'Compatibility unknown' }[status]), el('h2', selected.name));
  if (loan) card.append(el('p', `Already checked out under ${loan}.`));
  if (route) {
    renderRoute(card, route, 'h3');
    if (sharing.length) {
      card.append(el('h3', 'Shared-stock impact'));
      const list = el('ul');
      for (const row of sharing) {
        const item = el('li', `${row.item} also stocks `);
        item.append(act(row.name, () => perform('view', undefined, row.kit)), ` · ${row.held_by ? 'held by ' + row.held_by : 'free'}`);
        list.append(item);
      }
      card.append(list);
    }
    if (status === 'ready') {
      const label = el('label', 'Return date (optional)');
      const date = el('input');
      date.type = 'date';
      label.append(date);
      card.append(label, act(`Reserve all listed items (${items.length})`, () => {
        if (date.reportValidity()) void perform('checkout', date.value);
      }));
    }
    if (alternatives.length) {
      const disclosure = el('details');
      disclosure.append(el('summary', `Other approved stock combinations (${alternatives.length})`));
      for (const alternative of alternatives) {
        const entry = el('section');
        renderRoute(entry, alternative, 'h4');
        disclosure.append(entry);
      }
      card.append(disclosure);
    }
  } else card.append(el('p', 'No approval connects this host, capability, and stocked capture model.'));
  card.append(act('Download current readiness receipt', () => perform('readiness')));
  $('decision').replaceChildren(card);
}

function rowsTable(rows) {
  if (!rows.length) return el('p', 'Relate returned no rows.');
  const columns = Object.keys(rows[0]);
  const table = el('table');
  const head = el('tr');
  for (const column of columns) head.append(el('th', column));
  table.append(head);
  for (const row of rows) {
    const line = el('tr');
    for (const column of columns) line.append(el('td', row[column] == null ? '' : String(row[column])));
    table.append(line);
  }
  return table;
}

async function showGraph(kit) {
  if (!kit) {
    $('kit-graph').replaceChildren(el('p', 'No kit selected.'));
    $('graph-query').replaceChildren();
    return;
  }
  try {
    const graph = await request('graph', undefined, kit);
    if ($('kit').value !== kit) return;
    const layout = layoutGraph(graph);
    const held = graph.nodes.filter((n) => n.held).map((n) => n.id);
    $('kit-graph').replaceChildren(
      renderGraphSvg(document, layout),
      el('p', `${graph.nodes.length} nodes and ${graph.edges.length} relationships from ${graph.rows.length} Relate rows.` +
        (held.length ? ` Dashed outline: held by a reservation (${held.join(', ')}).` : ''), 'graph-legend'),
    );
    $('graph-query').replaceChildren(
      el('h3', 'Neighbourhood query'),
      el('pre', graph.cypher.trim()),
      el('p', `Parameters: ${JSON.stringify(graph.params)}`),
      rowsTable(graph.rows),
      el('h3', 'Decision query (approved routes for this kit)'),
      el('pre', graph.decision.cypher.trim()),
      rowsTable(graph.decision.rows),
    );
  } catch (error) {
    $('kit-graph').replaceChildren(el('p', `Graph unavailable: ${error.message}`));
  }
}

function showStockReport(report, text) {
  stockDraft = report?.errors.length === 0 ? text : null;
  $('stock-summary').textContent = !report ? '' : report.errors.length
    ? 'CSV not imported. Fix these errors and check it again.'
    : `Ready to import: ${report.newAssets} new assets, ${report.newAssignments} new kit assignments, ${report.unchangedAssignments} existing assignments. Nothing has changed yet.`;
  $('stock-errors').replaceChildren(...(report?.errors ?? []).map((error) => el('li', error)));
  $('stock-errors').hidden = !report?.errors.length;
  $('apply-stock').hidden = stockDraft === null;
}

function weekSummary({ start, due, bookings }) {
  return `${start} to ${due} · ${bookings.length} scheduled · ${bookings.filter(({ conflicts }) => conflicts.length).length} with conflicts`;
}

function renderWeek({ start, cleared, ...plan }) {
  $('week-swap-preview').replaceChildren();
  $('week-start').value = start;
  $('week-status').textContent = cleared ? 'Reservation schedule cleared.' : weekSummary({ start, ...plan });
  $('week-receipt').replaceChildren();
  if (plan.bookings.length) {
    $('week-receipt').append(act('Download week conflict receipt', () => {
      downloadJson(`parts-counter-week-${start}.json`, {
        kind: 'parts-counter-week-conflicts',
        version: 1,
        note: 'Read-only planning snapshot. Swaps are suggestions, not reservations or changes to stock.',
        start,
        ...plan,
      });
    }));
  }
  const preview = (id, swap) => perform('previewWeekSwap', { start, id, swap });
  renderBookings($('week-results'), plan.bookings, preview);
}

function renderBookings(results, bookings, preview) {
  results.replaceChildren();
  for (const row of bookings) {
    const card = el('article', null, row.conflicts.length ? 'not-ready' : '');
    card.append(el('h3', `${row.id} · ${row.kit}`), el('p', `${row.start} to ${row.due} · ${[row.capture, row.adapter].filter(Boolean).join(' + ')}`));
    const conflicts = el('ul');
    for (const conflict of row.conflicts) {
      conflicts.append(el('li', `${conflict.id}: ${[...(conflict.kit ? ['same kit'] : []), ...conflict.items].join(', ')}`));
    }
    if (!row.conflicts.length) card.append(el('p', 'No conflict this week.'));
    else card.append(el('h4', 'Conflicts'), conflicts, el('h4', 'Approved swaps'));
    const swaps = el('ul');
    for (const swap of row.swaps) {
      const item = el('li', `${[swap.capture, swap.adapter].filter(Boolean).join(' + ')} · ${swap.approval}`);
      const link = evidenceLink(swap.evidence, 'Approval evidence');
      if (link) item.append(' · ', link);
      if (preview) item.append(' · ', act(`Preview ${swap.approval} for ${row.id}`, () => preview(row.id, swap)));
      swaps.append(item);
    }
    if (row.swaps.length) card.append(swaps);
    else if (row.conflicts.length) card.append(el('p', 'No available approved swap for the full reservation.'));
    results.append(card);
  }
}

function renderJudgeWeek({ before, after, swap, booking }) {
  const results = $('judge-week-results');
  const original = el('details');
  original.open = true;
  const repaired = el('details');
  const booked = el('div', null, 'judge-bookings');
  const resolved = el('div', null, 'judge-bookings');
  original.append(el('summary', 'Before swap · ' + weekSummary(before)), booked);
  repaired.append(el('summary', 'After swap · ' + weekSummary(after)), resolved);
  renderBookings(booked, before.bookings);
  renderBookings(resolved, after.bookings);
  results.replaceChildren(
    el('p', 'Example CSVs imported into a separate Relate graph. Your desk is unchanged.'),
    el('p', `${booking}: ${[swap.capture, swap.adapter].filter(Boolean).join(' + ')} · ${swap.approval}`),
    original,
    repaired,
  );
}

function timelineView(weeks) {
  const panel = el('section', null, 'checkout-timeline');
  const week = el('select');
  const moment = el('select');
  week.id = 'checkout-week';
  moment.id = 'checkout-moment';
  const weekLabel = el('label', 'Checkout week');
  const momentLabel = el('label', 'Replay moment (Montréal time)');
  weekLabel.htmlFor = week.id;
  momentLabel.htmlFor = moment.id;
  for (const row of weeks) {
    const option = el('option', row.start);
    option.value = row.start;
    week.append(option);
  }
  const event = el('p');
  event.setAttribute('role', 'status');
  const holds = el('div', null, 'checkout-holds');
  let frames;
  function renderMoment() {
    const frame = frames[moment.selectedIndex];
    const ids = rows => rows.map(row => row.id).join(', ') || 'none';
    event.textContent = `Real BIXI events · checkouts: ${ids(frame.started)} · returns: ${ids(frame.returned)}.`;
    const lane = (label, rows) => {
      const section = el('section');
      section.setAttribute('aria-label', label);
      section.append(el('h5', label));
      if (!rows.length) section.append(el('p', 'No stock held.'));
      else {
        const list = el('ul');
        for (const row of rows) list.append(el('li', `${row.id} · ${[row.capture, row.adapter].filter(Boolean).join(' + ')} · ${row.approval} · returns ${row.due}`));
        section.append(list);
      }
      return section;
    };
    holds.replaceChildren(lane('First come', frame.firstCome), lane('With approved swaps', frame.withSwaps));
  }
  function renderWeek() {
    const row = weeks[week.selectedIndex];
    frames = checkoutTimeline(row);
    moment.replaceChildren(...frames.map(({ at }) => el('option', at)));
    const recovered = recoveryReceipts(row)[0];
    if (recovered) moment.value = recovered.before.start;
    renderMoment();
  }
  week.addEventListener('change', renderWeek);
  moment.addEventListener('change', renderMoment);
  panel.append(el('h4', 'Replay the checkout clock'), el('p', 'Checkout and return times are real; kit routes, stock held and approvals are simulated. A return frees that stock at the shown minute.'),
    weekLabel, week, momentLabel, moment, event, holds);
  renderWeek();
  return panel;
}

function allocationEvidence(week) {
  const { start, due, first, alternative, preventable, swaps, file } = week;
  const stock = row => [row.capture, row.adapter].filter(Boolean).join(' + ');
  const receipts = el('div', null, 'swap-receipts');
  for (const { before, after, blockers } of recoveryReceipts(week)) {
    const receipt = el('article');
    const heading = el('h5', `${before.id} · recovered`);
    const times = row => `${row.start} → ${row.due}`;
    const chain = el('ol');
    chain.append(el('li', `Requested ${stock(before)} for ${before.kit} (simulated).`));
    for (const blocker of blockers) {
      const overlap = blocker.before ? ` · real checkout ${times(blocker.before)}` : '';
      const outcome = !blocker.after ? '' : blocker.after.approval
        ? `. With swaps: ${stock(blocker.after)}` : '. With swaps: not allocated';
      chain.append(el('li', `First come: ${blocker.id} held ${blocker.items.join(', ') || 'the same kit'}${overlap}${outcome}.`));
    }
    const why = before.capture === after.capture && before.adapter === after.adapter
      ? `Approved the requested ${stock(after)}: the earlier allocations no longer conflict.`
      : `Approved ${stock(after)} instead: this stocked route did not conflict with earlier allocations.`;
    const decision = el('li', `${why} Simulated approval: ${after.approval}.`);
    const link = evidenceLink(after.evidence, 'Inspect approval');
    if (link) decision.append(' ', link);
    chain.append(decision);
    receipt.append(heading, el('p', `Real BIXI checkout: ${times(before)} (Montréal local time)`), chain);
    receipts.append(receipt);
  }
  const changes = el('ul');
  for (const row of swaps) {
    const line = el('li', `${row.id}: ${stock(row.original)} → ${stock(row)} · ${row.originalApproval === row.approval ? `Preserves ${row.approval}` : `${row.originalApproval} → approved by ${row.approval}`}`);
    const link = evidenceLink(row.evidence, 'Approval evidence');
    if (link) line.append(' · ', link);
    changes.append(line);
  }
  const allocations = el('details');
  allocations.append(el('summary', 'Inspect every request and outcome'));
  const outcomes = el('ul');
  first.forEach((row, i) => {
    const next = alternative[i];
    outcomes.append(el('li', `${row.id} · ${row.start} → ${row.due} · station ${row.from} → ${row.to}: ${row.approval ? stock(row) : 'blocked'} → ${next.approval ? `${stock(next)} (${next.approval})` : row.approval ? 'blocked after swaps' : 'still blocked'}`));
  });
  allocations.append(outcomes);
  const details = el('details');
  const extract = el('a', 'Download this week’s checkout extract');
  extract.href = file;
  extract.download = '';
  details.append(
    el('summary', `${start} to ${due} · conflict and approval evidence`), extract,
    el('h4', `${preventable.length} preventable conflicts (blocked requests recovered)`),
    el('p', 'Swap receipts: only the BIXI checkouts and returns are real. Stock, kits, conflicts and approvals are simulated.'),
    receipts,
    el('h4', 'Swaps and approvals preserved'), changes, allocations,
  );
  return details;
}

function renderComparison(weeks) {
  const source = el('a', 'BIXI Montréal public checkout records');
  source.href = 'https://donnees.montreal.ca/dataset/bixi-historique-des-deplacements';
  const license = el('a', 'CC BY 4.0');
  license.href = 'CC-BY-4.0.txt';
  const provenance = el('p', 'Source: ');
  provenance.append(source, ' (', license, '). Real checkout and return times: station 6214, departures before 06:00 local time. Camera kit assignments, stock, approvals, and allocation outcomes are simulated. No desk data changes.');
  const table = el('table', null, 'allocation-table');
  const header = el('tr');
  for (const label of ['Checkout window', 'Checkouts', 'First come', 'With swaps', 'Recovered']) {
    const th = el('th', label);
    th.scope = 'col';
    header.append(th);
  }
  const head = el('thead');
  const body = el('tbody');
  const foot = el('tfoot');
  head.append(header);
  function row(label, { checkouts, firstCome, withSwaps, recovered }) {
    const tr = el('tr');
    const th = el('th', label);
    th.scope = 'row';
    tr.append(th, ...[checkouts, firstCome, withSwaps, recovered].map(n => el('td', n)));
    return tr;
  }
  for (const week of weeks) {
    body.append(row(`${week.start} to ${week.due}`, summarizeWeek(week)));
  }
  const aggregate = summarizeWeeks(weeks);
  foot.append(row('All weeks', aggregate));
  table.append(el('caption', 'Weekly approvals and recovered requests'), head, body, foot);
  $('compare-week-results').replaceChildren(
    el('h3', 'First come vs. approval-backed swaps'),
    el('p', `${weeks.length} sampled weeks · ${aggregate.firstCome} → ${aggregate.withSwaps} approvals across ${aggregate.checkouts} checkouts.`, 'blocker'),
    el('p', `${aggregate.recovered} blocked requests recovered; ${aggregate.displaced} first-come approvals lost under swaps. Net gain: ${aggregate.withSwaps - aggregate.firstCome}.`),
    provenance,
    table,
    el('p', 'Each week starts with the same simulated stock. Both policies process the same requests oldest first, with ties broken by source row.'),
    timelineView(weeks),
    ...weeks.map(allocationEvidence),
  );
}

async function perform(op = 'view', value, kit = $('kit').value) {
  if (busy) return;
  if (op === 'previewWeekSwap') $('week-swap-preview').replaceChildren();
  busy = true;
  document.querySelectorAll('button, select, input').forEach((node) => { node.disabled = true; });
  $('notice').textContent = '';
  try {
    const result = await request(op, value, kit);
    if (op === 'export' || op === 'readiness') {
      downloadJson(op === 'export' ? 'parts-counter-catalog.json' : 'parts-counter-readiness.json', result);
    } else if (op === 'previewReturn') {
      renderReservations(result.reservations, result.returnPreview);
    } else if (op === 'previewStock') {
      showStockReport(result, value);
    } else if (op === 'week' || op === 'importBookings') {
      renderWeek(result);
    } else if (op === 'previewWeekSwap') {
      const panel = $('week-swap-preview');
      const heading = el('h3', `Swap preview · ${value.id}`);
      heading.tabIndex = -1;
      panel.replaceChildren(
        heading,
        el('p', `Before: ${weekSummary(result.before)}`),
        el('p', `With ${value.swap.approval}: ${weekSummary(result.after)}`),
        el('p', 'Read-only preview. The schedule and stock were not changed.'),
      );
      heading.focus();
    } else if (op === 'judgeWeek') {
      renderJudgeWeek(result);
    } else if (op === 'compareWeek') {
      renderComparison(result);
    } else {
      render(result);
      canUseDesk = true;
      await showGraph(result.selected?.id);
      $('notice').textContent = result.message ?? '';
      if (op === 'csv' || op === 'json' || op === 'reset') showStockReport(null);
      renderWeek(await request('week', $('week-start').value));
    }
  } catch (error) {
    $(op === 'compareWeek' ? 'compare-week-results' : op === 'judgeWeek' ? 'judge-week-results' : ['week', 'importBookings', 'previewWeekSwap'].includes(op) ? 'week-status' : 'notice').textContent = error.message;
    if (!canUseDesk) {
      $('storage').textContent = 'Desk unavailable · Close other desk tabs and reload.';
      $('decision').replaceChildren();
    }
  } finally {
    busy = false;
    if (canUseDesk) document.querySelectorAll('button, select, input').forEach((node) => { node.disabled = false; });
    $('apply-stock').disabled = stockDraft === null;
  }
}

$('week-start').addEventListener('change', () => perform('week', $('week-start').value));
$('judge-week').addEventListener('click', () => perform('judgeWeek'));
$('compare-week').addEventListener('click', () => perform('compareWeek'));
$('week-import').addEventListener('click', async () => {
  const file = $('week-file').files[0];
  if (!file || !/\.csv$/i.test(file.name) || file.size > 128 * 1024) {
    $('week-status').textContent = 'Choose a reservation CSV up to 128 KiB.';
    return;
  }
  try {
    await perform('importBookings', { csv: await file.text(), start: $('week-start').value });
  } catch (error) {
    $('week-status').textContent = error.message;
  }
});
$('kit').addEventListener('change', () => perform());
$('export').addEventListener('click', () => perform('export'));
$('file').addEventListener('change', () => showStockReport(null));
$('apply-stock').addEventListener('click', () => {
  if (stockDraft !== null) void perform('csv', stockDraft);
});
$('reset').addEventListener('click', () => {
  if (confirm('Replace this browser catalog and all reservations with the sample?')) perform('reset');
});
$('import').addEventListener('click', async () => {
  const file = $('file').files[0];
  if (!file || !/\.(json|csv)$/i.test(file.name) || file.size > 128 * 1024) {
    $('notice').textContent = 'Choose a JSON or CSV file up to 128 KiB.';
    return;
  }
  const csv = /\.csv$/i.test(file.name);
  if (!csv && !confirm('Replace this browser catalog and all reservations?')) return;
  showStockReport(null);
  try {
    const text = await file.text();
    if ($('file').files[0] === file) await perform(csv ? 'previewStock' : 'json', text);
  }
  catch (error) { $('notice').textContent = error.message; }
});
perform();
