import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'fs'
import path from 'path'

const packageJson = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf-8')
) as { version: string }

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  test: {
    exclude: ['tests/e2e/**', 'node_modules/**', 'tmp/**', 'dist/**'],
    environment: 'jsdom',
    environmentOptions: {
      jsdom: {
        url: 'http://localhost/',
      },
    },
    globals: true,
    // Leave room for the other agents, browsers and databases on a dev machine.
    maxWorkers: process.env.CI ? undefined : '50%',
    setupFiles: './tests/setup.ts',
    // API test modules are intentionally isolated and can take more than the
    // Vitest default on a cold Windows filesystem or constrained CI runner.
    testTimeout: 10_000,
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'client', 'src'),
      '@shared': path.resolve(import.meta.dirname, 'shared'),
    },
  },
})
