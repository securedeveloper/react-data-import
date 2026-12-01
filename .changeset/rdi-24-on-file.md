---
'react-data-import': minor
---

`<DataImport>` hands the app the `File` it reads: a new `onFile(file)` prop, called before reading starts (the first file, dropped folders skipped, also for a file then refused by a limit or as unsupported), and `file` in the render props. `useDataImport` returns `file`, the `File` of the last `importFile` call, until `reset()`. Use it to read the same file again with other options.
