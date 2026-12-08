import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { bixiWeeks } from './bixi.js';

const root = new URL('../', import.meta.url);
const dist = new URL('dist/', root);
const pkg = new URL('node_modules/@relate/relate-wasm/', root);
await mkdir(dist, { recursive: true });
await cp(pkg, new URL('vendor/', dist), { recursive: true });
for (const name of ['index.html', 'style.css', 'app.js', 'worker.js', 'desk.js', 'catalog.js', 'bixi.js', 'graph.js', 'favicon.svg']) {
  await cp(new URL(`browser/${name}`, root), new URL(name, dist));
}
await cp(new URL('fixtures/catalog.json', root), new URL('catalog.json', dist));
await cp(new URL('fixtures/evidence.md', root), new URL('evidence.md', dist));
const evidence = await readFile(new URL('fixtures/evidence.md', root), 'utf8');
const evidenceHtml = evidence.trim().split(/\n\s*\n/).map((block) => {
  const escaped = block.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  if (escaped.startsWith('# ')) return `<h1>${escaped.slice(2)}</h1>`;
  const record = /^## (PC-[A-Z]\d+)$/.exec(escaped);
  if (record) return `<h2 id="${record[1].toLowerCase()}">${record[1]}</h2>`;
  return `<p>${escaped.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')}</p>`;
}).join('\n');
await writeFile(new URL('evidence.html', dist), `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Approval records · Parts Counter</title>
<link rel="stylesheet" href="./style.css">
<main>
  <nav aria-label="Parts Counter">
    <a id="open-desk" href="./">Open Parts Counter</a>
    <div id="return-to-desk" hidden>
      <button type="button">Return to open desk</button>
      <p>If this tab stays open, switch back to the Parts Counter tab.</p>
    </div>
  </nav>
  ${evidenceHtml}
</main>
<script>
  if (new URLSearchParams(location.search).get('from') === 'desk') {
    const openDesk = document.getElementById('open-desk');
    const section = document.getElementById('return-to-desk');
    const updateNavigation = () => {
      const hasOpener = Boolean(window.opener && !window.opener.closed);
      openDesk.hidden = hasOpener;
      section.hidden = !hasOpener;
      return hasOpener;
    };
    if (updateNavigation()) {
      const watchOpener = window.setInterval(() => {
        if (!updateNavigation()) window.clearInterval(watchOpener);
      }, 500);
      section.querySelector('button').addEventListener('click', () => {
        if (updateNavigation()) window.close();
        else openDesk.focus();
      });
    }
  }
</script>
</html>
`);
await cp(new URL('examples/stock.csv', root), new URL('stock-example.csv', dist));
for (const name of ['week-stock.csv', 'week-example.csv', 'CC-BY-4.0.txt', ...bixiWeeks.map(({ file }) => file)]) {
  await cp(new URL(`examples/${name}`, root), new URL(name, dist));
}
const names = ['approvals', 'adapters', 'contention', 'neighborhood'];
const queries = await Promise.all(names.map(async (name) => [
  name, await readFile(new URL(`parts_counter/queries/${name}.cypher`, root), 'utf8'),
]));
await writeFile(new URL('queries.json', dist), JSON.stringify(Object.fromEntries(queries)));
await writeFile(new URL('.nojekyll', dist), '');
