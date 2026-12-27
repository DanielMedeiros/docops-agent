import { z } from "zod";

export const sendMessageSchema = z.object({
  conversationId: z.string().uuid().optional(),
  message: z.string().trim().min(1).max(4000),
  topK: z.coerce.number().int().min(1).max(10).default(5),
});

export const conversationParamsSchema = z.object({
  conversationId: z.string().uuid(),
});

export const listConversationsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const listMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export type SendMessageInput = z.infer<typeof sendMessageSchema>;
export type ConversationParams = z.infer<typeof conversationParamsSchema>;
export type ListConversationsQuery = z.infer<typeof listConversationsQuerySchema>;
export type ListMessagesQuery = z.infer<typeof listMessagesQuerySchema>;
