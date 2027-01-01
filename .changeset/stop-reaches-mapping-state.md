---
"react-data-import": minor
---

Behaviour change: with `validation: 'stop'` and a required field that has no column, `useDataImport` now reaches the `'mapping'` state instead of `'error'`, and `importFile` resolves with the `MAPPING_MISSING` issue instead of rejecting with `VALIDATION_FAILED` when rows fail only on that field (for example a row validator that requires it). The column can then be chosen with `useColumnMapping` and `applyMapping`, as without `'stop'`. Such rows are still left out of `data`. Rows that fail only on a required field without a column no longer stop the import; the first row that fails for another reason (an engine error such as `TYPE`, an error on a field that has a column, or an error without a field) still stops it with `VALIDATION_FAILED`, naming that row.
