---
"react-data-import": patch
---

Fix: `abort()` during the byte read now ends the import at once: `useDataImport` goes back to `'idle'` and the call rejects with the abort reason without waiting for the file to be read. The same holds for `importFile` and `previewFile` given a `File` or `Blob` and a `signal`. Before, the import settled only when the whole file had been read. The browser may still finish reading in the background; those bytes are dropped. If the read fails after the abort, the call rejects with the abort reason rather than the read error. Imports that are not aborted are unchanged.
