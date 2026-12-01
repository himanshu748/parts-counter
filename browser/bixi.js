const timestamp = /^\d{4}-\d\d-\d\d \d\d:\d\d$/;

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
