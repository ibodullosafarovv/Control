const path = require('node:path');
const fs = require('node:fs');
const { saveClientConfig } = require('../dist-electron/services/electron/google/credentials.js');

const localPath = path.resolve(__dirname, '../.env.google.local');
const local = fs.existsSync(localPath) ? JSON.parse(fs.readFileSync(localPath, 'utf8')) : {};
const clientId = process.env.CONTROL_GOOGLE_DESKTOP_CLIENT_ID || local.clientId;
const clientSecret = process.env.CONTROL_GOOGLE_DESKTOP_CLIENT_SECRET || local.clientSecret;
if (!clientId?.trim() || !clientSecret?.trim()) {
  console.error('Google desktop credentials are required to build Control.');
  process.exitCode = 1;
} else {
  const bundledDir = path.resolve(__dirname, '../dist-electron/services/electron/google/bundled');
  const result = saveClientConfig(clientId, bundledDir, clientSecret);
  if (!result.success) {
    console.error('Could not bundle Google sign-in configuration:', result.error);
    process.exitCode = 1;
  }
}
