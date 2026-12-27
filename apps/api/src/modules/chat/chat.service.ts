import { db } from "../../db.js";
import { notFound } from "../../errors.js";
import { searchDocuments } from "../rag/rag.service.js";
import type { ChatHistoryMessage, ChatSource } from "./chat.provider.js";

export interface ConversationRecord {
  id: string;
  organizationId: string;
  userId: string;
  title: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface MessageRecord {
  id: string;
  conversationId: string;
  role: "user" | "assistant" | "system";
  content: string;
  sources: ChatSource[];
  metadata: Record<string, unknown>;
  createdAt: Date;
}

interface ConversationRow {
  id: string;
  organization_id: string;
  user_id: string;
  title: string;
  created_at: Date;
  updated_at: Date;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  sources: ChatSource[];
  metadata: Record<string, unknown>;
  created_at: Date;
}

function mapConversationRow(row: ConversationRow): ConversationRecord {
  return {
    id: row.id,
    organizationId: row.organization_id,
    userId: row.user_id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMessageRow(row: MessageRow): MessageRecord {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    role: row.role,
    content: row.content,
    sources: Array.isArray(row.sources) ? row.sources : [],
    metadata:
      row.metadata && typeof row.metadata === "object" ? row.metadata : {},
    createdAt: row.created_at,
  };
}

function buildConversationTitle(message: string): string {
  const normalized = message.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return "Nova conversa";
  }

  return normalized.length > 80
    ? `${normalized.slice(0, 77).trimEnd()}...`
    : normalized;
}

function buildExcerpt(content: string, maxLength = 240): string {
  const normalized = content.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength - 3).trimEnd()}...`;
}

export async function createConversation(
  organizationId: string,
  userId: string,
  title: string
): Promise<ConversationRecord> {
  const result = await db.query<ConversationRow>(
    `
      INSERT INTO conversations (organization_id, user_id, title)
      VALUES ($1, $2, $3)
      RETURNING id, organization_id, user_id, title, created_at, updated_at
    `,
    [organizationId, userId, title]
  );

  return mapConversationRow(result.rows[0]);
}

export async function listConversations(
  organizationId: string,
  userId: string,
  limit: number
): Promise<ConversationRecord[]> {
  const result = await db.query<ConversationRow>(
    `
      SELECT id, organization_id, user_id, title, created_at, updated_at
      FROM conversations
      WHERE organization_id = $1
        AND user_id = $2
      ORDER BY updated_at DESC
      LIMIT $3
    `,
    [organizationId, userId, limit]
  );

  return result.rows.map(mapConversationRow);
}

export async function getConversation(
  conversationId: string,
  organizationId: string,
  userId: string
): Promise<ConversationRecord | null> {
  const result = await db.query<ConversationRow>(
    `
      SELECT id, organization_id, user_id, title, created_at, updated_at
      FROM conversations
      WHERE id = $1
        AND organization_id = $2
        AND user_id = $3
      LIMIT 1
    `,
    [conversationId, organizationId, userId]
  );

  const row = result.rows[0];
  return row ? mapConversationRow(row) : null;
}

export async function deleteConversation(
  conversationId: string,
  organizationId: string,
  userId: string
): Promise<boolean> {
  const result = await db.query<{ id: string }>(
    `
      DELETE FROM conversations
      WHERE id = $1
        AND organization_id = $2
        AND user_id = $3
      RETURNING id
    `,
    [conversationId, organizationId, userId]
  );

  return (result.rowCount ?? 0) > 0;
}

export async function listMessages(
  conversationId: string,
  organizationId: string,
  userId: string,
  limit: number
): Promise<{
  conversation: ConversationRecord;
  messages: MessageRecord[];
} | null> {
  const conversation = await getConversation(
    conversationId,
    organizationId,
    userId
  );

  if (!conversation) {
    return null;
  }

  const result = await db.query<MessageRow>(
    `
      SELECT id, conversation_id, role, content, sources, metadata, created_at
      FROM messages
      WHERE conversation_id = $1
        AND organization_id = $2
      ORDER BY created_at ASC
      LIMIT $3
    `,
    [conversationId, organizationId, limit]
  );

  return {
    conversation,
    messages: result.rows.map(mapMessageRow),
  };
}

export async function getRecentHistory(
  conversationId: string,
  organizationId: string,
  limit = 10
): Promise<ChatHistoryMessage[]> {
  const result = await db.query<{
    role: "user" | "assistant";
    content: string;
  }>(
    `
      SELECT role, content
      FROM (
        SELECT role, content, created_at
        FROM messages
        WHERE conversation_id = $1
          AND organization_id = $2
          AND role IN ('user', 'assistant')
        ORDER BY created_at DESC
        LIMIT $3
      ) recent
      ORDER BY created_at ASC
    `,
    [conversationId, organizationId, limit]
  );

  return result.rows.map((row) => ({
    role: row.role,
    content: row.content,
  }));
}

export interface SaveMessageParams {
  conversationId: string;
  organizationId: string;
  role: "user" | "assistant" | "system";
  content: string;
  sources?: ChatSource[];
  metadata?: Record<string, unknown>;
}

export async function saveMessage(
  params: SaveMessageParams
): Promise<MessageRecord> {
  const result = await db.query<MessageRow>(
    `
      INSERT INTO messages (
        conversation_id,
        organization_id,
        role,
        content,
        sources,
        metadata
      )
      VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)
      RETURNING id, conversation_id, role, content, sources, metadata, created_at
    `,
    [
      params.conversationId,
      params.organizationId,
      params.role,
      params.content,
      JSON.stringify(params.sources ?? []),
      JSON.stringify(params.metadata ?? {}),
    ]
  );

  await db.query(
    `
      UPDATE conversations
      SET updated_at = NOW()
      WHERE id = $1
        AND organization_id = $2
    `,
    [params.conversationId, params.organizationId]
  );

  return mapMessageRow(result.rows[0]);
}

export interface PrepareChatTurnParams {
  organizationId: string;
  userId: string;
  conversationId?: string;
  message: string;
  topK: number;
}

export interface PrepareChatTurnResult {
  conversation: ConversationRecord;
  userMessage: MessageRecord;
  history: ChatHistoryMessage[];
  sources: ChatSource[];
}

export async function prepareChatTurn(
  params: PrepareChatTurnParams
): Promise<PrepareChatTurnResult> {
  let conversation: ConversationRecord | null = null;

  if (params.conversationId) {
    conversation = await getConversation(
      params.conversationId,
      params.organizationId,
      params.userId
    );

    if (!conversation) {
      throw notFound("Conversa não encontrada", "CONVERSATION_NOT_FOUND");
    }
  } else {
    conversation = await createConversation(
      params.organizationId,
      params.userId,
      buildConversationTitle(params.message)
    );
  }

  const history = await getRecentHistory(
    conversation.id,
    params.organizationId,
    10
  );

  const userMessage = await saveMessage({
    conversationId: conversation.id,
    organizationId: params.organizationId,
    role: "user",
    content: params.message,
  });

  const searchResults = await searchDocuments(
    params.organizationId,
    params.message,
    params.topK
  );

  const sources: ChatSource[] = searchResults.map((item) => ({
    chunkId: item.chunkId,
    documentId: item.documentId,
    documentName: item.documentName,
    chunkIndex: item.chunkIndex,
    score: Number(item.score),
    excerpt: buildExcerpt(item.content),
  }));

  return {
    conversation,
    userMessage,
    history,
    sources,
  };
}
