// MCP endpoint: exposes the avatar to any agent as two tools, speak and listen.
// Stateless: every HTTP request gets its own server and transport, and the
// shared conversation state lives in the Hub.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { AvatarUnavailable, type Hub } from './hub.js';

// Mirrors EXPRESSIONS in src/face.ts, which holds the matching face presets.
const EXPRESSIONS = ['neutral', 'happy', 'surprised', 'concerned', 'curious', 'thinking'] as const;

// Kept under a minute so one call stays inside typical MCP tool time limits.
const DEFAULT_WAIT_SECONDS = 45;
const MAX_WAIT_SECONDS = 55;

const text = (value: string, isError = false) => ({
  content: [{ type: 'text' as const, text: value }],
  ...(isError ? { isError: true } : {}),
});

const failure = (err: unknown) => {
  if (err instanceof AvatarUnavailable) return text(err.message, true);
  return text(`Avatar error: ${err instanceof Error ? err.message : String(err)}`, true);
};

/** Tells the agent when the person closed a panel themselves, so it does not refer to something gone. */
const withPanelNote = (hub: Hub, message: string) => {
  const gone = hub.takeDismissed();
  return gone.length ? `${message}\n(The person closed the ${gone.join(' and ')} panel.)` : message;
};

const silence = (hub: Hub, seconds: number) =>
  hub.micMuted
    ? '(The person has muted their microphone, probably to talk to someone else. Call listen to keep waiting, and ' +
      'do not speak until they unmute and say something.)'
    : `(No one spoke for ${seconds} seconds. Call listen to keep waiting, or end the conversation if the person has left.)`;

function buildServer(hub: Hub): McpServer {
  const server = new McpServer({ name: 'claudetalk', version: '0.1.0' });

  server.registerTool(
    'speak',
    {
      title: 'Speak through the avatar',
      description:
        'Says text aloud through the on-screen character, then by default waits for the person to answer and returns ' +
        'what they said. This is a live voice conversation: write the way people talk. Keep each call to one to three ' +
        'short sentences, with no markdown, lists, code, file paths or symbols that sound odd read aloud. Before doing ' +
        'work that takes more than a few seconds, speak a brief line saying what you are about to do with ' +
        'wait_for_reply set to false, do the work, then speak the result.',
      inputSchema: {
        text: z.string().min(1).max(1200).describe('The words to say aloud.'),
        expression: z
          .enum(EXPRESSIONS)
          .optional()
          .describe(
            'The look on the character\'s face while saying this (default neutral). Match it to the words and vary it ' +
              'across the conversation, the way a person\'s face changes as they talk.',
          ),
        wait_for_reply: z
          .boolean()
          .optional()
          .describe('Wait for the person to answer and return it (default true). Set false to speak and carry on working.'),
        wait_seconds: z
          .number()
          .min(1)
          .max(MAX_WAIT_SECONDS)
          .optional()
          .describe(`How long to wait for an answer (default ${DEFAULT_WAIT_SECONDS}).`),
      },
    },
    async ({ text: words, expression, wait_for_reply, wait_seconds }, extra) => {
      try {
        const outcome = await hub.speak(words, expression, extra.signal);
        if (wait_for_reply === false && !outcome.interrupted) return text('Spoken.');
        const seconds = wait_seconds ?? DEFAULT_WAIT_SECONDS;
        const reply = await hub.listen(seconds * 1000, extra.signal);
        if (outcome.interrupted) {
          return text(
            reply
              ? `The person interrupted you before you finished and said: "${reply}"`
              : 'The person interrupted you before you finished, but nothing clear was heard. Ask them to repeat.',
          );
        }
        return text(withPanelNote(hub, reply ? `The person said: "${reply}"` : silence(hub, seconds)));
      } catch (err) {
        return failure(err);
      }
    },
  );

  server.registerTool(
    'show_panel',
    {
      title: 'Show an information panel',
      description:
        'Opens a pop-up window beside the character for things better seen than heard: a list, steps, numbers, a ' +
        'comparison, a short code or command snippet, a name or link to copy. The character turns to look at it. Use ' +
        'it at your discretion while talking, say aloud what it is ("I have put the three options on your right"), ' +
        'and do not read it out word for word. Calling it again for the same side replaces that panel. There is one ' +
        'panel per side; close each with hide_panel once the conversation has moved on.',
      inputSchema: {
        side: z.enum(['left', 'right']).describe("Which side of the character, from the viewer's point of view."),
        title: z.string().max(80).optional().describe('Short heading for the panel. Leave out for a bare note.'),
        content: z
          .string()
          .min(1)
          .max(4000)
          .describe(
            'What to display, as light Markdown: paragraphs, "- " bullets, "1. " steps, "## " subheadings, ' +
              '"| a | b |" tables, **bold**, inline code in backticks and fenced code blocks. Keep it scannable: a few lines, not an essay.',
          ),
      },
    },
    async ({ side, title, content }) => {
      try {
        hub.showPanel(side, title, content);
        return text(`Panel shown on the ${side}.`);
      } catch (err) {
        return failure(err);
      }
    },
  );

  server.registerTool(
    'hide_panel',
    {
      title: 'Close an information panel',
      description: 'Closes the pop-up panel on one side, or all of them. Do this when what it shows is no longer being discussed.',
      inputSchema: {
        side: z.enum(['left', 'right', 'all']).optional().describe('Which panel to close (default all).'),
      },
    },
    async ({ side }) => {
      try {
        const closed = hub.hidePanel(side ?? 'all');
        return text(closed.length ? `Closed: ${closed.join(', ')}.` : 'No panel was open there.');
      } catch (err) {
        return failure(err);
      }
    },
  );

  server.registerTool(
    'listen',
    {
      title: 'Listen to the person',
      description:
        'Waits for the person to say something and returns the transcript. Use it to start a conversation without ' +
        'speaking first, or to keep waiting after a silence. Transcripts come from speech recognition and may contain ' +
        'misheard words; if something makes no sense, ask.',
      inputSchema: {
        wait_seconds: z
          .number()
          .min(1)
          .max(MAX_WAIT_SECONDS)
          .optional()
          .describe(`How long to wait (default ${DEFAULT_WAIT_SECONDS}).`),
      },
    },
    async ({ wait_seconds }, extra) => {
      try {
        const seconds = wait_seconds ?? DEFAULT_WAIT_SECONDS;
        const heard = await hub.listen(seconds * 1000, extra.signal);
        return text(withPanelNote(hub, heard ? `The person said: "${heard}"` : silence(hub, seconds)));
      } catch (err) {
        return failure(err);
      }
    },
  );

  return server;
}

const jsonRpcError = (res: ServerResponse, status: number, message: string) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }));
};

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 1_000_000) throw new Error('Request too large.');
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

export async function handleMcp(hub: Hub, req: IncomingMessage, res: ServerResponse): Promise<void> {
  // Local use only. A web page in the person's browser must not be able to drive
  // the avatar: refuse browser-originated requests and rebinding tricks.
  const origin = req.headers.origin;
  if (!LOCAL_HOST.test(req.headers.host ?? '') || (origin && !LOCAL_HOST.test(origin.replace(/^https?:\/\//, '')))) {
    jsonRpcError(res, 403, 'Forbidden.');
    return;
  }
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    jsonRpcError(res, 405, 'Method not allowed.');
    return;
  }

  let body: unknown;
  try {
    body = await readJson(req);
  } catch {
    jsonRpcError(res, 400, 'Invalid JSON body.');
    return;
  }

  const server = buildServer(hub);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}
