---
'react-data-import': minor
---

Requires javascript-excel `^2.7.0` (was `^2.3.0`). A row with an error issue that `maxIssues` dropped is now left out of `data` and `rowNumbers`, like any other invalid row; before, only the issue was dropped and the row, with null cells, stayed in `data`. The row numbers are in `meta.droppedIssues.errorRows`. Field checks and the row validator are not run on such rows, and `validation: 'stop'` rejects with `VALIDATION_FAILED` naming `maxIssues`. Nothing changes while the cap is not reached.
