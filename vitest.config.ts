import { configDefaults, defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'fs'
import path from 'path'

const packageJson = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf-8')
) as { version: string }

// Only rendering, hook and browser API tests need a DOM. Keep Vitest's
// default discovery for everything else, including new test files.
const domTests = [
  'tests/**/*.test.tsx',
  'tests/hooks/**/*.test.ts',
  'tests/{checkoff-feedback,family-invite,offline-grocery-*,receipt-draft,swipe-delete-warning,usage}.test.ts',
]
const exclude = [...configDefaults.exclude, 'tests/e2e/**', 'tmp/**', 'dist/**']

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  test: {
    globals: true,
    // Leave room for the other agents, browsers and databases on a dev machine.
    maxWorkers: process.env.CI ? undefined : '50%',
    projects: [
      {
        extends: true,
        test: { name: 'node', environment: 'node', exclude: [...exclude, ...domTests] },
      },
      {
        extends: true,
        test: {
          name: 'dom',
          include: domTests,
          exclude,
          environment: 'jsdom',
          environmentOptions: { jsdom: { url: 'http://localhost/' } },
          setupFiles: './tests/setup.ts',
        },
      },
    ],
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
