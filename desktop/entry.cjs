const { app, dialog, Menu } = require('electron');
const { createWorkspace } = require('./main.cjs');
app.whenReady().then(() => {
  // Keep the pane shortcut independent of the system window Close accelerator.
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
      { role: 'editMenu' },
      {
        label: 'Window',
        submenu: [
          { role: 'minimize' },
          { role: 'togglefullscreen' },
          // Elsewhere these keys close a tab, and Alt+F4 the window.
          { role: 'close', accelerator: process.platform === 'darwin' ? 'Cmd+Shift+W' : 'Alt+F4' },
        ],
      },
    ]),
  );
  const [root, session, url, layout, saved] = process.argv.slice(app.isPackaged ? 1 : 2);
  if (process.platform === 'darwin' && app.isPackaged && (!root || root.startsWith('-psn_'))) {
    // Finder does not inherit the user's shell PATH.
    process.env.PATH = [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(':');
    if (process.env.UTH_DIRECT_PTY !== '1' && require('node:child_process').spawnSync('tmux', ['-V']).status !== 0) {
      dialog.showErrorBox('UTH Workspace needs tmux', 'Install tmux with brew install tmux and reopen the app. For window-local terminals run UTH_DIRECT_PTY=1 uth workspace desktop in your project.');
      return app.quit();
    }
    const folders = dialog.showOpenDialogSync({ title: 'Open trusted project', properties: ['openDirectory'] });
    if (!folders) return app.quit();
    return createWorkspace(folders[0]);
  }
  createWorkspace(root || process.cwd(), { session, url, layout, saved: saved ? JSON.parse(saved) : null });
});
app.on('window-all-closed', () => app.quit());
