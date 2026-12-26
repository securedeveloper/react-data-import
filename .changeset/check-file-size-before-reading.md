---
"react-data-import": patch
---

Fix: `useDataImport` and `<DataImport>` check a file against `maxFileBytes` before reading its bytes also when the option is not set, using the 256 MiB default. Before, they checked only an explicit `maxFileBytes`: with the default, a larger file was read into memory in full and the import then failed with `LIMIT_EXCEEDED` after the read, or with a `RangeError` or `NotReadableError` if the read itself failed. Now such a file is refused with `LIMIT_EXCEEDED` (`details.limit: 'maxFileBytes'`) without being read, as `importFile` already did and the docs describe. An app that needs larger files through the hook sets `maxFileBytes` higher, as before.
