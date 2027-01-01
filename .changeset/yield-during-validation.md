---
"react-data-import": patch
---

Validation no longer blocks the page for the whole file: `importFile` (and `useDataImport`) gives the browser a turn between rows about every 16 ms while field checks and the row validator run, so the page stays responsive and `abort()` or the `signal` takes effect after the current row instead of after the last one. Results are unchanged, and a validation that finishes within 16 ms is not interrupted. The abort signal is now read on every row, so an abort between rows is never missed. A single validate call that itself runs long still blocks until it returns. The check costs a little time on every row: in our measurements about 6 % with a fast row validator (Zod, 100,000 rows, about 11 ms in all) and about 1 % with field checks only.
