/* eslint-disable prettier/prettier */
import type { routes } from './index.ts'

export interface ApiDefinition {
  eventStream: typeof routes['event_stream']
  subscribe: typeof routes['subscribe']
  unsubscribe: typeof routes['unsubscribe']
  home: typeof routes['home']
  health: typeof routes['health']
  readiness: typeof routes['readiness']
  telegram: {
    webhook: typeof routes['telegram.webhook']
  }
  locale: {
    store: typeof routes['locale.store']
  }
  emailVerification: {
    notice: typeof routes['email_verification.notice']
    confirm: typeof routes['email_verification.confirm']
    resend: typeof routes['email_verification.resend']
  }
  emailChange: {
    confirm: typeof routes['email_change.confirm']
  }
  newAccount: {
    create: typeof routes['new_account.create']
    store: typeof routes['new_account.store']
  }
  session: {
    create: typeof routes['session.create']
    store: typeof routes['session.store']
    destroy: typeof routes['session.destroy']
  }
  twoFactor: {
    challenge: typeof routes['two_factor.challenge']
    verify: typeof routes['two_factor.verify']
  }
  login: {
    passkey: {
      options: typeof routes['login.passkey.options']
      verify: typeof routes['login.passkey.verify']
    }
  }
  passwordReset: {
    forgot: typeof routes['password_reset.forgot']
    send: typeof routes['password_reset.send']
    edit: typeof routes['password_reset.edit']
    update: typeof routes['password_reset.update']
  }
  dashboard: typeof routes['dashboard']
  chats: {
    index: typeof routes['chats.index']
    store: typeof routes['chats.store']
    show: typeof routes['chats.show']
    messages: {
      store: typeof routes['chats.messages.store']
    }
    thinking: {
      update: typeof routes['chats.thinking.update']
    }
    voice: {
      store: typeof routes['chats.voice.store']
    }
    files: {
      store: typeof routes['chats.files.store']
    }
  }
  tasks: {
    index: typeof routes['tasks.index']
    ideas: {
      index: typeof routes['tasks.ideas.index']
      refresh: typeof routes['tasks.ideas.refresh']
      start: typeof routes['tasks.ideas.start']
      dismiss: typeof routes['tasks.ideas.dismiss']
      snooze: typeof routes['tasks.ideas.snooze']
    }
    goals: {
      store: typeof routes['tasks.goals.store']
      update: typeof routes['tasks.goals.update']
    }
    pause: typeof routes['tasks.pause']
    resume: typeof routes['tasks.resume']
    requestApproval: typeof routes['tasks.requestApproval']
    cancel: typeof routes['tasks.cancel']
  }
  feed: {
    index: typeof routes['feed.index']
    save: typeof routes['feed.save']
    refresh: typeof routes['feed.refresh']
    setStatus: typeof routes['feed.setStatus']
    discuss: typeof routes['feed.discuss']
  }
  schedule: {
    index: typeof routes['schedule.index']
    reminders: {
      store: typeof routes['schedule.reminders.store']
      update: typeof routes['schedule.reminders.update']
      cancel: typeof routes['schedule.reminders.cancel']
      snooze: typeof routes['schedule.reminders.snooze']
    }
    monitors: {
      stop: typeof routes['schedule.monitors.stop']
      extend: typeof routes['schedule.monitors.extend']
    }
    digest: {
      save: typeof routes['schedule.digest.save']
    }
    suggestions: {
      accept: typeof routes['schedule.suggestions.accept']
      dismiss: typeof routes['schedule.suggestions.dismiss']
    }
  }
  memory: {
    index: typeof routes['memory.index']
    importShow: typeof routes['memory.importShow']
    importStore: typeof routes['memory.importStore']
    importReview: typeof routes['memory.importReview']
    importSelect: typeof routes['memory.importSelect']
    importCancel: typeof routes['memory.importCancel']
    autoMemory: typeof routes['memory.autoMemory']
    confirmPending: typeof routes['memory.confirmPending']
    dismissPending: typeof routes['memory.dismissPending']
    update: typeof routes['memory.update']
    destroy: typeof routes['memory.destroy']
  }
  vault: {
    index: typeof routes['vault.index']
    files: {
      store: typeof routes['vault.files.store']
      download: typeof routes['vault.files.download']
      preview: typeof routes['vault.files.preview']
      rename: typeof routes['vault.files.rename']
      move: typeof routes['vault.files.move']
      trash: typeof routes['vault.files.trash']
      restore: typeof routes['vault.files.restore']
      transfer: typeof routes['vault.files.transfer']
      understandRetry: typeof routes['vault.files.understandRetry']
    }
    folders: {
      store: typeof routes['vault.folders.store']
      rename: typeof routes['vault.folders.rename']
      move: typeof routes['vault.folders.move']
      destroy: typeof routes['vault.folders.destroy']
    }
    locations: {
      store: typeof routes['vault.locations.store']
      default: typeof routes['vault.locations.default']
      disconnect: typeof routes['vault.locations.disconnect']
    }
    transfers: {
      resume: typeof routes['vault.transfers.resume']
    }
    deepSearch: {
      update: typeof routes['vault.deepSearch.update']
    }
    downloadAll: {
      store: typeof routes['vault.downloadAll.store']
      consume: typeof routes['vault.downloadAll.consume']
    }
    supportOpen: {
      store: typeof routes['vault.supportOpen.store']
    }
  }
  spaces: {
    index: typeof routes['spaces.index']
    store: typeof routes['spaces.store']
    show: typeof routes['spaces.show']
    update: typeof routes['spaces.update']
    destroy: typeof routes['spaces.destroy']
    items: {
      store: typeof routes['spaces.items.store']
      remove: typeof routes['spaces.items.remove']
    }
    chats: {
      store: typeof routes['spaces.chats.store']
    }
  }
  connections: {
    index: typeof routes['connections.index']
    oauth: {
      callback: typeof routes['connections.oauth.callback']
      start: typeof routes['connections.oauth.start']
    }
    accessLevel: {
      update: typeof routes['connections.accessLevel.update']
    }
    disconnect: typeof routes['connections.disconnect']
    permissions: {
      store: typeof routes['connections.permissions.store']
      destroy: typeof routes['connections.permissions.destroy']
    }
  }
  admin: typeof routes['admin'] & {
    connectors: {
      show: typeof routes['admin.connectors.show']
      credentials: {
        update: typeof routes['admin.connectors.credentials.update']
        clear: typeof routes['admin.connectors.credentials.clear']
      }
      enabled: {
        update: typeof routes['admin.connectors.enabled.update']
      }
      limits: {
        update: typeof routes['admin.connectors.limits.update']
      }
    }
    storageBackends: {
      show: typeof routes['admin.storageBackends.show']
      primary: {
        update: typeof routes['admin.storageBackends.primary.update']
      }
      limits: {
        update: typeof routes['admin.storageBackends.limits.update']
      }
      store: typeof routes['admin.storageBackends.store']
      update: typeof routes['admin.storageBackends.update']
    }
    accounts: {
      show: typeof routes['admin.accounts.show']
      store: typeof routes['admin.accounts.store']
      suspend: typeof routes['admin.accounts.suspend']
      restore: typeof routes['admin.accounts.restore']
    }
    goalCategories: {
      show: typeof routes['admin.goalCategories.show']
      update: typeof routes['admin.goalCategories.update']
    }
    instance: {
      show: typeof routes['admin.instance.show']
      general: {
        update: typeof routes['admin.instance.general.update']
      }
      registration: {
        update: typeof routes['admin.instance.registration.update']
      }
      legal: {
        update: typeof routes['admin.instance.legal.update']
      }
      mail: {
        update: typeof routes['admin.instance.mail.update']
        test: typeof routes['admin.instance.mail.test']
      }
      security: {
        update: typeof routes['admin.instance.security.update']
      }
      lifecycle: {
        update: typeof routes['admin.instance.lifecycle.update']
      }
      retentionOptions: {
        update: typeof routes['admin.instance.retentionOptions.update']
      }
      dataExport: {
        update: typeof routes['admin.instance.dataExport.update']
      }
      taskCaps: {
        update: typeof routes['admin.instance.taskCaps.update']
      }
    }
    channels: {
      show: typeof routes['admin.channels.show']
      connect: typeof routes['admin.channels.connect']
      test: typeof routes['admin.channels.test']
      rotateSecret: typeof routes['admin.channels.rotateSecret']
      reregister: typeof routes['admin.channels.reregister']
      disconnect: typeof routes['admin.channels.disconnect']
    }
    appearance: {
      show: typeof routes['admin.appearance.show']
      update: typeof routes['admin.appearance.update']
    }
    assistantPresets: {
      show: typeof routes['admin.assistantPresets.show']
      store: typeof routes['admin.assistantPresets.store']
      defaults: {
        update: typeof routes['admin.assistantPresets.defaults.update']
      }
      update: typeof routes['admin.assistantPresets.update']
      destroy: typeof routes['admin.assistantPresets.destroy']
    }
    aiProviders: {
      show: typeof routes['admin.aiProviders.show']
      store: typeof routes['admin.aiProviders.store']
      update: typeof routes['admin.aiProviders.update']
      destroy: typeof routes['admin.aiProviders.destroy']
      chooseFunctionModel: typeof routes['admin.aiProviders.chooseFunctionModel']
      chooseVoiceWorker: typeof routes['admin.aiProviders.chooseVoiceWorker']
      fetchModels: typeof routes['admin.aiProviders.fetchModels']
      addModel: typeof routes['admin.aiProviders.addModel']
      updateModel: typeof routes['admin.aiProviders.updateModel']
      deleteModel: typeof routes['admin.aiProviders.deleteModel']
    }
  }
  privacy: {
    forgetItem: typeof routes['privacy.forgetItem']
    forgetTopic: typeof routes['privacy.forgetTopic']
    forgetConversation: typeof routes['privacy.forgetConversation']
    forgetFile: typeof routes['privacy.forgetFile']
    forgetEverything: typeof routes['privacy.forgetEverything']
    forgetPreview: typeof routes['privacy.forgetPreview']
    forgetConfirm: typeof routes['privacy.forgetConfirm']
    forgetCancel: typeof routes['privacy.forgetCancel']
  }
  terms: {
    accept: {
      show: typeof routes['terms.accept.show']
      store: typeof routes['terms.accept.store']
    }
  }
  settings: {
    account: {
      show: typeof routes['settings.account.show']
      update: typeof routes['settings.account.update']
      pause: typeof routes['settings.account.pause']
      resume: typeof routes['settings.account.resume']
      close: typeof routes['settings.account.close']
      email: {
        request: typeof routes['settings.account.email.request']
      }
    }
    channels: {
      show: typeof routes['settings.channels.show']
      telegram: {
        linkCode: typeof routes['settings.channels.telegram.linkCode']
        destroy: typeof routes['settings.channels.telegram.destroy']
      }
    }
    reauth: {
      store: typeof routes['settings.reauth.store']
      passkey: {
        options: typeof routes['settings.reauth.passkey.options']
        verify: typeof routes['settings.reauth.passkey.verify']
      }
    }
    security: {
      show: typeof routes['settings.security.show']
      password: {
        update: typeof routes['settings.security.password.update']
      }
      twoFactor: {
        setup: typeof routes['settings.security.twoFactor.setup']
        confirm: typeof routes['settings.security.twoFactor.confirm']
        recoveryCodes: typeof routes['settings.security.twoFactor.recoveryCodes']
        destroy: typeof routes['settings.security.twoFactor.destroy']
      }
      passkeys: {
        options: typeof routes['settings.security.passkeys.options']
        store: typeof routes['settings.security.passkeys.store']
        destroy: typeof routes['settings.security.passkeys.destroy']
      }
      devices: {
        destroy: typeof routes['settings.security.devices.destroy']
        revokeOthers: typeof routes['settings.security.devices.revokeOthers']
      }
      vaultKey: {
        export: typeof routes['settings.security.vaultKey.export']
        rotate: typeof routes['settings.security.vaultKey.rotate']
      }
    }
    system: {
      show: typeof routes['settings.system.show']
    }
    assistant: {
      show: typeof routes['settings.assistant.show']
      update: typeof routes['settings.assistant.update']
    }
    appearance: {
      show: typeof routes['settings.appearance.show']
      update: typeof routes['settings.appearance.update']
    }
    approvals: {
      show: typeof routes['settings.approvals.show']
      store: typeof routes['settings.approvals.store']
      destroy: typeof routes['settings.approvals.destroy']
    }
    secrets: {
      show: typeof routes['settings.secrets.show']
      store: typeof routes['settings.secrets.store']
      rotate: typeof routes['settings.secrets.rotate']
      destroy: typeof routes['settings.secrets.destroy']
    }
    privacy: {
      show: typeof routes['settings.privacy.show']
      autoMemory: {
        update: typeof routes['settings.privacy.autoMemory.update']
      }
      retention: {
        update: typeof routes['settings.privacy.retention.update']
      }
      export: {
        request: typeof routes['settings.privacy.export.request']
        download: typeof routes['settings.privacy.export.download']
      }
      eraseEverything: typeof routes['settings.privacy.eraseEverything']
    }
  }
  account: {
    closed: {
      show: typeof routes['account.closed.show']
      reopen: typeof routes['account.closed.reopen']
    }
  }
  assistant: {
    welcome: {
      store: typeof routes['assistant.welcome.store']
      saveDraft: typeof routes['assistant.welcome.saveDraft']
    }
    files: {
      show: typeof routes['assistant.files.show']
      updateMemory: typeof routes['assistant.files.updateMemory']
      update: typeof routes['assistant.files.update']
      restore: typeof routes['assistant.files.restore']
    }
  }
  approvals: {
    show: typeof routes['approvals.show']
    decide: typeof routes['approvals.decide']
    withdraw: typeof routes['approvals.withdraw']
  }
  extensions: {
    page: {
      show: typeof routes['extensions.page.show']
    }
  }
  app: {
    authorize: typeof routes['app.authorize'] & {
      store: typeof routes['app.authorize.store']
    }
  }
  api: {
    v1: {
      instance: {
        show: typeof routes['api.v1.instance.show']
      }
      auth: {
        signup: typeof routes['api.v1.auth.signup']
        login: typeof routes['api.v1.auth.login'] & {
          twoFactor: typeof routes['api.v1.auth.login.two_factor']
        }
        browser: {
          exchange: typeof routes['api.v1.auth.browser.exchange']
        }
        forgotPassword: typeof routes['api.v1.auth.forgot_password']
        logout: typeof routes['api.v1.auth.logout']
        verifyEmail: {
          resend: typeof routes['api.v1.auth.verify_email.resend']
        }
        reauth: typeof routes['api.v1.auth.reauth']
      }
      me: {
        show: typeof routes['api.v1.me.show']
      }
      account: {
        reopen: typeof routes['api.v1.account.reopen']
      }
      settings: {
        show: typeof routes['api.v1.settings.show']
        security: {
          twoFactor: {
            setup: typeof routes['api.v1.settings.security.two_factor.setup']
            confirm: typeof routes['api.v1.settings.security.two_factor.confirm']
            destroy: typeof routes['api.v1.settings.security.two_factor.destroy']
          }
          show: typeof routes['api.v1.settings.security.show']
          password: typeof routes['api.v1.settings.security.password']
          recoveryCodes: typeof routes['api.v1.settings.security.recovery_codes']
          passkeys: {
            browserUrl: typeof routes['api.v1.settings.security.passkeys.browser_url']
            destroy: typeof routes['api.v1.settings.security.passkeys.destroy']
          }
          devices: {
            destroy: typeof routes['api.v1.settings.security.devices.destroy']
            revokeOthers: typeof routes['api.v1.settings.security.devices.revoke_others']
          }
          screenControl: {
            update: typeof routes['api.v1.settings.security.screen_control.update']
          }
          vaultKey: {
            export: typeof routes['api.v1.settings.security.vault_key.export']
            rotate: typeof routes['api.v1.settings.security.vault_key.rotate']
          }
        }
        account: {
          show: typeof routes['api.v1.settings.account.show']
          update: typeof routes['api.v1.settings.account.update']
          pause: typeof routes['api.v1.settings.account.pause']
          resume: typeof routes['api.v1.settings.account.resume']
          close: typeof routes['api.v1.settings.account.close']
          email: typeof routes['api.v1.settings.account.email']
        }
        assistant: {
          show: typeof routes['api.v1.settings.assistant.show']
          update: typeof routes['api.v1.settings.assistant.update']
          welcome: {
            store: typeof routes['api.v1.settings.assistant.welcome.store']
            saveDraft: typeof routes['api.v1.settings.assistant.welcome.saveDraft']
          }
          documents: {
            index: typeof routes['api.v1.settings.assistant.documents.index']
            update: typeof routes['api.v1.settings.assistant.documents.update']
            versions: typeof routes['api.v1.settings.assistant.documents.versions']
            restore: typeof routes['api.v1.settings.assistant.documents.restore']
          }
        }
        appearance: {
          show: typeof routes['api.v1.settings.appearance.show']
          update: typeof routes['api.v1.settings.appearance.update']
        }
        approvals: {
          index: typeof routes['api.v1.settings.approvals.index']
          store: typeof routes['api.v1.settings.approvals.store']
          destroy: typeof routes['api.v1.settings.approvals.destroy']
        }
        secrets: {
          index: typeof routes['api.v1.settings.secrets.index']
          store: typeof routes['api.v1.settings.secrets.store']
          update: typeof routes['api.v1.settings.secrets.update']
          destroy: typeof routes['api.v1.settings.secrets.destroy']
        }
        privacy: {
          show: typeof routes['api.v1.settings.privacy.show']
          autoMemory: typeof routes['api.v1.settings.privacy.auto_memory']
          retention: typeof routes['api.v1.settings.privacy.retention']
          export: {
            store: typeof routes['api.v1.settings.privacy.export.store']
            show: typeof routes['api.v1.settings.privacy.export.show']
          }
        }
        channels: {
          show: typeof routes['api.v1.settings.channels.show']
          linkCode: typeof routes['api.v1.settings.channels.link_code']
          destroy: typeof routes['api.v1.settings.channels.destroy']
        }
      }
      terms: {
        show: typeof routes['api.v1.terms.show']
        accept: typeof routes['api.v1.terms.accept']
      }
      conversations: {
        index: typeof routes['api.v1.conversations.index']
        store: typeof routes['api.v1.conversations.store']
        sidebar: typeof routes['api.v1.conversations.sidebar']
        messages: {
          index: typeof routes['api.v1.conversations.messages.index']
          store: typeof routes['api.v1.conversations.messages.store']
        }
        thinking: {
          update: typeof routes['api.v1.conversations.thinking.update']
        }
        voice: {
          store: typeof routes['api.v1.conversations.voice.store']
        }
        files: {
          store: typeof routes['api.v1.conversations.files.store']
        }
      }
      screenControl: {
        session: {
          show: typeof routes['api.v1.screen_control.session.show']
          pause: typeof routes['api.v1.screen_control.session.pause']
          resume: typeof routes['api.v1.screen_control.session.resume']
          stop: typeof routes['api.v1.screen_control.session.stop']
        }
        commands: {
          take: typeof routes['api.v1.screen_control.commands.take']
          answer: typeof routes['api.v1.screen_control.commands.answer']
        }
      }
      live: {
        stream: typeof routes['api.v1.live.stream']
        subscribe: typeof routes['api.v1.live.subscribe']
        unsubscribe: typeof routes['api.v1.live.unsubscribe']
      }
      approvals: {
        show: typeof routes['api.v1.approvals.show']
        decide: typeof routes['api.v1.approvals.decide']
        withdraw: typeof routes['api.v1.approvals.withdraw']
      }
      tasks: {
        index: typeof routes['api.v1.tasks.index']
        pause: typeof routes['api.v1.tasks.pause']
        resume: typeof routes['api.v1.tasks.resume']
        cancel: typeof routes['api.v1.tasks.cancel']
        requestApproval: typeof routes['api.v1.tasks.request_approval']
      }
      goals: {
        store: typeof routes['api.v1.goals.store']
        update: typeof routes['api.v1.goals.update']
      }
      ideas: {
        index: typeof routes['api.v1.ideas.index']
        refresh: typeof routes['api.v1.ideas.refresh']
        start: typeof routes['api.v1.ideas.start']
        dismiss: typeof routes['api.v1.ideas.dismiss']
        snooze: typeof routes['api.v1.ideas.snooze']
      }
      schedule: {
        index: typeof routes['api.v1.schedule.index']
      }
      reminders: {
        store: typeof routes['api.v1.reminders.store']
        update: typeof routes['api.v1.reminders.update']
        cancel: typeof routes['api.v1.reminders.cancel']
        snooze: typeof routes['api.v1.reminders.snooze']
      }
      monitors: {
        stop: typeof routes['api.v1.monitors.stop']
        extend: typeof routes['api.v1.monitors.extend']
      }
      digest: {
        save: typeof routes['api.v1.digest.save']
      }
      suggestions: {
        accept: typeof routes['api.v1.suggestions.accept']
        dismiss: typeof routes['api.v1.suggestions.dismiss']
      }
      feed: {
        show: typeof routes['api.v1.feed.show']
        update: typeof routes['api.v1.feed.update']
        status: typeof routes['api.v1.feed.status']
        refresh: typeof routes['api.v1.feed.refresh']
        items: {
          discuss: typeof routes['api.v1.feed.items.discuss']
        }
      }
      memories: {
        index: typeof routes['api.v1.memories.index']
        changes: typeof routes['api.v1.memories.changes']
        auto: typeof routes['api.v1.memories.auto']
        update: typeof routes['api.v1.memories.update']
        destroy: typeof routes['api.v1.memories.destroy']
        pending: {
          confirm: typeof routes['api.v1.memories.pending.confirm']
          destroy: typeof routes['api.v1.memories.pending.destroy']
        }
      }
      memoryImports: {
        store: typeof routes['api.v1.memory_imports.store']
        show: typeof routes['api.v1.memory_imports.show']
        destroy: typeof routes['api.v1.memory_imports.destroy']
        select: typeof routes['api.v1.memory_imports.select']
      }
      erasures: {
        store: typeof routes['api.v1.erasures.store']
        show: typeof routes['api.v1.erasures.show']
        confirm: typeof routes['api.v1.erasures.confirm']
        cancel: typeof routes['api.v1.erasures.cancel']
      }
      vault: {
        show: typeof routes['api.v1.vault.show']
        deepSearch: typeof routes['api.v1.vault.deep_search']
        files: {
          store: typeof routes['api.v1.vault.files.store']
          download: typeof routes['api.v1.vault.files.download']
          preview: typeof routes['api.v1.vault.files.preview']
          update: typeof routes['api.v1.vault.files.update']
          destroy: typeof routes['api.v1.vault.files.destroy']
          move: typeof routes['api.v1.vault.files.move']
          restore: typeof routes['api.v1.vault.files.restore']
          transfer: typeof routes['api.v1.vault.files.transfer']
          understandRetry: typeof routes['api.v1.vault.files.understand_retry']
        }
        folders: {
          store: typeof routes['api.v1.vault.folders.store']
          update: typeof routes['api.v1.vault.folders.update']
          destroy: typeof routes['api.v1.vault.folders.destroy']
          move: typeof routes['api.v1.vault.folders.move']
        }
        locations: {
          store: typeof routes['api.v1.vault.locations.store']
          default: typeof routes['api.v1.vault.locations.default']
          disconnect: typeof routes['api.v1.vault.locations.disconnect']
        }
        transfers: {
          resume: typeof routes['api.v1.vault.transfers.resume']
        }
        downloadAll: {
          store: typeof routes['api.v1.vault.download_all.store']
          status: typeof routes['api.v1.vault.download_all.status']
          show: typeof routes['api.v1.vault.download_all.show']
        }
      }
      spaces: {
        index: typeof routes['api.v1.spaces.index']
        store: typeof routes['api.v1.spaces.store']
        show: typeof routes['api.v1.spaces.show']
        update: typeof routes['api.v1.spaces.update']
        destroy: typeof routes['api.v1.spaces.destroy']
        items: {
          store: typeof routes['api.v1.spaces.items.store']
          remove: typeof routes['api.v1.spaces.items.remove']
        }
        chats: {
          store: typeof routes['api.v1.spaces.chats.store']
        }
      }
      connections: {
        index: typeof routes['api.v1.connections.index']
        browserUrl: typeof routes['api.v1.connections.browser_url']
        accessLevel: typeof routes['api.v1.connections.access_level']
        disconnect: typeof routes['api.v1.connections.disconnect']
        permissions: {
          store: typeof routes['api.v1.connections.permissions.store']
          destroy: typeof routes['api.v1.connections.permissions.destroy']
        }
      }
    }
  }
}
