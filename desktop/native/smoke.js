(() => {
  const log = (...args) => window.ipc.postMessage(JSON.stringify({ op: 'smoke', args }));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, name) => {
    const limit = performance.now() + 4500;
    while (!fn()) {
      if (performance.now() > limit) throw Error(name + ' ' + document.getElementById('state')?.innerText);
      await wait(20);
    }
  };
  window.addEventListener('error', (e) => log('error', e.message));
  window.addEventListener('unhandledrejection', (e) => log('error', String(e.reason)));
  window.addEventListener('load', async () => {
    try {
      log('loaded');
      const m = await import(new URL('./panes.js', document.baseURI).href);
      const click = (id) => document.getElementById(id).click();
      const text = () => {
        const t = m.term,
          b = t.buffer.active;
        return Array.from({ length: t.rows }, (_, i) =>
          b.getLine(b.length - t.rows + i)?.translateToString(true),
        ).join('\n');
      };
      await until(() => m.active?.id && !document.body.inert, 'shell');
      log('shell');
      if (m.active.name === 'persistent') {
        await until(() => text().includes('PERSIST_READY'), 'persistent output');
        if (text().includes('RECONNECTED')) throw Error('unexpected prior input');
        if (text().includes('FIRST_WINDOW')) {
          workspace.input(m.active.id, 'b');
          await until(() => text().includes('RECONNECTED'), 'reconnected');
        } else {
          workspace.input(m.active.id, 'a');
          await until(() => text().includes('FIRST_WINDOW'), 'first window');
          click('dismiss');
          await until(() => !m.active, 'detach');
          await until(() => document.querySelector('#sessions [data-name=persistent]'), 'live after detach');
        }
        log('done', true);
        return;
      }
      if (m.active.name === 'shell-2') {
        if (
          document.querySelectorAll('.tab[hidden] .right .down .pane').length !== 2 ||
          document.querySelectorAll('.pane').length !== 4 ||
          document.getElementById('url').value
        )
          throw Error('restore');
        log('restored');
        log('done', true);
        return;
      }
      if (m.active.name === 'watch') {
        if (
          document.querySelectorAll('.tab[hidden] .right .down .pane').length !== 2 ||
          document.querySelectorAll('.pane').length !== 4
        )
          throw Error('layout');
        click('save');
        await until(() => document.getElementById('state').textContent.startsWith('Saved'), 'save');
        log('layout');
      } else document.querySelector('#panels .row[data-name=watch] button').click();
      await until(() => m.active?.name === 'watch' && text().includes('READY'), 'ready');
      await until(() => document.querySelector('#panels .activity')?.textContent === 'Open', 'panel');
      if (document.querySelector('#actions .row')) throw Error('duplicate action');
      for (const expected of ['Failed', 'Ready']) {
        document.querySelector('#panels .probe').click();
        await until(
          () => document.querySelector('#panels .probe')?.textContent === expected,
          'probe ' + expected,
        );
      }
      document.querySelector('#layout-checks button').click();
      await until(
        () => document.querySelector('#layout-checks output')?.textContent === 'watch · Ready',
        'layout check',
      );
      if (!document.querySelector('#panels .activity').title.startsWith('Open existing session · watch'))
        throw Error('session label');
      log('readiness');
      click('commands');
      const query = document.getElementById('query');
      query.value = 'session watch';
      query.dispatchEvent(new Event('input'));
      if (document.querySelectorAll('#matches button').length !== 1) throw Error('command filtering');
      query.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      if (document.getElementById('palette').open || m.active.name !== 'watch')
        throw Error('palette selection');
      await wait(300);
      const samples = [];
      const press = (key) => {
        m.term.focus();
        document.activeElement.dispatchEvent(
          new KeyboardEvent('keydown', { key, keyCode: key.toUpperCase().charCodeAt(0), bubbles: true, cancelable: true }),
        );
      };
      const raf = () => new Promise((resolve) => requestAnimationFrame(resolve));
      for (let n = 1; n <= 10; n++) {
        if (n === 10) {
          press('s');
          await until(() => text().includes('stream-9'), 'start stream');
        }
        const start = performance.now();
        press(n === 9 ? 'b' : 'p');
        const marker = (n === 10 ? 'stream-' : 'ack-') + n;
        while (true) {
          const t = m.term,
            b = t.buffer.active;
          let seen = false;
          for (let i = Math.max(0, b.cursorY - 3); i <= b.cursorY; i++)
            if (
              b
                .getLine(b.length - t.rows + i)
                ?.translateToString(true)
                .includes(marker)
            )
              seen = true;
          if (seen) break;
          if (performance.now() - start > 5000) throw Error(marker);
          await raf();
        }
        await raf();
        samples.push(Math.round(performance.now() - start));
      }
      if (text().includes('stream-end')) throw Error('stalled');
      await until(() => text().includes('stream-end'), 'stream');
      log('timing', samples);
      await wait(400);
      const cols = m.term.cols;
      click('sidebar');
      await until(() => m.term.cols > cols, 'collapse sidebar');
      click('sidebar');
      await until(() => m.term.cols === cols, 'restore sidebar');
      click('close');
      await until(() => m.term.cols > cols, 'expand');
      await wait(500);
      log('closed');
      click('right');
      await until(() => m.active?.id && m.active.name === 'shell-2', 'right');
      workspace.input(m.active.id, 'echo RIGHT_OK\r');
      await until(() => text().includes('RIGHT_OK'), 'right output');
      click('down');
      await until(() => m.active?.id && m.active.name === 'shell-3', 'down');
      workspace.input(m.active.id, 'echo DOWN_OK\r');
      await until(() => text().includes('DOWN_OK'), 'down output');
      if (text().includes('RIGHT_OK')) throw Error('cross-talk');
      if (getComputedStyle(m.active.el).outlineStyle !== 'solid') throw Error('missing pane highlight');
      const narrow = m.term.cols;
      click('zoom');
      await until(() => m.term.cols > narrow, 'zoom');
      click('zoom');
      await until(() => m.term.cols === narrow, 'restore');
      log('split');
      await wait(400);
      log('done', true);
    } catch (e) {
      log('done', false, String(e));
    }
  });
})();
