import { type SchemaRules } from '@adonisjs/lucid/types/schema_generator'

export default {
  types: {
    citext: {
      tsType: 'string',
      imports: [],
      decorators: [{ name: '@column' }],
    },
  },
  columns: {
    email: {
      tsType: 'string',
      imports: [],
      decorators: [{ name: '@column' }],
    },
    new_email: {
      tsType: 'string',
      imports: [],
      decorators: [{ name: '@column' }],
    },
  },
} satisfies SchemaRules
