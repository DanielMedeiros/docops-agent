import { z } from "zod";
import { db } from "../../db.js";
import { conflict, notFound } from "../../errors.js";
import type { UserRole } from "../../permissions.js";
import { documentIndexQueue } from "../documents/document-index.queue.js";
import { searchDocuments } from "../rag/rag.service.js";

export type ToolRiskLevel = "low" | "medium" | "high";

export interface ToolExecutionContext {
  organizationId: string;
  userId: string;
  userRole: UserRole;
  conversationId?: string;
}

export interface ToolParameterMeta {
  name: string;
  type: "string" | "number" | "boolean";
  required: boolean;
  description: string;
}

export interface PublicToolDefinition {
  name: string;
  description: string;
  riskLevel: ToolRiskLevel;
  requiresApproval: boolean;
  parameters: ToolParameterMeta[];
}

export interface ToolDefinition<TInput extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  description: string;
  riskLevel: ToolRiskLevel;
  requiresApproval: boolean;
  parameters: ToolParameterMeta[];
  inputSchema: TInput;
  execute: (
    args: z.infer<TInput>,
    context: ToolExecutionContext
  ) => Promise<Record<string, unknown>>;
}

export interface RegisteredTool {
  name: string;
  description: string;
  riskLevel: ToolRiskLevel;
  requiresApproval: boolean;
  parameters: ToolParameterMeta[];
  inputSchema: z.ZodTypeAny;
  execute: (
    args: unknown,
    context: ToolExecutionContext
  ) => Promise<Record<string, unknown>>;
}

function defineTool<TInput extends z.ZodTypeAny>(
  def: ToolDefinition<TInput>
): RegisteredTool {
  return {
    name: def.name,
    description: def.description,
    riskLevel: def.riskLevel,
    requiresApproval: def.requiresApproval,
    parameters: def.parameters,
    inputSchema: def.inputSchema,
    execute: (args, context) => {
      const parsed = def.inputSchema.parse(args);
      return def.execute(parsed, context);
    },
  };
}

function buildExcerpt(content: string, maxLength = 240): string {
  const normalized = content.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength - 3).trimEnd()}...`;
}

const searchDocumentsInputSchema = z.object({
  query: z.string().trim().min(2).max(1000),
  limit: z.coerce.number().int().min(1).max(10).default(5),
});

const getDocumentStatusInputSchema = z.object({
  documentId: z.string().uuid(),
});

const reindexDocumentInputSchema = z.object({
  documentId: z.string().uuid(),
  reason: z.string().trim().min(3).max(500),
});

const deleteDocumentInputSchema = z.object({
  documentId: z.string().uuid(),
  reason: z.string().trim().min(3).max(500),
});

const searchDocumentsTool: ToolDefinition<typeof searchDocumentsInputSchema> = {
  name: "search_documents",
  description:
    "Executa busca híbrida (vetorial + texto completo) nos documentos indexados da organização.",
  riskLevel: "low",
  requiresApproval: false,
  parameters: [
    {
      name: "query",
      type: "string",
      required: true,
      description: "Texto ou pergunta para buscar nos documentos.",
    },
    {
      name: "limit",
      type: "number",
      required: false,
      description: "Quantidade máxima de resultados (1 a 10, padrão 5).",
    },
  ],
  inputSchema: searchDocumentsInputSchema,
  async execute(args, context) {
    const results = await searchDocuments(
      context.organizationId,
      args.query,
      args.limit
    );

    return {
      count: results.length,
      results: results.map((item) => ({
        chunkId: item.chunkId,
        documentId: item.documentId,
        documentName: item.documentName,
        chunkIndex: item.chunkIndex,
        score: Number(item.score),
        excerpt: buildExcerpt(item.content),
      })),
    };
  },
};

const getDocumentStatusTool: ToolDefinition<typeof getDocumentStatusInputSchema> =
  {
    name: "get_document_status",
    description:
      "Consulta o status de processamento e a contagem de chunks indexados de um documento da organização.",
    riskLevel: "low",
    requiresApproval: false,
    parameters: [
      {
        name: "documentId",
        type: "string",
        required: true,
        description: "UUID do documento.",
      },
    ],
    inputSchema: getDocumentStatusInputSchema,
    async execute(args, context) {
      const result = await db.query<{
        id: string;
        original_name: string;
        status: string;
        mime_type: string;
        file_size_bytes: string | number;
        error_message: string | null;
        updated_at: Date;
        total_chunks: number;
        indexed_chunks: number;
      }>(
        `
          SELECT
            d.id,
            d.original_name,
            d.status,
            d.mime_type,
            d.file_size_bytes,
            d.error_message,
            d.updated_at,
            COUNT(c.id)::int AS total_chunks,
            COUNT(c.embedding)::int AS indexed_chunks
          FROM documents d
          LEFT JOIN document_chunks c
            ON c.document_id = d.id
           AND c.organization_id = d.organization_id
          WHERE d.id = $1
            AND d.organization_id = $2
          GROUP BY d.id
          LIMIT 1
        `,
        [args.documentId, context.organizationId]
      );

      const row = result.rows[0];
      if (!row) {
        throw notFound("Documento não encontrado", "DOCUMENT_NOT_FOUND");
      }

      return {
        documentId: row.id,
        originalName: row.original_name,
        status: row.status,
        mimeType: row.mime_type,
        fileSizeBytes: Number(row.file_size_bytes),
        totalChunks: row.total_chunks,
        indexedChunks: row.indexed_chunks,
        errorMessage: row.error_message,
        updatedAt: row.updated_at,
      };
    },
  };

const reindexDocumentTool: ToolDefinition<typeof reindexDocumentInputSchema> = {
  name: "reindex_document",
  description:
    "Limpa os embeddings de um documento concluído e o reenfileira para reindexação no worker (requer aprovação).",
  riskLevel: "medium",
  requiresApproval: true,
  parameters: [
    {
      name: "documentId",
      type: "string",
      required: true,
      description: "UUID do documento a ser reindexado.",
    },
    {
      name: "reason",
      type: "string",
      required: true,
      description: "Justificativa para a reindexação.",
    },
  ],
  inputSchema: reindexDocumentInputSchema,
  async execute(args, context) {
    const docResult = await db.query<{
      id: string;
      original_name: string;
      status: string;
    }>(
      `
        SELECT id, original_name, status
        FROM documents
        WHERE id = $1
          AND organization_id = $2
        LIMIT 1
      `,
      [args.documentId, context.organizationId]
    );

    const doc = docResult.rows[0];
    if (!doc) {
      throw notFound("Documento não encontrado", "DOCUMENT_NOT_FOUND");
    }

    if (doc.status !== "completed") {
      throw conflict(
        "Somente documentos concluídos podem ser reindexados",
        "DOCUMENT_NOT_COMPLETED"
      );
    }

    const updateResult = await db.query(
      `
        UPDATE document_chunks
        SET embedding = NULL
        WHERE document_id = $1
          AND organization_id = $2
      `,
      [args.documentId, context.organizationId]
    );

    await documentIndexQueue.add("embed-document", {
      documentId: args.documentId,
      organizationId: context.organizationId,
    });

    return {
      documentId: doc.id,
      originalName: doc.original_name,
      clearedChunks: updateResult.rowCount ?? 0,
      enqueuedJob: "embed-document",
      reason: args.reason,
    };
  },
};

const deleteDocumentTool: ToolDefinition<typeof deleteDocumentInputSchema> = {
  name: "delete_document",
  description:
    "Remove permanentemente um documento e seus chunks da organização (requer aprovação).",
  riskLevel: "high",
  requiresApproval: true,
  parameters: [
    {
      name: "documentId",
      type: "string",
      required: true,
      description: "UUID do documento a ser removido.",
    },
    {
      name: "reason",
      type: "string",
      required: true,
      description: "Justificativa para a remoção.",
    },
  ],
  inputSchema: deleteDocumentInputSchema,
  async execute(args, context) {
    const result = await db.query<{ id: string; original_name: string }>(
      `
        DELETE FROM documents
        WHERE id = $1
          AND organization_id = $2
        RETURNING id, original_name
      `,
      [args.documentId, context.organizationId]
    );

    const deleted = result.rows[0];
    if (!deleted) {
      throw notFound("Documento não encontrado", "DOCUMENT_NOT_FOUND");
    }

    return {
      deleted: true,
      documentId: deleted.id,
      originalName: deleted.original_name,
      reason: args.reason,
    };
  },
};

const registeredTools: RegisteredTool[] = [
  defineTool(searchDocumentsTool),
  defineTool(getDocumentStatusTool),
  defineTool(reindexDocumentTool),
  defineTool(deleteDocumentTool),
];

const toolRegistry = new Map<string, RegisteredTool>(
  registeredTools.map((tool) => [tool.name, tool])
);

export function listToolDefinitions(): PublicToolDefinition[] {
  return registeredTools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    riskLevel: tool.riskLevel,
    requiresApproval: tool.requiresApproval,
    parameters: tool.parameters,
  }));
}

export function getToolDefinition(name: string): RegisteredTool | undefined {
  return toolRegistry.get(name);
}
