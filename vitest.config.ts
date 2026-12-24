import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: [
      // Node 里的整应用测试使用内存凭据。原生读写及故障恢复由注入存储的专项测试覆盖。
      { find: /^@\/services\/ai-credential$/, replacement: path.resolve(__dirname, 'src/services/ai-credential.web.ts') },
      { find: /^@\/services\/recovery-point-storage$/, replacement: path.resolve(__dirname, 'tests/fixtures/recovery-point-storage.ts') },
      { find: /^@\/services\/daily-backup-storage$/, replacement: path.resolve(__dirname, 'tests/fixtures/daily-backup-storage.ts') },
      { find: '@', replacement: path.resolve(__dirname, 'src') },
    ],
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    coverage: { reporter: ['text', 'json-summary'] },
  },
});
