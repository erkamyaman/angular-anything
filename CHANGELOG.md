# Changelog

## Unreleased

- A GitHub Actions workflow (`.github/workflows/test.yml`) runs `pnpm typecheck` and `pnpm test` on every push to `main` and every pull request, on `ubuntu-latest` and `macos-latest` (#28 by @luciertanner).
- An unknown command is named (`unknown command "recrod", did you mean "record"?`) before the usage and still exits 2. `--help` and `-h` after `doctor`, `record`, `replay`, `gate` or `drift` print the usage on stdout and exit 0, and no longer remove `reports/<source>` (#17 by @abedinm).
- `replay`, `gate` and `drift` take `--case <id>`, which may be given more than once, so one failing case can be run without the whole suite. A name that is not a case of the suite is a usage error that lists the ids, the whole suite is still read, and the summary and `report.json` say which cases ran (#20 by @abedinm).
- A Solid fixture (`fixtures/solid`, port 4109) writes the Tasks fixture with Solid 1.9 rendered in the browser, and `recordings/solid` is recorded from `cases/fixture`. The Angular fixture passes `gate` against it, and each seeded bug still fails it. A client-rendered Solid page leaves no `data-hk` or `_$HY`, so no mark is dropped (#23 by @luciertanner).
- The reference has a "Gate in CI" section with a GitHub Actions workflow that runs `gate` on every push and pull request for a project that uses the published package, and the README links to it (#10 by @luciertanner).

## 0.3.1 (2026-12-02)

- A refused target now says what is wrong with it: an unknown key, a missing `role`, an empty `name`, an `index` below 1, or a problem inside `within` (#49 by @RajGahoi, also proposed in #51 by @badrisatyam1-ctrl).
- `replay` and `gate` name the recording file that is not valid JSON, for example `03.json is not valid JSON at position 2 (line 1 column 3)`, and still print none of its text (#50 by @RajGahoi, with the typed lock read from #52 by @badrisatyam1-ctrl).
- A case folder without a `case.json` is refused by name (`cases/<suite>/<id> has no case.json`) instead of with a raw ENOENT, and a `.json` file directly in the suite folder is refused instead of skipped without a word (#54 by @abedinm).
- A step with a key its action does not take (`name` on a `click`, `path` on a `reload`, `wait` on a `goto`) is refused when the case is read instead of ignored (#55 by @badrisatyam1-ctrl).
- Security: a `goto` path that holds a control character (a tab, a line break or anything else below U+0020) is refused when the case is read, because the URL parser drops those and `"/\t/evil.com"` would load another host. A `goto` whose URL has another origin than `--url` now throws as well (#56 by @abedinm).
- A target that matches more than one element now lists the names that elements of its role have there, as the 0-match message does, and says to add a `name`, an `index` or a `within` target. `and more` now shows only when there are more than 10 different names (#57 by @abedinm).
- `llms.txt` and the reference show the options `replay` and `gate` take (`--original-url`, `--redact`, and for `gate` also `--original-source` and `--port-source`), and say which commands take `--original-url` (#58 by @abedinm).
- A `press` key that Playwright does not know (`Entr`, `Esc`, `Return`) is refused when the case is read, before any browser starts and before `record` sends the writes of earlier steps. The message does not repeat the key (#59 by @abedinm).
- The error for an unknown key in a noise entry, and for a `noise` that is not a list, now say an entry also takes `"keep": false` on the effects layer, and so does the reference (#61 by @abedinm).
- A step on a disabled, not visible or covered element now fails with `the target is disabled`, `the target is not visible` or `the target is covered by another element` instead of `Timeout 5000ms exceeded` (when the cause cannot be found within one second, or a `fill`, `press` or `select` hits a covered element, the original timeout is kept), and a `select` of a disabled option fails at once with `the option "<label>" is disabled` (#60 by @abedinm).
