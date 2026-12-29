(() => {
  let seq = 0;
  const pending = new Map();
  const listeners = [];
  const send = (op, ...args) => window.ipc.postMessage(JSON.stringify({ op, args }));
  const request = (op, ...args) =>
    new Promise((resolve, reject) => {
      const key = ++seq;
      pending.set(key, { resolve, reject });
      window.ipc.postMessage(JSON.stringify({ op, args, key }));
    });
  let persistent = false;
  window.workspace = {
    listen: (f) => listeners.push(f),
    verify: (name, layout) => request('verify', name, layout),
    save: (plan) => request('save', plan),
    list: async () => {
      const state = await request('list');
      persistent = !state.direct;
      return state;
    },
    project: () => request('project'),
    stop: (name) => request('stop', name),
    select: async (name, mode, cols, rows) => {
      if (persistent && mode !== 'attach') await request('open', name, mode);
      return request('select', name, persistent ? 'attach' : mode, cols, rows);
    },
    remove: (id) => request('remove', id),
    input: (id, text) => send('input', id, text),
    fit: (...args) => send('fit', ...args),
    ack: (id) => send('ack', id),
    layout: (rect) => send('layout', rect),
    browser: (action, url) => request('browser', action, url),
  };
  window.deliver = (m) => {
    if (m.key) {
      const call = pending.get(m.key);
      pending.delete(m.key);
      if (m.error) call.reject(Error(m.error));
      else call.resolve(m.result);
      return;
    }
    if (m.type === 'data')
      m.text = Uint8Array.fromBase64
        ? Uint8Array.fromBase64(m.text)
        : Uint8Array.from(atob(m.text), (c) => c.charCodeAt(0));
    for (const f of listeners) f(m);
  };
})();
