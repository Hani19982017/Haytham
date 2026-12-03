// Smart Advisor with Claude through an Anthropic-compatible gateway
// (ANTHROPIC_API_KEY + ANTHROPIC_BASE_URL). A small local server stands in
// for the gateway: no network, no real key.
import http from 'http';
import type { AddressInfo } from 'net';
import { aiSettings } from '../assistant/config.js';
import { anthropicProvider, rankModels, toMessages, listModels, currentModel } from '../assistant/providers/anthropic.js';
import type { AssistantTool } from '../assistant/types.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string) {
  if (condition) {
    console.log(`✅ PASS: ${name}`);
    passed++;
  } else {
    console.error(`❌ FAIL: ${name}`);
    failed++;
  }
}

// ---------------------------------------------------------------- settings
const saved = { ...process.env };
function withEnv(vars: Record<string, string | undefined>, fn: () => void) {
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_MODEL', 'AI_API_KEY', 'GEMINI_API_KEY', 'AI_PROVIDER']) delete process.env[k];
  Object.assign(process.env, vars);
  try {
    fn();
  } finally {
    process.env = { ...saved };
  }
}
withEnv({ ANTHROPIC_API_KEY: 'sk-gw-test', ANTHROPIC_BASE_URL: 'https://gw.example.com/', GEMINI_API_KEY: 'AIza-test' }, () => {
  const s = aiSettings();
  assert(s.provider === 'anthropic', 'with a Claude key the assistant talks to Claude (before Gemini)');
  assert(s.anthropic?.baseUrl === 'https://gw.example.com' && s.anthropic?.apiKey === 'sk-gw-test', 'the gateway address and key are read as given');
  assert(!!s.gemini, 'a Gemini key stays available for the voice');
});
withEnv({ ANTHROPIC_API_KEY: 'ANTHROPIC_API_KEY=sk-gw-line', ANTHROPIC_BASE_URL: '"https://gw.example.com/v1/messages"' }, () => {
  const s = aiSettings();
  assert(s.anthropic?.apiKey === 'sk-gw-line', 'a whole pasted line "ANTHROPIC_API_KEY=…" still gives the key');
  assert(s.anthropic?.baseUrl === 'https://gw.example.com', 'quotes and a pasted /v1/messages are removed from the address');
});
withEnv({ ANTHROPIC_API_KEY: 'sk-gw-test' }, () => {
  assert(aiSettings().anthropic?.baseUrl === 'https://api.anthropic.com', 'without a gateway address, Anthropic itself is used');
});
withEnv({ ANTHROPIC_API_KEY: 'sk-gw-test', AI_PROVIDER: 'local' }, () => {
  assert(aiSettings().provider === 'local', 'AI_PROVIDER=local still forces the built-in mode');
});

// ---------------------------------------------------------------- messages and models
const msgs = toMessages(
  [
    { role: 'assistant', text: 'أهلاً' },
    { role: 'user', text: 'أ' },
    { role: 'user', text: 'ب' },
    { role: 'assistant', text: 'ج' },
  ],
  'د'
);
assert(msgs[0].role === 'user' && msgs.every((m, i) => i === 0 || m.role !== msgs[i - 1].role), 'history starts with the user and roles alternate');
assert(msgs[0].content === 'أ\n\nب' && msgs[msgs.length - 1].content === 'د', 'two user turns in a row are joined; the new message comes last');
assert(rankModels(['claude-opus-5-5', 'claude-haiku-5-5-20260601', 'claude-sonnet-5-5-20260601'])[0] === 'claude-sonnet-5-5-20260601', 'a dated id of the preferred model is chosen first');
assert(rankModels(['claude-3-haiku', 'gpt-x'])[0] === 'claude-3-haiku', 'an unknown gateway list still gives a Claude model');
assert(rankModels([])[0] === 'claude-sonnet-5-5', 'with no list, the preferred models are tried');

// ---------------------------------------------------------------- a stand-in gateway
type Seen = { url: string; headers: http.IncomingHttpHeaders; body: any };
const seen: Seen[] = [];
let mode: 'normal' | 'bearer' | 'model404' = 'normal';
const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', c => chunks.push(c));
  req.on('end', () => {
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    seen.push({ url: req.url || '', headers: req.headers, body });
    const send = (code: number, obj: unknown) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    const authed = mode === 'bearer' ? req.headers.authorization === 'Bearer sk-gw-test' : req.headers['x-api-key'] === 'sk-gw-test';
    if (!authed) return send(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
    if (req.method === 'GET' && req.url?.startsWith('/v1/models')) {
      return send(200, { data: [{ id: 'claude-haiku-5-5' }, { id: mode === 'model404' ? 'claude-sonnet-5-5-retired' : 'claude-sonnet-5-5' }] });
    }
    if (req.method === 'POST' && req.url === '/v1/messages') {
      if (mode === 'model404' && /retired/.test(body.model)) return send(404, { type: 'error', error: { type: 'not_found_error', message: `model: ${body.model}` } });
      const results = body.messages.flatMap((m: any) => (Array.isArray(m.content) ? m.content.filter((b: any) => b.type === 'tool_result') : []));
      if (!results.length) {
        return send(200, {
          content: [
            { type: 'text', text: 'سأبحث.' },
            { type: 'tool_use', id: 'tu_1', name: 'find_students', input: { max_gpa: 1.5 } },
            { type: 'tool_use', id: 'tu_2', name: 'ui_open_page', input: { page: 'advisor-dashboard' } },
          ],
          stop_reason: 'tool_use',
        });
      }
      const found = JSON.parse(results[0].content);
      return send(200, { content: [{ type: 'text', text: `<reply>وجدتُ **${found.total}** طلاب.</reply><speech>وجدتُ ${found.total} طلاب.</speech>` }], stop_reason: 'end_turn' });
    }
    send(404, { error: { message: 'not here' } });
  });
});

const tools: AssistantTool[] = [
  { name: 'find_students', kind: 'read', roles: 'all', description: 'Find students.', parameters: { type: 'object', properties: { max_gpa: { type: 'number' } } }, label: () => 'x', run: async () => ({}) } as any,
  { name: 'ui_open_page', kind: 'ui', roles: 'all', description: 'Open a page.', parameters: { type: 'object', properties: { page: { type: 'string' } }, required: ['page'] }, label: () => 'x' } as any,
];

async function main() {
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // 1) The usual way: x-api-key, model from the list, two tools in one turn.
  const calls: [string, any][] = [];
  const exec = async (name: string, args: any) => {
    calls.push([name, args]);
    return name === 'find_students' ? { total: 3, students: [] } : { ok: true };
  };
  const p = anthropicProvider({ apiKey: 'sk-gw-test', baseUrl: base });
  const text = await p.chat('SYSTEM PROMPT', [{ role: 'assistant', text: 'مرحباً' }], 'مين معدله أقل من 1.5؟', tools, exec);
  const posts = seen.filter(x => x.url === '/v1/messages');
  assert(text.includes('<reply>وجدتُ **3** طلاب.</reply>'), 'Claude answers after running the tools it asked for');
  assert(calls.map(c => c[0]).join() === 'find_students,ui_open_page' && calls[0][1].max_gpa === 1.5, 'both tool calls run in order with their arguments');
  assert(posts[0].headers['anthropic-version'] === '2023-06-01' && posts[0].headers['x-api-key'] === 'sk-gw-test' && !posts[0].headers.authorization, 'requests carry x-api-key and anthropic-version like the official SDK');
  assert(posts[0].body.system === 'SYSTEM PROMPT' && posts[0].body.tools[0].input_schema?.type === 'object' && posts[0].body.max_tokens > 0, 'system prompt, tools (input_schema) and max_tokens are sent');
  assert(posts[0].body.model === 'claude-sonnet-5-5' && p.model === 'claude-sonnet-5-5', 'the preferred model from the gateway list is used');
  assert(posts[0].body.messages[0].role === 'user', 'the conversation sent to Claude starts with the user');
  const second = posts[1].body.messages;
  const toolTurn = second[second.length - 1];
  assert(
    second[second.length - 2].role === 'assistant' &&
      toolTurn.role === 'user' &&
      toolTurn.content.map((b: any) => b.tool_use_id).join() === 'tu_1,tu_2',
    'tool results go back in one user turn, matched to each tool_use id'
  );
  assert(currentModel({ apiKey: 'sk-gw-test', baseUrl: base }) === 'claude-sonnet-5-5', 'the working model is remembered');

  // 2) A gateway that wants the key as a Bearer token.
  mode = 'bearer';
  seen.length = 0;
  const p2 = anthropicProvider({ apiKey: 'sk-gw-test', baseUrl: base, model: 'claude-haiku-5-5' });
  const t2 = await p2.chat('S', [], 'سؤال', tools, exec);
  assert(t2.includes('<reply>') && seen.some(x => x.headers.authorization === 'Bearer sk-gw-test'), 'a key refused as x-api-key is retried once as a Bearer token');
  assert(seen.filter(x => x.url === '/v1/messages')[0].body.model === 'claude-haiku-5-5', 'ANTHROPIC_MODEL, when set, is used as is');

  // 3) The first model on the list is gone: the next one is tried.
  mode = 'model404';
  seen.length = 0;
  // (localhost instead of 127.0.0.1: a different gateway address, so nothing remembered from above applies)
  const s3 = { apiKey: 'sk-gw-test', baseUrl: base.replace('127.0.0.1', 'localhost') };
  const p3 = anthropicProvider(s3);
  const ids = await listModels(s3);
  const t3 = await p3.chat('S', [], 'سؤال', tools, exec);
  const tried = seen.filter(x => x.url === '/v1/messages').map(x => x.body.model);
  assert(ids.length === 2 && tried[0] === 'claude-sonnet-5-5-retired' && tried.includes('claude-haiku-5-5') && t3.includes('<reply>'), 'a model the gateway refuses is skipped for the next one');

  // 4) A wrong key fails clearly (the assistant then answers in its built-in mode).
  mode = 'normal';
  let status = 0;
  try {
    await anthropicProvider({ apiKey: 'wrong', baseUrl: base, model: 'claude-haiku-5-5' }).chat('S', [], 'سؤال', tools, exec);
  } catch (e: any) {
    status = e.status;
  }
  assert(status === 401, 'a refused key is reported as 401');

  server.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
}

main().catch(err => {
  console.error(err);
  server.close();
  process.exit(1);
});
