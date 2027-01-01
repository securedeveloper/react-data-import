# react-data-import

## 1.3.0

### Minor Changes

- f4564c5: Behaviour change: with `validation: 'stop'` and a required field that has no column, `useDataImport` now reaches the `'mapping'` state instead of `'error'`, and `importFile` resolves with the `MAPPING_MISSING` issue instead of rejecting with `VALIDATION_FAILED` when rows fail only on that field (for example a row validator that requires it). The column can then be chosen with `useColumnMapping` and `applyMapping`, as without `'stop'`. Such rows are still left out of `data`. Rows that fail only on a required field without a column no longer stop the import; the first row that fails for another reason (an engine error such as `TYPE`, an error on a field that has a column, or an error without a field) still stops it with `VALIDATION_FAILED`, naming that row.

### Patch Changes

- 1bbe11a: Fix: `abort()` during the byte read now ends the import at once: `useDataImport` goes back to `'idle'` and the call rejects with the abort reason without waiting for the file to be read. The same holds for `importFile` and `previewFile` given a `File` or `Blob` and a `signal`. Before, the import settled only when the whole file had been read. The browser may still finish reading in the background; those bytes are dropped. If the read fails after the abort, the call rejects with the abort reason rather than the read error. Imports that are not aborted are unchanged.
- 4075c71: Fix: `useColumnMapping` keeps the changes made with `set()` when the schema is written inline (a new object on every render). Before, every render started again from the automatic mapping, so a chosen column jumped back and `applyMapping` got the automatic mapping. The changes are reset when the result changes, or when the schema's field names, aliases or required flags change; a new schema object with the same content keeps them (use `reset()` to go back to the automatic mapping). Nothing changes for a schema that is the same object on every render.
- 8fd166c: Fix: `useColumnMapping` no longer lists a kept column twice when the import renamed it to avoid a field name (for example a source column `email` kept as `email_2` because a field is called `email`, with `unmapped: 'keep'`). It is listed once under its own key, with its title, letter and samples, and choosing it gives a mapping that `applyMapping` accepts. Before, the list offered `email_2`, which `applyMapping` rejected with a `TypeError`, and `email` again without samples. Only keys of the file's own columns are offered.
- 1616fa9: Fix: when a field check (`FieldSpec.validate`) rejects a cell, issues from the row validator on the same field in that row are no longer added: one issue per cell, as documented. Before, such a cell was reported twice (for example the field check's message and Zod's "Invalid email"), in `issues` and in `VALIDATION_FAILED`'s `details.issues` with `validation: 'stop'`. Which rows are valid does not change, and the row validator is still called for the row. Issues on other fields, issues without a field, and several issues from the row validator on one field are all kept as before.
- b04f0d5: Validation no longer blocks the page for the whole file: `importFile` (and `useDataImport`) gives the browser a turn between rows about every 16 ms while field checks and the row validator run, so the page stays responsive and `abort()` or the `signal` takes effect after the current row instead of after the last one. Results are unchanged, and a validation that finishes within 16 ms is not interrupted. The abort signal is now read on every row, so an abort between rows is never missed. A single validate call that itself runs long still blocks until it returns. The check costs a little time on every row: in our measurements about 6 % with a fast row validator (Zod, 100,000 rows, about 11 ms in all) and about 1 % with field checks only.

## 1.2.1

### Patch Changes

- 4a6651b: Fix: `useDataImport` and `<DataImport>` check a file against `maxFileBytes` before reading its bytes also when the option is not set, using the 256 MiB default. Before, they checked only an explicit `maxFileBytes`: with the default, a larger file was read into memory in full and the import then failed with `LIMIT_EXCEEDED` after the read, or with a `RangeError` or `NotReadableError` if the read itself failed. Now such a file is refused with `LIMIT_EXCEEDED` (`details.limit: 'maxFileBytes'`) without being read, as `importFile` already did and the docs describe. An app that needs larger files through the hook sets `maxFileBytes` higher, as before.

## 1.2.0

### Minor Changes

- bbaf1b4: Requires javascript-excel `^2.7.0` (was `^2.3.0`). A row with an error issue that `maxIssues` dropped is now left out of `data` and `rowNumbers`, like any other invalid row; before, only the issue was dropped and the row, with null cells, stayed in `data`. The row numbers are in `meta.droppedIssues.errorRows`. Field checks and the row validator are not run on such rows, and `validation: 'stop'` rejects with `VALIDATION_FAILED` naming `maxIssues`. Nothing changes while the cap is not reached.

## 1.1.0

### Minor Changes

- 8c48a8d: Requires javascript-excel `^2.3.0` (was `^2.0.0`) and passes on what it adds, so an app can no longer resolve an older engine that silently ignores these:
  
  - A forced column type `'day'` (a calendar day: a date with a time keeps only its day), in `FieldSpec.type` and the `types` option.
  - `locale.twoDigitYearPivot`: opt-in two-digit years under `DMY` and `MDY`.
  - `limits.maxCellTextLength`: refuses an over-long cell with `LIMIT_EXCEEDED` (`details.limit: 'maxCellTextLength'`).
  - `maxIssues`, a new import option that caps `issues`; the dropped ones are counted in `meta.droppedIssues`.
  - `delimiterCandidates`, a new import option for the delimiters CSV `'auto'` chooses from (the engine has had it since 2.1, but it could not be set through react-data-import).
- 4f5d39c: `<DataImport>` hands the app the `File` it reads: a new `onFile(file)` prop, called before reading starts (the first file, dropped folders skipped, also for a file then refused by a limit or as unsupported), and `file` in the render props. `useDataImport` returns `file`, the `File` of the last `importFile` call, until `reset()`. Use it to read the same file again with other options.
  
  Fix: `useDataImport` no longer keeps the bytes of an import that was overtaken while its file was still being read (by a newer `importFile`, `abort()`, `reset()` or unmount). Before, those late bytes replaced the newer input, so `applyMapping` re-imported the old file, or worked after `reset()` instead of rejecting. The overtaken call rejects with an `AbortError`, as before.

## 1.0.0

The first stable release. react-data-import imports a user's `.xlsx` or `.csv` file into a React app as `{ columns, data }`: header detection, type inference with explicit locales, column mapping to your fields, and validation with a function or any Standard Schema (Zod, Valibot, ArkType), with issues reported by spreadsheet row and cell. `importFile` and `previewFile` work without React; `useDataImport`, `useColumnMapping` and the unstyled `<DataImport>` drop zone add the UI state. React 17, 18 and 19; the only runtime dependency is javascript-excel `^2.0.0`.

Upgrading from 0.0.1: that version only reserved the package name and had no API, so there is nothing to migrate. Files written by react-data-export 1.0 import back with their rows (tested in CI). The prereleases `1.0.0-alpha.0` to `1.0.0-beta.1` stay on the `next` dist-tag; their entries are folded into this section.

### Major Changes

- b1fde1d: First 1.0 prerelease. react-data-import 1.0 imports `.xlsx` and `.csv` files into React apps as `{ columns, data }` datasets, on javascript-excel 2.0's `javascript-excel/import`. Version 0.0.1 only reserved the name.

### Minor Changes

- 1bd479d: Adds `<DataImport>` and `useColumnMapping`.
  
  `<DataImport>` is an unstyled file input and drop zone:
  
  - Without children it renders one labelled `<input type="file">`. Plain children label it. A render prop gets `getRootProps`, `getInputProps`, `open`, `isDragging`, `status`, `progress`, `result` and `error`.
  - The first dropped file is imported. Extra files give a `FILES_IGNORED` warning, and directories are ignored.
  - It adds no roles, tab stops or styles: the real file input stays the control.
  
  `useColumnMapping(result, schema)` is headless mapping state. It returns:
  
  - the fields, with their columns
  - the file's columns, with samples and the field each column is taken by
  - the mapping, the missing required fields, `set` (moves a taken column) and `reset`
- 36957ad: First API, built on javascript-excel 2.0.0-alpha.3 (`javascript-excel/import`):
  
  - `importFile(input, options)` imports an `.xlsx` or `.csv` (`File`, `Blob`, bytes or CSV text) as `{ columns, data, rowNumbers, issues, warnings, meta }`. It handles header detection, type inference with explicit locales, and schema mapping by name or alias. Validation can be field checks, a row function (sync or async), or any Standard Schema such as Zod, Valibot or ArkType, whose output types the rows. Invalid rows are left out and reported with their spreadsheet row number.
  - `maxFileBytes` is checked before the file is read. A `worker` client from `javascript-excel/worker` is used for inputs of `workerThreshold` bytes or more. Progress and `AbortSignal` work as usual.
  - `previewFile(input, { rows })` reads only the first rows, for preview and picker UIs.
  - `useDataImport()` adds React state (`idle`, `reading`, `mapping`, `done`, `error`), abort on unmount and `applyMapping` for a required field the automatic mapping missed. React 17, 18 and 19 are supported.
  
  The `useVersion` placeholder is removed.
- 3f5ec4d: One issue per cell. A field with a javascript-excel error in a row (`TYPE`, `REQUIRED`), or a required field without a column (`MAPPING_MISSING`), is no longer checked again in that row: its `FieldSpec.validate` isn't called, and Standard Schema or function-validator issues on it are dropped. So a value that doesn't convert gives one `TYPE` issue, and an unmapped required field gives one `MAPPING_MISSING` instead of a schema issue per row. Which rows end up in `data` doesn't change. `ImportIssue` gains an optional `column` (the source column key), and validator issues on a field with a column get `column` and `ref`; `ImportIssueInput` accepts both. With javascript-excel 2.0.0-alpha.6, `TYPE`, `ERROR_CELL` and `DATE_ORDER_AMBIGUOUS` issues name the schema field, not the source column. In the `'mapping'` state, `useColumnMapping` shows samples from the file even when a validator rejects every row.
  
  Migration: group issues by `issue.column` if you grouped by the source column key. To detect an unmapped field, check for `MAPPING_MISSING`, not per-row validator issues.

### Patch Changes

- ae3fa6d: Require javascript-excel `^2.0.0`, the stable release (was a 2.0.0 prerelease range).
- README: drop the beta notice; install from `latest`.
- 96e64e7: ArkType schemas work as `validate`: an ArkType type is a function that carries `~standard`, and it is now validated as a Standard Schema instead of being called as a row function. Valibot and ArkType are tested alongside Zod.
- 8316fcb: Depends on javascript-excel `^2.0.0-beta.1`. With `header: 'auto'`, a two-row CSV header is now detected and flattened (`Sales / Q1`), and a group title written over empty cells carries right over its sub-columns (`Q1 / Jan`, `Q1 / Feb`). Before, the second header row was imported as a data row.
- 5fbcefa: Depends on javascript-excel `^2.0.0-beta.0` (was `^2.0.0-alpha.6`).
- 77ed633: With a schema, every imported row has every schema field: a field the file has no column for is `null`, and `columns` lists it with `type: 'empty'`. This comes from javascript-excel 2.0.0-alpha.4 (JSE-21). Before, the key was missing, so a validator's `.nullable()` rejected the row.

## 1.0.0-beta.1

A fix release of the 1.0 beta, on javascript-excel 2.0.0-beta.1: two-row CSV headers are detected.

### Patch Changes

- 8316fcb: Depends on javascript-excel `^2.0.0-beta.1`. With `header: 'auto'`, a two-row CSV header is now detected and flattened (`Sales / Q1`), and a group title written over empty cells carries right over its sub-columns (`Q1 / Jan`, `Q1 / Feb`). Before, the second header row was imported as a data row.

## 1.0.0-beta.0

The first 1.0 beta. react-data-import is feature-complete for 1.0: from here to 1.0.0, only fixes. Built on javascript-excel 2.0.0-beta.0. The API is the one in [docs/api.md](https://github.com/securedeveloper/react-data-import/blob/main/docs/api.md), and the README is now a usage guide, with recipes for Zod, Valibot and ArkType.

### Patch Changes

- 96e64e7: ArkType schemas work as `validate`: an ArkType type is a function that carries `~standard`, and it is now validated as a Standard Schema instead of being called as a row function. Valibot and ArkType are tested alongside Zod.
- Depends on javascript-excel `^2.0.0-beta.0` (was `^2.0.0-alpha.6`).

## 1.0.0-alpha.2

### Minor Changes

- 3f5ec4d: One issue per cell. A field with a javascript-excel error in a row (`TYPE`, `REQUIRED`), or a required field without a column (`MAPPING_MISSING`), is no longer checked again in that row: its `FieldSpec.validate` isn't called, and Standard Schema or function-validator issues on it are dropped. So a value that doesn't convert gives one `TYPE` issue, and an unmapped required field gives one `MAPPING_MISSING` instead of a schema issue per row. Which rows end up in `data` doesn't change. `ImportIssue` gains an optional `column` (the source column key), and validator issues on a field with a column get `column` and `ref`; `ImportIssueInput` accepts both. With javascript-excel 2.0.0-alpha.6, `TYPE`, `ERROR_CELL` and `DATE_ORDER_AMBIGUOUS` issues name the schema field, not the source column. In the `'mapping'` state, `useColumnMapping` shows samples from the file even when a validator rejects every row.
  
  Migration: group issues by `issue.column` if you grouped by the source column key. To detect an unmapped field, check for `MAPPING_MISSING`, not per-row validator issues.

## 1.0.0-alpha.1

### Patch Changes

- 77ed633: With a schema, every imported row has every schema field: a field the file has no column for is `null`, and `columns` lists it with `type: 'empty'`. This comes from javascript-excel 2.0.0-alpha.4 (JSE-21). Before, the key was missing, so a validator's `.nullable()` rejected the row.

## 1.0.0-alpha.0

### Major Changes

- First 1.0 prerelease. react-data-import 1.0 imports `.xlsx` and `.csv` files into React apps as `{ columns, data }` datasets, on javascript-excel 2.0's `javascript-excel/import`. Version 0.0.1 only reserved the name.

### Minor Changes

- 1bd479d: Adds `<DataImport>` and `useColumnMapping`.
  
  `<DataImport>` is an unstyled file input and drop zone:
  
  - Without children it renders one labelled `<input type="file">`. Plain children label it. A render prop gets `getRootProps`, `getInputProps`, `open`, `isDragging`, `status`, `progress`, `result` and `error`.
  - The first dropped file is imported. Extra files give a `FILES_IGNORED` warning, and directories are ignored.
  - It adds no roles, tab stops or styles: the real file input stays the control.
  
  `useColumnMapping(result, schema)` is headless mapping state. It returns:
  
  - the fields, with their columns
  - the file's columns, with samples and the field each column is taken by
  - the mapping, the missing required fields, `set` (moves a taken column) and `reset`
- 36957ad: First API, built on javascript-excel 2.0.0-alpha.3 (`javascript-excel/import`):
  
  - `importFile(input, options)` imports an `.xlsx` or `.csv` (`File`, `Blob`, bytes or CSV text) as `{ columns, data, rowNumbers, issues, warnings, meta }`. It handles header detection, type inference with explicit locales, and schema mapping by name or alias. Validation can be field checks, a row function (sync or async), or any Standard Schema such as Zod, Valibot or ArkType, whose output types the rows. Invalid rows are left out and reported with their spreadsheet row number.
  - `maxFileBytes` is checked before the file is read. A `worker` client from `javascript-excel/worker` is used for inputs of `workerThreshold` bytes or more. Progress and `AbortSignal` work as usual.
  - `previewFile(input, { rows })` reads only the first rows, for preview and picker UIs.
  - `useDataImport()` adds React state (`idle`, `reading`, `mapping`, `done`, `error`), abort on unmount and `applyMapping` for a required field the automatic mapping missed. React 17, 18 and 19 are supported.
  
  The `useVersion` placeholder is removed.
