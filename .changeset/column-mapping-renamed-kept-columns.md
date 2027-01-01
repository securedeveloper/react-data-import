---
"react-data-import": patch
---

Fix: `useColumnMapping` no longer lists a kept column twice when the import renamed it to avoid a field name (for example a source column `email` kept as `email_2` because a field is called `email`, with `unmapped: 'keep'`). It is listed once under its own key, with its title, letter and samples, and choosing it gives a mapping that `applyMapping` accepts. Before, the list offered `email_2`, which `applyMapping` rejected with a `TypeError`, and `email` again without samples. Only keys of the file's own columns are offered.
