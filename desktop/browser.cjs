const { WebContentsView, session, shell } = require('electron');
const { randomUUID } = require('node:crypto');

function allowed(value) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    !url.username &&
    !url.password &&
    (url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
  );
}

const month = 30 * 24 * 3600;
let kept;
/** The profile of the browser. A sign-in lasts until the site ends it, also one meant to end with the window. */
function keptProfile() {
  if (kept) return kept;
  kept = session.fromPartition('persist:browser', { cache: false });
  kept.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  kept.setPermissionCheckHandler(() => false);
  kept.on('will-download', (e) => e.preventDefault());
  kept.cookies.on('changed', async (_e, cookie, _cause, removed) => {
    if (removed || !cookie.session) return;
    const { name, value, domain, hostOnly, path, secure, httpOnly, sameSite } = cookie;
    const url = (secure ? 'https://' : 'http://') + domain.replace(/^\./, '') + path;
    try {
      // The site can have taken it back or replaced it meanwhile.
      const now = await kept.cookies.get({ url, name });
      if (!now.some((one) => one.session && one.value === value && one.domain === domain && one.path === path)) return;
      await kept.cookies.set({ url, name, value, ...(!hostOnly && { domain }), path, secure, httpOnly, sameSite, expirationDate: Date.now() / 1000 + month });
    } catch {
      // It then ends with the window, as the site meant it to.
    }
  });
  return kept;
}
/** The address itself, or over https where a site leads through http. */
function secured(value) {
  const url = new URL(value);
  if (url.protocol === 'http:' && !url.port && !allowed(value)) url.protocol = 'https:';
  return allowed(url.href) ? url.href : undefined;
}

/** `own` is given the links out of a project's page first, and says whether it took one. */
function browser(win, notify, page = false, own) {
  let view, rect, profile, origin, local;
  function layout(next) {
    if (!next || ![next.x, next.y, next.width, next.height].every(Number.isFinite)) return;
    rect = next;
    if (!view) return;
    const [width, height] = win.getContentSize();
    const scale = win.webContents.zoomFactor;
    const dip = (n) => Math.round(n * scale);
    const x = dip(Math.max(page ? 0 : 320, rect.x)),
      y = dip(Math.max(page ? 44 : 48, rect.y));
    if (view.webContents.zoomFactor !== scale) view.webContents.setZoomFactor(scale);
    view.setVisible(rect.width > 0 && rect.height > 0);
    if (!rect.width || !rect.height) return;
    view.setBounds({
      x,
      y,
      width: Math.max(0, Math.min(width - x, dip(rect.x + rect.width) - x)),
      height: Math.max(0, Math.min(height - y, dip(rect.y + rect.height) - y)),
    });
  }
  function close() {
    if (!view) return;
    const old = view;
    view = null;
    local = undefined;
    win.contentView.removeChildView(old);
    old.webContents.close();
  }
  function create() {
    // A page of the project gets a profile that ends with it. Neither receives the shell preload.
    if (!page) profile = keptProfile();
    else if (!profile) {
      profile = session.fromPartition('preview-' + randomUUID(), { cache: false });
      // A page of the project may put text on the clipboard, and nothing else.
      const may = (permission, from) =>
        permission === 'clipboard-sanitized-write' && URL.canParse(from) && new URL(from).origin === origin;
      profile.setPermissionRequestHandler((_wc, permission, done, { requestingUrl }) => done(may(permission, requestingUrl)));
      profile.setPermissionCheckHandler((_wc, permission, from) => may(permission, from));
      profile.on('will-download', (e) => e.preventDefault());
    }
    view = new WebContentsView({
      webPreferences: {
        session: local?.profile ?? profile,
        zoomFactor: win.webContents.zoomFactor,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        navigateOnDragDrop: false,
        safeDialogs: true,
        devTools: false,
      },
    });
    const wc = view.webContents;
    // A link out of the project's own page goes to the browser of the person.
    const outside = (url) => {
      if (page && allowed(url) && url.startsWith('https:') && !own?.(url)) void shell.openExternal(url).catch(() => {});
    };
    wc.setWindowOpenHandler(({ url }) => {
      outside(url);
      // There is one view, so what asks for a window of its own opens here.
      const next = !page && !local && URL.canParse(url) && secured(url);
      if (next) wc.loadURL(next).catch(() => {});
      return { action: 'deny' };
    });
    let upgraded;
    function upgrade(event) {
      event.preventDefault();
      const next = event.isMainFrame && !page && !local && secured(event.url);
      if (!next) return;
      // A site that leads back to http would go round for ever.
      if (next === upgraded) return notify({ type: 'error', text: 'This page is not available over HTTPS.' });
      upgraded = next;
      wc.loadURL(next).catch(() => {});
    }
    wc.on('will-navigate', (event) => {
      if (local && new URL(event.url).origin !== local.origin) return event.preventDefault();
      if (page && event.isMainFrame && new URL(event.url).origin !== origin) {
        event.preventDefault();
        outside(event.url);
      } else if (!allowed(event.url)) upgrade(event);
    });
    wc.on('will-redirect', (event) => {
      if (!event.isMainFrame) return;
      if ((local && new URL(event.url).origin !== local.origin) || (page && new URL(event.url).origin !== origin)) event.preventDefault();
      else if (!allowed(event.url)) upgrade(event);
    });
    const update = () => {
      if (view?.webContents !== wc || wc.isDestroyed()) return;
      if (page) return;
      notify({
        type: 'navigation',
        url: wc.getURL(),
        back: wc.navigationHistory.canGoBack(),
        forward: wc.navigationHistory.canGoForward(),
        loading: wc.isLoading(),
      });
    };
    for (const event of ['did-navigate', 'did-navigate-in-page', 'did-start-loading', 'did-stop-loading'])
      wc.on(event, update);
    let tries = 0;
    wc.on('did-finish-load', () => {
      tries = 0;
      upgraded = undefined;
      layout(rect);
    });
    wc.on('did-fail-load', (_e, code, desc, _url, main) => {
      // Its server may only just be starting.
      if (page && main && code !== -3 && tries++ < 5) setTimeout(() => !wc.isDestroyed() && wc.reload(), 1000);
      if (main && code !== -3) upgraded = undefined;
      if (main && code !== -3 && view?.webContents === wc) notify({ type: 'error', text: desc });
    });
    win.contentView.addChildView(view);
    view.setVisible(false);
    layout(rect);
    return wc;
  }
  function act(action, url) {
    if (action === 'close') return close();
    if (action === 'go') {
      if (typeof url !== 'string' || !allowed(url)) throw Error('Enter an HTTPS or local HTTP address.');
      if (local && new URL(url).origin !== local.origin) close();
      if (page) origin = new URL(url).origin;
      const wc = view?.webContents ?? create();
      wc.loadURL(url).catch(() => {}); // did-fail-load reports top-level errors.
      return;
    }
    const wc = view?.webContents;
    if (!wc) return;
    if (action === 'back') wc.navigationHistory.goBack();
    if (action === 'forward') wc.navigationHistory.goForward();
    if (action === 'reload') wc.reload();
  }
  // Only the embedding application can provide a private session. The renderer has no access to it.
  async function openLocal(url, isolated) {
    const target = new URL(url);
    if (!isolated || page || !allowed(url) || target.protocol !== 'https:' || target.hostname !== 'localhost')
      throw Error('Expected a local HTTPS preview.');
    if (local?.profile !== isolated || local.origin !== target.origin) close();
    local = { profile: isolated, origin: target.origin };
    const wc = view?.webContents ?? create();
    notify({ type: 'show-preview' });
    await wc.loadURL(url);
    return wc;
  }
  return { layout, act, close, openLocal };
}
module.exports = { browser, allowed, keptProfile };
