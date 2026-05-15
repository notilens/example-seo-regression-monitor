import Anthropic from '@anthropic-ai/sdk';
import { discoverUrls, fetchSeoFields, loadSnapshotTool, saveSnapshotTool, notify, diffSnapshots, checkAllLinks } from './tools.js';

const client = new Anthropic();

const TOOLS: Anthropic.Tool[] = [
  {
    name: 'discover_urls',
    description: 'Discover all URLs for a domain via sitemap.xml, falling back to crawling the homepage.',
    input_schema: {
      type: 'object' as const,
      properties: {
        domain: { type: 'string' },
      },
      required: ['domain'],
    },
  },
  {
    name: 'fetch_seo_fields',
    description: 'Fetch a URL and extract SEO fields (title, meta description, canonical, h1, robots, og tags, status code). Results are stored internally.',
    input_schema: {
      type: 'object' as const,
      properties: {
        url: { type: 'string' },
      },
      required: ['url'],
    },
  },
  {
    name: 'load_snapshot',
    description: 'Load the previous SEO snapshot summary for a domain. Returns null on first run.',
    input_schema: {
      type: 'object' as const,
      properties: {
        domain: { type: 'string' },
      },
      required: ['domain'],
    },
  },
  {
    name: 'diff_snapshots',
    description: 'Compare previously fetched pages against the last snapshot. Returns list of regressions. Call after all fetch_seo_fields calls.',
    input_schema: {
      type: 'object' as const,
      properties: {
        domain: { type: 'string' },
      },
      required: ['domain'],
    },
  },
  {
    name: 'save_snapshot',
    description: 'Save all fetched page results to disk as the new snapshot. Call domain only — data is tracked internally.',
    input_schema: {
      type: 'object' as const,
      properties: {
        domain: { type: 'string' },
      },
      required: ['domain'],
    },
  },
  {
    name: 'check_all_links',
    description: 'Check all links collected during fetch_seo_fields for broken URLs (4xx/5xx). Returns broken links with source page and status code. Only call if --check-links mode is enabled.',
    input_schema: { type: 'object' as const, properties: {} },
  },
  {
    name: 'notify',
    description: 'Send a NotiLens notification. Events: task.started (once at start), task.progress (updates), task.error (per regression or broken link), task.completed (at end), task.failed (on error).',
    input_schema: {
      type: 'object' as const,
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
];

async function handleTool(name: string, input: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case 'discover_urls':   return discoverUrls(input.domain as string);
    case 'fetch_seo_fields': return fetchSeoFields(input.url as string);
    case 'load_snapshot':   return loadSnapshotTool(input.domain as string);
    case 'diff_snapshots':   return diffSnapshots(input.domain as string);
    case 'check_all_links':  return checkAllLinks();
    case 'save_snapshot':    return saveSnapshotTool(input.domain as string);
    case 'notify':          return notify(input.event as string, input.message as string, input.options as { level?: string; meta?: Record<string, unknown> } | undefined);
    default:                return { ok: false, error: `Unknown tool: ${name}` };
  }
}

export async function runAgent(domain: string, checkLinks = false): Promise<void> {
  const linkStep = checkLinks
    ? '\n7. check_all_links — notify task.error for each broken link found (include source page + status code)'
    : '';

  const messages: Anthropic.MessageParam[] = [
    {
      role: 'user',
      content: `You are an SEO regression monitor agent. Monitor "${domain}" for SEO regressions.

Steps:
1. notify task.started
2. load_snapshot "${domain}"
3. discover_urls "${domain}"
4. notify progress with URL count
5. fetch_seo_fields for EACH URL (skip .xml files)
6. diff_snapshots "${domain}" — notify task.error for each regression with severity explanation${linkStep}
8. save_snapshot "${domain}"
9. notify task.completed with summary (pages checked, regressions found${checkLinks ? ', broken links found' : ''})`,
    },
  ];

  console.log(`\nSEO Monitor (Claude) starting for: ${domain}\n`);

  while (true) {
    const response = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 4096,
      tools: TOOLS,
      messages,
    });

    messages.push({ role: 'assistant', content: response.content });

    if (response.stop_reason === 'end_turn') {
      const text = response.content.find(b => b.type === 'text');
      if (text && text.type === 'text') console.log('\n' + text.text);
      break;
    }

    if (response.stop_reason !== 'tool_use') break;

    const toolResults: Anthropic.ToolResultBlockParam[] = [];

    for (const block of response.content) {
      if (block.type !== 'tool_use') continue;
      console.log(`  → ${block.name}(${JSON.stringify(block.input).slice(0, 80)})`);
      const result = await handleTool(block.name, block.input as Record<string, unknown>);
      toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(result) });
    }

    messages.push({ role: 'user', content: toolResults });
  }
}
