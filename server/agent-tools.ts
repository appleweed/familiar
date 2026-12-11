// Tools added to the ones the agent already has, without touching this server's code.
//
// Each is a folder directly under agent-tools/ holding a tool.mjs, whose default export is a
// function that is handed a small kit and registers one or more tools with it. There are two
// such places, as for characters: the folder that comes with the app, and an agent-tools folder
// beside the settings, where a person can add their own. See docs/agent-tools.md.
//
// Unlike a game or an app, which runs in a closed frame, a tool is code that runs here, in this
// server, with everything this program can reach on the computer. It is loaded only from those
// folders, never from anything an agent or a page names.
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { Hub } from './hub.js';

const APP = fileURLToPath(new URL('../', import.meta.url));
/** Beside the settings first, so a tool folder there replaces one of the same name that came with the app. */
const DIRS = [
  ...new Set([
    resolve('agent-tools'),
    join(APP, 'agent-tools'),
    // Tools that belong to an official build and are not part of the public project.
    ...(process.env.FAMILIAR_EXTRAS === '0' ? [] : [join(APP, 'private', 'agent-tools'), join(APP, 'dist-private', 'agent-tools')]),
  ]),
];
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

type Reply = { content: { type: 'text'; text: string }[]; isError?: true };
const text = (value: string, isError = false): Reply => ({
  content: [{ type: 'text' as const, text: value }],
  ...(isError ? { isError: true as const } : {}),
});

/** What a tool.mjs is handed. */
export interface ToolKit {
  /** Registers a tool. The handler is given the checked input and returns what the agent is told: a string, or text(). */
  tool(
    name: string,
    about: { title?: string; description: string; input?: Record<string, unknown> },
    handler: (input: Record<string, unknown>) => unknown,
  ): void;
  /** zod, for describing the input. */
  z: typeof z;
  /** A plain-text reply; pass true as the second argument to mark it as an error. */
  text: typeof text;
  /** This server's link to the window: panels, objects, effects, speech. It is the app's own, and may change between versions. */
  hub: Hub;
}

type Setup = (kit: ToolKit) => unknown;
const told = new Set<string>();
const once = (message: string): void => {
  if (told.has(message)) return;
  told.add(message);
  console.log(`[agent-tools] ${message}`);
};

/** Every tool folder there is, by name: the first place that has one wins. */
function folders(): Map<string, string> {
  const found = new Map<string, string>();
  for (const dir of DIRS) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name, 'tool.mjs');
      if (entry.isDirectory() && ID.test(entry.name) && !found.has(entry.name) && existsSync(file)) found.set(entry.name, file);
    }
  }
  return found;
}

/** Adds every tool found to a server that already has the built-in ones. A tool that fails is left out and reported; the rest go on. */
export async function addAgentTools(server: McpServer, hub: Hub): Promise<void> {
  for (const [id, file] of [...folders()].sort(([a], [b]) => a.localeCompare(b))) {
    const names: string[] = [];
    const kit: ToolKit = {
      z,
      text,
      hub,
      tool(name, about, handler) {
        server.registerTool(
          name,
          { title: about.title, description: about.description, inputSchema: (about.input ?? {}) as Record<string, z.ZodType> },
          async (input: Record<string, unknown>) => {
            try {
              const result = await handler(input);
              return typeof result === 'string' ? text(result) : (result as Reply);
            } catch (err) {
              return text(err instanceof Error ? err.message : String(err), true);
            }
          },
        );
        names.push(name);
      },
    };
    try {
      const setup = ((await import(pathToFileURL(file).href)) as { default?: Setup }).default;
      if (typeof setup !== 'function') throw new Error('tool.mjs has no default export that is a function');
      await setup(kit);
      once(`${id}: ${names.join(', ') || 'no tools'}  (${file})`);
    } catch (err) {
      once(`${id} was left out: ${err instanceof Error ? err.message : String(err)}  (${file})`);
    }
  }
}
