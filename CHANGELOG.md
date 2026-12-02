# Changelog

## Unreleased

- A refused target now says what is wrong with it: an unknown key, a missing `role`, an empty `name`, an `index` below 1, or a problem inside `within` (#49 by @RajGahoi, also proposed in #51 by @badrisatyam1-ctrl).
- `replay` and `gate` name the recording file that is not valid JSON, for example `03.json is not valid JSON at position 2 (line 1 column 3)`, and still print none of its text (#50 by @RajGahoi, with the typed lock read from #52 by @badrisatyam1-ctrl).
- A case folder without a `case.json` is refused by name (`cases/<suite>/<id> has no case.json`) instead of with a raw ENOENT, and a `.json` file directly in the suite folder is refused instead of skipped without a word (#54 by @abedinm).
- A step with a key its action does not take (`name` on a `click`, `path` on a `reload`, `wait` on a `goto`) is refused when the case is read instead of ignored (#55 by @badrisatyam1-ctrl).
- Security: a `goto` path that holds a control character (a tab, a line break or anything else below U+0020) is refused when the case is read, because the URL parser drops those and `"/\t/evil.com"` would load another host. A `goto` whose URL has another origin than `--url` now throws as well (#56 by @abedinm).
