import assert from 'node:assert/strict';
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { type LoadResult, runLoad } from '../../src/demo/load.ts';
import { createLab, effects, type Lab, until } from '../helpers.ts';

const SECRET = 'failure-test';

export interface Rig {
  lab: Lab;
  /** Starts a real process that uses this test's own topic, schema and bucket. */
  start(entry: 'intake' | 'worker'): Promise<ChildProcess>;
  /** Sends load until `during` has finished. */
  loadWhile(during: () => Promise<void>): Promise<LoadResult>;
  /** Waits for the backlog to clear, then compares what was accepted with what took effect. */
  assertExactlyOnce(result: LoadResult, timeoutMs?: number): Promise<void>;
  close(): Promise<void>;
}

export async function createRig(): Promise<Rig> {
  const lab = await createLab({ log: true });
  const port = await freePort();
  const sourcesFile = join(tmpdir(), `${lab.name}.json`);
  writeFileSync(
    sourcesFile,
    JSON.stringify({ [lab.name]: { scheme: 'github', secrets: [SECRET] } }),
  );
  const children: ChildProcess[] = [];
  const env = {
    ...process.env,
    PORT: String(port),
    TOPIC: lab.name,
    CONSUMER: lab.name,
    S3_BUCKET: lab.name.replace('_', '-'),
    SOURCES_FILE: sourcesFile,
    PGOPTIONS: `-c search_path=${lab.name}`,
  };

  return {
    lab,
    async start(entry) {
      const child = spawn(process.execPath, [`src/${entry}/main.ts`], {
        env,
        stdio: ['ignore', 'ignore', 'inherit'],
      });
      children.push(child);
      if (entry === 'intake') {
        const healthy = () =>
          fetch(`http://127.0.0.1:${port}/healthz`).then(
            (r) => r.ok,
            () => false,
          );
        await until(healthy, 10_000);
      }
      return child;
    },
    async loadWhile(during) {
      const stop = new AbortController();
      const url = `http://127.0.0.1:${port}/webhooks/${lab.name}`;
      const load = runLoad({ url, secret: SECRET, concurrency: 50 }, stop.signal);
      try {
        await during();
      } finally {
        stop.abort();
      }
      return load;
    },
    async assertExactlyOnce({ accepted, statuses, repeats }, timeoutMs = 60_000) {
      const missing = async () => {
        const seen = await effects(lab.pool, lab.name);
        return [...accepted].filter((id) => !seen.has(id)).length;
      };
      await until(async () => (await missing()) === 0, timeoutMs).catch(async () => {
        assert.fail(`${await missing()} of ${accepted.size} accepted events had no effect`);
      });
      // Let anything still unread reach the workers before looking for second effects.
      await new Promise((r) => setTimeout(r, 2_000));
      const twice = [...(await effects(lab.pool, lab.name)).values()].filter((n) => n > 1).length;
      assert.equal(twice, 0, `${twice} events took effect more than once`);
      console.log(
        JSON.stringify({ accepted: accepted.size, repeats, statuses, missing: 0, twice }),
      );
    },
    async close() {
      for (const child of children) await kill(child);
      await lab.close();
    },
  };
}

/** Ends a process at once, with no chance to clean up. */
export async function kill(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const gone = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGKILL');
  await gone;
}

export async function compose(...args: string[]): Promise<void> {
  await promisify(execFile)('docker', ['compose', ...args], { timeout: 90_000 });
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address() as { port: number };
  await new Promise((r) => server.close(r));
  return port;
}
