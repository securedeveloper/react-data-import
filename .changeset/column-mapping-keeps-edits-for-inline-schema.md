---
"react-data-import": patch
---

Fix: `useColumnMapping` keeps the changes made with `set()` when the schema is written inline (a new object on every render). Before, every render started again from the automatic mapping, so a chosen column jumped back and `applyMapping` got the automatic mapping. The changes are reset when the result changes, or when the schema's field names, aliases or required flags change; a new schema object with the same content keeps them (use `reset()` to go back to the automatic mapping). Nothing changes for a schema that is the same object on every render.
