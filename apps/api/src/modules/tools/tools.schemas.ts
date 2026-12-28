import { z } from "zod";

export const executeToolSchema = z.object({
  toolName: z.string().trim().min(1).max(100),
  arguments: z.record(z.unknown()).default({}),
  conversationId: z.string().uuid().optional(),
});

export const executionParamsSchema = z.object({
  executionId: z.string().uuid(),
});

export const decisionBodySchema = z
  .object({
    reason: z.string().trim().max(500).optional(),
  })
  .default({});

export const listExecutionsQuerySchema = z.object({
  status: z
    .enum(["pending_approval", "approved", "rejected", "executed", "failed"])
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ExecuteToolInput = z.infer<typeof executeToolSchema>;
export type ExecutionParams = z.infer<typeof executionParamsSchema>;
export type DecisionBodyInput = z.infer<typeof decisionBodySchema>;
export type ListExecutionsQuery = z.infer<typeof listExecutionsQuerySchema>;
