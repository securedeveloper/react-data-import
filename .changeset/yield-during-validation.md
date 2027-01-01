---
"react-data-import": patch
---

Validation no longer blocks the page for the whole file: `importFile` (and `useDataImport`) gives the browser a turn between rows about every 16 ms while field checks and the row validator run, so the page stays responsive and `abort()` or the `signal` takes effect after the current row instead of after the last one. Results are unchanged, and a validation that finishes within 16 ms runs exactly as before. A single validate call that itself runs long still blocks until it returns.
