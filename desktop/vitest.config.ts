/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
    plugins: [react()],
    test: {
        environment: 'jsdom',
        globals: true,
        coverage: {
            provider: 'v8',
            include: ['services/**/*.ts','pages/**/*.{ts,tsx}','components/**/*.{ts,tsx}',
                'electron/**/*.{mjs,cjs}', 'App.tsx', 'index.tsx'],
            exclude: ['**/*.test.{ts,tsx}', '**/*.d.ts'],
            reporter: ['text-summary','json-summary'],
            reportsDirectory: '.qa-output/coverage',
            reportOnFailure: true,
        },
        include: ['**/*.test.{ts,tsx}'],
        // Local review scripts may reference private, changing snapshots. They are
        // opt-in diagnostics, never part of the portable synthetic-data suite.
        exclude: [
            ...configDefaults.exclude,
            '**/.qa-output/**', '**/.qa-data/**', '**/data/**',
            '**/app/**', '**/backups/**', '**/release-*/**',
        ],
    },
});
