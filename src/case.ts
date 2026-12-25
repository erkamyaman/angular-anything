import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseMeasured } from './layout.ts';
import type { Measured } from './layout.ts';
import { sha256 } from './lock.ts';
import { parseNoise } from './noise.ts';
import type { Noise } from './noise.ts';
import { parseAccept } from './secrets.ts';
import type { Accept } from './secrets.ts';

export const CASE_FORMAT = 'angular-anything/case@1';
export const FRAME_MS = 16;

export type Target = { role: string; name?: string; index?: number; within?: Target };

export type Step =
  | { action: 'goto'; path: string }
  | { action: 'click' | 'dblclick' | 'hover' | 'check' | 'uncheck'; target: Target }
  | { action: 'fill'; target: Target; value: string }
  | { action: 'press'; target: Target; key: string }
  | { action: 'select'; target: Target; option: string }
  | { action: 'reload' }
  | { action: 'advance'; frames: number };

export type Case = {
  format: typeof CASE_FORMAT;
  id: string;
  description?: string;
  viewport: { width: number; height: number };
  steps: Step[];
  noise?: Noise[];
  measured?: Measured[];
  accept?: Accept[];
};

export type LoadedCase = { case: Case; sha256: string };

export class UsageError extends Error {}

const CASE_KEYS = ['format', 'id', 'description', 'viewport', 'steps', 'noise', 'measured', 'accept'];

export const NAME = /^[a-z0-9][a-z0-9-]*$/;

export function checkName(kind: string, name: string): string {
  if (!NAME.test(name)) throw new UsageError(`${kind} "${name}" must be lower case letters, digits and dashes`);
  return name;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
const TARGET_KEYS = ['role', 'name', 'index', 'within'];
const TARGET_SHAPE = 'a "role", and as needed a "name", an "index" from 1 and a "within" target';

function targetReason(value: unknown): string | undefined {
  if (!isObject(value)) return TARGET_SHAPE;
  const unknown = Object.keys(value).find((key) => !TARGET_KEYS.includes(key));
  if (unknown !== undefined) return `the key ${JSON.stringify(unknown)} is not known, a target has ${TARGET_KEYS.join(', ')}`;
  if (!isText(value.role)) return TARGET_SHAPE;
  if (value.name !== undefined && !isText(value.name)) return '"name" must be a non-empty string';
  if (value.index !== undefined && (!Number.isInteger(value.index) || (value.index as number) < 1)) {
    return '"index" must be a whole number from 1';
  }
  if (value.within !== undefined) {
    const within = targetReason(value.within);
    if (within !== undefined) return `in "within": ${within}`;
  }
  return undefined;
}

const targetProblem = (value: unknown): string | undefined => {
  const reason = targetReason(value);
  return reason === undefined ? undefined : `needs a "target": ${reason}`;
};
const KEY_PROBLEM =
  'needs a "key" Playwright knows: one character, or a key name such as Enter, Escape, ArrowDown, KeyA or Digit1, with modifiers joined by + (Shift+Tab)';
const isSize = (value: unknown) => Number.isInteger(value) && (value as number) > 0;

const STEP_KEYS: Record<string, string[]> = {
  goto: ['action', 'path'],
  click: ['action', 'target'],
  dblclick: ['action', 'target'],
  hover: ['action', 'target'],
  check: ['action', 'target'],
  uncheck: ['action', 'target'],
  fill: ['action', 'target', 'value'],
  press: ['action', 'target', 'key'],
  select: ['action', 'target', 'option'],
  reload: ['action'],
  advance: ['action', 'frames'],
};

function stepProblem(step: unknown): string | undefined {
  if (!isObject(step)) return 'is not an object';
  const keys = typeof step.action === 'string' && Object.hasOwn(STEP_KEYS, step.action) ? STEP_KEYS[step.action] : undefined;
  if (keys && !(step.action === 'advance' && 'ms' in step)) {
    const unknown = Object.keys(step).find((key) => !keys.includes(key));
    if (unknown !== undefined) {
      return `has the key ${JSON.stringify(unknown)}, which ${step.action} does not take: ${step.action} takes ${keys.join(', ')}`;
    }
  }
  switch (step.action) {
    case 'goto':
      if (!isText(step.path) || !step.path.startsWith('/')) return 'needs a "path" that starts with /';
      if (/[\u0000-\u001f]/.test(step.path))
        return 'needs a "path" that starts with / and stays on the page: it must not hold a control character, such as a tab or a line break';
      return /^\/[\\/]/.test(step.path)
        ? 'needs a "path" that starts with / and stays on the page: it must not start with // or /\\'
        : undefined;
    case 'click':
    case 'dblclick':
    case 'hover':
    case 'check':
    case 'uncheck':
      return targetProblem(step.target);
    case 'fill':
      return targetProblem(step.target) ?? (typeof step.value === 'string' ? undefined : 'needs a string "value"');
    case 'press':
      return targetProblem(step.target) ?? (isText(step.key) && isPlaywrightKey(step.key) ? undefined : KEY_PROBLEM);
    case 'select':
      return targetProblem(step.target) ?? (isText(step.option) ? undefined : 'needs an "option", the label of the option to choose');
    case 'reload':
      return undefined;
    case 'advance':
      if ('ms' in step) {
        const refusal = `takes "frames" and no "ms": one frame is ${FRAME_MS} ms`;
        if (typeof step.ms !== 'number' || !(step.ms > 0)) return refusal;
        return `${refusal}, so ${step.ms} ms are ${Math.ceil(step.ms / FRAME_MS)} frames`;
      }
      return Number.isInteger(step.frames) && (step.frames as number) > 0
        ? undefined
        : 'needs "frames", a whole number above 0';
    default:
      return `has the unknown action ${JSON.stringify(step.action)}`;
  }
}

export function parseCase(text: string, id: string): Case {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    const [at = ''] = / at position \d+( \(line \d+ column \d+\))?$/.exec((error as Error).message) ?? [];
    throw new Error(`the case is not valid JSON${at}`);
  }
  if (!isObject(data)) throw new Error('the case is not an object');
  if (data.format !== CASE_FORMAT) throw new Error(`"format" must be "${CASE_FORMAT}"`);
  const unknown = Object.keys(data).find((name) => !CASE_KEYS.includes(name));
  if (unknown !== undefined) throw new Error(`the key ${JSON.stringify(unknown)} is not known, a case has ${CASE_KEYS.join(', ')}`);
  if ('description' in data && typeof data.description !== 'string') throw new Error('"description" must be a string');
  if (data.id !== id) throw new Error(`"id" must be "${id}", the name of its folder`);
  if (!isObject(data.viewport) || !isSize(data.viewport.width) || !isSize(data.viewport.height)) {
    throw new Error('"viewport" needs a "width" and a "height" in whole pixels');
  }
  const viewportKey = Object.keys(data.viewport).find((name) => name !== 'width' && name !== 'height');
  if (viewportKey !== undefined) throw new Error(`"viewport" has the key ${JSON.stringify(viewportKey)}, a viewport has width, height`);
  if (!Array.isArray(data.steps)) throw new Error('"steps" must be a list of steps, such as [{ "action": "goto", "path": "/" }]');
  if (data.steps.length === 0) throw new Error('"steps" must hold at least one step');
  data.steps.forEach((step, index) => {
    const problem = stepProblem(step);
    if (problem) throw new Error(`step ${index + 1} ${problem}`);
  });
  if (data.steps[0].action !== 'goto') throw new Error('step 1 must be a "goto"');
  if ('noise' in data) parseNoise(data.noise);
  if ('measured' in data) parseMeasured(data.measured);
  if ('accept' in data) parseAccept(data.accept);
  return data as Case;
}

export async function loadSuite(root: string, suite: string): Promise<LoadedCase[]> {
  const directory = join(root, 'cases', checkName('suite', suite));
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => {
    throw new UsageError(`no suite "${suite}": ${directory} does not exist`);
  });
  const cases: LoadedCase[] = [];
  const link = entries.find((entry) => entry.isSymbolicLink());
  if (link) throw new Error(`${join(directory, link.name)} is a symbolic link, a case is a folder of its own`);
  const loose = entries.find((entry) => entry.isFile() && entry.name.endsWith('.json'));
  if (loose) {
    const folder = join('cases', suite, loose.name.slice(0, -'.json'.length));
    throw new Error(`${join('cases', suite, loose.name)} is a file, a case is a folder with a case.json in it (${join(folder, 'case.json')})`);
  }
  for (const entry of entries.filter((entry) => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = join(directory, entry.name, 'case.json');
    const bytes = await readFile(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') throw new Error(`${join('cases', suite, entry.name)} has no case.json`);
      throw new Error(`${file}: ${error.message}`);
    });
    try {
      cases.push({ case: parseCase(bytes.toString('utf8'), checkName('case id', entry.name)), sha256: sha256(bytes) });
    } catch (error) {
      throw new Error(`${file}: ${(error as Error).message}`);
    }
  }
  return cases;
}

export const describeTarget = (target: Target): string =>
  [
    target.role,
    target.name === undefined ? '' : ` ${JSON.stringify(target.name)}`,
    target.index === undefined ? '' : ` #${target.index}`,
    target.within === undefined ? '' : ` in ${describeTarget(target.within)}`,
  ].join('');

const NAMED_KEY =
  /^((Shift|Control|Alt|Meta|ControlOrMeta)\+)*(Enter|Tab|Escape|Space|Backspace|Delete|Insert|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown|F\d{1,2}|Shift|Control|Alt|Meta)$/;

// The names of the US keyboard layout of Playwright 1.65.1, which does not export them, and the
// names it adds for Shift, Control, Alt and Meta. Also a key: a printable ASCII character, or a line break.
export const KEY_NAMES: ReadonlySet<string> = new Set([
  'Escape', 'Backspace', 'Tab', 'Enter', 'Space', 'CapsLock', 'AltGraph', 'ContextMenu',
  'Shift', 'ShiftLeft', 'ShiftRight', 'Control', 'ControlLeft', 'ControlRight', 'ControlOrMeta',
  'Alt', 'AltLeft', 'AltRight', 'Meta', 'MetaLeft', 'MetaRight',
  'PrintScreen', 'ScrollLock', 'Pause', 'PageUp', 'PageDown', 'Insert', 'Delete', 'Home', 'End',
  'ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown',
  'Backquote', 'Minus', 'Equal', 'Backslash', 'BracketLeft', 'BracketRight', 'Semicolon', 'Quote',
  'Comma', 'Period', 'Slash',
  'AudioVolumeMute', 'AudioVolumeDown', 'AudioVolumeUp', 'MediaTrackNext', 'MediaTrackPrevious', 'MediaPlayPause',
  'NumLock', 'NumpadDivide', 'NumpadMultiply', 'NumpadSubtract', 'NumpadAdd', 'NumpadDecimal', 'NumpadEnter',
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
  ...Array.from({ length: 10 }, (_, i) => `Digit${i}`),
  ...Array.from({ length: 10 }, (_, i) => `Numpad${i}`),
  ...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', (letter) => `Key${letter}`),
]);

// Splits like Playwright does: on each "+" that follows a key, so "Shift++" is Shift and "+".
function splitKey(key: string): string[] {
  const parts: string[] = [];
  let part = '';
  for (const char of key) {
    if (char === '+' && part) {
      parts.push(part);
      part = '';
    } else part += char;
  }
  return [...parts, part];
}

export const isPlaywrightKey = (key: string): boolean =>
  splitKey(key).every((part) => KEY_NAMES.has(part) || /^[ -~\n\r]$/.test(part));

export const isNamedKey = (key: string): boolean => NAMED_KEY.test(key);

export function describeStep(step: Step): string {
  switch (step.action) {
    case 'goto':
      return `goto ${step.path}`;
    case 'fill':
      return `fill ${describeTarget(step.target)}`;
    case 'press':
      return `press ${isNamedKey(step.key) ? step.key : 'a typed key'} on ${describeTarget(step.target)}`;
    case 'select':
      return `select ${JSON.stringify(step.option)} in ${describeTarget(step.target)}`;
    case 'reload':
      return 'reload';
    case 'advance':
      return `advance ${step.frames} frames`;
    default:
      return `${step.action} ${describeTarget(step.target)}`;
  }
}
