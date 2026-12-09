import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['tests/surfpool/**/*.fork.ts'], testTimeout: 180_000, hookTimeout: 120_000, fileParallelism: false, sequence: { concurrent: false } } });
