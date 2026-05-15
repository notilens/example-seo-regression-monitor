# SEO Monitor

AI-powered SEO regression monitor. Give it a domain, it discovers all pages, checks SEO fields, diffs against the last run, and fires [NotiLens](https://www.notilens.com) alerts when something regresses.

## What it checks

| Field | Why it matters |
|---|---|
| `<title>` | Length/content changes affect SERP display |
| `<meta description>` | Changes affect click-through rate |
| `<link rel="canonical">` | Removal can cause duplicate content issues |
| `<h1>` | Primary on-page SEO signal |
| `<meta name="robots">` | `noindex` additions de-index pages |
| `og:title` / `og:description` | Social sharing previews |
| HTTP status code | 200 → 301/404 regressions |
| Broken links | All `<a href>` links checked for 404/5xx (opt-in) |

## Requirements

- Node.js 20+
- Anthropic API key (for Claude) **or** OpenAI API key (for GPT-4o)
- NotiLens account + token/secret

## Setup

```bash
# 1. Install dependencies
npm install

# 2. Copy env file and fill in your credentials
cp .env.example .env
```

Edit `.env`:
```
ANTHROPIC_API_KEY=your_key_here     # if using Claude
OPENAI_API_KEY=your_key_here        # if using OpenAI

NOTILENS_TOKEN=your_notilens_token
NOTILENS_SECRET=your_notilens_secret
```

## Usage

> **Note:** The `--` after `dev` is required — it tells npm to stop parsing its own flags and pass everything after it directly to the script.

```bash
# Run with Claude (default)
npm run dev -- --domain example.com

# Run with OpenAI GPT-4o
npm run dev -- --domain example.com --llm openai

# Also check all links for broken URLs (slower)
npm run dev -- --domain example.com --llm openai --check-links

# Custom NotiLens agent name
npm run dev -- --domain example.com --agent-name my-seo-bot

# Build first, then run (no -- needed)
npm run build
node dist/index.js --domain example.com --llm openai --check-links
```

## How it works

1. **Discover** — fetches `sitemap.xml` first; falls back to crawling the homepage for internal links
2. **Fetch** — pulls each page and extracts SEO fields
3. **Diff** — compares against `.seo-monitor/<domain>/last-run.json`
4. **Notify** — AI reasons about each regression and fires NotiLens alerts in real-time
5. **Link check** *(opt-in)* — HEAD-requests every `<a href>` found, flags 404/5xx
6. **Save** — writes new snapshot to disk (also archives a timestamped copy)

### NotiLens events fired

| Event | When |
|---|---|
| `task.started` | Run begins |
| `task.progress` | URLs discovered |
| `task.error` | Each regression or broken link found (fires immediately) |
| `task.completed` | Run finishes with summary |
| `task.failed` | Unhandled error |

### Metrics attached to every notification

| Metric | Description |
|---|---|
| `urls_discovered` | Total URLs found in sitemap |
| `pages_checked` | Pages fetched so far |
| `regressions` | SEO field changes detected |
| `links_checked` | Links validated (--check-links only) |
| `broken_links` | Broken links found (--check-links only) |

## Storage

Snapshots are stored locally — no database needed:

```
.seo-monitor/
  example.com/
    last-run.json           ← used for next diff
    2026-05-15T09-00.json   ← archived run
```

## Schedule it (optional)

Add to crontab to run every morning at 9am:

```bash
0 9 * * * cd /path/to/seo-monitor && node dist/index.js --domain example.com --llm openai
```
