import { configDefaults, defineConfig } from 'vitest/config';

// Node only applies changes to process.env.TZ on the main thread.
const timeZoneTest = 'tests/plannerClock.test.ts';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', pool: 'threads', include: [...configDefaults.include, `!${timeZoneTest}`] } },
      { test: { name: 'timezone', pool: 'forks', include: [timeZoneTest] } },
    ],
  },
});
