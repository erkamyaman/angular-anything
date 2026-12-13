import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const ports = { react: 4101, vue: 4102, angularjs: 4103, angular: 4104, stub: 4105, blazor: 4106, svelte: 4107, svelte4: 4108, solid: 4109 };
type Name = keyof typeof ports;

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
};

const stubPage = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Tasks</title>
    <link rel="stylesheet" href="/shared/fixture.css">
  </head>
  <body>
    <div id="root"><main class="app"></main></div>
  </body>
</html>
`;

const fixtures = import.meta.dirname;

function fixtureServer(name: Name) {
  return createServer(async (request, response) => {
    const { pathname } = new URL(`http://localhost${request.url}`);
    const path = pathname === '/' ? '/index.html' : pathname;
    const route = `${request.method} ${path}`;

    if (route === 'POST /api/tasks') {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      response.writeHead(201, { 'content-type': 'application/json' }).end(Buffer.concat(chunks));
      return;
    }

    if (route === 'GET /api/suggestions') {
      setTimeout(() => {
        response
          .writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify(['Call the bank', 'Water the plants']));
      }, 150);
      return;
    }

    if (name === 'stub' && route === 'GET /index.html') {
      response.writeHead(200, { 'content-type': contentTypes['.html'] }).end(stubPage);
      return;
    }

    let body: Buffer | undefined;
    if (request.method === 'GET') {
      const file =
        path === '/shared/fixture.css'
          ? join(fixtures, 'shared', 'fixture.css')
          : join(fixtures, name, 'dist', name === 'blazor' ? 'wwwroot' : '', path);
      body = await readFile(file).catch(() => undefined);
    }
    if (body === undefined) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end(`Not found: ${route}\n`);
      return;
    }
    response
      .writeHead(200, { 'content-type': contentTypes[extname(path)] ?? 'application/octet-stream' })
      .end(body);
  });
}

export async function startAngularFixture() {
  const index = await readFile(join(fixtures, 'angular', 'dist', 'index.html')).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      throw new Error('Missing fixtures/angular/dist/index.html. Run pnpm fixtures:build first.');
    }
    throw error;
  });
  const host = '127.0.0.1';
  const url = `http://${host}:${ports.angular}`;
  const server = fixtureServer('angular');
  try {
    await once(server.listen(ports.angular, host), 'listening');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
  }

  const close = async () => {
    if (server.listening) {
      const closed = server[Symbol.asyncDispose]();
      server.closeAllConnections();
      await closed;
    }
  };
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new Error(`GET / returned HTTP ${response.status}.`);
    }
    if (!index.equals(Buffer.from(await response.arrayBuffer()))) {
      throw new Error('GET / must return the index from fixtures/angular/dist.');
    }
  } catch (error) {
    await close();
    throw new Error(`Cannot use the Angular fixture at ${url}: ${error instanceof Error ? error.message : error}`);
  }
  return { url, close };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const names = Object.keys(ports) as Name[];
  let only: string | undefined;
  try {
    ({ only } = parseArgs({ options: { only: { type: 'string' } } }).values);
  } catch (error) {
    console.error(`${(error as Error).message}\nUsage: pnpm fixtures:serve [--only <name>] (${names.join(', ')})`);
    process.exit(2);
  }
  const selected = only === undefined ? names : names.filter((name) => name === only);
  if (selected.length === 0) {
    console.error(`Unknown fixture "${only}". Use one of: ${names.join(', ')}.`);
    process.exit(2);
  }
  for (const name of selected) {
    fixtureServer(name).listen(ports[name], '127.0.0.1', () => {
      console.log(`${name.padEnd(9)} http://localhost:${ports[name]}`);
    });
  }
}
