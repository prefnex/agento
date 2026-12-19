import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Goals + goal categories (K052, P012 TSK-01/TSK-10/TSK-14,
 * database.md §6): a goal is a larger ongoing outcome the user sets
 * by first picking a ready category; the 7 TSK-14 categories are
 * seeded here (labels per locale, icons = lucide names the client
 * maps, admin-editable `enabled`/`sort_order`). `goals.category_id`
 * is ON DELETE SET NULL per §6, and `tasks.goal_id` gains its
 * deferred FK (K039 left it plain) plus the §12 dashboard index
 * `(user_id, status)` K039 missed.
 */
const CATEGORIES = [
  {
    id: '11111111-1111-7111-8111-111111111151',
    key: 'health',
    label: '{"ar":"صحة","en":"Health"}',
    icon: 'HeartPulse',
    sortOrder: 1,
  },
  {
    id: '11111111-1111-7111-8111-111111111152',
    key: 'relationships',
    label: '{"ar":"علاقات","en":"Relationships"}',
    icon: 'Users',
    sortOrder: 2,
  },
  {
    id: '11111111-1111-7111-8111-111111111153',
    key: 'finance',
    label: '{"ar":"فلوس","en":"Finance"}',
    icon: 'Wallet',
    sortOrder: 3,
  },
  {
    id: '11111111-1111-7111-8111-111111111154',
    key: 'work',
    label: '{"ar":"شغل","en":"Work"}',
    icon: 'Briefcase',
    sortOrder: 4,
  },
  {
    id: '11111111-1111-7111-8111-111111111155',
    key: 'interests',
    label: '{"ar":"اهتمامات","en":"Interests"}',
    icon: 'Sparkles',
    sortOrder: 5,
  },
  {
    id: '11111111-1111-7111-8111-111111111156',
    key: 'productivity',
    label: '{"ar":"إنتاجية","en":"Productivity"}',
    icon: 'Zap',
    sortOrder: 6,
  },
  {
    id: '11111111-1111-7111-8111-111111111157',
    key: 'other',
    label: '{"ar":"أخرى","en":"Other"}',
    icon: 'Shapes',
    sortOrder: 7,
  },
] as const

export default class extends BaseSchema {
  protected tableName = 'goal_categories'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.text('key').notNullable().unique()
      table.jsonb('label').notNullable()
      table.text('icon').notNullable()
      table.integer('sort_order').notNullable().defaultTo(0)
      table.boolean('enabled').notNullable().defaultTo(true)
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
    })

    this.schema.createTable('goals', (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuidv7()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table
        .uuid('category_id')
        .nullable()
        .references('id')
        .inTable('goal_categories')
        .onDelete('SET NULL')
      table.text('title').notNullable()
      // active | done | archived (database.md §6).
      table.text('status').notNullable().defaultTo('active')
      table.integer('progress_percent').notNullable().defaultTo(0)
      // TSK-10: weekly by default; the service recomputes
      // next_report_at from this interval on create/progress.
      table.timestamp('next_report_at', { useTz: true }).nullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.raw('now()'))

      table.index(['user_id', 'status'], 'goals_user_status_idx')
      table.index(['user_id', 'created_at'], 'goals_user_created_idx')
    })
    this.schema.raw(
      `ALTER TABLE goals ADD COLUMN report_every interval NOT NULL DEFAULT interval '7 days'`
    )

    this.schema.raw(`
      ALTER TABLE goals
        ADD CONSTRAINT goals_status_check
          CHECK (status IN ('active', 'done', 'archived'))
        , ADD CONSTRAINT goals_progress_check
          CHECK (progress_percent >= 0 AND progress_percent <= 100)
    `)

    // The deferred tasks.goal_id FK (K039 sequencing) + the missing
    // §12 dashboard index.
    this.schema.alterTable('tasks', (table) => {
      table.foreign('goal_id').references('id').inTable('goals').onDelete('SET NULL')
      table.index(['user_id', 'status'], 'tasks_user_status_idx')
    })

    for (const category of CATEGORIES) {
      this.schema.raw(
        `INSERT INTO goal_categories (id, key, label, icon, sort_order, enabled)
         VALUES ('${category.id}', '${category.key}', '${category.label}'::jsonb, '${category.icon}', ${category.sortOrder}, true)`
      )
    }
  }

  async down() {
    this.schema.alterTable('tasks', (table) => {
      table.dropForeign(['goal_id'])
    })
    this.schema.raw('DROP INDEX IF EXISTS tasks_user_status_idx')
    this.schema.dropTable('goals')
    this.schema.dropTable(this.tableName)
  }
}
