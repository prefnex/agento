/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-controller-data-access',
      severity: 'error',
      comment:
        'ARC-01: Controllers must not import models or repositories directly; delegate data access to services.',
      from: {
        path: '^app/controllers/',
      },
      to: {
        path: '^app/(models|repositories)/',
      },
    },
    {
      name: 'no-cross-module-repository',
      severity: 'error',
      comment:
        'ARC-31: Code under app/<layer>/<module>/ may only import repositories owned by the same module.',
      from: {
        path: '^app/[^/]+/([^/]+)/',
      },
      to: {
        path: '^app/repositories/',
        pathNot: '^app/repositories/$1/',
      },
    },
    // ARC-31: Models are owned by modules; add one rule per model file as new modules and models are added.
    {
      name: 'no-cross-module-model-user',
      severity: 'error',
      comment:
        'ARC-31: app/models/user.ts is owned by the account module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!account/)[^/]+/',
      },
      to: {
        path: '^app/models/user\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-activity-log',
      severity: 'error',
      comment:
        'ARC-31: app/models/activity_log.ts is owned by the activity module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!activity/)[^/]+/',
      },
      to: {
        path: '^app/models/activity_log\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-outbox-entry',
      severity: 'error',
      comment:
        'ARC-31: app/models/outbox_entry.ts is owned by the queue module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!queue/)[^/]+/',
      },
      to: {
        path: '^app/models/outbox_entry\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-instance-setting',
      severity: 'error',
      comment:
        'ARC-31: app/models/instance_setting.ts is owned by the settings module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!settings/)[^/]+/',
      },
      to: {
        path: '^app/models/instance_setting\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-terms-acceptance',
      severity: 'error',
      comment:
        'ARC-31: app/models/terms_acceptance.ts is owned by the account module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!account/)[^/]+/',
      },
      to: {
        path: '^app/models/terms_acceptance\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-auth-token',
      severity: 'error',
      comment:
        'ARC-31: app/models/auth_token.ts is owned by the account module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!account/)[^/]+/',
      },
      to: {
        path: '^app/models/auth_token\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-user-totp',
      severity: 'error',
      comment:
        'ARC-31: app/models/user_totp.ts is owned by the account module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!account/)[^/]+/',
      },
      to: {
        path: '^app/models/user_totp\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-recovery-code',
      severity: 'error',
      comment:
        'ARC-31: app/models/recovery_code.ts is owned by the account module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!account/)[^/]+/',
      },
      to: {
        path: '^app/models/recovery_code\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-user-device',
      severity: 'error',
      comment:
        'ARC-31: app/models/user_device.ts is owned by the account module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!account/)[^/]+/',
      },
      to: {
        path: '^app/models/user_device\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-screen-control-session',
      severity: 'error',
      comment:
        'ARC-31: app/models/screen_control_session.ts is owned by the screen_control module.',
      from: {
        path: '^app/[^/]+/(?!screen_control/)[^/]+/',
      },
      to: {
        path: '^app/models/screen_control_session\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-passkey',
      severity: 'error',
      comment:
        'ARC-31: app/models/passkey.ts is owned by the account module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!account/)[^/]+/',
      },
      to: {
        path: '^app/models/passkey\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-assistant-preset',
      severity: 'error',
      comment:
        'ARC-31: app/models/assistant_preset.ts is owned by the personalization module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!personalization/)[^/]+/',
      },
      to: {
        path: '^app/models/assistant_preset\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-assistant-profile',
      severity: 'error',
      comment:
        'ARC-31: app/models/assistant_profile.ts is owned by the personalization module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!personalization/)[^/]+/',
      },
      to: {
        path: '^app/models/assistant_profile\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-user-preference',
      severity: 'error',
      comment:
        'ARC-31: app/models/user_preference.ts is owned by the appearance module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!appearance/)[^/]+/',
      },
      to: {
        path: '^app/models/user_preference\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-channel-identity',
      severity: 'error',
      comment:
        'ARC-31: app/models/channel_identity.ts is owned by the channels module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!channels/)[^/]+/',
      },
      to: {
        path: '^app/models/channel_identity\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-conversation',
      severity: 'error',
      comment:
        'ARC-31: app/models/conversation.ts is owned by the conversations module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!conversations/)[^/]+/',
      },
      to: {
        path: '^app/models/conversation\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-message',
      severity: 'error',
      comment:
        'ARC-31: app/models/message.ts is owned by the conversations module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!conversations/)[^/]+/',
      },
      to: {
        path: '^app/models/message\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-message-dedupe-key',
      severity: 'error',
      comment:
        'ARC-31: app/models/message_dedupe_key.ts is owned by the conversations module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!conversations/)[^/]+/',
      },
      to: {
        path: '^app/models/message_dedupe_key\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-task',
      severity: 'error',
      comment:
        'ARC-31: app/models/task.ts is owned by the conversations module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!conversations/)[^/]+/',
      },
      to: {
        path: '^app/models/task\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-task-step',
      severity: 'error',
      comment:
        'ARC-31: app/models/task_step.ts is owned by the conversations module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!conversations/)[^/]+/',
      },
      to: {
        path: '^app/models/task_step\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-task-step-key',
      severity: 'error',
      comment:
        'ARC-31: app/models/task_step_key.ts is owned by the conversations module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!conversations/)[^/]+/',
      },
      to: {
        path: '^app/models/task_step_key\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-goal',
      severity: 'error',
      comment:
        'ARC-31: app/models/goal.ts is owned by the tasks module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!tasks/)[^/]+/',
      },
      to: {
        path: '^app/models/goal\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-assistant-idea',
      severity: 'error',
      comment:
        'ARC-31: app/models/assistant_idea.ts is owned by the tasks module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!tasks/)[^/]+/',
      },
      to: {
        path: '^app/models/assistant_idea\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-goal-category',
      severity: 'error',
      comment:
        'ARC-31: app/models/goal_category.ts is owned by the tasks module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!tasks/)[^/]+/',
      },
      to: {
        path: '^app/models/goal_category\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-approval',
      severity: 'error',
      comment:
        'ARC-31: app/models/approval.ts is owned by the approvals module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!approvals/)[^/]+/',
      },
      to: {
        path: '^app/models/approval\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-approval-delivery',
      severity: 'error',
      comment:
        'ARC-31: app/models/approval_delivery.ts is owned by the approvals module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!approvals/)[^/]+/',
      },
      to: {
        path: '^app/models/approval_delivery\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-standing-approval',
      severity: 'error',
      comment:
        'ARC-31: app/models/standing_approval.ts is owned by the approvals module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!approvals/)[^/]+/',
      },
      to: {
        path: '^app/models/standing_approval\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-ai-provider',
      severity: 'error',
      comment:
        'ARC-31: app/models/ai_provider.ts is owned by the ai module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!ai/)[^/]+/',
      },
      to: {
        path: '^app/models/ai_provider\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-ai-model',
      severity: 'error',
      comment:
        'ARC-31: app/models/ai_model.ts is owned by the ai module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!ai/)[^/]+/',
      },
      to: {
        path: '^app/models/ai_model\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-ai-function-model',
      severity: 'error',
      comment:
        'ARC-31: app/models/ai_function_model.ts is owned by the ai module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!ai/)[^/]+/',
      },
      to: {
        path: '^app/models/ai_function_model\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-usage-record',
      severity: 'error',
      comment:
        'ARC-31: app/models/usage_record.ts is owned by the ai module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!ai/)[^/]+/',
      },
      to: {
        path: '^app/models/usage_record\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-user-secret',
      severity: 'error',
      comment:
        'ARC-31: app/models/user_secret.ts is owned by the secrets module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!(secrets|keys)/)[^/]+/',
      },
      to: {
        path: '^app/models/user_secret\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-user-key',
      severity: 'error',
      comment:
        'ARC-31: app/models/user_key.ts is owned by the secrets module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!(secrets|keys)/)[^/]+/',
      },
      to: {
        path: '^app/models/user_key\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-memory',
      severity: 'error',
      comment:
        'ARC-31: app/models/memory.ts is owned by the memory module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!memory/)[^/]+/',
      },
      to: {
        path: '^app/models/memory\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-memory-embedding',
      severity: 'error',
      comment:
        'ARC-31: app/models/memory_embedding.ts is owned by the memory module; add a rule per new model as modules are added.',
      from: {
        path: '^app/[^/]+/(?!memory/)[^/]+/',
      },
      to: {
        path: '^app/models/memory_embedding\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-vault-file',
      severity: 'error',
      comment: 'ARC-31: app/models/vault_file.ts is owned by the vault module (K049).',
      from: {
        path: '^app/[^/]+/(?!vault/)[^/]+/',
      },
      to: {
        path: '^app/models/vault_file\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-vault-folder',
      severity: 'error',
      comment: 'ARC-31: app/models/vault_folder.ts is owned by the vault module (K049).',
      from: {
        path: '^app/[^/]+/(?!vault/)[^/]+/',
      },
      to: {
        path: '^app/models/vault_folder\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-vault-file-embedding',
      severity: 'error',
      comment: 'ARC-31: app/models/vault_file_embedding.ts is owned by the vault module (K049).',
      from: {
        path: '^app/[^/]+/(?!vault/)[^/]+/',
      },
      to: {
        path: '^app/models/vault_file_embedding\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-vault-transfer',
      severity: 'error',
      comment: 'ARC-31: app/models/vault_transfer.ts is owned by the vault module (K049).',
      from: {
        path: '^app/[^/]+/(?!vault/)[^/]+/',
      },
      to: {
        path: '^app/models/vault_transfer\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-storage-backend',
      severity: 'error',
      comment: 'ARC-31: app/models/storage_backend.ts is owned by the vault module (K049).',
      from: {
        path: '^app/[^/]+/(?!vault/)[^/]+/',
      },
      to: {
        path: '^app/models/storage_backend\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-storage-location',
      severity: 'error',
      comment: 'ARC-31: app/models/storage_location.ts is owned by the vault module (K049).',
      from: {
        path: '^app/[^/]+/(?!vault/)[^/]+/',
      },
      to: {
        path: '^app/models/storage_location\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-feed',
      severity: 'error',
      comment: 'ARC-31: app/models/feed.ts is owned by the feed module (K058).',
      from: {
        path: '^app/[^/]+/(?!feed/)[^/]+/',
      },
      to: {
        path: '^app/models/feed\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-feed-item',
      severity: 'error',
      comment: 'ARC-31: app/models/feed_item.ts is owned by the feed module (K058).',
      from: {
        path: '^app/[^/]+/(?!feed/)[^/]+/',
      },
      to: {
        path: '^app/models/feed_item\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-connection',
      severity: 'error',
      comment: 'ARC-31: app/models/connection.ts is owned by the connections module (K062).',
      from: {
        path: '^app/[^/]+/(?!connections/)[^/]+/',
      },
      to: {
        path: '^app/models/connection\\.ts$',
      },
    },
    {
      name: 'no-cross-module-model-connection-permission',
      severity: 'error',
      comment:
        'ARC-31: app/models/connection_permission.ts is owned by the connections module (K062).',
      from: {
        path: '^app/[^/]+/(?!connections/)[^/]+/',
      },
      to: {
        path: '^app/models/connection_permission\\.ts$',
      },
    },
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'ARC-32: Circular dependencies are forbidden.',
      from: {},
      to: {
        circular: true,
      },
    },
    {
      name: 'no-service-imports-integration',
      severity: 'error',
      comment:
        'ARC-21: Services must take contracts from the container and never import implementations under app/integrations/; only providers bind them.',
      from: {
        path: '^app/services/',
      },
      to: {
        path: '^app/integrations/',
      },
    },
    {
      name: 'ai-sdk-only-in-integrations',
      severity: 'error',
      comment:
        'ARC-22: AI SDK packages (ai, @ai-sdk/*, openai, @anthropic-ai/*) may only be imported under app/integrations/ai/**.',
      from: {
        pathNot: '^app/integrations/ai/',
      },
      to: {
        path: '^(node_modules/)?(ai(/|$)|@ai-sdk/|openai(/|$)|@anthropic-ai/)',
      },
    },
    {
      name: 'no-cloud-or-fixture-import',
      severity: 'error',
      comment:
        'EXT-23: Core code under app/, start/, providers/, bin/ or inertia/ must never import from cloud/ or tests/fixtures/.',
      from: {
        path: '^(app|start|providers|bin|inertia)/',
      },
      to: {
        path: '(^|/)(\\.\\./)*cloud(/|$)|(^|/)tests/fixtures(/|$)|agento-cloud',
      },
    },
  ],
  options: {
    doNotFollow: {
      path: ['node_modules', '^tests/'],
    },
    exclude: {
      path: ['^\\.adonisjs/', '^build/'],
    },
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: 'tsconfig.json',
    },
    webpackConfig: {
      fileName: '.dependency-cruiser.resolve.cjs',
    },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
    reporterOptions: {
      text: {
        highlightFocused: true,
      },
    },
  },
}
