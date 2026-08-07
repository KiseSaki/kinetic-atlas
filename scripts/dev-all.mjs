import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 同一命令同时启动媒体服务和 Expo Web，便于本地验收。
await import('./serve-dataset.mjs');

const expoCli = path.join(root, 'node_modules', 'expo', 'bin', 'cli');
const expo = spawn(process.execPath, [expoCli, 'start', '--web', '--port', '8081'], {
  cwd: root,
  env: { ...process.env, CI: '1' },
  stdio: 'inherit',
});

expo.on('exit', (code) => {
  process.exitCode = code ?? 0;
});

process.on('SIGINT', () => {
  expo.kill('SIGINT');
  process.exit(0);
});
process.on('SIGTERM', () => {
  expo.kill('SIGTERM');
  process.exit(0);
});
