const { contextBridge, ipcRenderer: ipc } = require('electron');
contextBridge.exposeInMainWorld('workspace', {
  project: () => ipc.invoke('project'),
  remove: (id) => ipc.invoke('remove', id),
  verify: (name, layout) => ipc.invoke('verify', name, layout),
  view: (name) => ipc.invoke('view', name),
  save: (plan) => ipc.invoke('save', plan),
  list: () => ipc.invoke('list'),
  select: (name, mode, cols, rows, context, inputs) =>
    ipc.invoke('select', name, mode, cols, rows, context, inputs),
  stop: (name) => ipc.invoke('stop', name),
  input: (id, text) => ipc.send('input', id, text),
  fit: (id, cols, rows) => ipc.send('fit', id, cols, rows),
  ack: (id, mark) => ipc.send('ack', id, mark),
  look: (id) => ipc.send('look', id),
  link: (url) => ipc.send('link', url),
  menu: (labels, point) => ipc.invoke('menu', labels, point),
  folder: (path) => ipc.invoke('folder', path),
  copy: (text) => ipc.send('copy', text),
  browser: (action, url) => ipc.invoke('browser', action, url),
  page: (id, url) => ipc.send('page', id, url),
  layout: (rect, id, main) => ipc.send('layout', rect, id, main),
  listen: (callback) => ipc.on('workspace-event', (_, message) => callback(message)),
});
