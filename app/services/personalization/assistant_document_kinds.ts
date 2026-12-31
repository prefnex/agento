export const ASSISTANT_DOCUMENT_KINDS = ['soul', 'style'] as const

export type AssistantDocumentKind = (typeof ASSISTANT_DOCUMENT_KINDS)[number]

export type AssistantDocumentTexts = Record<AssistantDocumentKind, string>
