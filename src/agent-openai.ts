import OpenAI from 'openai';
import { discoverUrls, fetchSeoFields, loadSnapshotTool, saveSnapshotTool, notify, diffSnapshots, checkAllLinks } from './tools.js';

const client = new OpenAI();

const TOOLS: OpenAI.Chat.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'discover_urls',
      description: 'Discover all URLs for a domain via sitemap.xml, falling back to crawling the homepage.',
      parameters: {
        type: 'object',
        properties: { domain: { type: 'string' } },
        required: ['domain'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_seo_fields',
      description: 'Fetch a URL and extract SEO fields (title, meta description, canonical, h1, robots, og tags, status code). Results are stored internally.',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string' } },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'load_snapshot',
      description: 'Load the previous SEO snapshot summary for a domain. Returns null on first run.',
      parameters: {
        type: 'object',
        properties: { domain: { type: 'string' } },
        required: ['domain'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'diff_snapshots',
      description: 'Compare fetched pages against the last snapshot. Returns regressions. Call after all fetch_seo_fields calls.',
      parameters: {
        type: 'object',
        properties: { domain: { type: 'string' } },
        required: ['domain'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_snapshot',
      description: 'Save all fetched results to disk as the new snapshot. Pass domain only — data is tracked internally.',
      parameters: {
        type: 'object',
        properties: { domain: { type: 'string' } },
        required: ['domain'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_all_links',
      description: 'Check all links collected during fetch_seo_fields for broken URLs (4xx/5xx). Returns broken links with source page and status code. Only call if --check-links mode is enabled.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'notify',
      description: 'Send a NotiLens notification. Events: task.started, task.progress, task.error (per regression or broken link), task.completed, task.failed.',
      parameters: {
        type: 'object',
        properties: {
          event: { type: 'string' },
          message: { type: 'string' },
          options: {
            type: 'object',
            properties: {
              level: { type: 'string', enum: ['info', 'warning', 'error', 'critical'] },
              meta: { type: 'object' },
            },
          },
        },
        required: ['event', 'message'],
      },
    },
  },
];

async function handleTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case 'discover_urls':    return discoverUrls(args.domain as string);
    case 'fetch_seo_fields': return fetchSeoFields(args.url as string);
    case 'load_snapshot':    return loadSnapshotTool(args.domain as string);
    case 'diff_snapshots':   return diffSnapshots(args.domain as string);
    case 'check_all_links':  return checkAllLinks();
    case 'save_snapshot':    return saveSnapshotTool(args.domain as string);
    case 'notify':           return notify(args.event as string, args.message as string, args.options as { level?: string; meta?: Record<string, unknown> } | undefined);
    default:                 return { ok: false, error: `Unknown tool: ${name}` };
  }
}

export async function runAgentOpenAI(domain: string, checkLinks = false): Promise<void> {
  const linkStep = checkLinks
    ? '\n7. check_all_links — notify task.error for each broken link (include source page + status code)'
    : '';

  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
    {
      role: 'system',
      content: 'You are an SEO regression monitor agent. Use the provided tools to check a domain for SEO regressions and send NotiLens notifications.',
    },
    {
      role: 'user',
      content: `Monitor "${domain}" for SEO regressions.

Steps:
1. notify task.started
2. load_snapshot "${domain}"
3. discover_urls "${domain}"
4. notify progress with URL count
5. fetch_seo_fields for EACH URL (skip .xml files)
6. diff_snapshots "${domain}" — notify task.error for each regression with severity explanation${linkStep}
8. save_snapshot "${domain}"
9. notify task.completed with summary (pages checked, regressions${checkLinks ? ', broken links' : ''})`,
    },
  ];

  console.log(`\nSEO Monitor (OpenAI) starting for: ${domain}\n`);

  while (true) {
    const response = await client.chat.completions.create({
      model: 'gpt-4o',
      tools: TOOLS,
      messages,
    });

    const msg = response.choices[0].message;
    messages.push(msg);

    if (response.choices[0].finish_reason === 'stop') {
      if (msg.content) console.log('\n' + msg.content);
      break;
    }

    if (!msg.tool_calls?.length) break;

    for (const call of msg.tool_calls) {
      const args = JSON.parse(call.function.arguments) as Record<string, unknown>;
      console.log(`  → ${call.function.name}(${call.function.arguments.slice(0, 80)})`);
      const result = await handleTool(call.function.name, args);
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(result),
      });
    }
  }
}
