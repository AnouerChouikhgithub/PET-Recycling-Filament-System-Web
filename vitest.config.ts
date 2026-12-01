import { defineConfig } from 'vitest/config'

/**
 * Vitest + jsdom + React Testing Library. Tests live outside the Vite build
 * entry and are never imported by src/main.tsx.
 */
export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    restoreMocks: true,
    clearMocks: true,
    // Globals so Testing Library can auto-register its DOM cleanup hook.
    globals: true,
  },
})
