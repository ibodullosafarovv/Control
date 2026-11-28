const path = require('node:path');
const { saveClientConfig } = require('../dist-electron/electron/google/credentials.js');

const clientId = process.env.CONTROL_GOOGLE_DESKTOP_CLIENT_ID;
const clientSecret = process.env.CONTROL_GOOGLE_DESKTOP_CLIENT_SECRET;
if (clientId?.trim()) {
  const bundledDir = path.resolve(__dirname, '../dist-electron/electron/google/bundled');
  const result = saveClientConfig(clientId, bundledDir, clientSecret);
  if (!result.success) {
    console.error('Could not bundle Google sign-in configuration:', result.error);
    process.exitCode = 1;
  }
}
