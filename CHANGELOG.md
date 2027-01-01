# Changelog

All notable changes to CopyLive are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2027-01-01

### Added

- Modular repository layout separating `web/`, `api/`, `worker/`, `data/`, `docs/`, and `scripts/`.
- Native ES module frontend under `web/assets/js/` covering live playback, trade feeds, token metrics, Solana and EVM swaps, PnL leaderboards, streamer profiles, and community submissions.
- Mobile app-style layout (`<= 768px`) with a compact top bar, horizontal streamer stories carousel, sticky 16:9 player, segmented Trades/Token/Info tabs, slide-up swap bottom sheet, and fixed bottom navigation bar.
- PSR-4 / strict-typed PHP 8 API under `api/src/` with dedicated controllers and providers for Helius, Alchemy/EVM, Twitch, Kick, YouTube, Spark, Jupiter, and DexScreener.
- Modular Cloudflare Worker collector and D1 public API under `worker/src/` with 2-minute cron ingestion, daily realized PnL rollups (24H/7D/30D/All), broadcast session tracking, and D1 seed script (`worker/scripts/seed.mjs`).
- Structured public streamer registry in `data/streamers.json` validated against `data/streamers.schema.json`.
- Automated GitHub Actions CI pipeline running ESLint, Prettier, PHP syntax linting, JSON schema validation, and Gitleaks secret scanning.
- Packaging script (`scripts/build.py`) and local development router (`scripts/dev-router.php`).

### Changed

- Optimized SVG and PNG brand assets, reducing oversized vector icons by up to 83.5%.
