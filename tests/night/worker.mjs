// One simulated device process. Reads JSON commands (one per line) on stdin and answers on stdout.
import { runnerImport } from 'vite';
import readline from 'node:readline';

const root = process.cwd();
const { module } = await runnerImport('/tests/night/client.ts', {
  root,
  logLevel: 'error',
  resolve: {
    alias: [
      { find: /^firebase\/database$/, replacement: root + '/tests/night/emu-database.ts' },
      { find: /^firebase\/auth$/, replacement: root + '/tests/night/emu-auth.ts' },
    ],
  },
});

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const msg = JSON.parse(line);
  try {
    const result = await module.handle(msg.cmd, msg.args ?? {});
    process.stdout.write(JSON.stringify({ id: msg.id, ok: true, result: result ?? null }) + '\n');
  } catch (e) {
    process.stdout.write(JSON.stringify({ id: msg.id, ok: false, error: String(e && e.message ? e.message : e) }) + '\n');
  }
}
process.exit(0);
