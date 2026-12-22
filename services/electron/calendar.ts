import { atomicText } from './safeFiles';
import * as path from 'path';
import * as os from 'os';
import { shell } from 'electron';
import { ScheduleBlock } from '../../src/desktop/types';
import { generateIcsContent } from '../../src/desktop/services/planner';

export class CalendarManager {
  async exportToIcs(blocks: ScheduleBlock[]): Promise<{ success: boolean; filePath?: string; error?: string }> {
    try {
      const icsContent = generateIcsContent(blocks);
      const downloadsDir = path.join(os.homedir(), 'Downloads');
      const rawDate = blocks[0]?.date || 'plan';
      const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : 'plan';
      const filename = `control-schedule-${safeDate}.ics`;
      const filePath = path.join(downloadsDir, filename);

      atomicText(filePath, icsContent);

      // Optionally trigger macOS Calendar app open (no shell — fixed argv)
      shell.openPath(filePath).catch((err: unknown) => console.warn('Could not auto-open calendar file:', err));

      return { success: true, filePath };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, error: msg };
    }
  }
}

export const calendarManager = new CalendarManager();
