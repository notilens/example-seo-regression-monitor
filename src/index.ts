import { program } from 'commander';
import { NotiLens } from '@notilens/notilens';
import { setRun } from './tools.js';
import { runAgent } from './agent.js';
import { runAgentOpenAI } from './agent-openai.js';
// @ts-ignore — NotiLens has a private constructor; Run type is compatible at runtime

program
  .name('seo-monitor')
  .description('AI-powered SEO regression monitor with NotiLens alerts')
  .requiredOption('-d, --domain <domain>', 'Domain to monitor, e.g. example.com')
  .option('--llm <provider>', 'LLM provider: claude (default) or openai', 'claude')
  .option('--check-links', 'Also check all links on each page for broken URLs (slower)', false)
  .option('--agent-name <name>', 'NotiLens agent name', 'seo-monitor')
  .parse(process.argv);

const opts = program.opts<{ domain: string; llm: string; checkLinks: boolean; agentName: string }>();

if (!['claude', 'openai'].includes(opts.llm)) {
  console.error(`Unknown --llm "${opts.llm}". Use "claude" or "openai".`);
  process.exit(1);
}

const nl = NotiLens.init(opts.agentName);
const run = nl.task(`monitor:${opts.domain}`);
setRun(run);

console.log(`Using LLM: ${opts.llm}`);

const runFn = opts.llm === 'openai' ? runAgentOpenAI : runAgent;

runFn(opts.domain, opts.checkLinks).catch(err => {
  run.fail(String(err));
  console.error(err);
  process.exit(1);
});
