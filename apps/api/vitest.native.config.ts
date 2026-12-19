import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import base from './vitest.int.config';

export default defineConfig({
  ...base,
  resolve: {
    alias: [
      { find: /^testcontainers$/, replacement: resolve(__dirname, 'test/native/services.mjs') },
    ],
  },
  test: {
    ...base.test,
    maxWorkers: 3,
    isolate: true,
  },
});
