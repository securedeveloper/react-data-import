---
'react-data-import': minor
---

Requires javascript-excel `^2.3.0` (was `^2.0.0`) and passes on what it adds, so an app can no longer resolve an older engine that silently ignores these:

- A forced column type `'day'` (a calendar day: a date with a time keeps only its day), in `FieldSpec.type` and the `types` option.
- `locale.twoDigitYearPivot`: opt-in two-digit years under `DMY` and `MDY`.
- `limits.maxCellTextLength`: refuses an over-long cell with `LIMIT_EXCEEDED` (`details.limit: 'maxCellTextLength'`).
- `maxIssues`, a new import option that caps `issues`; the dropped ones are counted in `meta.droppedIssues`.
- `delimiterCandidates`, a new import option for the delimiters CSV `'auto'` chooses from (the engine has had it since 2.1, but it could not be set through react-data-import).
