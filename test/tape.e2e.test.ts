import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import type { Case } from '../src/case.ts';
import { runCase } from '../src/run.ts';

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));

const doc = (body: string, script: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tape</title></head><body><main>${body}</main><script>
const v = new URLSearchParams(location.search).get('v') ?? '';
const $ = (id) => document.getElementById(id);
const on = (id, work) => $(id).addEventListener('click', work);
${script}
</script></body></html>`;

const pages: Record<string, string> = {
  '/list': doc(
    `<ul id="items" aria-label="Items"></ul><p id="count"></p><button id="add">Add</button><button id="drop">Delete</button>`,
    `async function get(url) {
  const sent = [fetch(url)];
  if (v === 'twice' || (v === 'list-twice' && url.includes('items'))) sent.push(fetch(url));
  const answers = await Promise.all(sent);
  return answers.at(-1).json();
}
const viaXhr = (url) => new Promise((done) => {
  const xhr = new XMLHttpRequest();
  xhr.open('GET', url);
  xhr.onload = () => done(JSON.parse(xhr.responseText));
  xhr.send();
});
async function load() {
  const list = v === 'query-order' ? '/api/items?limit=10&filter=all' : '/api/items?filter=all&limit=10';
  const urls = v === 'swap' ? ['/api/count', list] : [list, '/api/count'];
  const answers = await Promise.all(urls.map(v === 'xhr' ? viaXhr : get));
  if (v === 'swap') answers.reverse();
  const [items, count] = answers;
  $('items').replaceChildren(...items.map((text) => Object.assign(document.createElement('li'), { textContent: text })));
  $('count').textContent = count + ' items';
}
on('add', async () => {
  const item = v === 'body-order' ? { done: false, title: 'Milk' } : { title: v === 'changed' ? 'Eggs' : 'Milk', done: false };
  const send = () => fetch('/api/items', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(item) });
  await send();
  if (v === 'post-twice') await send();
  if (v === 'unknown') await fetch('/api/unknown').catch(() => {});
  await load();
});
on('drop', async () => {
  await fetch('/api/items/0', { method: 'DELETE' });
  $('items').firstElementChild.remove();
  if (v === 'refetch') await load().catch(() => {});
});
load();`,
  ),
  '/poll': doc(
    `<p id="job">?</p><button id="advance">Advance</button>`,
    `const every = v === 'fast' ? 496 : v === 'slow' ? 2992 : 992;
const poll = async () => { $('job').textContent = await (await fetch('/api/job')).json(); };
poll();
setInterval(poll, every);
on('advance', () => fetch('/api/job/advance'));`,
  ),
  '/ids': doc(
    `<p id="id">?</p><button id="load">Load</button>`,
    `on('load', async () => {
  const { id } = await (await fetch('/api/id')).json();
  $('id').textContent = v === 'other' ? 'id-0' : id;
});`,
  ),
  '/query': doc(
    `<p id="out">?</p><button id="go">Go</button>`,
    `on('go', async () => {
  const query = v === 'recoded' ? '?q=a%20b&tag=x' : v === 'other' ? '?tag=x&q=b' : '?tag=x&q=a+b';
  const first = await (await fetch('/api/echo' + query)).text();
  const posted = v === 'post-other' ? '?tag=x&q=b' : query;
  const second = await (await fetch('/api/echo' + posted, { method: 'POST' })).text();
  $('out').textContent = first + ' ' + second;
});`,
  ),
  '/auth': doc(
    `<p id="out">?</p><button id="go">Go</button>`,
    `const secret = v === 'value' ? 'Bearer anothervalue0000' : 'Bearer s3cretvalue123456';
on('go', async () => {
  await (await fetch('/api/echo?n=1', { headers: { Authorization: secret } })).text();
  const headers = {};
  if (v !== 'drop' && v !== 'both') headers.Authorization = secret;
  if (v === 'xsrf') headers['X-XSRF-TOKEN'] = 'xsrfvalue';
  await (await fetch('/api/echo?n=2', { headers })).text();
  await (await fetch('/api/echo', { method: 'POST', headers: v === 'post' || v === 'both' ? { Authorization: secret } : {} })).text();
  $('out').textContent = 'done';
});`,
  ),
  '/order': doc(
    `<p id="out">?</p><button id="go">Go</button>`,
    `on('go', () => {
  for (const name of ['first', 'second']) fetch('/api/late?name=' + name).then((r) => r.text()).then((text) => { $('out').textContent = text; });
});`,
  ),
  '/burst': doc(
    `<p id="out">?</p><button id="go">Go</button><iframe id="frame" title="Frame"></iframe>`,
    `if (v === 'replaced') {
  const real = window.fetch.bind(window);
  window.fetch = (...args) => real(...args);
}
const answers = [];
const said = (name, text) => { answers.push(name + '=' + text); $('out').textContent = answers.join(' '); };
const send = (name, init, from = window) => from.fetch('/api/who?n=' + name, init).then((r) => r.json()).then((text) => said(name, text));
const viaXhr = (name, method, body) => {
  const xhr = new XMLHttpRequest();
  xhr.open(method, '/api/who?n=' + name);
  xhr.onload = () => said(name, JSON.parse(xhr.responseText));
  xhr.send(body);
};
on('go', () => {
  send('a');
  send('b', { method: 'POST', body: 'two' });
  viaXhr('c', 'GET');
  viaXhr('d', 'POST', 'four');
  send('e', { method: 'POST', body: new Blob(['five']) });
  send('f', { keepalive: true });
  send('g', { method: 'POST', body: 'seven', keepalive: true });
  navigator.sendBeacon('/api/who?n=beacon', 'eight');
  send('h');
  send('same', { method: 'POST', body: 'first' });
  send('same', { method: 'POST', body: 'second' });
  send('who', { headers: { 'x-who': 'one' } });
  send('who', { headers: { 'x-who': 'two', authorization: 'Bearer whovalue' } });
  send('who', { headers: { 'x-who': 'three' } });
  send('i', {}, $('frame').contentWindow);
  send('j', { method: 'DELETE' });
  const form = new FormData();
  form.set('field', 'text');
  form.set('file', new File(['abc'], 'a.txt'));
  fetch('/api/echo?n=l', { method: 'POST', body: form }).then((r) => r.json()).then((text) => said('l', text));
  send('k');
  if (v === 'dialog') alert('sent');
});`,
  ),
  '/dropped': doc(
    `<p id="out">?</p><button id="go">Go</button>`,
    `on('go', async () => {
  const early = new AbortController();
  const sent = [fetch('/api/echo?n=aborted', { signal: early.signal }).catch(() => 'aborted')];
  early.abort();
  const stopped = new XMLHttpRequest();
  stopped.open('POST', '/api/echo?n=stopped');
  stopped.send('x');
  stopped.abort();
  const frame = document.body.appendChild(document.createElement('iframe'));
  frame.contentWindow.fetch('/api/echo?n=removed').catch(() => {});
  frame.remove();
  sent.push(fetch('data:text/plain,data').then((r) => r.text()));
  sent.push(fetch('http://[bad/').catch(() => 'bad'));
  sent.push(fetch('/api/echo?n=kept', { method: 'POST' }).then((r) => r.json()));
  sent.push(fetch('/api/echo?n=last').then((r) => r.json()));
  $('out').textContent = (await Promise.all(sent)).join(' ');
});`,
  ),
  '/write': doc(
    `<p id="out">?</p><button id="go">Go</button>`,
    `on('go', async () => {
  const written = fetch('/api/slow-write', { method: 'POST' });
  if (v === 'waits') await written;
  $('out').textContent = await (await fetch('/api/written')).text();
});`,
  ),
  '/timer': doc(
    `<p id="out"></p>`,
    `const log = (word) => { $('out').textContent += word + ';'; };
setTimeout(() => log('timer'), 0);
fetch('/api/echo').then(() => log('answer'));
document.body.append(Object.assign(new Image(), { src: '/slow.gif', alt: '' }));`,
  ),
  '/extra': doc(
    `<p id="out">?</p><button id="go">Go</button>`,
    `on('go', async () => {
  const own = await fetch('/api/headers', { method: 'HEAD' });
  const made = await fetch('/api/echo', { method: 'PUT', body: 'x' });
  const sync = new XMLHttpRequest();
  sync.open('GET', '/api/echo?sync=1', false);
  sync.send();
  const bytes = new Uint8Array(await (await fetch('/api/bytes')).arrayBuffer());
  const gone = await fetch('/api/gone').then(() => 'there', () => 'gone');
  $('out').textContent = [own.status, made.status, made.headers.get('location'), made.headers.get('x-secret'), sync.responseText, [...bytes].join(','), gone].join(' ');
});`,
  ),
  '/socket': doc(`<button id="go">Go</button>`, `on('go', () => { new WebSocket('ws://' + location.host + '/api/socket?key=socketvalue'); });`),
  '/stream': doc(`<button id="go">Go</button>`, `on('go', () => { new EventSource('/api/stream?key=streamvalue'); });`),
  '/events': doc(
    `<ul id="out" aria-label="Events"></ul><button id="go">Go</button>`,
    `on('go', () => {
  const key = v === 'other' ? 'othervalue' : v === 'again' ? 'again' : 'eventvalue';
  const base = v === 'foreign' ? 'http://localhost:' + location.port : '';
  const source = new EventSource(v === 'framework' ? '/_framework/feed.json' : base + '/api/events?key=' + key);
  source.onmessage = (event) => {
    $('out').append(Object.assign(document.createElement('li'), { textContent: event.data }));
    if (event.data === 'last') source.close();
  };
});`,
  ),
  '/stream-fetch': doc(`<button id="go">Go</button>`, `on('go', () => { fetch('/api/stream?key=streamvalue').then((r) => r.text()); });`),
  '/foreign': doc(
    `<button id="go">Go</button>`,
    `on('go', () => { fetch('http://localhost:' + location.port + '/api/echo?key=foreignvalue', { method: 'POST', body: 'bodyvalue' }).catch(() => {}); });`,
  ),
  '/cookie': doc(`<button id="go">Go</button>`, `on('go', () => fetch('/api/cookie?key=queryvalue'));`),
  '/redirect': doc(`<button id="go">Go</button>`, `on('go', () => fetch('/api/redirect?key=queryvalue'));`),
  '/save': doc(
    `<p id="out">?</p><button id="go">Go</button>`,
    `on('go', () => {
  const body = JSON.stringify({ a: 1 });
  if (v === 'beacon') navigator.sendBeacon('/api/save', body);
  else if (v !== 'none') {
    const control = new AbortController();
    fetch('/api/save', { method: 'POST', body, signal: control.signal }).catch(() => {});
    if (v === 'abort') control.abort();
  }
  $('out').textContent = 'done';
});`,
  ),
  '/leave': doc(
    `<p>ready</p><button id="go">Go</button>`,
    `const bye = { method: 'POST', body: 'WRONG', keepalive: true };
const kinds = {
  keepalive: () => fetch('/api/bye', bye),
  beacon: () => navigator.sendBeacon('/api/bye', 'WRONG'),
};
if (kinds[v]) addEventListener('pagehide', kinds[v]);
on('go', () => {
  if (v !== 'popup') return;
  const w = window.open('');
  w.addEventListener('pagehide', () => w.fetch(location.origin + '/api/bye', bye));
  w.close();
});`,
  ),
  '/sockets': doc(
    `<p id="out">?</p><button id="go">Go</button>`,
    `const to = 'ws://' + location.host + '/api/socket';
const frame = () => document.body.appendChild(Object.assign(document.createElement('iframe'), { hidden: true }));
const kinds = {
  popup: () => { const w = window.open(''); new w.WebSocket(to); },
  closing: () => { const w = window.open(''); new w.WebSocket(to); w.close(); },
  removed: () => { const f = frame(); new f.contentWindow.WebSocket(to); f.remove(); },
  'popup-worker': () => { const w = window.open(''); new w.Worker(w.URL.createObjectURL(new w.Blob(["new WebSocket('" + to + "')"]))); },
  worker: () => new Worker(URL.createObjectURL(new Blob(["new WebSocket('" + to + "')"]))),
};
on('go', () => { kinds[v]?.(); $('out').textContent = 'done'; });`,
  ),
  '/hops': doc(
    `<p id="out">?</p><button id="go">Go</button>`,
    `on('go', async () => {
  const send = async (url, options) => (await fetch(url, options)).json();
  const answers = [await send('/api/moved', { method: 'PUT', body: 'x' }), await send('/api/moved?see', { method: 'PUT', body: 'y' })];
  $('out').textContent = answers.join(',');
});`,
  ),
  '/hop-cookie': doc(`<button id="go">Go</button>`, `on('go', () => fetch('/api/hop-first'));`),
  '/gives-up': doc(
    `<p id="out">?</p><button id="go">Go</button>`,
    `const timer = new Worker(URL.createObjectURL(new Blob(['onmessage = () => setTimeout(() => postMessage(0), 1800)'])));
on('go', async () => {
  const control = new AbortController();
  timer.onmessage = () => control.abort();
  timer.postMessage(0);
  await fetch('/api/very-slow', { method: 'POST', signal: control.signal }).catch(() => {});
  await fetch('/api/slow-read');
  $('out').textContent = await (await fetch('/api/echo')).text();
});`,
  ),
  '/held': doc(
    `<button id="go">Go</button>`,
    `on('go', () => { fetch('/api/stream'); fetch('/api/held', { method: 'POST' }); });`,
  ),
  '/loop': doc(`<button id="go">Go</button>`, `on('go', () => { fetch('/api/loop').catch(() => {}); });`),
  '/blobs': doc(
    `<button id="go">Go</button>`,
    `on('go', () => {
  for (const size of [4000000, 1, 1000000, 2, 500000, 3]) fetch('/api/echo', { method: 'POST', body: new Blob(['x'.repeat(size)]) });
});`,
  ),
  '/modes': doc(
    `<p id="out">?</p><button id="go">Go</button>`,
    `on('go', async () => {
  document.cookie = 'theme=dark; path=/';
  const seen = [];
  for (const url of ['/api/seen', '/api/seen-moved']) {
    for (const credentials of ['omit', 'same-origin']) seen.push(await (await fetch(url, { credentials })).json());
  }
  $('out').textContent = seen.join(' ');
});`,
  ),
  '/while-closing': doc(
    `<button id="go">Go</button>`,
    `on('go', () => { window.open('').addEventListener('pagehide', () => fetch('/api/echo?late=1')); });`,
  ),
};

let root: string;
let url: string;
let server: Server;
let browser: Browser;
let off = false;
let hits: string[] = [];
let items: string[] = [];
let job = 0;
let ids = 0;
let written = false;
let streams = 0;

function api(request: IncomingMessage, response: ServerResponse) {
  const { pathname, search, searchParams } = new URL(request.url!, 'http://localhost');
  const chunks: Buffer[] = [];
  request.on('data', (chunk) => chunks.push(chunk));
  request.on('end', () => {
    hits.push(`${request.method} ${pathname}${search}`);
    if (off || pathname === '/api/gone') return void request.socket.destroy();
    const json = (value: unknown, status = 200) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    if (pathname === '/api/items' && request.method === 'POST') return void json(items.push(JSON.parse(Buffer.concat(chunks).toString()).title), 201);
    if (pathname === '/api/items') return void json(items);
    if (pathname.startsWith('/api/items/')) return void json(items.shift());
    if (pathname === '/api/who') return void json(`${request.headers['x-who'] ?? ''}${Buffer.concat(chunks)}`);
    if (pathname === '/api/count') return void json(items.length);
    if (pathname === '/api/job') return void json(['waiting', 'running', 'done'][job]);
    if (pathname === '/api/job/advance') return void json(++job);
    if (pathname === '/api/id') return void json({ id: `id-${++ids}` });
    if (pathname === '/api/late') return void setTimeout(() => json(searchParams.get('name')), searchParams.get('name') === 'first' ? 200 : 0);
    if (pathname === '/api/slow-write') return void setTimeout(() => ((written = true), json(1, 201)), 200);
    if (pathname === '/api/written') return void json(written ? 'new' : 'old');
    if (pathname === '/api/bytes') return void response.writeHead(200, { 'content-type': 'application/octet-stream' }).end(Buffer.from([0, 255, 128]));
    if (pathname === '/api/headers') return void response.writeHead(204).end();
    if (pathname === '/api/events') {
      const first = searchParams.get('key') === 'again' && streams++ === 0;
      const body = first ? 'retry: 50\ndata: one\n\n' : 'data: one\n\ndata: two\n\ndata: last\n\n';
      return void response.writeHead(200, { 'content-type': 'text/event-stream' }).end(body);
    }
    if (pathname === '/api/stream') return void response.writeHead(200, { 'content-type': 'text/event-stream' }).write('data: 1\n\n');
    if (pathname === '/api/cookie') return void response.writeHead(200, { 'set-cookie': 'sid=cookievalue' }).end();
    if (pathname === '/api/redirect') return void response.writeHead(302, { location: 'http://elsewhere.test/api/echo?to=targetvalue' }).end();
    if (pathname === '/api/moved') {
      const status = searchParams.has('keep') ? 307 : searchParams.has('see') ? 303 : 302;
      return void response.writeHead(status, { location: '/api/target' }).end();
    }
    if (pathname === '/api/hop-first') return void response.writeHead(302, { location: '/api/hop-second' }).end();
    if (pathname === '/api/hop-second') return void response.writeHead(200, { 'set-cookie': 'sid=cookievalue' }).end();
    if (pathname === '/api/loop') return void response.writeHead(302, { location: '/api/loop' }).end();
    if (pathname === '/api/seen-moved') return void response.writeHead(302, { location: '/api/seen' }).end();
    if (pathname === '/api/seen-away') return void response.writeHead(302, { location: '/api/seen' }).end();
    if (pathname === '/api/seen') {
      const { cookie = '', 'sec-fetch-site': site, 'sec-fetch-mode': mode, 'sec-fetch-dest': dest } = request.headers;
      return void json([cookie || 'no-cookie', site, mode, dest].join(','));
    }
    if (pathname === '/api/very-slow') return void setTimeout(() => json(1), 1600);
    if (pathname === '/api/slow-read') return void setTimeout(() => json(1), 1500);
    if (pathname === '/api/target') return void json(`${request.method} ${Buffer.concat(chunks)}`);
    if (request.method === 'PUT') return void response.writeHead(201, { location: '/api/made', 'x-secret': 'headervalue', 'www-authenticate': 'challengevalue' }).end();
    json('echo');
  });
}

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'aa-tape-'));
  server = createServer((request, response) => {
    const { pathname } = new URL(request.url!, 'http://localhost');
    if (pathname.startsWith('/api/')) return api(request, response);
    request.resume();
    if (pathname === '/slow.gif') return void setTimeout(() => response.writeHead(404).end(), 500);
    const html = pages[pathname];
    if (html === undefined) return void response.writeHead(404).end();
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  server.on('upgrade', (request, socket) => {
    hits.push(`UPGRADE ${request.url}`);
    socket.destroy();
  });
  browser = await chromium.launch();
});

after(async () => {
  await browser.close();
  server.close();
  server.closeAllConnections();
  await rm(root, { recursive: true, force: true });
});

type Step = Record<string, unknown>;
const click = (name: string): Step => ({ action: 'click', target: { role: 'button', name } });
const advance = (frames: number): Step => ({ action: 'advance', frames });
const reload: Step = { action: 'reload' };

async function suite(name: string, path: string, steps: Step[], extra: Record<string, unknown> = {}) {
  const folder = join(root, 'cases', name, name);
  await mkdir(folder, { recursive: true });
  const testCase = {
    format: 'angular-anything/case@1',
    id: name,
    viewport: { width: 800, height: 600 },
    steps: [{ action: 'goto', path }, ...steps],
    ...extra,
  };
  await writeFile(join(folder, 'case.json'), JSON.stringify(testCase));
  return testCase as unknown as Case;
}

function run(...args: string[]): Promise<{ status: number | string; output: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [cli, ...args], { cwd: root }, (error, stdout, stderr) => {
      resolve({ status: error ? (error.code ?? 'killed') : 0, output: stdout + stderr });
    });
  });
}

function reset(state: { items?: string[] } = {}) {
  off = false;
  hits = [];
  items = state.items ?? ['Bread'];
  job = 0;
  written = false;
  streams = 0;
}

const record = (name: string, variant = '') => {
  reset();
  return run('record', name, '--source', name, '--url', variant ? `${url}/?v=${variant}` : url);
};

async function gate(name: string, variant = '', ...more: string[]) {
  off = true;
  hits = [];
  const result = await run('gate', name, '--source', name, '--url', variant ? `${url}/?v=${variant}` : url, ...more);
  assert.deepEqual(hits, [], `no request of the tape reaches the backend\n${result.output}`);
  return result;
}

const passes = async (name: string, variant = '', ...more: string[]) => {
  const result = await gate(name, variant, ...more);
  assert.equal(result.status, 0, `${variant}\n${result.output}`);
  return result.output;
};

const fails = async (name: string, variant: string, ...expected: (string | RegExp)[]) => {
  const result = await gate(name, variant);
  assert.equal(result.status, 1, `${variant}\n${result.output}`);
  for (const text of expected) {
    if (typeof text === 'string') assert.ok(result.output.includes(text), `${variant}: ${text}\n${result.output}`);
    else assert.match(result.output, text);
  }
  return result.output;
};

const file = (name: string, ...path: string[]) => join(root, 'recordings', name, name, ...path);
const tapeOf = async (name: string) => JSON.parse(await readFile(file(name, 'tape.json'), 'utf8'));
const reportOf = async (name: string) => JSON.parse(await readFile(join(root, 'reports', name, 'report.json'), 'utf8'));
const exists = (path: string) => access(path).then(() => true, () => false);

test('record stores the tape under the lock, asks the backend once per case and takes the GETs out of the observation', async () => {
  await suite('list', '/list', [click('Add'), reload]);
  const recorded = await record('list');
  assert.equal(recorded.status, 0, recorded.output);
  assert.match(recorded.output, /^ok {4}list .*masked: 0,/m);
  assert.equal(hits.length, 7, hits.join('\n'));
  const tape = await tapeOf('list');
  assert.deepEqual(
    tape.map((entry: any) => [entry.step, entry.epoch, entry.method, entry.url.path.join('/')]),
    [
      [1, 0, 'GET', 'api/items'],
      [1, 0, 'GET', 'api/count'],
      [2, 0, 'POST', 'api/items'],
      [2, 1, 'GET', 'api/items'],
      [2, 1, 'GET', 'api/count'],
      [3, 1, 'GET', 'api/items'],
      [3, 1, 'GET', 'api/count'],
    ],
  );
  assert.deepEqual(tape[2], {
    step: 2,
    epoch: 0,
    method: 'POST',
    url: { path: ['api', 'items'], query: {} },
    body: { title: 'Milk', done: false },
    credentials: [],
    answer: { status: 201, headers: { 'content-type': 'application/json' }, body: '2' },
  });
  const lock = JSON.parse(await readFile(file('list', 'lock.json'), 'utf8'));
  assert.ok(Object.keys(lock.files).includes('tape.json'));
  assert.equal(JSON.parse(await readFile(file('list', 'recording.json'), 'utf8')).format, 'angular-anything/recording@4');
  const observation = JSON.parse(await readFile(file('list', '02.json'), 'utf8'));
  assert.equal('gets' in observation.effects, false);
  assert.equal(observation.effects.requests.length, 1);
});

test('the list page records again with 0 masks though the backend is never reset, and gates with the backend off', async () => {
  off = false;
  const again = await run('record', 'list', '--source', 'list', '--url', url);
  assert.equal(again.status, 0, again.output);
  assert.match(again.output, /masked: 0,/);
  for (let attempt = 0; attempt < 2; attempt++) await passes('list');
  await passes('list', '', '--original-url', url);
});

test('ports that read twice, in another order, or write the same body and query in another order pass', async () => {
  assert.equal((await record('list')).status, 0);
  const twice = await passes('list', 'twice');
  assert.match(twice, /^ {6}note: step 1: GET \/api\/count: the original sent it 1 time, the port 2 times$/m);
  const swapped = await passes('list', 'swap');
  assert.match(swapped, /note: step 1: the order of the reads differs/);
  await passes('list', 'body-order');
  await passes('list', 'query-order');
  await passes('list', 'xhr');
  assert.equal((await record('list', 'list-twice')).status, 0);
  const once = await passes('list');
  assert.match(once, /GET \/api\/items\?filter=all&limit=10: the original sent it 2 times, the port 1 time/);
});

test('a changed body, a mutation sent once more and a request the tape does not hold fail in the side effects', async () => {
  assert.equal((await record('list')).status, 0);
  await fails('list', 'changed', /side effects: \d+ differences, the first at tape POST \/api\/items \(changed mutation\)/, '"title":"Eggs"', '"title":"Milk"');
  await fails('list', 'post-twice', 'tape POST /api/items', 'sent once more, so it was aborted');
  await fails('list', 'unknown', 'tape GET /api/unknown', 'the tape does not hold it, so it was aborted');
});

test('a read after a delete that the original did not make has no answer for that state, until a step asks', async () => {
  await suite('drop', '/list', [click('Delete')]);
  assert.equal((await record('drop')).status, 0);
  await fails('drop', 'refetch', 'tape GET /api/items?filter=all&limit=10', 'the tape has no answer for this state');
  await suite('drop', '/list', [click('Delete'), reload]);
  assert.equal((await record('drop')).status, 0);
  const output = (await gate('drop', 'refetch')).output;
  assert.equal(output.includes('no answer for this state'), false, output);
});

test('a port that polls twice as often or a third as often as the original passes', async () => {
  await suite('poll', '/poll', [advance(190), click('Advance'), advance(190), click('Advance'), advance(190)]);
  const recorded = await record('poll');
  assert.equal(recorded.status, 0, recorded.output);
  for (const variant of ['', 'fast', 'slow']) await passes('poll', variant);
});

test('an API that answers with a new id on every call records with 0 masks, and a port that shows another id fails', async () => {
  await suite('ids', '/ids', [click('Load')]);
  const recorded = await record('ids');
  assert.equal(recorded.status, 0, recorded.output);
  assert.match(recorded.output, /masked: 0,/);
  await passes('ids');
  await fails('ids', 'other', 'id-0');
});

test('query order and the writing of a space do not count for a GET and a POST, another value does', async () => {
  await suite('query', '/query', [click('Go')]);
  assert.equal((await record('query')).status, 0);
  await passes('query', 'recoded');
  await fails('query', 'other', 'tape GET /api/echo?tag=x&q=b');
  await fails('query', 'post-other', 'tape POST /api/echo?tag=x&q=b (changed mutation)');
});

test('the presence of a credential header is compared, its value is neither stored nor compared', async () => {
  await suite('auth', '/auth', [click('Go')]);
  const recorded = await record('auth');
  assert.equal(recorded.status, 0, recorded.output);
  const stored: string[] = [];
  for (const name of ['tape.json', 'recording.json', 'lock.json', '01.json', '02.json']) stored.push(await readFile(file('auth', name), 'utf8'));
  for (const value of ['Bearer s3cretvalue123456', 's3cretvalue123456']) {
    assert.equal(stored.join('').includes(value), false);
    assert.equal(stored.join('').includes(createHash('sha256').update(value).digest('hex')), false);
    assert.equal(recorded.output.includes(value), false);
  }
  assert.deepEqual((await tapeOf('auth')).map((entry: any) => entry.credentials), [['authorization'], ['authorization'], []]);
  await fails('auth', 'drop', 'tape GET /api/echo?n=2', 'with the header authorization', 'without the header authorization');
  await fails('auth', 'post', 'tape POST /api/echo', 'with the header authorization');
  await fails('auth', 'xsrf', 'tape GET /api/echo?n=2', 'with the header x-xsrf-token');
  await fails('auth', 'both', 'the first at tape GET /api/echo?n=2', 'also at step 2, tape POST /api/echo: expected');
  const other = await passes('auth', 'value');
  assert.match(other, /^Values of credential headers \(authorization\) were not compared\.$/m);
  assert.deepEqual((await reportOf('auth')).cases[0].credentials, ['authorization']);
});

test('two answers reach the page in the order of the requests, whatever the server does', async () => {
  await suite('order', '/order', [click('Go')]);
  const roots = new Set<string>();
  for (let attempt = 0; attempt < 3; attempt++) {
    const recorded = await record('order');
    assert.equal(recorded.status, 0, recorded.output);
    roots.add(/root: (\w+)/.exec(recorded.output)![1]);
  }
  assert.equal(roots.size, 1);
  assert.match(await readFile(file('order', '02.json'), 'utf8'), /"second"|\\"second\\"/);
  await passes('order');
});

const burst = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'same', 'same', 'who', 'who', 'who', 'i', 'j', 'l', 'k'];
const said = ['a=', 'b=two', 'c=', 'd=four', 'e=five', 'f=', 'g=seven', 'h=', 'same=first', 'same=second', 'who=one', 'who=two', 'who=three', 'i=', 'j=', 'l=echo', 'k='];

test('requests sent in one task are answered, taped and compared in the order in which the page sent them', async () => {
  await suite('burst', '/burst', [click('Go')]);
  for (const variant of ['', 'dialog', 'replaced']) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const recorded = await record('burst', variant);
      assert.equal(recorded.status, 0, `${variant}\n${recorded.output}`);
      const tape = await tapeOf('burst');
      assert.deepEqual(tape.map((entry: any) => entry.url.query.n[0]), burst, variant);
      assert.deepEqual(tape.map((entry: any) => entry.epoch), [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 6, 6, 6, 6, 6, 7, 8], variant);
      assert.deepEqual(tape.slice(10, 13).map((entry: any) => entry.credentials), [[], ['authorization'], []], variant);
      const observation = JSON.parse(await readFile(file('burst', '02.json'), 'utf8'));
      assert.ok(JSON.stringify(observation.dom).includes(said.join(' ')), `${variant}\n${JSON.stringify(observation.dom)}`);
      assert.deepEqual(
        observation.effects.requests.map((request: any) => request.url.query.n[0]),
        ['b', 'd', 'e', 'g', 'beacon', 'same', 'same', 'j', 'l'],
        variant,
      );
    }
    const at = variant ? `${url}/?v=${variant}` : url;
    for (const more of [[], ['--original-url', at]]) {
      off = true;
      hits = [];
      const gated = await run('gate', 'burst', '--source', 'burst', '--url', at, ...more);
      assert.equal(gated.status, 0, `${variant}\n${gated.output}`);
      assert.deepEqual(hits.filter((hit) => !hit.includes('n=beacon')), [], variant);
    }
  }
});

test('requests that the page cancels, and sends that never become a request, do not hold up the ones sent after them', async () => {
  await suite('dropped', '/dropped', [click('Go')]);
  const recorded = await record('dropped');
  assert.equal(recorded.status, 0, recorded.output);
  assert.deepEqual((await tapeOf('dropped')).map((entry: any) => entry.url.query.n[0]), ['kept', 'last']);
  assert.match(await readFile(file('dropped', '02.json'), 'utf8'), /aborted data bad echo echo/);
  await passes('dropped');
});

test('a read sent together with a mutation is recorded after it, and a port that waits for the mutation passes', async () => {
  await suite('write', '/write', [click('Go')]);
  const recorded = await record('write');
  assert.equal(recorded.status, 0, recorded.output);
  assert.match(await readFile(file('write', '02.json'), 'utf8'), /\\"new\\"/);
  assert.deepEqual((await tapeOf('write')).map((entry: any) => [entry.method, entry.epoch]), [
    ['POST', 0],
    ['GET', 1],
  ]);
  await passes('write', 'waits');
});

test('an answer from the tape reaches the page after the timers that are due have run', async () => {
  await suite('timer', '/timer', []);
  assert.equal((await record('timer')).status, 0);
  assert.match(await readFile(file('timer', '01.json'), 'utf8'), /timer;answer;/);
  for (let attempt = 0; attempt < 2; attempt++) await passes('timer');
});

test('an answer keeps its status, body, content-type and location only, and bytes, HEAD, synchronous XHR and a failed request are replayed', async () => {
  await suite('extra', '/extra', [click('Go')]);
  const recorded = await record('extra');
  assert.equal(recorded.status, 0, recorded.output);
  const text = await readFile(file('extra', 'tape.json'), 'utf8');
  for (const value of ['headervalue', 'challengevalue', 'x-secret', 'www-authenticate']) assert.equal(text.includes(value), false, value);
  const tape = JSON.parse(text);
  assert.deepEqual(tape[1].answer, { status: 201, headers: { location: '/api/made' }, body: '' });
  assert.deepEqual(tape[3].answer, { status: 200, headers: { 'content-type': 'application/octet-stream' }, body: 'AP+A', base64: true });
  assert.deepEqual([tape[2].method, tape[2].epoch], ['GET', 1], 'the synchronous request has the epoch of its moment');
  assert.equal(tape[4].answer, null);
  const observation = JSON.parse(await readFile(file('extra', '02.json'), 'utf8'));
  assert.deepEqual(observation.effects.requests.map((request: any) => request.method), ['PUT'], 'a HEAD is a read');
  assert.match(JSON.stringify(observation.dom), /204 201 \/api\/made \\"echo\\" 0,255,128 gone/);
  await passes('extra');
});

test('gate refuses a recording with one changed byte of a stored answer, and passes after the byte is back', async () => {
  assert.equal((await record('list')).status, 0);
  const tape = await readFile(file('list', 'tape.json'), 'utf8');
  await writeFile(file('list', 'tape.json'), tape.replace('Bread', 'Broad'));
  await fails('list', '', 'lock: tape.json does not match its SHA-256 in lock.json');
  await writeFile(file('list', 'tape.json'), tape);
  await passes('list');
});

test('an original run again is answered from the same tape and its tape findings fail the check', async () => {
  assert.equal((await record('list')).status, 0);
  await passes('list', '', '--original-url', url);
  const bad = await gate('list', '', '--original-url', `${url}/?v=unknown`);
  assert.equal(bad.status, 1, bad.output);
  assert.match(bad.output, /the original at .* does not match its recording: .*GET \/api\/unknown/);
});

test('replay refuses a tape that is not a list and one that masks what the case does not name', async () => {
  assert.equal((await record('list')).status, 0);
  const tape = await tapeOf('list');
  await writeFile(file('list', 'tape.json'), '{}');
  const none = await run('replay', 'list', '--source', 'list', '--url', url);
  assert.match(none.output, /its tape is not a list, so it has to be recorded again/);
  tape[2].body.title = { $aa: 'noise', kind: 'string' };
  await writeFile(file('list', 'tape.json'), JSON.stringify(tape));
  const masked = await run('replay', 'list', '--source', 'list', '--url', url);
  assert.equal(masked.status, 1, masked.output);
  assert.match(masked.output, /it masks values that the case does not name as noise \(tape: requests\[0\]\.body\.title\)/);
});

test('a read whose key differs between the two runs of record is named in the form the case needs, then masked on the tape', async () => {
  pages['/random'] = doc(
    `<p id="out">?</p><button id="go">Go</button>`,
    `on('go', async () => {
  await (await fetch('/api/echo?cb=r' + String(Math.random()).slice(2))).text();
  await (await fetch('/api/echo', { method: 'POST', body: JSON.stringify({ id: 'r' + String(Math.random()).slice(2) }) })).text();
  $('out').textContent = 'done';
});`,
  );
  await suite('random', '/random', [click('Go')]);
  const failed = await record('random');
  assert.equal(failed.status, 1, failed.output);
  for (const path of ['gets[0].query.cb[0]', 'requests[0].body.id']) {
    assert.ok(failed.output.includes(JSON.stringify({ layer: 'effects', path })), `${path}\n${failed.output}`);
  }
  assert.match(failed.output, /the second run sent GET \/api\/echo, which does not fit the tape of the first run: .*gets\[\*\]\.query\.cb\[0\]/);
  assert.doesNotMatch(failed.output, /r\d{6}/, 'no value of the request is printed');
  assert.equal(await exists(file('random')), false);
  await suite('random', '/random', [click('Go')], {
    noise: [
      { layer: 'effects', path: 'gets[*].query.cb[0]' },
      { layer: 'effects', path: 'requests[0].body.id' },
    ],
  });
  const recorded = await record('random');
  assert.equal(recorded.status, 0, recorded.output);
  assert.doesNotMatch(await readFile(file('random', 'tape.json'), 'utf8'), /r\d{6}/);
  await passes('random');
});

test('at a noise path the tape keeps what both runs of record sent, so the gate sees another value there', async () => {
  pages['/users'] = doc(
    `<p id="out">?</p><button id="go">Go</button>`,
    `on('go', async () => {
  await (await fetch('/api/user/' + (v === 'read' ? '999' : '1'))).text();
  await (await fetch('/api/session/r' + String(Math.random()).slice(2))).text();
  await (await fetch('/api/save/' + (v === 'write' ? '999' : '1'), { method: 'POST' })).text();
  await (await fetch('/api/log/r' + String(Math.random()).slice(2), { method: 'POST' })).text();
  $('out').textContent = 'done';
});`,
  );
  await suite('users', '/users', [click('Go')], {
    noise: [
      { layer: 'effects', path: 'gets[*].path[2]' },
      { layer: 'effects', path: 'requests[*].url.path[2]' },
    ],
  });
  const recorded = await record('users');
  assert.equal(recorded.status, 0, recorded.output);
  const stored = (await tapeOf('users')).map((entry: { url: { path: unknown[] } }) => entry.url.path[2]);
  const mask = { $aa: 'noise', kind: 'string' };
  assert.deepEqual(stored, ['1', mask, '1', mask]);
  await passes('users');
  await fails('users', 'read', 'tape GET /api/user/999', 'the tape does not hold it');
  await fails('users', 'write', 'tape POST /api/save/999', 'the tape does not hold it');
});

test('a request that only the second run sends fails record and is named, also when the step then fails', async () => {
  let loads = 0;
  pages['/once'] = doc(`<p id="out">?</p>`, `fetch('/api/echo?first=1').then(() => { $('out').textContent = 'done'; });`);
  const second = doc(`<p id="out">?</p>`, `fetch('/api/other?key=hidden', { method: 'DELETE' }).then(() => { $('out').textContent = 'done'; });`);
  const first = pages['/once'];
  Object.defineProperty(pages, '/once', { configurable: true, get: () => (loads++ === 0 ? first : second) });
  await suite('once', '/once', []);
  const failed = await record('once');
  assert.equal(failed.status, 1, failed.output);
  assert.match(failed.output, /the second run sent DELETE \/api\/other, which does not fit the tape of the first run/);
  assert.equal(failed.output.includes('hidden'), false, failed.output);
  assert.equal(await exists(file('once')), false);
});

const refused: [string, string, RegExp][] = [
  ['socket', '/socket', /the page opens a WebSocket: ws:\/\/127\.0\.0\.1:\d+\/api\/socket$/m],
  ['stream', '/stream', /1 requests still in flight after 5000 ms, the first: GET \/api\/stream$/m],
  ['stream-fetch', '/stream-fetch', /1 requests still in flight after 5000 ms, the first: GET \/api\/stream$/m],
  ['foreign', '/foreign', /the page sends a request to another origin: POST http:\/\/localhost:\d+\/api\/echo$/m],
  ['cookie', '/cookie', /the answer sets a cookie: GET \/api\/cookie$/m],
  ['redirect', '/redirect', /the answer redirects to another origin: GET \/api\/redirect$/m],
];

for (const [name, path, message] of refused) {
  test(`record refuses ${path} by name and prints no value of the request or of the answer`, async () => {
    await suite(name, path, [click('Go')]);
    const result = await record(name);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, message);
    assert.doesNotMatch(result.output, /value/);
    assert.equal(await exists(file(name)), false);
  });
}

test('gate fails the step of a port that opens a WebSocket', async () => {
  await suite('quiet', '/quiet', [click('Go')]);
  pages['/quiet'] = doc(`<button id="go">Go</button>`, `if (v === 'socket') on('go', () => { new WebSocket('ws://' + location.host + '/api/socket'); });`);
  assert.equal((await record('quiet')).status, 0);
  await passes('quiet');
  off = true;
  const result = await run('gate', 'quiet', '--source', 'quiet', '--url', `${url}/?v=socket`);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /step 2 of 2[\s\S]*tape WebSocket ws:\/\/127\.0\.0\.1:\d+\/api\/socket/);
});

test('an event stream that the server closes is taped like a fetch, and gate needs no backend for it', async () => {
  await suite('events', '/events', [click('Go')]);
  const recorded = await record('events');
  assert.equal(recorded.status, 0, recorded.output);
  const tape = await tapeOf('events');
  assert.deepEqual(
    tape.map((entry: any) => [entry.step, entry.method, entry.url.path.join('/'), entry.url.query, entry.answer.status, entry.answer.headers['content-type'], entry.answer.body]),
    [[2, 'GET', 'api/events', { key: ['eventvalue'] }, 200, 'text/event-stream', 'data: one\n\ndata: two\n\ndata: last\n\n']],
  );
  const observation = JSON.parse(await readFile(file('events', '02.json'), 'utf8'));
  assert.equal(observation.effects.requests.length, 0);
  assert.equal(JSON.stringify(observation.dom).includes('two'), true);
  await passes('events');
  await passes('events', '', '--original-url', url);
});

test('a port whose EventSource asks for another path or query fails the step, and one to another origin is refused', async () => {
  assert.equal((await record('events')).status, 0);
  await fails('events', 'other', 'tape GET /api/events?key=othervalue', 'the tape does not hold it');
  await fails('events', 'foreign', 'tape GET http://localhost:', 'the tape does not hold it');
  reset();
  const refusal = await record('events', 'foreign');
  assert.equal(refusal.status, 1, refusal.output);
  assert.match(refusal.output, /the page sends a request to another origin: GET http:\/\/localhost:\d+\/api\/events$/m);
  assert.doesNotMatch(refusal.output, /eventvalue/);
  assert.equal(await exists(file('events')), false);
});

test('the reconnect of an event stream is a request of its own, answered from the tape in order', { timeout: 120_000 }, async () => {
  reset();
  await suite('again', '/events', [click('Go')]);
  const recorded = await record('again', 'again');
  assert.equal(recorded.status, 0, recorded.output);
  const tape = await tapeOf('again');
  assert.deepEqual(
    tape.map((entry: any) => [entry.step, entry.url.path.join('/'), entry.answer.body]),
    [
      [2, 'api/events', 'retry: 50\ndata: one\n\n'],
      [2, 'api/events', 'data: one\n\ndata: two\n\ndata: last\n\n'],
    ],
  );
  await passes('again', 'again');
});

test('an EventSource to a file that looks like a Blazor runtime file is still taped', async () => {
  reset();
  pages['/_framework/feed.json'] = '';
  await suite('framework-events', '/events', [click('Go')]);
  const recorded = await record('framework-events', 'framework');
  assert.equal(recorded.status, 0, recorded.output);
  assert.deepEqual((await tapeOf('framework-events')).map((entry: any) => [entry.step, entry.url.path.join('/')]), [[2, '_framework/feed.json']]);
  await passes('framework-events', 'framework');
});

test('a finding of a step that fails is in the error of the case', async () => {
  await suite('stuck', '/stuck', [click('Go')]);
  pages['/stuck'] = doc(
    `<button id="go">Go</button>`,
    `if (v === 'stuck') on('go', () => { fetch('/api/unknown').catch(() => { $('go').remove(); document.head.append(Object.assign(document.createElement('script'), { src: '/api/stream' })); }); });`,
  );
  assert.equal((await record('stuck')).status, 0);
  const result = await run('gate', 'stuck', '--source', 'stuck', '--url', `${url}/?v=stuck`);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /error: step 2 .*still in flight.*; tape: GET \/api\/unknown: the tape does not hold it, so it was aborted/);
});

test('without a tape a case is run against the backend and its tape is returned', async () => {
  reset();
  const testCase = await suite('direct', '/list', []);
  const done = await runCase(browser, testCase, new URL(url));
  assert.equal(done.error, undefined);
  assert.equal(done.tape.length, 2);
  hits = [];
  const again = await runCase(browser, testCase, new URL(url), undefined, undefined, undefined, { entries: done.tape });
  assert.equal(again.error, undefined);
  assert.deepEqual(hits, []);
  assert.deepEqual(again.findings, []);
});

test('a redirect on the origin of the page is followed by record and stored as the answer of the request', async () => {
  pages['/moved'] = doc(
    `<p id="out">?</p><button id="go">Go</button>`,
    `on('go', async () => {
  const send = async (url, options) => (await fetch(url, options)).json();
  const answers = [await send('/api/moved'), await send('/api/moved', { method: 'POST', body: 'a' }), await send('/api/moved?keep', { method: 'POST', body: 'b' })];
  $('out').textContent = answers.join(',');
});`,
  );
  await suite('moved', '/moved', [click('Go')]);
  const recorded = await record('moved');
  assert.equal(recorded.status, 0, recorded.output);
  assert.deepEqual((await tapeOf('moved')).map((entry: any) => [entry.method, entry.url.path.join('/'), entry.answer.status, JSON.parse(entry.answer.body)]), [
    ['GET', 'api/moved', 200, 'GET '],
    ['POST', 'api/moved', 200, 'GET '],
    ['POST', 'api/moved', 200, 'POST b'],
  ]);
  await passes('moved');
});

test('a finding of the tape in the second run fails record also when both runs observe the same', async () => {
  let loads = 0;
  const variants = ['{ headers: { Authorization: "Bearer only-in-the-first-run" } }', '{}'].map((options) =>
    doc(`<p id="out">?</p>`, `fetch('/api/echo', ${options}).then(() => { $('out').textContent = 'done'; });`),
  );
  Object.defineProperty(pages, '/flip', { configurable: true, get: () => variants[loads++ === 0 ? 0 : 1] });
  await suite('flip', '/flip', []);
  const failed = await record('flip');
  assert.equal(failed.status, 1, failed.output);
  assert.match(failed.output, /^ {6}step 1: the second run sent GET \/api\/echo, which does not fit the tape of the first run: without the header authorization$/m);
  assert.equal(failed.output.includes('only-in-the-first-run'), false);
  assert.equal(await exists(file('flip')), false);
});

test('a mutation of the tape that the port cancels at once, leaves out or sends as a beacon fails the step', async () => {
  await suite('save', '/save', [click('Go')]);
  const recorded = await record('save');
  assert.equal(recorded.status, 0, recorded.output);
  await passes('save');
  for (const variant of ['abort', 'none']) {
    await fails('save', variant, /step 2 of 2[\s\S]*tape POST \/api\/save[\s\S]*the page did not send it/);
  }
  await fails('save', 'beacon', /tape POST \/api\/save[\s\S]*the page did not send it/);
});

test('a beacon reaches the server in the first run of record and in no run that the tape answers', async () => {
  await suite('beacon', '/save', [click('Go')]);
  const recorded = await record('beacon', 'beacon');
  assert.equal(recorded.status, 0, recorded.output);
  assert.deepEqual(hits, ['POST /api/save']);
  const output = await passes('beacon', 'beacon', '--original-url', `${url}/?v=beacon`);
  assert.match(output, /^PASS {2}beacon /m);
});

test('record refuses an answer that redirects more than 20 times and sends nothing past the twentieth', async () => {
  await suite('loop', '/loop', [click('Go')]);
  const result = await record('loop');
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /step 2, the answer redirects more than 20 times: GET \/api\/loop$/m);
  assert.equal(hits.length, 21, `${hits.length}`);
});

test('POSTs of blobs to one URL are taped in the order in which the page sent them', async () => {
  await suite('blobs', '/blobs', [click('Go')]);
  const recorded = await record('blobs');
  assert.equal(recorded.status, 0, recorded.output);
  assert.deepEqual((await tapeOf('blobs')).map((entry: any) => entry.body.length), [4000000, 1, 1000000, 2, 500000, 3]);
  await passes('blobs');
});

test('record sends no cookie where the page asks to omit credentials, and the fetch metadata headers of a browser', async () => {
  await suite('modes', '/modes', [click('Go')]);
  const recorded = await record('modes');
  assert.equal(recorded.status, 0, recorded.output);
  const said = (cookie: string) => `${cookie},same-origin,cors,empty`;
  assert.deepEqual(
    (await tapeOf('modes')).map((entry: any) => JSON.parse(entry.answer.body)),
    [said('no-cookie'), said('theme=dark'), said('no-cookie'), said('theme=dark')],
  );
});

test('a mutation that only the first run of record sends is named as missing', async () => {
  let loads = 0;
  const variants = [`fetch('/api/echo', { method: 'DELETE' }).then(() => { $('out').textContent = 'done'; });`, `$('out').textContent = 'done';`].map(
    (script) => doc(`<p id="out">?</p>`, script),
  );
  Object.defineProperty(pages, '/gone-once', { configurable: true, get: () => variants[loads++ === 0 ? 0 : 1] });
  await suite('gone-once', '/gone-once', []);
  const failed = await record('gone-once');
  assert.equal(failed.status, 1, failed.output);
  assert.match(failed.output, /^ {6}step 1: the second run did not send DELETE \/api\/echo, which the first run sent$/m);
});

for (const kind of ['keepalive', 'beacon', 'popup']) {
  test(`a request that a page sends as it leaves (${kind}) is stopped, fails the gate and is refused by record`, async () => {
    const steps = kind === 'popup' ? [click('Go')] : [reload];
    await suite(`leave-${kind}`, '/leave', steps);
    const clean = await record(`leave-${kind}`);
    assert.equal(clean.status, 0, clean.output);
    await passes(`leave-${kind}`);
    await fails(`leave-${kind}`, kind, /tape POST \/api\/bye[\s\S]*the page sent it past the tape, so it was aborted/);
    const refusedRun = await record(`leave-${kind}`, kind);
    assert.equal(refusedRun.status, 1, refusedRun.output);
    assert.match(refusedRun.output, /step 2, the page sends a request past the tape: POST \/api\/bye$/m);
    assert.deepEqual(hits.filter((hit) => hit.includes('/api/bye')), []);
  });
}

for (const kind of ['popup', 'closing', 'removed', 'popup-worker', 'worker']) {
  test(`a WebSocket from ${kind} fails the gate and is refused by record`, async () => {
    await suite(`socket-${kind}`, '/sockets', [click('Go'), advance(1)]);
    const clean = await record(`socket-${kind}`);
    assert.equal(clean.status, 0, clean.output);
    await passes(`socket-${kind}`);
    off = true;
    hits = [];
    const gated = await run('gate', `socket-${kind}`, '--source', `socket-${kind}`, '--url', `${url}/?v=${kind}`);
    assert.equal(gated.status, 1, gated.output);
    assert.match(gated.output, /tape WebSocket ws:\/\/127\.0\.0\.1:\d+\/api\/socket/);
    if (!kind.endsWith('worker')) assert.deepEqual(hits, []);
    const refusedRun = await record(`socket-${kind}`, kind);
    assert.equal(refusedRun.status, 1, refusedRun.output);
    assert.match(refusedRun.output, /step 2, the page opens a WebSocket: ws:\/\/127\.0\.0\.1:\d+\/api\/socket$/m);
    if (!kind.endsWith('worker')) assert.deepEqual(hits, []);
  });
}

test('a redirected PUT stays a PUT after a 302 and is a GET after a 303', async () => {
  await suite('hops', '/hops', [click('Go')]);
  const recorded = await record('hops');
  assert.equal(recorded.status, 0, recorded.output);
  assert.deepEqual((await tapeOf('hops')).map((entry: any) => JSON.parse(entry.answer.body)), ['PUT x', 'GET ']);
});

test('a cookie in the answer of a later hop of a redirect is refused', async () => {
  await suite('hop-cookie', '/hop-cookie', [click('Go')]);
  const result = await record('hop-cookie');
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /step 2, the answer sets a cookie: GET \/api\/hop-first$/m);
});

test('a mutation whose answer never reaches the page does not start a new state', { timeout: 60_000 }, async () => {
  reset();
  const testCase = await suite('gives-up', '/gives-up', [click('Go')]);
  const done = await runCase(browser, testCase, new URL(url));
  assert.equal(done.error, undefined);
  assert.deepEqual(done.tape.map((entry) => [entry.method, entry.epoch]), [
    ['POST', 0],
    ['GET', 0],
    ['GET', 0],
  ]);
});

test('a request that is still held when a run fails never reaches the backend', async () => {
  reset();
  const testCase = await suite('held', '/held', [click('Go')]);
  const done = await runCase(browser, testCase, new URL(url));
  assert.match(done.error!, /still in flight/);
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.deepEqual(hits, ['GET /api/stream']);
});

test('a request belongs to the step in which the page sent it, also when the next step lets it go', async () => {
  reset();
  const testCase = await suite('while-closing', '/while-closing', [click('Go'), advance(2)]);
  const unhurried = {
    newContext: async (options: Parameters<Browser['newContext']>[0]) => {
      const context = await browser.newContext(options);
      const cookies = context.cookies.bind(context);
      context.cookies = async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return cookies();
      };
      return context;
    },
  } as unknown as Browser;
  const done = await runCase(unhurried, testCase, new URL(url));
  assert.equal(done.error, undefined);
  assert.deepEqual(done.tape.map((entry) => [entry.step, entry.url.query.late?.[0]]), [[2, '1']]);
  assert.equal(done.steps[1].observation.effects.requests.length, 0);
});

test('a hop of a redirect gets the cookies of its own address, and none after omit', async () => {
  pages['/hop-paths'] = doc(
    `<p id="out">?</p><button id="go">Go</button>`,
    `on('go', async () => {
  document.cookie = 'top=1; path=/';
  document.cookie = 'first=1; path=/api/seen-moved';
  document.cookie = 'last=1; path=/api/seen';
  const same = await (await fetch('/api/seen-away')).json();
  const own = await (await fetch('/api/seen-moved')).json();
  const omitted = await (await fetch('/api/seen-moved', { credentials: 'omit' })).json();
  $('out').textContent = [same, own, omitted].join(' ');
});`,
  );
  await suite('hop-paths', '/hop-paths', [click('Go')]);
  const recorded = await record('hop-paths');
  assert.equal(recorded.status, 0, recorded.output);
  const cookies = (await tapeOf('hop-paths')).map((entry: any) => JSON.parse(entry.answer.body).split(',')[0]);
  assert.deepEqual(cookies, ['last=1; top=1', 'last=1; top=1', 'no-cookie']);
});
