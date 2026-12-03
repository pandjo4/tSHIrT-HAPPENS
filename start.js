'use strict';
// Lokalno pokretanje. Na Renderu se koristi direktno: npm start.
const { spawn } = require('child_process');

const server = spawn(process.execPath, ['server.js'], {
  stdio: 'inherit',
  cwd: __dirname,
  env: process.env,
});

server.on('error', (error) => {
  console.error('Ne mogu pokrenuti server:', error.message);
  process.exitCode = 1;
});

function shutdown() {
  if (server && !server.killed) server.kill('SIGTERM');
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
server.on('exit', (code) => {
  process.exitCode = code ?? 0;
});
