import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import type { Case, Step } from '../src/case.ts';
import type { DomNode } from '../src/page.ts';
import { runCase } from '../src/run.ts';

const list = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>List</title>
<style>
  li { display: flex; gap: 8px; width: 300px }
  li span { flex: 1 }
  li .delete { display: none }
  li:hover .delete { display: inline }
</style></head>
<body><ul aria-label="Items">
  <li><input type="checkbox"><span>One</span><button class="delete" type="button" aria-label="Delete"></button></li>
  <li><input type="checkbox"><span>Two</span><button class="delete" type="button" aria-label="Delete"></button></li>
</ul><output id="out">none</output>
<script>
for (const item of document.querySelectorAll('li')) {
  const text = item.querySelector('span');
  item.querySelector('input').addEventListener('change', (event) => item.classList.toggle('done', event.target.checked));
  item.querySelector('.delete').addEventListener('click', () => item.remove());
  text.addEventListener('dblclick', () => (document.getElementById('out').textContent = 'editing ' + text.textContent));
  text.addEventListener('click', () => (document.getElementById('out').textContent = 'clicked ' + text.textContent));
}
</script></body></html>`;

const sort = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sort</title></head>
<body><label>Sort by <select id="sort"><option>Oldest first</option><option>Newest first</option></select></label>
<output id="out">oldest</output>
<script>
document.getElementById('sort').addEventListener('change', (event) => {
  document.getElementById('out').textContent = event.target.value === 'Newest first' ? 'newest' : 'oldest';
});
</script></body></html>`;
const spaced = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Spaced</title></head>
<body><label>Sort by <select id="sort"><option value="none">Pick one</option><option label="Newest  first" value="spaced">x</option><option label="Newest first" value="exact">y</option></select></label>
<output id="out">none</output>
<script>
document.getElementById('sort').addEventListener('change', (event) => (document.getElementById('out').textContent = event.target.value));
</script></body></html>`;
const pages: Record<string, string> = { '/list': list, '/sort': sort, '/spaced': spaced };

let browser: Browser;
let base: URL;
let close: () => void;

before(async () => {
  const server = createServer((request, response) => {
    request.resume();
    const page = pages[request.url ?? ''];
    if (page === undefined) return void response.writeHead(404).end();
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  close = () => {
    server.close();
    server.closeAllConnections();
  };
  base = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  browser = await chromium.launch();
});

after(async () => {
  await browser.close();
  close();
});

const runOn = (path: string, ...steps: Step[]) => {
  const testCase: Case = {
    format: 'angular-anything/case@1',
    id: 'list',
    viewport: { width: 600, height: 400 },
    steps: [{ action: 'goto', path }, ...steps],
  };
  return runCase(browser, testCase, base);
};
const run = (...steps: Step[]) => runOn('/list', ...steps);

const texts = (node: DomNode): string[] => (typeof node === 'string' ? [node] : (node.children ?? []).flatMap(texts));
const items = (node: DomNode): { class?: string; text: string }[] => {
  if (typeof node === 'string') return [];
  if (node.tag === 'li') return [{ class: node.attrs?.class, text: texts(node).join('') }];
  return (node.children ?? []).flatMap(items);
};
const output = (node: DomNode): string => {
  if (typeof node === 'string') return '';
  if (node.tag === 'output') return texts(node).join('');
  return (node.children ?? []).map(output).join('');
};

test('a target without a name is picked by its index, also inside another target', async () => {
  const result = await run({ action: 'check', target: { role: 'checkbox', within: { role: 'listitem', index: 2 } } });
  assert.equal(result.error, undefined);
  assert.deepEqual(items(result.steps[1].observation.dom), [{ class: undefined, text: 'One' }, { class: 'done', text: 'Two' }]);
  const second = await run({ action: 'check', target: { role: 'checkbox', index: 2 } });
  assert.deepEqual(items(second.steps[1].observation.dom), items(result.steps[1].observation.dom));
});

test('a button that shows only while its row is hovered is reached by a hover step', async () => {
  const hidden = await run({ action: 'click', target: { role: 'button', name: 'Delete', within: { role: 'listitem', index: 1 } } });
  assert.equal(hidden.error, 'step 2 (click button "Delete" in listitem #1): the target matches 0 elements, there is no button here');
  const result = await run(
    { action: 'hover', target: { role: 'listitem', index: 1 } },
    { action: 'click', target: { role: 'button', name: 'Delete', within: { role: 'listitem', index: 1 } } },
  );
  assert.equal(result.error, undefined);
  assert.deepEqual(items(result.steps[1].observation.dom).map((item) => item.text), ['One', 'Two']);
  assert.deepEqual(items(result.steps[2].observation.dom).map((item) => item.text), ['Two']);
});

test('a double click is one step, and it is no single click', async () => {
  const result = await run({ action: 'dblclick', target: { role: 'listitem', index: 2 } });
  assert.equal(result.error, undefined);
  assert.equal(output(result.steps[1].observation.dom), 'editing Two');
  const single = await run({ action: 'click', target: { role: 'listitem', index: 2 } });
  assert.equal(output(single.steps[1].observation.dom), 'clicked Two');
});

test('a target that is not one element names how many it matched, and so does its container', async () => {
  const many = await run({ action: 'check', target: { role: 'checkbox' } });
  assert.equal(many.error, 'step 2 (check checkbox): the target matches 2 elements');
  const past = await run({ action: 'check', target: { role: 'checkbox', index: 3 } });
  assert.equal(past.error, 'step 2 (check checkbox #3): the target matches 2 elements, so there is no #3');
  const outer = await run({ action: 'check', target: { role: 'checkbox', within: { role: 'listitem' } } });
  assert.equal(outer.error, 'step 2 (check checkbox in listitem): the container listitem matches 2 elements');
});

test('a target that matches nothing names what its role holds there', async () => {
  const named = await run({ action: 'click', target: { role: 'textbox', name: 'Items' } });
  assert.equal(named.error, 'step 2 (click textbox "Items"): the target matches 0 elements, there is no textbox here');
  const lists = await run({ action: 'click', target: { role: 'list', name: 'items' } });
  assert.equal(lists.error, 'step 2 (click list "items"): the target matches 0 elements, the list elements here: "Items"');
  const boxes = await run({ action: 'check', target: { role: 'checkbox', name: 'One' } });
  assert.equal(boxes.error, 'step 2 (check checkbox "One"): the target matches 0 elements, the checkbox elements here: 2 without a name');
});

test('a select step chooses an option by its label, and the page sees the change', async () => {
  const combobox = { role: 'combobox', name: 'Sort by' };
  const result = await runOn('/sort', { action: 'select', target: combobox, option: 'Newest first' });
  assert.equal(result.error, undefined);
  assert.equal(output(result.steps[0].observation.dom), 'oldest');
  assert.equal(output(result.steps[1].observation.dom), 'newest');
  const missing = await runOn('/sort', { action: 'select', target: combobox, option: 'Newest' });
  assert.equal(
    missing.error,
    'step 2 (select "Newest" in combobox "Sort by"): the option "Newest" matches 0 options, the options here: "Oldest first", "Newest first"',
  );
  const notSelect = await run({ action: 'select', target: { role: 'checkbox', index: 1 }, option: 'One' });
  assert.equal(notSelect.error, 'step 2 (select "One" in checkbox #1): the target is <input>, not <select>');
});

test('a select step picks the option whose label matches exactly, not one that only matches after whitespace is collapsed', async () => {
  const result = await runOn('/spaced', { action: 'select', target: { role: 'combobox', name: 'Sort by' }, option: 'Newest first' });
  assert.equal(result.error, undefined);
  assert.equal(output(result.steps[1].observation.dom), 'exact');
});

test('a page that answers with an error status fails its goto and says so', async () => {
  const testCase: Case = { format: 'angular-anything/case@1', id: 'gone', viewport: { width: 600, height: 400 }, steps: [{ action: 'goto', path: '/gone' }] };
  const result = await runCase(browser, testCase, base);
  assert.equal(result.error, 'step 1 (goto /gone): the page answered 404 Not Found');
  const reloaded = await run({ action: 'reload' });
  assert.equal(reloaded.error, undefined);
});
