const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');
const file = path.join(__dirname, 'app-server.json');
const server = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).server : '';
// Plain http is only for testing against a server on your own computer.
const localTest = server.startsWith('http://');

/** @type {import('@capacitor/cli').CapacitorConfig} */
module.exports = {
  appId: 'app.maata.chat', // Permanent once published. Change it before the first release if needed.
  appName: 'Maata',
  webDir: 'www',
  backgroundColor: '#f0f9ff',
  server: { androidScheme: 'https', ...(localTest ? { cleartext: true } : {}) },
  android: { allowMixedContent: localTest },
};
