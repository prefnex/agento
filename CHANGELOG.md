# Changelog

All notable changes to Agento (`core`) are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versioning follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- `app/contracts/extensions/resource_policy.ts` (`ResourcePolicy`, `ActorResourcePolicy`) (EXT-14, EXT-30): a supplementary per-actor policy for dimensions `ResourceLimits` (EXT-04) does not name — the monitor check floor, active reminders, per-file size, hosted storage, linked accounts, voice session duration, parallel tasks and retention, plus feature access; the standalone default (`InstanceSettingResourcePolicy`) reads the existing instance settings, so disabled limits keep instance behaviour. `ResourceLimits` is unchanged.
- `app/contracts/extensions/provider_policy.ts` (`ProviderPolicy`, `CredentialSource`, `ProviderCredentialSourceInput`, `ProviderCredentialSourceDecision`, `ModelActivationInput`, `ModelActivationDecision`, `ProviderResponsePolicyInput`, `ProviderResponsePolicy`) (EXT-16, EXT-30): generic credential-origin, model-activation and response-policy checks consulted before primary and fallback selection, on manual model activation and catalog-sync reactivation, and on text calls; the standalone default (`InstanceProviderPolicy`) keeps the instance owner's provider choices, activation and response policy unchanged, and a user-only decision never falls back to the instance credential on missing, rejected or expired user keys.
- `app/contracts/extensions/instance_administration.ts` (`InstanceAdministration`, `InstanceAccount`, `AddInstanceAccount`, `LocalHealthCheck`) (EXT-19, EXT-30): single-host operations for basic account administration (list/add/suspend/restore with no seat limit), choosing the one primary managed storage backend, and reading local system health; the standalone default (`StandaloneInstanceAdministration`) delegates to the core account, storage-backend and health services. Admin accounts screen (`/admin/accounts`), suspend/restore with re-authentication, and explicit primary storage selection (new managed uploads land on the primary while active; files on other backends stay readable) added.
- `app/contracts/extensions/registration_lifecycle.ts` (`RegistrationLifecycle`, `RegistrationFormAvailabilityInput`, `RegistrationCompletionInput`, `RegistrationCreatedUser`) (EXT-13, EXT-30): transaction-aware completion after a new user is inserted (throwing rolls back creation) plus form-availability for admitted requests while ordinary registration is closed; the standalone default (`InstanceSettingRegistrationLifecycle`) keeps instance-setting behaviour and does nothing on completion. `RegistrationGate` (EXT-03) is unchanged.
- `app/contracts/extensions/runtime_state.ts` (`RuntimeState`, `RuntimeStateSnapshot`, `ProcessRole`, `ProcessReadiness`) (EXT-19, EXT-30, EXT-32): neutral local process readiness and role state for this process only; the default (`LocalRuntimeState`) reports the shared local runtime drained on shutdown. No existing contract changes shape.
- Graceful drain (SO-13, OPS-21): `GET /ready` (route `readiness`) beside the unchanged `GET /health`; a draining process answers `503` on `/ready` and refuses new HTTP intake while in-flight HTTP and queue work completes. Singleton scheduled jobs keep one stable scheduler id per job name across workers (SO-04).
- `app/contracts/extensions/usage_lifecycle.ts` (`UsageLifecycle`, `UsageAttemptBeforeInput`, `UsageAttemptAdmission`, `UsageAttemptAfterInput`, `UsageAttemptOutcome`) (EXT-15, EXT-30): each metered provider attempt is admitted before dispatch and completed once after with its ledger identity, measured tokens/cost/duration, key source, fallback and task correlation; the default (`DelegatingUsageLifecycle`) delegates to the unchanged `UsageGate`/`UsageRecorder` contracts.
- `app/contracts/extensions/web_extensions.ts` (`WebExtensions`, `WebExtensionPage`, `WebExtensionTranslationSource`) (EXT-17, EPG-01..03): enabled packages contribute Inertia pages, settings/contextual entries and `ar`/`en` translations at build time; the default (`EmptyWebExtensions`) contributes nothing.
- Generic signed-in route `extensions.page.show` (`/extensions/:key`) gating extension pages server-side per actor.

### Changed
- `AdminExtensionPage` gained an optional `routeParams` field (additive, EXT-30); `AdminExtensions` (EXT-05) is otherwise unchanged.

## [0.1.0-beta.2] — Deploy fixes

### Fixed
- Docker: PostgreSQL 18 failed to start because its volume was mounted at `/var/lib/postgresql/data`; it now mounts at `/var/lib/postgresql`.
- Docker: every page returned 500 "Missing manifest file". The image now places the compiled build at `/app`, so the app root and the working directory match.
- Docker: `storage/` (data exports, GeoIP) resolved outside the mounted volume and was lost on restart; it now lives on the `agento_storage` volume.
- Bare-metal: `systemd` units run from `current/build`, and each release links `build/storage` to `shared/storage` so it survives upgrades.
- Compose files and the installer default to the `v0.1.0-beta.2` images.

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
