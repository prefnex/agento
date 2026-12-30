import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * A provider that lists only names stored every model as `chat`, so nothing
 * could read an image. The names are the ones `readsImagesByName` knows, as
 * they were on this day. A model with any other use set stays as it is.
 */
export default class extends BaseSchema {
  async up() {
    this.defer(async (db) => {
      await db.rawQuery(
        `UPDATE ai_models SET capabilities = array_append(capabilities, 'vision')
         WHERE 'chat' = ANY (capabilities) AND capabilities <@ ARRAY['chat', 'tools', 'reasoning']::text[] AND model_key ~* :reads AND model_key !~* :other`,
        {
          reads: String.raw`(^|[/:._-])(claude-(?!2|v2|instant)|gpt-4(o|\.1|-turbo)|gpt-[5-9]|gemini-|gemma-[34]|pixtral|llama-4|grok-4)|[._-]vl([._:-]|$)|vision`,
          other: 'audio|tts|transcribe|realtime|image|embed|search',
        }
      )
    })
  }

  /** The admin may have chosen it since. */
  async down() {}
}
