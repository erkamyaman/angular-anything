import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blazorFile } from '../src/run.ts';

test('the files Blazor WebAssembly loads for itself are told apart from requests of the app', () => {
  for (const href of [
    'http://localhost:4106/_framework/dotnet.native.mjledzavap.wasm',
    'http://localhost:4106/_framework/System.Private.CoreLib.o1b3sn5n32.wasm',
    'http://localhost:4106/_framework/dotnet.runtime.js',
    'http://localhost:4106/_framework/icudt_EFIGS.dat',
    'http://localhost:4106/app/_framework/blazor.boot.json',
    'http://localhost:4106/_framework/App.dll?v=1',
  ]) {
    assert.equal(blazorFile(href), true, href);
  }
  for (const href of [
    'http://localhost:4106/api/tasks',
    'http://localhost:4106/_framework/data/tasks.json',
    'http://localhost:4106/framework/app.wasm',
    'http://localhost:4106/_framework/report.csv',
    'not a url',
  ]) {
    assert.equal(blazorFile(href), false, href);
  }
});
