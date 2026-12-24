// Turns the Claude Code session files of this project into one HTML page.
// Usage: node scripts/export-chat.ts <sessions-dir> <redactions-file> <output.html>
// The redactions file has one literal term per line. It stays out of the
// repository, because it lists exactly what must not be published.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

interface Block {
  type: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  is_error?: boolean;
  content?: string | Block[];
  source?: { type: string; media_type: string; data: string };
}
interface Entry {
  type: string;
  subtype?: string;
  timestamp?: string;
  isMeta?: boolean;
  content?: string;
  message?: { model?: string; content: string | Block[] };
  attachment?: Record<string, unknown> & { type: string };
}

const [dir, redactionsFile, output] = process.argv.slice(2);
if (!dir || !redactionsFile || !output) {
  throw new Error('usage: export-chat.ts <sessions-dir> <redactions-file> <output.html>');
}

const terms = readFileSync(redactionsFile, 'utf8')
  .split(/\r?\n/)
  .filter((t) => t.trim() !== '')
  .sort((a, b) => b.length - a.length);
const pattern = (t: string) => new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
const MARK = '[redacted]';
let redactions = 0;
const redact = (s: string): string => {
  let out = s;
  for (const t of terms) {
    const parts = out.split(pattern(t));
    redactions += parts.length - 1;
    out = parts.join(MARK);
  }
  return out;
};
const esc = (s: string): string =>
  redact(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  dateStyle: 'medium',
  timeStyle: 'medium',
});
const time = (e: Entry): string =>
  e.timestamp ? `<time>${clock.format(new Date(e.timestamp))}</time>` : '';

/** Sets code aside first, so that bold and links can contain it but never change it. */
function inline(escaped: string): string {
  const codes: string[] = [];
  return escaped
    .replace(/`([^`\n]+)`/g, (_, code: string) => `\uE000${codes.push(code) - 1}\uE001`)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]\n]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\uE000(\d+)\uE001/g, (_, n: string) => `<code>${codes[Number(n)]}</code>`);
}

/** Enough Markdown to read a chat: code blocks, tables, headings, bold, code and links. */
function markdown(source: string): string {
  const cells = (row: string) =>
    row
      .trim()
      .replace(/^\||\|$/g, '')
      .split('|');
  return esc(source)
    .split(/(^```[^\n]*\n[\s\S]*?^```[ \t]*$)/m)
    .map((part, i) => {
      if (i % 2 === 1) return `<pre>${part.replace(/^```[^\n]*\n|```[ \t]*$/g, '')}</pre>`;
      return part
        .split(/((?:^\|.*\|[ \t]*(?:\n|$))+)/m)
        .map((piece, j) => {
          if (j % 2 === 0) {
            const text = inline(piece.trim()).replace(/^#{1,6} (.+)$/gm, '<strong>$1</strong>');
            return text ? `<div class="text">${text}</div>` : '';
          }
          const rows = piece.trim().split('\n');
          const body = rows
            .filter((r) => !/^[\s|:-]+$/.test(r))
            .map((r, n) => {
              const tag = n === 0 ? 'th' : 'td';
              const row = cells(r).map((c) => `<${tag}>${inline(c.trim())}</${tag}>`);
              return `<tr>${row.join('')}</tr>`;
            });
          return `<div class="scroll"><table>${body.join('')}</table></div>`;
        })
        .join('');
    })
    .join('');
}

const counts = { user: 0, answers: 0, assistant: 0, tools: 0, results: 0, images: 0 };
const toc: string[] = [];
let anchor = 0;

function read(file: string): Entry[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as Entry);
}

function resultHtml(content: Block['content'], sessionDir: string): string {
  const blocks: Block[] =
    typeof content === 'string' ? [{ type: 'text', text: content }] : (content ?? []);
  const html = blocks
    .map((b) => {
      if (b.type === 'image' && b.source?.type === 'base64') {
        counts.images++;
        return `<img alt="Image seen by the AI" src="data:${b.source.media_type};base64,${b.source.data}">`;
      }
      const text = b.text ?? JSON.stringify(b);
      // Output too long for the chat was saved beside the session; put it back.
      const saved = /tool-results[\\/]+([\w.-]+\.txt)/.exec(text)?.[1];
      const file = saved ? join(sessionDir, 'tool-results', saved) : '';
      const full =
        text.startsWith('<persisted-output>') && existsSync(file)
          ? `<p>Full output, from the saved file:</p><pre>${esc(readFileSync(file, 'utf8'))}</pre>`
          : '';
      return `<pre>${esc(text)}</pre>${full}`;
    })
    .join('');
  if (!PRINTED_COPY.test(html)) return html;
  hiddenResults++;
  return '<p><em>Result not shown: it printed the conversation that is left out of this page.</em></p>';
}

function toolHtml(call: Block, result: Block | undefined, sessionDir: string): string {
  counts.tools++;
  if (result) counts.results++;
  const input = call.input ?? {};
  const asked = call.name === 'AskUserQuestion';
  const label = String(input.description ?? input.file_path ?? input.query ?? input.skill ?? '');
  const shown = typeof input.command === 'string' ? input.command : JSON.stringify(input, null, 2);
  const outcome = result
    ? `<h4>${asked ? 'Answer from the user' : result.is_error ? 'Result (error)' : 'Result'}</h4>${resultHtml(result.content, sessionDir)}`
    : '<h4>No result recorded</h4>';
  if (asked) {
    counts.answers++;
    const id = `m${++anchor}`;
    const questions = (input.questions ?? []) as {
      question: string;
      options: { label: string; description: string }[];
    }[];
    toc.push(
      `<li><a href="#${id}">Decision: ${esc(questions.map((q) => q.question).join(' / '))}</a></li>`,
    );
    const list = questions
      .map(
        (q) =>
          `<p><strong>${esc(q.question)}</strong></p><ul>${q.options
            .map((o) => `<li><strong>${esc(o.label)}</strong>: ${esc(o.description)}</li>`)
            .join('')}</ul>`,
      )
      .join('');
    return `<section class="user" id="${id}"><h3>The AI asks the user to decide</h3>${list}${outcome}</section>`;
  }
  return `<details><summary>${esc(call.name ?? 'tool')} <span>${esc(label)}</span></summary><pre>${esc(shown)}</pre>${outcome}</details>`;
}

function attachmentHtml(e: Entry): string {
  const a = e.attachment;
  if (!a) return '';
  const pick: Record<string, unknown> = {
    queued_command: a.prompt,
    hook_additional_context: a.content,
    hook_success: a.stdout,
    critical_system_reminder: a.content,
    edited_text_file: a.snippet ? `${a.filename}\n${a.snippet}` : undefined,
    instructions: a.files,
  };
  const value = pick[a.type];
  if (!value) return '';
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return note(`Added automatically: ${a.type.replaceAll('_', ' ')}`, text);
}

const note = (title: string, text: string): string =>
  `<details class="note"><summary>${esc(title)}</summary><pre>${esc(text)}</pre></details>`;

// The first request was stopped after 5 seconds and sent again. The page says it is left out.
const RESTART = '2026-12-22T05:19:05Z';
// A conversation left out at the user's request: wording a project update and a client
// email, to the end of that session. The page says so.
const LEFT_OUT = { from: '2026-12-22T17:54:40.297Z', to: '2026-12-22T19:57:00Z' };
// Later command results that printed that conversation are replaced with a visible note.
const PRINTED_COPY = /more manager friendly|root cause analysis format/i;
// The project work ended here. Later practice and talk about this page are not shown.
const END = '2026-12-22T20:03:00Z';
// One paragraph of a later AI message described that conversation. A visible note replaces it.
const DESCRIBED_COPY = /^\*\*Know this before the review:\*\*.*$/m;
const DESCRIBED_NOTE =
  '[Paragraph removed: it described the project update and client email conversation that is left out of this page.]';
let omitted = 0;
let hiddenResults = 0;

function conversation(file: string, isSubagent = false): string {
  const all = read(file);
  const entries = all.filter(
    (e) =>
      !e.timestamp ||
      (e.timestamp >= RESTART &&
        e.timestamp < END &&
        !(e.timestamp >= LEFT_OUT.from && e.timestamp < LEFT_OUT.to)),
  );
  const sessionDir = file.replace(/\.jsonl$/, '');
  const results = new Map<string, Block>();
  const calls = new Set<string>();
  for (const e of entries) {
    if (!Array.isArray(e.message?.content)) continue;
    for (const b of e.message.content) {
      if (b.type === 'tool_result' && b.tool_use_id) results.set(b.tool_use_id, b);
      if (b.type === 'tool_use' && b.id) calls.add(b.id);
    }
  }
  const html: string[] = [];
  omitted += all.length - entries.length;
  for (const e of entries) {
    if (e.type === 'attachment') html.push(attachmentHtml(e));
    if (e.type === 'system' && e.subtype === 'away_summary') {
      html.push(note('Automatic recap', e.content ?? ''));
    }
    if ((e.type !== 'user' && e.type !== 'assistant') || !e.message) continue;
    const content = e.message.content;
    const blocks: Block[] =
      typeof content === 'string' ? [{ type: 'text', text: content }] : content;
    for (const b of blocks) {
      if (b.type === 'tool_use') html.push(toolHtml(b, results.get(b.id ?? ''), sessionDir));
      else if (b.type === 'tool_result') {
        if (calls.has(b.tool_use_id ?? '')) continue; // shown with its call
        counts.results++;
        html.push(
          `<details><summary>Result</summary>${resultHtml(b.content, sessionDir)}</details>`,
        );
      } else if (b.type === 'thinking') {
        if (b.thinking) html.push(note('AI reasoning', b.thinking));
      } else if (b.type === 'image') html.push(resultHtml([b], sessionDir));
      else if (b.type === 'text' && e.type === 'assistant') {
        counts.assistant++;
        const who = isSubagent ? 'Subagent' : 'AI';
        html.push(
          `<section class="ai"><h3>${who} ${time(e)}</h3>${markdown((b.text ?? '').replace(DESCRIBED_COPY, DESCRIBED_NOTE))}</section>`,
        );
      } else if (b.type === 'text' && e.isMeta) {
        html.push(note('Added automatically', b.text ?? ''));
      } else if (b.type === 'text' && isSubagent) {
        html.push(note('Task given to the subagent by the AI', b.text ?? ''));
      } else if (b.type === 'text') {
        counts.user++;
        const id = `m${++anchor}`;
        const raw = b.text ?? '';
        const command = /<command-name>(.*?)<\/command-name>/s.exec(raw)?.[1];
        const args = /<command-args>(.*?)<\/command-args>/s.exec(raw)?.[1] ?? '';
        const text = command ? `${command} ${args}`.trim() : raw;
        toc.push(`<li><a href="#${id}">${esc(text.slice(0, 160))}</a></li>`);
        html.push(
          `<section class="user" id="${id}"><h3>User ${time(e)}</h3><div class="text">${esc(text)}</div></section>`,
        );
      } else html.push(note(`Other: ${b.type}`, JSON.stringify(b, null, 2)));
    }
  }
  return html.filter(Boolean).join('\n');
}

const started = (file: string): string => read(file).find((e) => e.timestamp)?.timestamp ?? '';
const sessions = readdirSync(dir)
  .filter((f) => f.endsWith('.jsonl'))
  .map((f) => join(dir, f))
  .filter((f) => started(f) < END)
  .sort((a, b) => started(a).localeCompare(started(b)));

const parts = sessions.map((file, i) => {
  toc.push(`</ol><h3><a href="#s${i + 1}">Session ${i + 1}</a></h3><ol>`);
  const main = conversation(file);
  const subDir = join(file.replace(/\.jsonl$/, ''), 'subagents');
  const subs = existsSync(subDir)
    ? readdirSync(subDir).filter((f) => f.endsWith('.jsonl') && started(join(subDir, f)) < END)
    : [];
  const subHtml = subs.map((f) => {
    const meta = JSON.parse(
      readFileSync(join(subDir, f.replace(/\.jsonl$/, '.meta.json')), 'utf8'),
    );
    return `<details class="sub"><summary>Subagent of session ${i + 1}: ${esc(String(meta.description))}</summary>${conversation(join(subDir, f), true)}</details>`;
  });
  return `<h2 id="s${i + 1}">Session ${i + 1} <small>${esc(basename(file, '.jsonl'))}</small></h2>\n${main}\n${subHtml.join('\n')}`;
});

const page = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AI chat history: webhook ingestion system design</title>
<style>
:root { color-scheme: light dark; --line: light-dark(#d5d9df, #3a4049); --user: light-dark(#e8f0fe, #1d2b44); --soft: light-dark(#f5f6f8, #1c1f24); }
body { font: 16px/1.55 system-ui, sans-serif; max-width: 60rem; margin: 0 auto; padding: 1.5rem 1rem 4rem; }
h2 { margin-top: 3rem; border-top: 2px solid var(--line); padding-top: 1rem; }
h2 small, time, summary span { font-size: .8rem; font-weight: normal; opacity: .7; }
h3 { font-size: 1rem; margin: 0 0 .4rem; } h4 { margin: .8rem 0 .3rem; }
section { margin: 1rem 0; } .user { background: var(--user); padding: .8rem 1rem; border-radius: 8px; }
.text { white-space: pre-wrap; overflow-wrap: anywhere; }
details { margin: .4rem 0; border: 1px solid var(--line); border-radius: 6px; padding: .35rem .7rem; }
summary { cursor: pointer; overflow-wrap: anywhere; } .note { opacity: .85; }
pre { background: var(--soft); padding: .7rem; border-radius: 6px; white-space: pre-wrap; overflow-wrap: anywhere; font-size: .82rem; }
.scroll { overflow-x: auto; } table { border-collapse: collapse; margin: .6rem 0; } th, td { border: 1px solid var(--line); padding: .3rem .6rem; text-align: left; }
.guide { border: 2px solid var(--line); border-radius: 8px; padding: 0 1rem .5rem; } .guide h2 { border: 0; margin-top: 0; } .guide h3 { margin-top: 1rem; }
img { max-width: 100%; } nav li { overflow-wrap: anywhere; }
</style>
</head>
<body>
<h1>AI chat history: webhook ingestion system design</h1>
%SUMMARY%
%GUIDE%
<nav><h2>What the user said and decided</h2><ol>${toc.join('\n')}</ol></nav>
${parts.join('\n')}
</body>
</html>
`;

const summary = `<p>The ${sessions.length} Claude Code sessions of this project, in order, with their subagents. This history ends on 23 December, when the project work was finished. Later interview practice and discussion about what to include in this history are not shown. Times are India Standard Time. Click a grey row to see a command and its full result. Not included: tool setup records, one setup request that was stopped and sent again, a conversation on 22 December, from 23:24, about writing a project update and a client email, including what to tell the client about results and limits (and ${hiddenResults} command results that printed it, and one paragraph of the last AI message that described it), and AI reasoning the tool did not save.</p>
<p><strong>Redacted:</strong> the user's email address, an account ID, and the names and descriptions of unrelated sessions, tools and projects on the same computer are replaced with <code>${MARK}</code> (${redactions} places). Apart from the parts listed above, no other text in the messages, commands or results below was changed.</p>
<p>${counts.user} user messages, ${counts.answers} decision prompts, ${counts.assistant} AI messages, ${counts.tools} tool calls.</p>`;

const guide = readFileSync(new URL('chat-guide.html', import.meta.url), 'utf8');
for (const [, id] of guide.matchAll(/href="#(\w+)"/g)) {
  if (!page.includes(`id="${id}"`)) throw new Error(`the guide links to missing message ${id}`);
}
const finished = page
  .replace('%SUMMARY%', () => summary)
  .replace('%GUIDE%', () => guide)
  .replace('<ol></ol>', '');
const leaked = terms.filter((t) => pattern(t).test(finished));
if (leaked.length > 0) throw new Error(`${leaked.length} redacted terms are still in the page`);
writeFileSync(output, finished);
console.log({
  sessions: sessions.length,
  omitted,
  hiddenResults,
  ...counts,
  redactions,
  bytes: finished.length,
});
