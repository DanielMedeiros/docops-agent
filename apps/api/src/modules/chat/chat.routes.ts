import type { ServerResponse } from "node:http";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { config } from "../../config.js";
import { forbidden, notFound } from "../../errors.js";
import { roleHasPermission } from "../../permissions.js";
import { createChatStream } from "./chat.provider.js";
import {
  conversationParamsSchema,
  listConversationsQuerySchema,
  listMessagesQuerySchema,
  sendMessageSchema,
} from "./chat.schemas.js";
import {
  deleteConversation,
  listConversations,
  listMessages,
  prepareChatTurn,
  saveMessage,
} from "./chat.service.js";

function writeSseEvent(
  raw: ServerResponse,
  event: string,
  data: unknown
): void {
  if (raw.writableEnded || raw.destroyed) {
    return;
  }

  raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function resolveCorsHeaders(
  originHeader?: string
): Record<string, string> {
  if (config.CORS_ORIGIN === "*") {
    return {
      "Access-Control-Allow-Origin": "*",
    };
  }

  const allowedOrigins = config.CORS_ORIGIN.split(",").map((item) =>
    item.trim()
  );

  if (originHeader && allowedOrigins.includes(originHeader)) {
    return {
      "Access-Control-Allow-Origin": originHeader,
      Vary: "Origin",
    };
  }

  return {};
}

export async function chatRoutes(app: FastifyInstance): Promise<void> {
  const requireChatUse = async (request: FastifyRequest): Promise<void> => {
    const user = await app.getAuthUser(request);

    if (!roleHasPermission(user.role, "chat:use")) {
      throw forbidden("Permissão chat:use necessária", "MISSING_PERMISSION");
    }
  };

  app.post(
    "/stream",
    {
      preHandler: [app.authenticate, requireChatUse],
    },
    async (request, reply) => {
      const startedAt = Date.now();
      const input = sendMessageSchema.parse(request.body);

      const { conversation, userMessage, history, sources } =
        await prepareChatTurn({
          organizationId: request.user.organizationId,
          userId: request.user.sub,
          conversationId: input.conversationId,
          message: input.message,
          topK: input.topK,
        });

      const originHeader =
        typeof request.headers.origin === "string"
          ? request.headers.origin
          : undefined;

      reply.hijack();
      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        ...resolveCorsHeaders(originHeader),
      });

      const abortController = new AbortController();
      const onClose = () => {
        if (!reply.raw.writableEnded) {
          abortController.abort();
        }
      };
      reply.raw.on("close", onClose);

      try {
        const providerResult = createChatStream({
          message: input.message,
          history,
          sources,
          signal: abortController.signal,
        });

        writeSseEvent(reply.raw, "meta", {
          conversationId: conversation.id,
          userMessageId: userMessage.id,
          provider: providerResult.provider,
          model: providerResult.model,
        });

        writeSseEvent(reply.raw, "sources", { sources });

        let fullContent = "";
        for await (const token of providerResult.stream) {
          if (abortController.signal.aborted) {
            break;
          }

          fullContent += token;
          writeSseEvent(reply.raw, "token", { token });
        }

        if (!abortController.signal.aborted) {
          const metadata = {
            provider: providerResult.provider,
            model: providerResult.model,
            chunkCount: sources.length,
            latencyMs: Date.now() - startedAt,
          };

          const assistantMessage = await saveMessage({
            conversationId: conversation.id,
            organizationId: request.user.organizationId,
            role: "assistant",
            content: fullContent,
            sources,
            metadata,
          });

          writeSseEvent(reply.raw, "done", {
            conversationId: conversation.id,
            messageId: assistantMessage.id,
            content: fullContent,
            sources,
            metadata,
          });
        }
      } catch (error) {
        request.log.error(error);
        writeSseEvent(reply.raw, "error", {
          code: "CHAT_STREAM_ERROR",
          message: "Erro ao gerar resposta",
        });
      } finally {
        reply.raw.off("close", onClose);
        if (!reply.raw.writableEnded) {
          reply.raw.end();
        }
      }
    }
  );

  app.post(
    "/",
    {
      preHandler: [app.authenticate, requireChatUse],
    },
    async (request, reply) => {
      const startedAt = Date.now();
      const input = sendMessageSchema.parse(request.body);

      const { conversation, userMessage, history, sources } =
        await prepareChatTurn({
          organizationId: request.user.organizationId,
          userId: request.user.sub,
          conversationId: input.conversationId,
          message: input.message,
          topK: input.topK,
        });

      const providerResult = createChatStream({
        message: input.message,
        history,
        sources,
      });

      let fullContent = "";
      for await (const token of providerResult.stream) {
        fullContent += token;
      }

      const metadata = {
        provider: providerResult.provider,
        model: providerResult.model,
        chunkCount: sources.length,
        latencyMs: Date.now() - startedAt,
      };

      const assistantMessage = await saveMessage({
        conversationId: conversation.id,
        organizationId: request.user.organizationId,
        role: "assistant",
        content: fullContent,
        sources,
        metadata,
      });

      return reply.code(200).send({
        data: {
          conversation,
          userMessage,
          assistantMessage,
          sources,
        },
      });
    }
  );

  app.get(
    "/conversations",
    {
      preHandler: [app.authenticate, requireChatUse],
    },
    async (request) => {
      const query = listConversationsQuerySchema.parse(request.query);
      const conversations = await listConversations(
        request.user.organizationId,
        request.user.sub,
        query.limit
      );

      return {
        data: {
          conversations,
        },
      };
    }
  );

  app.get(
    "/conversations/:conversationId/messages",
    {
      preHandler: [app.authenticate, requireChatUse],
    },
    async (request) => {
      const params = conversationParamsSchema.parse(request.params);
      const query = listMessagesQuerySchema.parse(request.query);

      const result = await listMessages(
        params.conversationId,
        request.user.organizationId,
        request.user.sub,
        query.limit
      );

      if (!result) {
        throw notFound("Conversa não encontrada", "CONVERSATION_NOT_FOUND");
      }

      return {
        data: result,
      };
    }
  );

  app.delete(
    "/conversations/:conversationId",
    {
      preHandler: [app.authenticate, requireChatUse],
    },
    async (request) => {
      const params = conversationParamsSchema.parse(request.params);

      const deleted = await deleteConversation(
        params.conversationId,
        request.user.organizationId,
        request.user.sub
      );

      if (!deleted) {
        throw notFound("Conversa não encontrada", "CONVERSATION_NOT_FOUND");
      }

      return {
        data: {
          deleted: true,
        },
      };
    }
  );
}
