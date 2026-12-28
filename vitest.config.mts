import { configDefaults, defineConfig } from 'vitest/config';

// Node only applies changes to process.env.TZ on the main thread.
const timeZoneTest = 'tests/plannerClock.test.ts';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', pool: 'threads', setupFiles: ['tests/setup.ts'], include: [...configDefaults.include, `!${timeZoneTest}`] } },
      { test: { name: 'timezone', pool: 'forks', setupFiles: ['tests/setup.ts'], include: [timeZoneTest] } },
    ],
  },
});
