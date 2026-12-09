import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['tests/live/**/*.live.ts'], testTimeout: 120000, hookTimeout: 120000, fileParallelism: false } });
