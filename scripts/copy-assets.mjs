import { chmodSync, copyFileSync } from 'node:fs';
copyFileSync('host/src/prelude.js', 'dist/prelude.js');
chmodSync('dist/cli.js', 0o755);
