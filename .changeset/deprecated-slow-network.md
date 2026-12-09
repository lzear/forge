---
'@lzear/repo-lint': patch
---

`forge check` fetches npm documents four at a time, each with 45 s, so a slow link no longer fails `deps-deprecated` with a timeout.
