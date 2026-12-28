import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// The store opens its data folder as soon as it is imported. Tests must never
// reach the folder that holds a real person's workspace.
if (!process.env.CONTROL_DATA_DIR) {
  process.env.CONTROL_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'control-test-data-'));
}
