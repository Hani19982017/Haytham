// Smart Advisor's voice from Azure AI Speech (AZURE_SPEECH_KEY + AZURE_SPEECH_REGION).
// A small local server stands in for Azure: no network, no real key.
import http from 'http';
import type { AddressInfo } from 'net';
import { aiSettings } from '../assistant/config.js';
import { azureSsml } from '../assistant/providers/azure.js';
import { synthesize, serverVoiceReady } from '../assistant/speech.js';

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

const KEYS = ['AZURE_SPEECH_KEY', 'AZURE_SPEECH_REGION', 'AZURE_SPEECH_ENDPOINT', 'AZURE_SPEECH_VOICE', 'GEMINI_API_KEY', 'AI_API_KEY', 'ANTHROPIC_API_KEY', 'AI_VOICE'];
const clearEnv = () => KEYS.forEach(k => delete process.env[k]);

// ---------------------------------------------------------------- settings
clearEnv();
process.env.AZURE_SPEECH_KEY = 'azure-test-key';
process.env.AZURE_SPEECH_REGION = 'West Europe';
let s = aiSettings();
assert(s.azureSpeech?.region === 'westeurope', 'the region as shown in the portal ("West Europe") becomes westeurope');
assert(s.azureSpeech?.voiceAr === 'ar-SA-HamedNeural', 'the default Arabic voice is Hamed, a male voice for Modern Standard Arabic');
assert(s.provider === 'local', 'a voice key alone does not change who answers the chat');
delete process.env.AZURE_SPEECH_REGION;
assert(!aiSettings().azureSpeech, 'without a region the Azure voice is not used');

const ssml = azureSsml('معدلك <2> & "ممتاز"', 'ar-SA-HamedNeural');
assert(ssml.includes('xml:lang="ar-SA"') && ssml.includes('<voice name="ar-SA-HamedNeural">') && ssml.includes('&lt;2&gt; &amp; &quot;'), 'the SSML names the voice and its locale, and escapes the text');

// ---------------------------------------------------------------- a stand-in Azure
type Seen = { headers: http.IncomingHttpHeaders; body: string };
const seen: Seen[] = [];
let reply: 'ok' | 'refuse' = 'ok';
const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', c => chunks.push(c));
  req.on('end', () => {
    seen.push({ headers: req.headers, body: Buffer.concat(chunks).toString() });
    if (reply === 'refuse' || req.headers['ocp-apim-subscription-key'] !== 'azure-test-key') {
      res.writeHead(401);
      return res.end('Unauthorized');
    }
    res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
    res.end(Buffer.concat([Buffer.from('ID3'), Buffer.alloc(3000, 7)]));
  });
});

async function main() {
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  clearEnv();
  process.env.AZURE_SPEECH_KEY = 'azure-test-key';
  process.env.AZURE_SPEECH_ENDPOINT = `http://127.0.0.1:${(server.address() as AddressInfo).port}/cognitiveservices/v1`;

  assert(serverVoiceReady(), 'with an Azure key the server makes the voice');
  const out = await synthesize('معدلك واحد فاصلة ثمانية وسبعون.', 'ar');
  assert(!!out && out.engine === 'azure' && out.mime === 'audio/mpeg' && out.audio.length > 1000, 'the Arabic answer is spoken by Azure (mp3)');
  const h = seen[0]?.headers || {};
  assert(h['content-type'] === 'application/ssml+xml' && String(h['x-microsoft-outputformat']).includes('mp3'), 'Azure is asked for mp3 from SSML');
  assert(seen[0]?.body.includes('ar-SA-HamedNeural') && seen[0]?.body.includes('معدلك واحد فاصلة'), 'the request carries the male Arabic voice and the text');

  const en = await synthesize('Your GPA is one point seven eight.', 'en');
  assert(!!en && seen[seen.length - 1].body.includes('en-US-AndrewNeural'), 'English answers use an English male voice');

  const again = await synthesize('معدلك واحد فاصلة ثمانية وسبعون.', 'ar');
  assert(again?.engine === 'cache' && seen.length === 2, 'the same sentence is not sent twice (cached)');

  reply = 'refuse';
  const refused = await synthesize('جملة جديدة لم تُقرأ من قبل.', 'ar');
  assert(refused === null, 'when Azure refuses the key, the browser voice is used (no audio from the server)');
  assert(!serverVoiceReady(), 'a refused key is skipped for a while instead of slowing every reply');

  server.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
}

main().catch(err => {
  console.error(err);
  server.close();
  process.exit(1);
});
