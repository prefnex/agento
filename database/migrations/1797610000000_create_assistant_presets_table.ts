import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Starter preset IDs are fixed UUIDs on purpose: the code-constant
 * `assistant_defaults` fallback in `AssistantDefaultsSettingsService`
 * points at two of them (`...1111` personality, `...2221` style), so the
 * seed and the fallback must agree deterministically on a fresh DB.
 */
const STARTER_PRESETS = [
  {
    id: '11111111-1111-7111-8111-111111111111',
    kind: 'personality',
    label: JSON.stringify({ ar: 'جاد', en: 'Serious' }),
    instructions:
      'Keep a serious, focused tone. Be direct and task-oriented; avoid jokes and casual asides.',
    sortOrder: 10,
  },
  {
    id: '11111111-1111-7111-8111-111111111112',
    kind: 'personality',
    label: JSON.stringify({ ar: 'ودود', en: 'Friendly' }),
    instructions:
      'Keep a warm, friendly tone. Be welcoming and encouraging while staying helpful and clear.',
    sortOrder: 20,
  },
  {
    id: '11111111-1111-7111-8111-111111111113',
    kind: 'personality',
    label: JSON.stringify({ ar: 'مرح', en: 'Playful' }),
    instructions:
      'Keep a playful, light tone. Use gentle humor where it fits, without distracting from the task.',
    sortOrder: 30,
  },
  {
    id: '22222222-2222-7222-8222-222222222221',
    kind: 'style',
    label: JSON.stringify({ ar: 'مختصر', en: 'Concise' }),
    instructions:
      'Communicate concisely. Lead with the answer, keep sentences short, and skip unnecessary detail.',
    sortOrder: 10,
  },
  {
    id: '22222222-2222-7222-8222-222222222222',
    kind: 'style',
    label: JSON.stringify({ ar: 'مفصّل', en: 'Detailed' }),
    instructions:
      'Communicate in detail. Explain your reasoning, cover edge cases, and structure longer answers clearly.',
    sortOrder: 20,
  },
  {
    id: '22222222-2222-7222-8222-222222222223',
    kind: 'style',
    label: JSON.stringify({ ar: 'رسمي', en: 'Formal' }),
    instructions:
      'Communicate formally. Use polished, professional language and avoid slang or contractions.',
    sortOrder: 30,
  },
  {
    id: '22222222-2222-7222-8222-222222222224',
    kind: 'style',
    label: JSON.stringify({ ar: 'عامّي', en: 'Casual' }),
    instructions:
      'Communicate casually. Use relaxed, everyday language like a helpful friend would.',
    sortOrder: 40,
  },
] as const

export default class extends BaseSchema {
  protected tableName = 'assistant_presets'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.text('kind').notNullable()
      table.jsonb('label').notNullable()
      table.text('instructions').notNullable()
      table.boolean('enabled').notNullable().defaultTo(true)
      table.integer('sort_order').notNullable().defaultTo(0)
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
    })

    this.schema.raw(`
      ALTER TABLE ${this.tableName}
        ADD CONSTRAINT assistant_presets_kind_check
          CHECK (kind IN ('personality', 'style'))
    `)
    this.schema.raw(
      `CREATE INDEX assistant_presets_kind_sort_order_idx ON ${this.tableName} (kind, sort_order)`
    )

    for (const preset of STARTER_PRESETS) {
      const esc = (value: string) => value.replace(/'/g, "''")
      this.schema.raw(
        `INSERT INTO ${this.tableName} (id, kind, label, instructions, enabled, sort_order)
         VALUES ('${esc(preset.id)}', '${esc(preset.kind)}', CAST('${esc(preset.label)}' AS jsonb), '${esc(preset.instructions)}', true, ${preset.sortOrder})`
      )
    }
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
