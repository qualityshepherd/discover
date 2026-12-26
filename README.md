# [discover](https://discover.brine.dev)

**Curated RSS discovery. Federation by fork. No algorithm. No platform.**

Authors don't sign up, don't federate, don't install anything. They just keep blogging like it's 2005 and a discover instance picks them up.

Hand-picked playlists of RSS/Atom feeds, organized by vibe. Browse, click through to each post on its own blog, or export to your reader. Runs on Cloudflare Workers + D1.

Anyone can fork this, stand up their own instance, and curate their own playlists to _their_ taste. Your corner of the web for the low, low price of $0.

## Features

- **New** — the front page: infinite scroll of the newest posts across every playlist
- **Filters** — find blogs a la carte: filter by playlist or tag, full-text search (returns individual blogs, not playlists), export the current results (or everything) as OPML
- **Random** — shuffled posts, same idea as New but randomized
- **Reader**: the owner reads full posts inline; everyone else gets a title, a short blurb and a link to the post on its blog
- **Playlists** — each has its own RSS feed and OPML download, so you can subscribe with your own reader instead of using the site
- **Suggest a feed** — public submission form on `/about`; server-side validation rejects click-through and invalid feeds before they hit the queue
- **Mentions moved to [Blogroll](https://blogroll.brine.dev)**, where your own blogroll decides whose links count
- **PWA** — installable, dark/light theme, works offline for cached views
- **Analytics** — privacy-friendly, no third parties. Tracks hits, top paths, countries, and RSS feed subscribers. No cookies, no JS fingerprinting

## Requirements

- Node.js
- [Cloudflare](https://cloudflare.com) account (free tier)
- A domain/subdomain (optional but recommended)

## Setup

```bash
git clone https://github.com/qualityshepherd/discover
cd discover
npm install
cp wrangler.example.toml wrangler.toml
wrangler login
wrangler d1 create discover
wrangler r2 bucket create discover
```

Paste the D1 database `id` and R2 bucket name into `wrangler.toml`. Set your `name` and `DOMAIN_NAME`, then run the migrations:

```bash
wrangler d1 execute discover --remote --file migrations/0001_init.sql
wrangler d1 execute discover --remote --file migrations/0002_fts.sql
wrangler d1 execute discover --remote --file migrations/0003_source_title.sql
wrangler d1 execute discover --remote --file migrations/0004_backfill_source_title.sql
wrangler deploy
```

Go to `/admin`, enter a passphrase, copy your pubkey, paste it into `wrangler.toml` as `OWNER`, redeploy. Done.

## Admin

`/admin` — manage playlists, sources, and content moderation.

- **Playlists** — create and edit themed groups of RSS sources
- **Sources** — add RSS/Atom feed URLs; the cron fetches all sources every run. Filter by status: ok, warning, error, stale, dead, never fetched
- **Curate** — review suggested feed candidates mined from link content; approve, dismiss, or block. Use "rebuild candidates" to re-scan stored posts on demand
- **Batch validate** — paste multiple URLs, validate in bulk, add directly or queue to pending
- **Blocked domains** — hostname blocklist; exact match or subdomain (`example.com` blocks `sub.example.com` but not `notexample.com`)
- **Analytics** — hit counts, top paths, countries

## Deployment

```bash
wrangler deploy
```

Custom domains are set in the Cloudflare dashboard, not `wrangler.toml`.

## Local dev

```bash
npx wrangler dev
```

## Tests

```bash
npm test
```

AGPL · brine
