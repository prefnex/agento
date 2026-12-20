# Changelog

All notable changes to Agento (`core`) are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versioning follows [Semantic Versioning](https://semver.org/).

## [0.1.0-beta.1] — Initial Public Beta

### Added
- Personal AI Agent core (AdonisJS 7, Inertia + React, PostgreSQL `pgvector`, Redis `BullMQ`).
- Telegram channel integration (webhook mode with HTTPS and long-polling mode `TELEGRAM_POLLING=true` for domainless installs).
- Memory store, semantic recall, encrypted file vault, goals, background tasks, reminders, monitoring, personal feed, connectors, and isolated tool executor.
- First-account `instance_admin` lock (`OSS-08`) with closed-by-default registration (`OSS-09`).
- System status diagnostics page (`/settings/system`) and admin problem toasts.
- Production Dockerfiles (`core` and `executor`), `docker-compose.yml` (with optional Caddy `domain` profile), optional 1-click `docker-compose.coolify.yml`, bare-metal `systemd` units, and `GET /health` probe (`OPS-07`).
- `APP_URL`-aware session cookie `secure` derivation (`IAM-01`) supporting plain `http://IP:PORT` self-hosted installs with optional `SESSION_SECURE_COOKIE` override.
- Open-source SemVer release workflow (`release.yml`, `OPS-29`) building pre-built bare-metal tarballs and multi-arch `ghcr.io` images.

### Contracts (EXT-01..05, EXT-30, EXT-32)
- Added `app/contracts/extensions/usage_gate.ts` (`UsageGate`, `UsageOperation`, `UsageGateInput`, `UsageGateDecision`).
- Added `app/contracts/extensions/usage_recorder.ts` (`UsageRecorder`, `UsageRecordInput`).
- Added `app/contracts/extensions/registration_gate.ts` (`RegistrationGate`, `RegistrationGateInput`, `RegistrationGateDecision`).
- Added `app/contracts/extensions/resource_limits.ts` (`ResourceLimits`, `UserResourceLimits`).
- Added `app/contracts/extensions/admin_extensions.ts` (`AdminExtensions`, `AdminExtensionPage`).
- Added the general extension loader (`config/extensions.ts`, `providers/extensions_provider.ts`) and built-in defaults (`AllowAllUsageGate`, `EmptyAdminExtensions`).
