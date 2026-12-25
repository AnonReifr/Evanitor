import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve(import.meta.dirname, '../src/shared'),
      '@rules': resolve(import.meta.dirname, '../src/rules')
    }
  },
  test: { include: ['tests/**/*.test.ts'] }
})
