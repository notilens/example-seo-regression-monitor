import * as cheerio from 'cheerio';
import { loadSnapshot, saveSnapshot } from './snapshot.js';
import { SeoFields, Snapshot, Regression, ToolResult } from './types.js';

type Run = { start(): void; progress(msg: string): void; error(msg: string): void; complete(msg: string): void; fail(msg: string): void; notify(event: string, msg: string, opts?: unknown): void; metric(key: string, value: number | string): void };

let _run: Run | null = null;

// internal store — accumulates fetched pages and links during a run
const _pages: Record<string, SeoFields> = {};
const _links: Map<string, Set<string>> = new Map(); // sourceUrl → Set of hrefs found on that page

export function setRun(run: Run): void { _run = run; }
export function getPages(): Record<string, SeoFields> { return _pages; }
export function clearPages(): void {
  Object.keys(_pages).forEach(k => delete _pages[k]);
  _links.clear();
}

// ── discover_urls ─────────────────────────────────────────────────────────────

async function fetchSitemapUrls(sitemapUrl: string): Promise<string[]> {
  const res = await fetch(sitemapUrl, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) return [];
  const xml = await res.text();

  if (xml.includes('<sitemapindex')) {
    const childUrls = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1].trim());
    const nested = await Promise.all(childUrls.map(u => fetchSitemapUrls(u)));
    return nested.flat();
  }

  return [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1].trim());
}

export async function discoverUrls(domain: string): Promise<ToolResult> {
  const base = domain.startsWith('http') ? domain : `https://${domain}`;

  try {
    const urls = await fetchSitemapUrls(`${base}/sitemap.xml`);
    if (urls.length > 0) {
      _run?.metric('urls_discovered', urls.length);
      return { ok: true, data: { source: 'sitemap', urls } };
    }
  } catch {
    // fall through to crawl
  }

  try {
    const res = await fetch(base, { signal: AbortSignal.timeout(10000) });
    const html = await res.text();
    const $ = cheerio.load(html);
    const seen = new Set<string>([base + '/']);
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') ?? '';
      if (href.startsWith('/') && !href.startsWith('//')) {
        seen.add(`${base}${href.split('?')[0]}`);
      } else if (href.startsWith(base)) {
        seen.add(href.split('?')[0]);
      }
    });
    const urls = [...seen].slice(0, 50);
    _run?.metric('urls_discovered', urls.length);
    return { ok: true, data: { source: 'crawl', urls } };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

// ── fetch_seo_fields ──────────────────────────────────────────────────────────

export async function fetchSeoFields(url: string): Promise<ToolResult> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(10000),
      headers: { 'User-Agent': 'SEOMonitor/1.0' },
    });
    const html = await res.text();
    const $ = cheerio.load(html);

    const fields: SeoFields = {
      url,
      statusCode: res.status,
      title: $('title').first().text().trim(),
      metaDescription: $('meta[name="description"]').attr('content')?.trim() ?? '',
      canonical: $('link[rel="canonical"]').attr('href')?.trim() ?? '',
      h1: $('h1').first().text().trim(),
      robotsMeta: $('meta[name="robots"]').attr('content')?.trim() ?? '',
      ogTitle: $('meta[property="og:title"]').attr('content')?.trim() ?? '',
      ogDescription: $('meta[property="og:description"]').attr('content')?.trim() ?? '',
      checkedAt: new Date().toISOString(),
    };

    // store SEO fields and track metric
    _pages[url] = fields;
    _run?.metric('pages_checked', 1);

    // extract and store all hrefs for later link checking
    const hrefs = new Set<string>();
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href')?.trim() ?? '';
      if (
        href &&
        !href.startsWith('#') &&
        !href.startsWith('mailto:') &&
        !href.startsWith('tel:') &&
        !href.includes('/cdn-cgi/')   // Cloudflare email protection obfuscation
      ) {
        hrefs.add(href.startsWith('http') ? href : href.startsWith('/') ? new URL(href, url).href : null as unknown as string);
      }
    });
    hrefs.delete(null as unknown as string);
    _links.set(url, hrefs);

    return { ok: true, data: { url, statusCode: fields.statusCode, title: fields.title } };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

// ── load_snapshot ─────────────────────────────────────────────────────────────

export function loadSnapshotTool(domain: string): ToolResult {
  const snap = loadSnapshot(domain);
  if (!snap) return { ok: true, data: null };

  // return only page URLs + key fields — not all data (keeps context small)
  const summary = Object.fromEntries(
    Object.entries(snap.pages).map(([url, f]) => [url, { title: f.title, statusCode: f.statusCode }])
  );
  return { ok: true, data: { ranAt: snap.ranAt, pageCount: Object.keys(snap.pages).length, pages: summary } };
}

// ── save_snapshot ─────────────────────────────────────────────────────────────

export function saveSnapshotTool(domain: string): ToolResult {
  try {
    if (Object.keys(_pages).length === 0) {
      return { ok: false, error: 'No pages fetched yet — call fetch_seo_fields first' };
    }
    const snapshot: Snapshot = { domain, ranAt: new Date().toISOString(), pages: { ..._pages } };
    saveSnapshot(snapshot);
    return { ok: true, data: { saved: Object.keys(_pages).length } };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

// ── notify ────────────────────────────────────────────────────────────────────

export function notify(
  event: string,
  message: string,
  options?: { level?: string; meta?: Record<string, unknown> },
): ToolResult {
  if (!_run) return { ok: false, error: 'Run not initialized' };

  switch (event) {
    case 'task.started':   _run.start(); break;
    case 'task.progress':  _run.progress(message); break;
    case 'task.error':     _run.error(message); break;
    case 'task.completed': _run.complete(message); break;
    case 'task.failed':    _run.fail(message); break;
    default:               _run.notify(event, message, options); break;
  }
  return { ok: true };
}

// ── diff ──────────────────────────────────────────────────────────────────────

export function diffSnapshots(domain: string): Regression[] {
  const prev = loadSnapshot(domain);
  if (!prev) return [];

  const regressions: Regression[] = [];
  const fields: (keyof SeoFields)[] = ['title', 'metaDescription', 'canonical', 'h1', 'robotsMeta', 'statusCode'];

  for (const url of Object.keys(_pages)) {
    const old = prev.pages[url];
    const nw = _pages[url];
    if (!old) continue;
    for (const f of fields) {
      const before = String(old[f] ?? '');
      const after = String(nw[f] ?? '');
      if (before !== after) {
        regressions.push({ url, field: f, before, after });
      }
    }
  }
  _run?.metric('regressions', regressions.length);
  return regressions;
}

// ── check_all_links ───────────────────────────────────────────────────────────

export interface BrokenLink {
  sourceUrl: string;
  targetUrl: string;
  statusCode: number | null;
  error?: string;
}

export async function checkAllLinks(): Promise<ToolResult> {
  // collect unique URLs across all pages
  const urlToSources = new Map<string, string[]>();
  for (const [source, hrefs] of _links) {
    for (const href of hrefs) {
      if (!urlToSources.has(href)) urlToSources.set(href, []);
      urlToSources.get(href)!.push(source);
    }
  }

  if (urlToSources.size === 0) return { ok: true, data: { broken: [], checked: 0 } };

  const broken: BrokenLink[] = [];
  let checked = 0;

  const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

  // check in batches of 10 to avoid overwhelming servers
  const entries = [...urlToSources.entries()];
  for (let i = 0; i < entries.length; i += 10) {
    const batch = entries.slice(i, i + 10);
    await Promise.all(batch.map(async ([targetUrl, sources]) => {
      try {
        // try HEAD first
        let status: number;
        const headRes = await fetch(targetUrl, {
          method: 'HEAD',
          signal: AbortSignal.timeout(8000),
          headers: { 'User-Agent': BROWSER_UA },
          redirect: 'follow',
        });
        status = headRes.status;

        // HEAD blocked (403/405) — fall back to GET to get a real answer
        if (status === 403 || status === 405) {
          const getRes = await fetch(targetUrl, {
            method: 'GET',
            signal: AbortSignal.timeout(8000),
            headers: { 'User-Agent': BROWSER_UA },
            redirect: 'follow',
          });
          status = getRes.status;
        }

        checked++;
        // only flag 404 and 5xx as truly broken — 403 = likely bot protection, not broken
        if (status === 404 || status >= 500) {
          broken.push({ sourceUrl: sources[0], targetUrl, statusCode: status });
        }
      } catch (e) {
        checked++;
        // network errors (DNS fail, timeout) are genuinely broken
        broken.push({ sourceUrl: sources[0], targetUrl, statusCode: null, error: String(e) });
      }
    }));
  }

  _run?.metric('links_checked', checked);
  _run?.metric('broken_links', broken.length);
  return { ok: true, data: { broken, checked, totalLinks: urlToSources.size } };
}
