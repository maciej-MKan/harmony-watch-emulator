import { chmodSync, copyFileSync } from 'node:fs';
for (const name of ['prelude.js', 'prelude-ohos.js']) copyFileSync(`host/src/${name}`, `dist/${name}`);
chmodSync('dist/cli.js', 0o755);
