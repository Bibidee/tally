import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: { include: ['tests/**/*.test.ts', 'packages/**/*.test.ts', 'apps/api/**/*.test.ts'], testTimeout: 30000 },
});
