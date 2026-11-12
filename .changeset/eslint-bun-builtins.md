---
'@lzear/eslint-config': patch
---

Imports of Bun's built-ins (`bun`, `bun:*`) no longer trip `import-x/no-extraneous-dependencies` when ESLint runs on Node.
