<div align="center">
  <a href="https://copylive.fun"><img src="docs/logo.png" alt="CopyLive logo" width="88" height="88"></a>
  <h1>CopyLive</h1>
  <p><strong>Watch crypto traders stream live and see what their wallets are trading.</strong></p>
  <p>
    <a href="https://copylive.fun"><img src="https://img.shields.io/badge/live-copylive.fun-2ea043?style=flat-square" alt="Live site"></a>
    <img src="https://img.shields.io/badge/Solana-657384?style=flat-square&amp;logo=solana&amp;logoColor=white" alt="Solana">
    <img src="https://img.shields.io/badge/Base-0052FF?style=flat-square" alt="Base">
    <img src="https://img.shields.io/badge/BNB_Chain-C99700?style=flat-square&amp;logo=bnbchain&amp;logoColor=white" alt="BNB Chain">
    <br>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-555555?style=flat-square" alt="MIT license"></a>
    <img src="https://img.shields.io/badge/Cloudflare_Workers_%2B_D1-F38020?style=flat-square&amp;logo=cloudflare&amp;logoColor=white" alt="Cloudflare Workers + D1">
    <img src="https://img.shields.io/badge/PHP-8.2%2B-777BB4?style=flat-square&amp;logo=php&amp;logoColor=white" alt="PHP 8.2+">
    <img src="https://img.shields.io/badge/JavaScript-vanilla-D4B106?style=flat-square&amp;logo=javascript&amp;logoColor=black" alt="Vanilla JavaScript">
  </p>
  <p>
    <a href="https://copylive.fun"><b>Live site</b></a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="https://x.com/tomo_stream"><b>X</b></a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#self-hosting"><b>Self-hosting</b></a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#adding-a-streamer"><b>Add a streamer</b></a>
  </p>
</div>

<p align="center">
  <a href="https://copylive.fun"><img src="docs/hero.png" alt="CopyLive stream room with a live Twitch stream, streamer list, wallet activity, and swap panel" width="100%"></a>
</p>

## What is CopyLive?

CopyLive puts crypto trader livestreams side by side with the live trades from their onchain wallets. Pick a streamer, watch the broadcast, and follow the buys and sells as they happen on Solana, Base and BNB Chain. If you want to trade the same token, you can get a quote and sign the swap from the same screen.

It runs on Cloudflare Workers and Cloudflare D1 (SQLite at the edge) for persistent trade indexing, realized PnL analytics, and stream session tracking, paired with a lean PHP API layer and a zero-build HTML, CSS and JavaScript frontend.

## Features

- **Multi-platform streams.** One playlist for Twitch, Kick and Spark, with live status, viewer counts and stream titles. Search by name, filter by chain, or show only the streamers you follow. When a streamer is offline, the player shows highlights from recent clips and past broadcasts.
- **Live wallet trades.** Buy and sell activity refreshes every 15 seconds by default. Full wallet addresses are shown with a copy button and links to Solscan, Basescan and BscScan.
- **Built-in swap panel.** Buy and sell without leaving the stream. The panel shows the expected output, minimum received, price impact and route before you approve anything in your wallet.
- **PnL leaderboard and Trending.** Rank streamers by realized profit and loss across 24H, 7D, 30D, and all-time ranges backed by persistent D1 history, and see which tokens the most tracked streamers are buying.
- **Token info bar.** Price, 24-hour change, market cap, liquidity, volume, holder count when available, and token age, along with the token address and external links.
- **Theater mode.** Collapse the streamer sidebar on desktop to give the video more room. Toggle it with the <kbd>T</kbd> key.
- **Streamer profiles.** Each profile includes an interactive realized PnL chart (24H, 7D, 30D, All), persistent paginated trade history, recorded stream sessions with duration and peak viewers, verified wallet sources, and social links.
- **Streamer submissions.** Built-in submission workflow backed by Cloudflare D1 with server-side validation and per-IP rate limiting.
- **Viewer wallet and profile.** Connect Phantom, Solflare or Backpack on Solana, and MetaMask, Coinbase Wallet, Rabby or other EIP-6963 wallets on EVM chains. Your profile shows balances, followed streamers, your trades made through CopyLive, and default trade settings.

## Screenshots

### Wallet trades and swaps

<img src="docs/trades-and-swap.png" alt="Streamer wallet trades next to a swap quote and token information" width="100%">

### PnL leaderboard

<img src="docs/pnl.png" alt="CopyLive PnL leaderboard in the sidebar" width="100%">

### Streamer profile

<img src="docs/profile.png" alt="Streamer profile with social links, trading stats, public wallets, and recent trades" width="100%">

## Supported chains

| Chain | Wallet and transaction data | Swaps | Explorer |
| --- | --- | --- | --- |
| Solana | Helius and Solana RPC | Jupiter | [Solscan](https://solscan.io) |
| Base | Alchemy and Base RPC | Uniswap V2 and V3, Aerodrome | [Basescan](https://basescan.org) |
| BNB Chain | Alchemy and BNB Chain RPC | PancakeSwap V2 and V3 | [BscScan](https://bscscan.com) |

On Base and BNB Chain, CopyLive compares quotes across the supported routes and uses the one with the highest output.

## How it works

A scheduled Cloudflare Worker (`copylive-collector`) runs every two minutes to index new onchain swaps across Solana, Base, and BNB Chain, track live stream sessions and peak viewers, and materialize daily realized PnL snapshots into Cloudflare D1 (SQLite at the edge). The browser reads persistent leaderboards, PnL time series, paginated trade history, and stream sessions directly from the edge Worker API, while live room feeds, market data, and swap quotes flow through the PHP API layer. Provider keys stay server-side and in Worker secrets.

```mermaid
flowchart LR
    B["Browser<br/>HTML, CSS, vanilla JavaScript"]
    V["Streaming platforms<br/>Twitch, Kick, Spark"]
    WAPI["Cloudflare Worker<br/>copylive-collector (cron + REST API)"]
    D1[("Cloudflare D1<br/>SQLite at the edge<br/>trades, pnl_daily, sessions, submissions")]
    A["PHP API<br/>api/index.php"]
    H["Chain data<br/>Helius, Alchemy, public RPCs"]
    M["Market data<br/>DexScreener, CoinGecko, Jupiter, GoPlus, Pump.fun"]
    L["Stream status and highlights<br/>Twitch, Kick, Spark, YouTube"]
    W["Viewer wallet"]
    D["Jupiter, Uniswap, Aerodrome, PancakeSwap"]

    V -->|Embedded players| B
    B -->|PnL, charts, history, submissions| WAPI
    WAPI <--> D1
    WAPI -->|2-min cron indexer| H
    WAPI -->|Live session tracking| L
    B -->|Live room feeds & swaps| A
    A --> H
    A --> M
    A --> L
    B -->|Request signature| W
    W -->|Signed swap| D
```

By default, the frontend polls active room trade feeds every 15 seconds and live status every 60 seconds, while the Cloudflare Worker collector continuously indexes all tracked wallets in the background. Intervals and API endpoints are configured in [assets/config.js](assets/config.js).

### API

| Endpoint | Method | Returns |
| --- | --- | --- |
| `api/index.php?action=streamers` | GET | Streamers and their live status |
| `api/index.php?action=trades&feed=1&id=hien&chain=solana` | GET | Wallet activity for one streamer on one chain |
| `api/index.php?action=overview` | GET | PnL leaderboard and trending tokens |
| `api/index.php?action=tokeninfo&chain=solana&token=...` | GET | Token information |
| `api/index.php?action=highlights&id=hien` | GET | Clips and past broadcasts |
| `api/index.php?action=balances` | GET | Balances for a viewer's public addresses |
| `api/index.php?action=swap` | POST | Swap quotes, Solana transaction builds and allowed RPC calls |

### Edge Collector API (Cloudflare Workers + D1)

| Endpoint | Method | Returns |
| --- | --- | --- |
| `/api/pnl?range=24h\|7d\|30d\|all&chain=all\|solana\|base\|bnb` | GET | Persistent realized PnL leaderboard across all time ranges |
| `/api/streamer/:id/pnl?range=24h\|7d\|30d\|all` | GET | Per-streamer realized PnL summary and daily cumulative time series |
| `/api/streamer/:id/trades?limit=50&offset=0&chain=all` | GET | Paginated persistent trade history for a streamer |
| `/api/streamer/:id/streams?limit=25` | GET | Recorded stream sessions with duration, peak viewers, and live trade counts |
| `/api/submissions` | POST | Validated, rate-limited streamer submission queue stored in D1 |
| `/api/health` | GET | Service health and D1 table counts |

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | HTML, CSS, vanilla JavaScript, Geist and Geist Mono |
| Edge & Database | Cloudflare Workers (cron collector + REST API), Cloudflare D1 (SQLite at the edge) |
| Backend | PHP 8.2+, cURL, server-side caching layer |
| Streaming | Embedded players from Twitch, Kick and Spark; hls.js for some recorded streams |
| Blockchain | Helius, Alchemy, public JSON-RPC endpoints, @solana/web3.js |
| Swaps | Jupiter, Uniswap, Aerodrome, PancakeSwap |

## Project structure

```text
copylive/
├── index.html              # Main application page
├── 404.html                # Not found page
├── .htaccess               # Apache and LiteSpeed redirects, caching and access rules
├── router.php              # Router for local development
├── api/
│   └── index.php           # API routes, data providers, PnL and swap services
├── assets/
│   ├── app.js              # Playlist, players, trade feed, wallets and swaps
│   ├── profile.js          # Streamer and viewer profile pages
│   ├── config.js           # Public frontend configuration
│   ├── app.css             # Styles
│   └── ...                 # Logo, icons, fonts and streamer avatars
├── cl-data/
│   ├── .htaccess           # Deny web access to private server files
│   └── keys.example.php    # Template for server-side API keys
├── data/
│   ├── .htaccess           # Deny direct web access
│   └── streamers.csv       # Streamer registry: channels, wallets and evidence
├── worker/
│   ├── wrangler.toml       # Cloudflare Worker configuration and D1 binding
│   ├── schema.sql          # Cloudflare D1 schema and indexes
│   └── src/index.js        # Cron collector, PnL rollup engine, and REST API
└── docs/                   # README screenshots
```

## Self-hosting

You need PHP 8.2 or later with the cURL extension. No Node.js installation is required.

```bash
git clone https://github.com/tomostream/copylive.git
cd copylive
cp cl-data/keys.example.php cl-data/keys.php
```

Edit `cl-data/keys.php` and add your own API keys:

| Setting | Environment variable | Purpose |
| --- | --- | --- |
| `helius` | `HELIUS_API_KEY` | Solana transactions and token metadata |
| `alchemy` | `ALCHEMY_API_KEY` | Base and BNB Chain transactions and balances |
| `alchemy_keys` | `ALCHEMY_API_KEY_PREMIUM`, `ALCHEMY_API_KEYS_BACKUP` | Additional Alchemy keys |
| `twitch_id` | `TWITCH_CLIENT_ID` | Optional, for Twitch clips |
| `twitch_secret` | `TWITCH_CLIENT_SECRET` | Optional, for Twitch clips |

Environment variables take precedence over the file. `ALCHEMY_API_KEYS_BACKUP` accepts a comma-separated list.

Start the local server:

```bash
php -S localhost:8000 router.php
```

Open [http://localhost:8000](http://localhost:8000). The cache warms up on the first requests, then the leaderboard and feeds stay live.

For your own domain, update `domain` and `twitchParents` in `assets/config.js`. Deploy on Apache or LiteSpeed with `.htaccess` enabled, including the hidden `.htaccess` files. On another web server, block public access to `cl-data/` and `data/`, or place `keys.php` in a `cl-data/` directory one level above the web root. Give the PHP process write access to `cl-data/` for caching.

Never commit `cl-data/keys.php`. It is listed in `.gitignore`.

## Where streamer wallets come from

Streamer wallets are collected from public posts on X, public profiles, and public trader trackers such as Kolscan, GMGN, Arkham and Solana Tracker. For listed wallets, [data/streamers.csv](data/streamers.csv) records the source, the supporting evidence and a confidence level. The addresses are checked against onchain activity before they are listed.

The feed counts Solana swaps only when the listed wallet paid the transaction fee. Only wallets backed by public evidence are listed.

A third-party tracker label is not proof that a streamer owns a wallet. Check the source and confidence level on the streamer's profile, and review a token before trading. PnL figures are estimates calculated from the transactions CopyLive retrieves.

## Adding a streamer

Open a pull request that adds a row to [data/streamers.csv](data/streamers.csv). If you don't use Git, open a [streamer submission](https://github.com/tomostream/copylive/issues/new?template=streamer-submission.yml).

Keep the existing header and fill in at least these columns:

| Column | Value |
| --- | --- |
| `display_name` | The streamer's name |
| `x_handle` | X handle, for example `@handle` |
| `main_streaming_platform` | `Twitch`, `Kick` or `Spark` |
| `channel_url` | Full URL of the streaming channel |
| `other_platforms` | Optional, separated by semicolons, for example `Kick: https://kick.com/channel` |
| `chains_traded` | `Solana`, `Base`, `BNB Chain`, or several separated by semicolons |
| `solana_wallets` | Full public addresses separated by semicolons |
| `evm_wallets` | Full public EVM addresses separated by semicolons |
| `wallet_confidence` | `high`, `medium`, or `no wallet found` |
| `wallet_source_url` | Link to the public post, profile or tracker |
| `wallet_evidence` | Which address is supported by which source |

Fill the remaining columns when you have the information, and otherwise leave them empty. The same process applies to correcting or removing a wallet.

## Security

CopyLive is non-custodial. It only reads public wallet addresses. Every swap, and every token approval an EVM swap needs, is signed in the user's own wallet. The server never receives or stores private keys or seed phrases. Viewer preferences, followed streamers and trade history stay on the viewer's own device, so no account data is collected. API keys for data providers are stored on the server only.

To report a vulnerability, send a direct message to [@tomo_stream](https://x.com/tomo_stream) on X. See [SECURITY.md](SECURITY.md).

## License

The code is released under the [MIT License](LICENSE). Third-party names, logos, streamer images and video content belong to their respective owners.

---

<div align="center">
  Built by <a href="https://x.com/tomo_stream">Tomo</a>
</div>
