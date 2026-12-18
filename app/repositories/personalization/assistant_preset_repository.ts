import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AssistantPreset, {
  type AssistantPresetKind,
  type AssistantPresetLabel,
} from '#models/assistant_preset'

export interface CreateAssistantPresetData {
  kind: AssistantPresetKind
  label: AssistantPresetLabel
  instructions: string
  enabled: boolean
  sortOrder: number
}

export type UpdateAssistantPresetData = Partial<CreateAssistantPresetData>

export default class AssistantPresetRepository {
  listAll(trx?: TransactionClientContract): Promise<AssistantPreset[]> {
    return AssistantPreset.query({ client: trx })
      .orderBy('sort_order', 'asc')
      .orderBy('created_at', 'asc')
      .exec()
  }

  listEnabled(
    kind?: AssistantPresetKind,
    trx?: TransactionClientContract
  ): Promise<AssistantPreset[]> {
    const query = AssistantPreset.query({ client: trx })
      .where('enabled', true)
      .orderBy('sort_order', 'asc')
      .orderBy('created_at', 'asc')
    if (kind) {
      query.where('kind', kind)
    }
    return query.exec()
  }

  findById(id: string, trx?: TransactionClientContract): Promise<AssistantPreset | null> {
    return AssistantPreset.query({ client: trx }).where('id', id).first()
  }

  create(
    data: CreateAssistantPresetData,
    trx?: TransactionClientContract
  ): Promise<AssistantPreset> {
    return AssistantPreset.create(
      {
        kind: data.kind,
        label: data.label,
        instructions: data.instructions,
        enabled: data.enabled,
        sortOrder: data.sortOrder,
      },
      { client: trx }
    )
  }

  async update(
    id: string,
    data: UpdateAssistantPresetData,
    trx?: TransactionClientContract
  ): Promise<AssistantPreset | null> {
    const preset = await this.findById(id, trx)
    if (!preset) {
      return null
    }
    preset.merge(data)
    if (trx) {
      preset.useTransaction(trx)
    }
    await preset.save()
    return preset
  }

  async delete(id: string, trx?: TransactionClientContract): Promise<boolean> {
    const rows = await AssistantPreset.query({ client: trx }).where('id', id).delete()
    return Number(rows[0] ?? 0) === 1
  }
}
