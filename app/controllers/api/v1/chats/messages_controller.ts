import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import InvalidWebChatFileException from '#exceptions/conversations/invalid_web_chat_file_exception'
import AccountPolicy from '#policies/account_policy'
import WebChatService, { uploadedMimeType } from '#services/conversations/web_chat_service'
import ChatMessageTransformer, {
  type ChatMessageResource,
} from '#transformers/chats/chat_message_transformer'
import { appChatFileValidator, appChatTextValidator } from '#validators/conversations/web_chat'

type SentMessage = Awaited<ReturnType<WebChatService['sendText']>>

function toResource(message: SentMessage): ChatMessageResource {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    createdAt: message.createdAt.toISO(),
    card: null,
  }
}

/** Sending is accepted (`202`); the assistant's reply comes later, in the conversation. */
@inject()
export default class MessagesController {
  constructor(private webChat: WebChatService) {}

  async store({ auth, bouncer, params, request, response, serialize }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const { text, clientMessageId } = await request.validateUsing(appChatTextValidator)
    const message = await this.webChat.sendText(
      { userId: auth.getUserOrFail().id, via: 'app' },
      params.id,
      text,
      clientMessageId
    )
    response.status(202)
    return serialize(ChatMessageTransformer.transform(toResource(message)))
  }

  async storeFile({ auth, bouncer, params, request, response, serialize }: HttpContext) {
    await bouncer.with(AccountPolicy).authorize('manageOwnAccount')
    const { caption, clientMessageId } = await request.validateUsing(appChatFileValidator)
    const file = request.file('file')
    if (!file?.tmpPath) {
      throw new InvalidWebChatFileException('file_required')
    }
    const message = await this.webChat.sendFile(
      { userId: auth.getUserOrFail().id, via: 'app' },
      params.id,
      {
        tmpPath: file.tmpPath,
        fileName: file.clientName,
        mimeType: uploadedMimeType(file),
        size: file.size,
      },
      caption ?? null,
      clientMessageId
    )
    response.status(202)
    return serialize(ChatMessageTransformer.transform(toResource(message)))
  }
}
