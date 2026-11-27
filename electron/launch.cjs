const { spawn } = require('child_process');
const path = require('path');

// Ensure ELECTRON_RUN_AS_NODE is stripped so Electron runs as a desktop app, not as CLI Node
const cleanEnv = { ...process.env };
delete cleanEnv.ELECTRON_RUN_AS_NODE;

let electronExe = null;
try {
  electronExe = require('electron');
} catch (e) {
  electronExe = 'electron';
}

if (typeof electronExe !== 'string') {
  try {
    electronExe = require('electron/index.js');
  } catch (e) {
    electronExe = 'electron';
  }
}

const appRoot = path.join(__dirname, '..');
const rawArgs = process.argv.slice(2);
const args = rawArgs.length > 0 ? rawArgs : [appRoot];

const child = spawn(electronExe, args, {
  env: cleanEnv,
  stdio: 'inherit',
  windowsHide: false
});

child.on('close', (code, signal) => {
  if (code === null && signal) {
    process.exit(1);
  }
  process.exit(code || 0);
});

['SIGINT', 'SIGTERM', 'SIGUSR2'].forEach((sig) => {
  process.on(sig, () => {
    if (!child.killed) {
      child.kill(sig);
    }
  });
});
