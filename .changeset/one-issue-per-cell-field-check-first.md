---
"react-data-import": patch
---

Fix: when a field check (`FieldSpec.validate`) rejects a cell, issues from the row validator on the same field in that row are no longer added: one issue per cell, as documented. Before, such a cell was reported twice (for example the field check's message and Zod's "Invalid email"), in `issues` and in `VALIDATION_FAILED`'s `details.issues` with `validation: 'stop'`. Which rows are valid does not change, and the row validator is still called for the row. Issues on other fields, issues without a field, and several issues from the row validator on one field are all kept as before.
