import { defineConfig } from 'vitest/config'

// Sur le vrai écran, une seule suite a le droit d'ouvrir une fenêtre, même si la commande est mal écrite.
const include = process.env.JCS_REAL_SCREEN ? ['tests/e2e/vitesse.e2e.ts'] : ['tests/e2e/**/*.e2e.ts']

export default defineConfig({
  test: { include, testTimeout: 60_000, hookTimeout: 60_000, bail: process.env.JCS_BAIL ? 1 : 0 }
})
