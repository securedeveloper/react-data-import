---
'react-data-import': minor
---

`<DataImport>` hands the app the `File` it reads: a new `onFile(file)` prop, called before reading starts (the first file, dropped folders skipped, also for a file then refused by a limit or as unsupported), and `file` in the render props. `useDataImport` returns `file`, the `File` of the last `importFile` call, until `reset()`. Use it to read the same file again with other options.

Fix: `useDataImport` no longer keeps the bytes of an import that was overtaken while its file was still being read (by a newer `importFile`, `abort()`, `reset()` or unmount). Before, those late bytes replaced the newer input, so `applyMapping` re-imported the old file, or worked after `reset()` instead of rejecting. The overtaken call rejects with an `AbortError`, as before.
