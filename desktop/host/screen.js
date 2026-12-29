// What a host and a window have to do alike, for the same picture on both. Read by Node.js and by the page.

export const [BACKGROUND, FOREGROUND, CURSOR] = ['#101217', '#d9dfe6', '#aabaff'];
// prettier-ignore
const NAMED = ['#2e3436', '#cc0000', '#4e9a06', '#c4a000', '#3465a4', '#75507b', '#06989a', '#d3d7cf', '#555753', '#ef2929', '#8ae234', '#fce94f', '#729fcf', '#ad7fa8', '#34e2e2', '#eeeeec'];

/**
 * One of the 256 colours, as xterm.js draws them when it is told no others.
 * @param {number} n
 * @returns {string | undefined}
 */
export function numbered(n) {
  if (!Number.isInteger(n) || n < 0 || n > 255) return undefined;
  if (n < 16) return NAMED[n];
  const levels =
    n < 232
      ? [36, 6, 1].map((part) => [0, 95, 135, 175, 215, 255][Math.floor((n - 16) / part) % 6] ?? 0)
      : Array(3).fill(8 + (n - 232) * 10);
  return `#${levels.map((level) => level.toString(16).padStart(2, '0')).join('')}`;
}

/** With the line of the cursor, a narrower screen wraps it as the console does. Otherwise its end is cut off. */
export const LINES = { scrollback: 5000, reflowCursorLine: true, allowProposedApi: true };

/**
 * Of a row that goes on in the next, all cells that hold a character; of the last one also the empty ones.
 * @param {import('@xterm/headless').IBuffer} buffer
 * @param {number} row
 */
function cells(buffer, row) {
  const line = /** @type {import('@xterm/headless').IBufferLine} */ (buffer.getLine(row));
  const goesOn = buffer.getLine(row + 1)?.isWrapped ?? false;
  /** @type {number[]} */
  const all = [];
  for (let x = 0; x < line.length; x++) {
    const cell = /** @type {import('@xterm/headless').IBufferCell} */ (line.getCell(x));
    // The second half of a wide one, or the place at the end where a wide one had no room.
    if (cell.getWidth() === 0 || (goesOn && x === line.length - 1 && cell.getChars() === '')) continue;
    all.push(x);
  }
  return all;
}

/**
 * Changes the size, and keeps the cursor at the character it is at. When lines wrap anew, xterm.js leaves it
 * in its old column, while the console moves it: what is typed next would then be drawn elsewhere.
 * @param {Pick<import('@xterm/headless').Terminal, 'cols' | 'buffer' | 'registerMarker' | 'resize'>} terminal
 * @param {number} cols
 * @param {number} rows
 */
export function resize(terminal, cols, rows) {
  const buffer = terminal.buffer.active;
  const row = buffer.baseY + buffer.cursorY;
  let first = row;
  while (first > 0 && buffer.getLine(first)?.isWrapped) first--;
  if (cols === terminal.cols || buffer.type !== 'normal' || (first === row && buffer.cursorX < cols))
    return terminal.resize(cols, rows);

  let before = 0;
  for (let y = first; y < row; y++) before += cells(buffer, y).length;
  before += cells(buffer, row).filter((x) => x < buffer.cursorX).length;
  const marker = terminal.registerMarker(first - row);
  terminal.resize(cols, rows);
  const from = marker?.line ?? -1;
  marker?.dispose();
  if (from < 0) return;
  for (let y = from; buffer.getLine(y); y++) {
    const here = cells(buffer, y);
    const goesOn = buffer.getLine(y + 1)?.isWrapped ?? false;
    if (before >= here.length && goesOn) {
      before -= here.length;
      continue;
    }
    // xterm.js has no way to set it that would not wait behind output that is already there. Private, so an
    // update of xterm.js can move it; the test of typing after a change of the width then fails.
    const inside = /** @type {any} */ (terminal)._core._bufferService.buffer;
    inside.x = here[before] ?? cols;
    inside.y = Math.min(Math.max(y - buffer.baseY, 0), rows - 1);
    return;
  }
}
