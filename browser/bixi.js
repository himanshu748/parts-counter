const timestamp = /^\d{4}-\d\d-\d\d \d\d:\d\d$/;

export const bixiWeeks = [
  { start: '2014-04-15', file: 'week-bixi.csv' },
  { start: '2014-04-22', file: 'week-bixi-2014-04-22.csv' },
  { start: '2014-05-01', file: 'week-bixi-2014-05-01.csv' },
  { start: '2014-05-08', file: 'week-bixi-2014-05-08.csv' },
];

export const summarizeWeek = ({ first, alternative, preventable }) => ({
  checkouts: first.length,
  firstCome: first.filter(row => row.approval).length,
  withSwaps: alternative.filter(row => row.approval).length,
  recovered: preventable.length,
  displaced: first.filter((row, i) => row.approval && !alternative[i].approval).length,
});

export function summarizeWeeks(weeks) {
  return weeks.reduce((total, week) => {
    const row = summarizeWeek(week);
    return Object.fromEntries(Object.keys(total).map(key => [key, total[key] + row[key]]));
  }, { checkouts: 0, firstCome: 0, withSwaps: 0, recovered: 0, displaced: 0 });
}

export function recoveryReceipts({ first, alternative }) {
  const outcomes = new Map(first.map((row, i) => [row.id, { before: row, after: alternative[i] }]));
  return first.flatMap((before, i) => {
    const after = alternative[i];
    if (before.approval || !after.approval) return [];
    const blockers = before.blockedBy.map(conflict => ({ ...conflict, ...outcomes.get(conflict.id) }));
    return [{ before, after, blockers }];
  });
}

export function checkoutTimeline({ first, alternative }) {
  return [...new Set(first.flatMap(({ start, due }) => [start, due]))].sort().map(at => {
    const active = rows => rows.filter(row => row.approval && row.start <= at && at < row.due);
    return { at, started: first.filter(row => row.start === at), returned: first.filter(row => row.due === at),
      firstCome: active(first), withSwaps: active(alternative) };
  });
}

export function bixiLoans(csv) {
  const [header, ...lines] = csv.trim().split(/\r?\n/);
  if (header !== 'source_row,start_date,start_station_code,end_date,end_station_code' || !lines.length)
    throw new Error('Invalid BIXI loan extract.');
  return lines.map(line => {
    const [sourceRow, start, from, due, to] = line.split(',');
    if (!/^\d+$/.test(sourceRow) || !timestamp.test(start) || !timestamp.test(due)
      || due <= start || !/^\d+$/.test(from) || !/^\d+$/.test(to))
      throw new Error('Invalid checkout or return in the BIXI loan extract.');
    return { id: `BIXI #${sourceRow}`, sourceRow: Number(sourceRow), start, due, from, to };
  }).sort((a, b) => a.start.localeCompare(b.start) || a.sourceRow - b.sourceRow)
    .map((loan, i) => ({
      ...loan, kit: i % 2 ? 'ANNEX' : 'ADAPTER', capture: i % 2 ? 'A-05' : 'A-02', adapter: 'H-02',
    }));
}
