import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { bixiWeeks } from './bixi.js';

const root = new URL('../', import.meta.url);
const dist = new URL('dist/', root);
const pkg = new URL('node_modules/@relate/relate-wasm/', root);
await mkdir(dist, { recursive: true });
await cp(pkg, new URL('vendor/', dist), { recursive: true });
for (const name of ['index.html', 'style.css', 'app.js', 'worker.js', 'desk.js', 'catalog.js', 'bixi.js']) {
  await cp(new URL(`browser/${name}`, root), new URL(name, dist));
}
await cp(new URL('fixtures/catalog.json', root), new URL('catalog.json', dist));
await cp(new URL('fixtures/evidence.md', root), new URL('evidence.md', dist));
await cp(new URL('examples/stock.csv', root), new URL('stock-example.csv', dist));
for (const name of ['week-stock.csv', 'week-example.csv', 'CC-BY-4.0.txt', ...bixiWeeks.map(({ file }) => file)]) {
  await cp(new URL(`examples/${name}`, root), new URL(name, dist));
}
const names = ['approvals', 'adapters', 'contention'];
const queries = await Promise.all(names.map(async (name) => [
  name, await readFile(new URL(`parts_counter/queries/${name}.cypher`, root), 'utf8'),
]));
await writeFile(new URL('queries.json', dist), JSON.stringify(Object.fromEntries(queries)));
await writeFile(new URL('.nojekyll', dist), '');
