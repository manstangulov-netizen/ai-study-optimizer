// Development: rebuild the client on change and restart the server on change.
import { spawn } from 'node:child_process';
const run = (cmd, args) => spawn(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' });
run('node', ['scripts/build.mjs', '--watch']);
run('npx', ['tsx', 'watch', '--env-file-if-exists=.env', 'server/index.ts']);
