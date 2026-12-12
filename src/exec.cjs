const { execFile } = require("node:child_process");
const invoke = require("node:util").promisify(execFile);

async function cli(args, input) {
  const pending = invoke(process.env.UTH_BIN, ["--json", "--full", ...args], {
    maxBuffer: 16 * 1024 * 1024,
  });
  // Keep MCP arguments out of process listings and command length limits.
  pending.child.stdin.on("error", error => {
    if (error.code !== "EPIPE") pending.child.kill();
  });
  pending.child.stdin.end(input);
  const { stdout } = await pending;
  return JSON.parse(stdout);
}

const catalog = Object.fromEntries(
  ["search", "grep", "show", "describe", "run"].map(name => [
    name, (...args) => cli([name, ...args]),
  ])
);
catalog.call = (id, input = {}) => cli(["call", id, "-"], JSON.stringify(input));

catalog.docs = query => cli(["docs","search",query]);
const AsyncFunction = (async () => {}).constructor;
const code = require("node:fs").readFileSync(0, "utf8");
new AsyncFunction("catalog", code)(catalog).then(value => {
  if (value !== undefined) console.log(JSON.stringify(value));
}).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
