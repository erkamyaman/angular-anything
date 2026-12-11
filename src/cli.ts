#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { checkName, NAME, UsageError } from './case.ts';
import { doctor } from './doctor.ts';
import { record } from './record.ts';
import { hidden } from './redact.ts';
import { replay } from './replay.ts';

const usage = `Usage: angular-anything <command>

Options:
  -v, --version                                        Print the installed package version
  -h, --help                                           Print this usage (also after a command)

Commands:
  doctor                                               Check Node, Playwright and Chromium
  record <suite> --source <name> --url <original-url>  Record the original
  replay <suite> --source <name> --url <port-url> [--original-url <original-url>] [--redact] [--case <id>]...
                                                       Replay against the port and write a report
  gate   <suite> --source <name> --url <port-url> [--original-url <original-url>] [--redact] [--case <id>]...
         [--original-source <dir> --port-source <dir>]
                                                       Replay, check the lock, exit 1 on a mismatch
  drift  <suite> --source <name> --url <port-url> --original-url <original-url> [--case <id>]...
                                                       Gate both, say whether the original changed or the port regressed

Cases are read from cases/<suite>, recordings are kept in recordings/<source>,
reports are written to reports/<source>, all below the current directory.
With --redact, replay and gate print and write shapes only (where, types, lengths, hashes),
never recorded, typed or page values, and no screenshots.
With --case <id>, given once for each case, only those cases of the suite run (replay, gate and drift).
The whole suite is still read, and gate then skips the check for recordings without a case.
With --original-source and --port-source, gate also fails a port whose source holds 3 or more
recorded values that the original source does not hold, or names the recording files.
A query in the url, such as ?bug=aria, is added to every page the cases open.
Sizes, positions and screenshots are compared only with --original-url: the original
is run again in the same command, checked against its recording, and compared with the port.`;

async function verify(command: 'record' | 'replay' | 'gate' | 'drift', args: string[]): Promise<number> {
  try {
    const flags = {
      source: { type: 'string', multiple: true },
      url: { type: 'string', multiple: true },
      'original-url': { type: 'string', multiple: true },
      redact: { type: 'boolean' },
      'original-source': { type: 'string', multiple: true },
      'port-source': { type: 'string', multiple: true },
      case: { type: 'string', multiple: true },
    } as const;
    if (command !== 'record') {
      for (const named of parseArgs({ args, options: flags, allowPositionals: true, strict: false }).values.source ?? []) {
        if (typeof named === 'string' && NAME.test(named)) {
          await rm(join(process.cwd(), 'reports', named), { recursive: true, force: true });
        }
      }
    }
    const { values, positionals } = parseArgs({ args, options: flags, allowPositionals: true });
    for (const name of ['source', 'url', 'original-url', 'original-source', 'port-source'] as const) {
      if ((values[name]?.length ?? 0) > 1) throw new UsageError(`--${name} is given twice`);
    }
    if (command === 'record' && values['original-url']) throw new UsageError('record takes no --original-url');
    if (command === 'record' && values.case) throw new UsageError('record takes no --case');
    if ((command === 'record' || command === 'drift') && values.redact) throw new UsageError(`${command} takes no --redact`);
    if (command === 'drift' && !values['original-url']) throw new UsageError('drift needs --original-url <original-url>');
    const [originalSource] = values['original-source'] ?? [];
    const [portSource] = values['port-source'] ?? [];
    if (command !== 'gate' && (originalSource !== undefined || portSource !== undefined)) {
      throw new UsageError('only gate takes --original-source and --port-source');
    }
    if (!originalSource !== !portSource) throw new UsageError('give both --original-source and --port-source, or neither');
    const sources = originalSource && portSource ? { originalSource, portSource } : undefined;
    const [source] = values.source ?? [];
    const [given] = values.url ?? [];
    if (positionals.length !== 1 || !source || !given) {
      throw new UsageError(`${command} needs one <suite>, --source <name> and --url <url>`);
    }
    const address = (name: string, text: string) => {
      const parsed = URL.parse(text);
      if (parsed && (parsed.username !== '' || parsed.password !== '')) {
        throw new UsageError(`--${name} must not hold a user name or a password`);
      }
      if (!parsed || !/^https?:$/.test(parsed.protocol) || parsed.pathname !== '/' || parsed.hash) {
        throw new UsageError(`--${name} must be an http or https address without a path, such as http://localhost:4104`);
      }
      return parsed;
    };
    const url = address('url', given);
    const [originalAddress] = values['original-url'] ?? [];
    const original = originalAddress === undefined ? undefined : address('original-url', originalAddress);
    const options = { root: process.cwd(), suite: positionals[0], source: checkName('source', source), url };
    if (command === 'record') return await record(options);
    const drift = command === 'drift';
    return await replay({ ...options, gate: drift || command === 'gate', original, redact: values.redact, drift, sources, only: values.case });
  } catch (error) {
    const { code, message } = error as Error & { code?: string };
    if (error instanceof UsageError || code?.startsWith('ERR_PARSE_ARGS')) {
      console.error(`${message}\n\n${usage}`);
      return 2;
    }
    console.error(`${command} failed: ${args.some((arg) => arg.startsWith('--redact')) ? hidden(message) : message}`);
    return 1;
  }
}

const commands = ['doctor', 'record', 'replay', 'gate', 'drift'];

function closest(name: string): string | undefined {
  const distance = (a: string, b: string) => {
    let row = Array.from({ length: b.length + 1 }, (_, at) => at);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) {
        next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      row = next;
    }
    return row[b.length];
  };
  const [best] = commands.map((known) => ({ known, away: distance(name, known) })).sort((a, b) => a.away - b.away);
  return best.away <= 2 ? best.known : undefined;
}

const [command, ...args] = process.argv.slice(2);
// --help and -h after a command print the usage before any option is read, so a report stays in place.
const wantsHelp = commands.includes(command) && args.slice(0, args.indexOf('--') < 0 ? args.length : args.indexOf('--')).some((arg) => arg === '--help' || arg === '-h');

if (wantsHelp) console.log(usage);
else switch (command) {
  case 'doctor':
    try {
      const parsed = parseArgs({ args, options: {} });
      if (parsed.positionals.length > 0) {
        console.error(`doctor takes no options\n\n${usage}`);
        process.exitCode = 2;
      } else {
        process.exitCode = await doctor();
      }
    } catch (error) {
      console.error(`${(error as Error).message}\n\n${usage}`);
      process.exitCode = 2;
    }
    break;
  case 'record':
  case 'replay':
  case 'gate':
  case 'drift':
    process.exitCode = await verify(command, args);
    break;
  case '--version':
  case '-v': {
    const { name, version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    console.log(`${name} ${version}`);
    break;
  }
  case '--help':
  case '-h':
    console.log(usage);
    break;
  default: {
    const near = command === undefined ? undefined : closest(command);
    const named = command === undefined ? '' : `unknown command ${JSON.stringify(command)}${near ? `, did you mean "${near}"?` : ''}\n\n`;
    console.error(`${named}${usage}`);
    process.exitCode = 2;
  }
}
