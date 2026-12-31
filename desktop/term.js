import { Terminal } from './node_modules/@xterm/xterm/lib/xterm.mjs';
import { FitAddon } from './node_modules/@xterm/addon-fit/lib/addon-fit.mjs';
import { Unicode11Addon } from './node_modules/@xterm/addon-unicode11/lib/addon-unicode11.mjs';
import { WebLinksAddon } from './node_modules/@xterm/addon-web-links/lib/addon-web-links.mjs';
import { WebglAddon } from './node_modules/@xterm/addon-webgl/lib/addon-webgl.mjs';
import { BACKGROUND, FOREGROUND, LINES, resize } from './host/screen.js';
export { resize };

const fallback = "'Cascadia Mono', Menlo, Consolas, monospace";
let options = {
  fontFamily: fallback,
  fontSize: 13,
  theme: { background: BACKGROUND, foreground: FOREGROUND, cursor: FOREGROUND },
};
export function terminalStyle({ fontSize, fontFamily, cursorBlink }, light) {
  const colors = light
    ? ['#202637', '#b52438', '#167039', '#865604', '#175db2', '#803da9', '#006a78', '#515a6a',
       '#646e7d', '#cc2842', '#057d4d', '#986100', '#2448ce', '#9936a5', '#007680', '#3b4351']
    : ['#929ba9', '#f08a7c', '#7fc393', '#eeb04f', '#74b0e4', '#c69aee', '#73c9ca', '#d9dfe6',
       '#b4bfce', '#ffaaa1', '#a4e3b2', '#ffd480', '#a1ceff', '#dfb9ff', '#94efef', '#ffffff'];
  const foreground = light ? '#252b36' : FOREGROUND;
  const background = light ? '#ffffff' : BACKGROUND;
  const theme = { background, foreground, cursor: foreground, cursorAccent: background };
  const names = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
  names.forEach((name, i) => {
    theme[name] = colors[i];
    theme['bright' + name[0].toUpperCase() + name.slice(1)] = colors[i + 8];
  });
  const family = fontFamily.trim();
  options = {
    fontSize, cursorBlink, theme,
    fontFamily: (family ? JSON.stringify(family) + ', ' : '') + fallback,
  };
  return options;
}

/** Text for a paste. An escape sequence in it could end the paste early, so that the rest runs as if it were typed. */
// eslint-disable-next-line no-control-regex
export const clean = (text) => text.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '');

/** What a pane draws with. `answered`: what programs ask a terminal is answered elsewhere, once. */
export function createTerminal({ place, input, link, answered }) {
  const open = (event, url) => {
    if (event.ctrlKey || event.metaKey) link(url);
  };
  const terminal = new Terminal({
    ...LINES,
    ...options,
    // The text of such a link can name another address than it opens.
    linkHandler: {
      activate: open,
      hover: (_event, url) => (place.title = url),
      leave: () => (place.title = ''),
    },
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.loadAddon(new Unicode11Addon());
  terminal.unicode.activeVersion = '11';
  terminal.loadAddon(new WebLinksAddon(open));
  terminal.open(place);
  try {
    const webgl = new WebglAddon();
    // Without it, xterm.js draws with the page itself. Chromium takes it from the oldest of many panes.
    webgl.onContextLoss(() => webgl.dispose());
    terminal.loadAddon(webgl);
  } catch {
    // No WebGL here.
  }
  if (answered) {
    const { parser } = terminal;
    for (const id of [
      { final: 'c' },
      { prefix: '>', final: 'c' },
      { final: 'n' },
      { prefix: '?', final: 'n' },
      { intermediates: '$', final: 'p' },
      { prefix: '?', intermediates: '$', final: 'p' },
    ])
      parser.registerCsiHandler(id, () => true);
    parser.registerDcsHandler({ intermediates: '$', final: 'q' }, () => true);
    for (const code of [4, 10, 11, 12]) parser.registerOscHandler(code, (body) => body.includes('?'));
  }
  terminal.onData(input);
  terminal.onBinary(input);
  terminal.attachCustomKeyEventHandler((event) => {
    const { key, shiftKey, altKey } = event;
    const control = event.ctrlKey && !altKey && !event.metaKey;
    if (key === 'Enter' && shiftKey && !event.ctrlKey && !altKey && !event.metaKey) {
      // A new line in what is being written. Claude and Codex both take Alt+Enter for it, which can be told from Enter.
      if (event.type === 'keydown') input('\x1b\r');
      event.preventDefault();
      return false;
    }
    // Left to the page, which then copies or pastes. With nothing selected, Ctrl+C is for the program.
    if (control && key.toLowerCase() === 'c' && (terminal.hasSelection() || shiftKey)) return false;
    if ((control && key.toLowerCase() === 'v') || (key === 'Insert' && shiftKey)) return false;
    return true;
  });
  place.addEventListener('copy', () => setTimeout(() => terminal.clearSelection()));
  // Before xterm.js, which would send the text as it is.
  place.addEventListener(
    'paste',
    (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      const text = clean(event.clipboardData?.getData('text/plain') ?? '');
      if (text) terminal.paste(text);
    },
    { capture: true },
  );
  // What the program calls what it does.
  terminal.onTitleChange((title) => (terminal.said = title));
  return { terminal, fit };
}
