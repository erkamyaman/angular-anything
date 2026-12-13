import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const fixtureServer = fileURLToPath(new URL('../fixtures/server.ts', import.meta.url));

const run = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });

test('invalid fixture server options print usage without a stack trace', () => {
  for (const args of [['--olny', 'svelte4'], ['--only']]) {
    const result = spawnSync(process.execPath, [fixtureServer, ...args], { cwd: tmpdir(), encoding: 'utf8' });
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^(Unknown option|Option .* argument)/);
    assert.match(result.stderr, /^Usage: pnpm fixtures:serve \[--only <name>\]/m);
    assert.match(result.stderr, /react, vue, angularjs, angular, stub, blazor, svelte, svelte4, solid/);
    assert.doesNotMatch(result.stderr, /\n\s+at /);
  }
});

test('the version flags print the package version and exit 0', () => {
  const { name, version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  for (const flag of ['--version', '-v']) {
    const result = run(tmpdir(), flag);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, `${name} ${version}\n`);
    assert.equal(result.stderr, '');
  }
});

test('an unknown command is named on the first line, then the usage, and exits 2', () => {
  const result = spawnSync(process.execPath, [cli, 'nope'], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /^unknown command "nope"\n\nUsage: angular-anything <command>/);
});

test('an unknown command that is a letter or two off a known one suggests it', () => {
  for (const [typed, known] of [['recrod', 'record'], ['gat', 'gate'], ['relpay', 'replay'], ['drfit', 'drift'], ['docter', 'doctor']]) {
    const result = run(tmpdir(), typed, 'fixture', '--source', 'react');
    assert.equal(result.status, 2, result.stderr);
    assert.ok(result.stderr.startsWith(`unknown command "${typed}", did you mean "${known}"?\n\nUsage: `), result.stderr);
  }
  const far = run(tmpdir(), 'build');
  assert.equal(far.status, 2);
  assert.ok(far.stderr.startsWith('unknown command "build"\n\nUsage: '), far.stderr);
});

test('--help and -h print the usage on stdout and exit 0', () => {
  for (const args of [
    ['--help'],
    ['-h'],
    ['gate', '--help'],
    ['record', '-h'],
    ['doctor', '--help'],
    ['doctor', '-h'],
    ['replay', 'tiny', '--help'],
    ['drift', '--source', 'react', '-h'],
  ]) {
    const result = run(tmpdir(), ...args);
    assert.equal(result.status, 0, `${args.join(' ')}\n${result.stderr}`);
    assert.match(result.stdout, /^Usage: angular-anything <command>/);
    assert.match(result.stdout, /^  -h, --help\s+Print this usage/m);
    assert.equal(result.stderr, '');
  }
  assert.equal(run(tmpdir(), 'nope', '--help').status, 2, 'an unknown command is still unknown');
});

test('doctor rejects extra arguments before running checks', () => {
  for (const arg of ['--fix', 'chromium']) {
    const result = run(tmpdir(), 'doctor', arg);
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^doctor takes no arguments\n\nUsage: angular-anything <command>/);
  }
});

test('asking for help leaves the report of an earlier run in place', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aa-cli-'));
  try {
    const report = join(root, 'reports', 'react', 'report.json');
    await mkdir(join(root, 'reports', 'react'), { recursive: true });
    await writeFile(report, '{"result":"pass"}');
    const result = run(root, 'gate', '--help', '--source', 'react');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^Usage: angular-anything <command>/);
    await access(report);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('an option given twice is a usage error and nothing is replayed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aa-cli-'));
  try {
    for (const [args, message] of [
      [['gate', 'tiny', '--source', 'a', '--source', 'b', '--url', 'http://localhost:1'], '--source is given twice'],
      [['gate', 'tiny', '--source', 'a', '--url', 'http://localhost:1', '--url', 'http://localhost:2'], '--url is given twice'],
      [['record', 'tiny', '--source', 'a', '--source', 'a', '--url', 'http://localhost:1'], '--source is given twice'],
    ] as const) {
      const result = run(root, ...args);
      assert.equal(result.status, 2, result.stdout + result.stderr);
      assert.ok(result.stderr.startsWith(`${message}\n`), result.stderr);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a gate or replay that stops at the command line leaves no report of an earlier run', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aa-cli-'));
  const exists = (file: string) => access(file).then(() => true, () => false);
  try {
    for (const args of [
      ['gate', 'tiny', '--source', 'kept'],
      ['replay', 'tiny', '--source', 'kept', '--url', 'http://localhost:1/app/'],
      ['gate', 'tiny', 'extra', '--source', 'kept', '--url', 'http://localhost:1'],
      ['gate', 'tiny', '--source', 'kept', '--url', 'http://localhost:1', '--strict'],
      ['gate', 'tiny', '--source', 'kept', '--source', 'again', '--url', 'http://localhost:1'],
    ]) {
      const report = join(root, 'reports', 'kept', 'report.json');
      await mkdir(join(root, 'reports', 'kept'), { recursive: true });
      await writeFile(report, '{"result":"pass"}');
      const result = run(root, ...args);
      assert.equal(result.status, 2, `${args.join(' ')}\n${result.stdout}${result.stderr}`);
      assert.equal(await exists(report), false, args.join(' '));
    }
    await mkdir(join(root, 'reports', 'other'), { recursive: true });
    await writeFile(join(root, 'reports', 'other', 'report.json'), '{}');
    assert.equal(run(root, 'gate', 'tiny', '--source', 'kept').status, 2);
    assert.equal(await exists(join(root, 'reports', 'other', 'report.json')), true);
    assert.equal(run(root, 'record', 'tiny', '--source', 'other').status, 2);
    assert.equal(await exists(join(root, 'reports', 'other', 'report.json')), true, 'record does not touch reports');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('record takes no --case, and --case needs a value', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aa-cli-'));
  try {
    const record = run(root, 'record', 'tiny', '--source', 'a', '--url', 'http://localhost:1', '--case', 'x');
    assert.equal(record.status, 2, record.stdout + record.stderr);
    assert.ok(record.stderr.startsWith('record takes no --case\n'), record.stderr);
    const bare = run(root, 'gate', 'tiny', '--source', 'a', '--url', 'http://localhost:1', '--case');
    assert.equal(bare.status, 2, bare.stdout + bare.stderr);
    assert.match(bare.stderr, /^Option '--case <value>' argument missing/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
