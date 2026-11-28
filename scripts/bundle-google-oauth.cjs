const path = require('node:path');
const { saveClientConfig } = require('../dist-electron/electron/google/credentials.js');

function bundleClient(directory, clientId, clientSecret) {
  if (!clientId?.trim()) return;
  const bundledDir = path.resolve(__dirname, '../dist-electron/electron/google/bundled', directory);
  const result = saveClientConfig(clientId, bundledDir, clientSecret);
  if (!result.success) {
    console.error('Could not bundle Google sign-in configuration:', result.error);
    process.exitCode = 1;
  }
}

bundleClient('', process.env.CONTROL_GOOGLE_DESKTOP_CLIENT_ID, process.env.CONTROL_GOOGLE_DESKTOP_CLIENT_SECRET);
bundleClient('task-times', process.env.CONTROL_GOOGLE_TASK_TIMES_CLIENT_ID, process.env.CONTROL_GOOGLE_TASK_TIMES_CLIENT_SECRET);
