<p align="center">
  <img src="docs/logo.png" alt="CopyLive" width="72" height="72">
</p>

<h1 align="center">CopyLive</h1>

<p align="center">
  Watch live crypto traders next to their real-time onchain wallet trades and execute swaps on the same screen.
</p>

<p align="center">
  <a href="https://github.com/tomostream/copylive/actions/workflows/ci.yml"><img src="https://github.com/tomostream/copylive/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://copylive.fun"><img src="https://img.shields.io/badge/Live-copylive.fun-10b981?style=flat" alt="Live"></a>
  <img src="https://img.shields.io/badge/Chains-Solana%20%7C%20Base%20%7C%20BNB%20Chain-3b82f6?style=flat" alt="Chains">
  <img src="https://img.shields.io/badge/Database-Cloudflare%20D1-f38020?style=flat" alt="Cloudflare D1">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-64748b?style=flat" alt="MIT License"></a>
</p>

<p align="center">
  <img src="docs/hero.png" alt="CopyLive live trading interface" width="100%">
</p>

---

## Overview

CopyLive pairs live broadcasts from verified crypto traders (Twitch, Kick, YouTube Live, and Spark) with their public onchain activity across **Solana**, **Base**, and **BNB Chain**. Viewers can monitor live buys and sells, inspect token market metrics, compare realized PnL across timeframes, and execute non-custodial swaps directly from their connected wallet.

### Key Features

- **Multi-platform live rooms**: Stream directory sorted by live status and viewer count, with desktop theater mode and a mobile app-style interface featuring a stories carousel, sticky 16:9 player, and bottom navigation.
- **Real-time onchain trade feed**: Tracks verified Solana (Helius), Base (Alchemy), and BNB Chain wallets with instant token resolution and block explorer links.
- **Integrated non-custodial swaps**: Built-in trade panel routing Solana swaps via Jupiter and EVM swaps via Uniswap (Base) and PancakeSwap / Aerodrome (BNB Chain & Base), signed directly in the user's wallet (Phantom, Solflare, Backpack, MetaMask, Rabby, Coinbase Wallet).
- **Persistent analytics on Cloudflare D1**: A scheduled Cloudflare Worker ingests swaps every 2 minutes, tracks broadcast sessions, and computes daily realized PnL rollups across **24H**, **7D**, **30D**, and **All-time** windows.
- **Streamer profiles & charts**: Dedicated profile views with realized PnL SVG charts, broadcast session history, verified wallet cards, and full paginated trade history.
- **Community submissions**: Built-in streamer submission modal backed by D1 moderation queues.

---

## Screenshots

### Trades and swaps

![CopyLive trades and swap panel](docs/trades-and-swap.png)

### PnL

![CopyLive PnL leaderboard](docs/pnl.png)

### Streamer profile

![CopyLive streamer profile](docs/profile.png)

### Mobile

<img src="docs/mobile.png" alt="CopyLive mobile wallet trades" width="390">

## Architecture

```mermaid
flowchart LR
  Browser["Web App (Native ES Modules)"] -->|Live UI, Swaps, Feeds| API["PHP 8 API (PSR-4 Controllers & Providers)"]
  Browser -->|PnL Ranges, Charts, History, Submissions| Worker["Cloudflare Worker (Collector + D1 API)"]
  Worker -->|Cron every 2m| D1[("Cloudflare D1 (SQLite)")]
  Worker -->|Swaps & Live Status| Upstream["Helius / Alchemy / Twitch / Kick"]
  API -->|Token Info, Quotes, Feeds| Upstream
  API -->|Registry| Data["data/streamers.json"]
  API -->|SWR Cache| Cache["cl-data/cache"]
```

---

## Repository Structure

```text
copylive/
├── api/                    # PHP 8 API (strict_types, PSR-4 autoloaded)
│   ├── index.php           # Thin entry point
│   └── src/
│       ├── Cache.php       # Stale-while-revalidate caching layer
│       ├── Config.php      # Environment & local key loader
│       ├── Constants.php   # Chain & quote token constants
│       ├── Http.php        # Parallel cURL & JSON-RPC client
│       ├── Router.php      # Action router & SWR lifecycle
│       ├── Streamers.php   # Streamer registry loader (data/streamers.json)
│       ├── Controllers/    # Endpoint controllers
│       └── Providers/      # Helius, EVM, LiveStatus, Prices, Highlights, Swap, TokenInfo
├── cl-data/
│   ├── .htaccess           # Denies direct HTTP access
│   └── keys.example.php    # Template for local server-side API keys
├── data/
│   ├── streamers.json      # Curated public streamer & wallet registry
│   └── streamers.schema.json
├── docs/                   # Brand assets and screenshots
├── scripts/
│   ├── build.py            # Assembles deployable bundle from web/ + api/ + data/
│   ├── dev-router.php      # Local PHP dev server router
│   └── validate-data.mjs   # JSON schema validator for data/streamers.json
├── web/                    # Frontend static app (no build step required)
│   ├── index.html
│   └── assets/
│       ├── app.css         # Core design tokens and desktop layout
│       ├── mobile.css      # Native-style mobile flow (<= 768px)
│       └── js/             # Native ES modules (main, player, feed, swap/, pnl, profile, mobile...)
└── worker/                 # Cloudflare Worker cron collector & D1 public API
    ├── package.json
    ├── schema.sql
    ├── wrangler.toml
    ├── scripts/seed.mjs    # Generates idempotent D1 seed SQL from data/streamers.json
    └── src/
        ├── collectors/     # Live status, Solana (Helius), and EVM (Alchemy) collectors
        ├── routes/         # Public D1 endpoints (pnl, trades, streams, submissions)
        ├── db.js           # D1 batch ingestion & daily PnL rollup
        └── index.js        # Fetch & scheduled worker entrypoint
```

---

## Local Development

### Prerequisites

- **PHP 8.2+** with cURL enabled
- **Node.js 20+** (for linting, formatting, schema validation, and Wrangler)
- **Python 3.10+** (for packaging deploy bundles)

### 1. Configure API keys

Copy `cl-data/keys.example.php` to `cl-data/keys.php` (gitignored) and add your Helius and Alchemy keys, or provide `HELIUS_API_KEY` and `ALCHEMY_API_KEY` via environment variables.

### 2. Run the web app and PHP API locally

```bash
php -S localhost:8000 scripts/dev-router.php
```

Open [http://localhost:8000](http://localhost:8000).

### 3. Run the Cloudflare Worker locally

```bash
cd worker
npm install
npm run dev
```

### 4. Lint, format, and validate data

```bash
npm install
npm run check
```

---

## Packaging & Deployment

Assemble a production web + API bundle from `web/`, `api/`, and `data/`:

```bash
python3 scripts/build.py --out-dir dist-site --zip dist-site/copylive.zip --keys /path/to/keys.php
```

Deploy the Cloudflare Worker and apply D1 migrations:

```bash
cd worker
npm run db:migrate
npm run db:seed
npm run deploy
```

---

## Contributing

Contributions are welcome, including new streamer wallet submissions, chain integrations, and UI improvements. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md) for guidelines.

## License

Released under the [MIT License](LICENSE).
