# Changelog

All notable changes to `agento` core — including every change to stable contracts under `app/contracts/` (EXT-32) — are documented here.

## Unreleased

### Contracts (EXT-01..05, EXT-30, EXT-32)

- Added `app/contracts/extensions/usage_gate.ts` (`UsageGate`, `UsageOperation`, `UsageGateInput`, `UsageGateDecision`).
- Added `app/contracts/extensions/usage_recorder.ts` (`UsageRecorder`, `UsageRecordInput`).
- Added `app/contracts/extensions/registration_gate.ts` (`RegistrationGate`, `RegistrationGateInput`, `RegistrationGateDecision`).
- Added `app/contracts/extensions/resource_limits.ts` (`ResourceLimits`, `UserResourceLimits`).
- Added `app/contracts/extensions/admin_extensions.ts` (`AdminExtensions`, `AdminExtensionPage`).
- Added the general extension loader (`config/extensions.ts`, `providers/extensions_provider.ts`) and built-in defaults (`AllowAllUsageGate`, `EmptyAdminExtensions`).
