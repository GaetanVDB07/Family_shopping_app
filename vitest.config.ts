import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'fs'
import path from 'path'

const packageJson = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf-8')
) as { version: string }

// jsdom costs more CPU than the tests themselves, so only tests that touch the
// page get it. A new .test.ts file that needs a DOM belongs in this list.
const domTests = [
  'tests/**/*.test.tsx',
  'tests/hooks/**/*.test.ts',
  'tests/family-invite.test.ts',
  'tests/swipe-delete-warning.test.ts',
  'tests/usage.test.ts',
]
const excluded = ['tests/e2e/**', 'node_modules/**', 'tmp/**', 'dist/**']

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  test: {
    globals: true,
    setupFiles: './tests/setup.ts',
    // API test modules are intentionally isolated and can take more than the
    // Vitest default on a cold Windows filesystem or constrained CI runner.
    testTimeout: 10_000,
    projects: [
      {
        extends: true,
        test: {
          name: 'dom',
          include: domTests,
          exclude: excluded,
          environment: 'jsdom',
          environmentOptions: { jsdom: { url: 'http://localhost/' } },
        },
      },
      {
        extends: true,
        test: {
          name: 'node',
          include: ['tests/**/*.test.ts'],
          exclude: [...excluded, ...domTests],
          environment: 'node',
        },
      },
    ],
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'client', 'src'),
      '@shared': path.resolve(import.meta.dirname, 'shared'),
    },
  },
})
