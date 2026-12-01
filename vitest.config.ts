import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/**/*.test.ts', 'apps/**/*.test.ts'],
    passWithNoTests: true,
    // Las pruebas de integración comparten una base de datos: se ejecutan una a la vez.
    fileParallelism: false,
  },
});
