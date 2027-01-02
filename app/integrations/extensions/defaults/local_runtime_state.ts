import RuntimeState, { type RuntimeStateSnapshot } from '#contracts/extensions/runtime_state'
import type ProcessRuntimeService from '#services/system/process_runtime_service'
import { processRuntime } from '#services/system/process_runtime_service'

/**
 * Default `RuntimeState` (EXT-19): reports this process's own local
 * readiness and role state, backed by the shared runtime instance the
 * entry points drain on shutdown.
 */
export default class LocalRuntimeState extends RuntimeState {
  constructor(private runtime: ProcessRuntimeService = processRuntime) {
    super()
  }

  async getState(): Promise<RuntimeStateSnapshot> {
    return this.runtime.snapshot()
  }

  async beginDrain(): Promise<void> {
    this.runtime.beginDrain()
  }
}
