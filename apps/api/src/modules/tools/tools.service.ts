import { db } from "../../db.js";
import { badRequest, conflict, notFound } from "../../errors.js";
import type { UserRole } from "../../permissions.js";
import { getConversation } from "../chat/chat.service.js";
import {
  getToolDefinition,
  type ToolRiskLevel,
} from "./tool.registry.js";

export type ToolExecutionStatus =
  | "pending_approval"
  | "approved"
  | "rejected"
  | "executed"
  | "failed";

export interface ToolExecutionRecord {
  id: string;
  organizationId: string;
  conversationId: string | null;
  requestedBy: string;
  approvedBy: string | null;
  toolName: string;
  riskLevel: ToolRiskLevel;
  requiresApproval: boolean;
  status: ToolExecutionStatus;
  arguments: Record<string, unknown>;
  result: Record<string, unknown> | null;
  errorMessage: string | null;
  decisionReason: string | null;
  decidedAt: Date | null;
  executedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface ToolExecutionRow {
  id: string;
  organization_id: string;
  conversation_id: string | null;
  requested_by: string;
  approved_by: string | null;
  tool_name: string;
  risk_level: ToolRiskLevel;
  requires_approval: boolean;
  status: ToolExecutionStatus;
  arguments: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error_message: string | null;
  decision_reason: string | null;
  decided_at: Date | null;
  executed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

function mapRow(row: ToolExecutionRow): ToolExecutionRecord {
  return {
    id: row.id,
    organizationId: row.organization_id,
    conversationId: row.conversation_id,
    requestedBy: row.requested_by,
    approvedBy: row.approved_by,
    toolName: row.tool_name,
    riskLevel: row.risk_level,
    requiresApproval: row.requires_approval,
    status: row.status,
    arguments:
      row.arguments && typeof row.arguments === "object" ? row.arguments : {},
    result: row.result && typeof row.result === "object" ? row.result : null,
    errorMessage: row.error_message,
    decisionReason: row.decision_reason,
    decidedAt: row.decided_at,
    executedAt: row.executed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface AuditLogParams {
  organizationId: string;
  userId: string;
  action:
    | "tool.requested"
    | "tool.approved"
    | "tool.rejected"
    | "tool.executed"
    | "tool.failed";
  resourceId: string;
  metadata: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
}

async function writeAuditLog(params: AuditLogParams): Promise<void> {
  const ip =
    params.ipAddress && params.ipAddress.trim().length > 0
      ? params.ipAddress.trim()
      : null;

  await db.query(
    `
      INSERT INTO audit_logs (
        organization_id,
        user_id,
        action,
        resource_type,
        resource_id,
        metadata,
        ip_address,
        user_agent
      )
      VALUES ($1, $2, $3, 'tool_execution', $4, $5::jsonb, $6::inet, $7)
    `,
    [
      params.organizationId,
      params.userId,
      params.action,
      params.resourceId,
      JSON.stringify(params.metadata),
      ip,
      params.userAgent ?? null,
    ]
  );
}

export async function getToolExecution(
  executionId: string,
  organizationId: string
): Promise<ToolExecutionRecord | null> {
  const result = await db.query<ToolExecutionRow>(
    `
      SELECT *
      FROM tool_executions
      WHERE id = $1
        AND organization_id = $2
      LIMIT 1
    `,
    [executionId, organizationId]
  );

  return result.rows[0] ? mapRow(result.rows[0]) : null;
}

export interface ListToolExecutionsParams {
  organizationId: string;
  status?: ToolExecutionStatus;
  limit: number;
}

export async function listToolExecutions(
  params: ListToolExecutionsParams
): Promise<ToolExecutionRecord[]> {
  if (params.status) {
    const result = await db.query<ToolExecutionRow>(
      `
        SELECT *
        FROM tool_executions
        WHERE organization_id = $1
          AND status = $2
        ORDER BY created_at DESC
        LIMIT $3
      `,
      [params.organizationId, params.status, params.limit]
    );
    return result.rows.map(mapRow);
  }

  const result = await db.query<ToolExecutionRow>(
    `
      SELECT *
      FROM tool_executions
      WHERE organization_id = $1
      ORDER BY created_at DESC
      LIMIT $2
    `,
    [params.organizationId, params.limit]
  );

  return result.rows.map(mapRow);
}

export interface RequestToolExecutionParams {
  organizationId: string;
  userId: string;
  userRole: UserRole;
  toolName: string;
  rawArguments: Record<string, unknown>;
  conversationId?: string;
  ipAddress?: string;
  userAgent?: string;
}

export async function requestToolExecution(
  params: RequestToolExecutionParams
): Promise<{ execution: ToolExecutionRecord; httpStatus: 200 | 202 }> {
  const tool = getToolDefinition(params.toolName);

  if (!tool) {
    throw badRequest(
      `Ferramenta desconhecida: ${params.toolName}`,
      "UNKNOWN_TOOL"
    );
  }

  const parsedArgs = tool.inputSchema.parse(params.rawArguments) as Record<
    string,
    unknown
  >;

  if (params.conversationId) {
    const conversation = await getConversation(
      params.conversationId,
      params.organizationId,
      params.userId
    );
    if (!conversation) {
      throw notFound("Conversa não encontrada", "CONVERSATION_NOT_FOUND");
    }
  }

  if (tool.requiresApproval) {
    const inserted = await db.query<ToolExecutionRow>(
      `
        INSERT INTO tool_executions (
          organization_id,
          conversation_id,
          requested_by,
          tool_name,
          risk_level,
          requires_approval,
          status,
          arguments
        )
        VALUES ($1, $2, $3, $4, $5, TRUE, 'pending_approval', $6::jsonb)
        RETURNING *
      `,
      [
        params.organizationId,
        params.conversationId ?? null,
        params.userId,
        tool.name,
        tool.riskLevel,
        JSON.stringify(parsedArgs),
      ]
    );

    const execution = mapRow(inserted.rows[0]);

    await writeAuditLog({
      organizationId: params.organizationId,
      userId: params.userId,
      action: "tool.requested",
      resourceId: execution.id,
      metadata: {
        toolName: tool.name,
        riskLevel: tool.riskLevel,
        requiresApproval: true,
        conversationId: params.conversationId ?? null,
      },
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });

    return { execution, httpStatus: 202 };
  }

  const inserted = await db.query<ToolExecutionRow>(
    `
      INSERT INTO tool_executions (
        organization_id,
        conversation_id,
        requested_by,
        tool_name,
        risk_level,
        requires_approval,
        status,
        arguments
      )
      VALUES ($1, $2, $3, $4, $5, FALSE, 'approved', $6::jsonb)
      RETURNING *
    `,
    [
      params.organizationId,
      params.conversationId ?? null,
      params.userId,
      tool.name,
      tool.riskLevel,
      JSON.stringify(parsedArgs),
    ]
  );

  const executionId = inserted.rows[0].id;

  try {
    const output = await tool.execute(parsedArgs, {
      organizationId: params.organizationId,
      userId: params.userId,
      userRole: params.userRole,
      conversationId: params.conversationId,
    });

    const updated = await db.query<ToolExecutionRow>(
      `
        UPDATE tool_executions
        SET status = 'executed',
            result = $3::jsonb,
            executed_at = NOW(),
            updated_at = NOW()
        WHERE id = $1
          AND organization_id = $2
        RETURNING *
      `,
      [executionId, params.organizationId, JSON.stringify(output)]
    );

    const execution = mapRow(updated.rows[0]);

    await writeAuditLog({
      organizationId: params.organizationId,
      userId: params.userId,
      action: "tool.executed",
      resourceId: execution.id,
      metadata: {
        toolName: tool.name,
        riskLevel: tool.riskLevel,
        autoApproved: true,
      },
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });

    return { execution, httpStatus: 200 };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Erro desconhecido";

    await db.query(
      `
        UPDATE tool_executions
        SET status = 'failed',
            error_message = $3,
            updated_at = NOW()
        WHERE id = $1
          AND organization_id = $2
      `,
      [executionId, params.organizationId, message]
    );

    await writeAuditLog({
      organizationId: params.organizationId,
      userId: params.userId,
      action: "tool.failed",
      resourceId: executionId,
      metadata: {
        toolName: tool.name,
        riskLevel: tool.riskLevel,
        error: message,
      },
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });

    throw error;
  }
}

export interface ApproveToolExecutionParams {
  executionId: string;
  organizationId: string;
  approverId: string;
  approverRole: UserRole;
  reason?: string;
  ipAddress?: string;
  userAgent?: string;
}

export async function approveToolExecution(
  params: ApproveToolExecutionParams
): Promise<ToolExecutionRecord> {
  const claimed = await db.query<ToolExecutionRow>(
    `
      UPDATE tool_executions
      SET status = 'approved',
          approved_by = $3,
          decision_reason = $4,
          decided_at = NOW(),
          updated_at = NOW()
      WHERE id = $1
        AND organization_id = $2
        AND status = 'pending_approval'
      RETURNING *
    `,
    [
      params.executionId,
      params.organizationId,
      params.approverId,
      params.reason ?? null,
    ]
  );

  if (!claimed.rows[0]) {
    const existing = await getToolExecution(
      params.executionId,
      params.organizationId
    );
    if (!existing) {
      throw notFound(
        "Execução de ferramenta não encontrada",
        "TOOL_EXECUTION_NOT_FOUND"
      );
    }

    throw conflict(
      `Execução já está no status '${existing.status}' e não pode ser aprovada`,
      "INVALID_TOOL_EXECUTION_STATE"
    );
  }

  const row = claimed.rows[0];

  await writeAuditLog({
    organizationId: params.organizationId,
    userId: params.approverId,
    action: "tool.approved",
    resourceId: row.id,
    metadata: {
      toolName: row.tool_name,
      riskLevel: row.risk_level,
      requestedBy: row.requested_by,
      reason: params.reason ?? null,
    },
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
  });

  const tool = getToolDefinition(row.tool_name);
  if (!tool) {
    const msg = `Ferramenta não registrada: ${row.tool_name}`;
    await db.query(
      `
        UPDATE tool_executions
        SET status = 'failed',
            error_message = $3,
            updated_at = NOW()
        WHERE id = $1
          AND organization_id = $2
      `,
      [row.id, params.organizationId, msg]
    );
    throw badRequest(msg, "UNKNOWN_TOOL");
  }

  try {
    const parsedArgs = tool.inputSchema.parse(row.arguments) as Record<
      string,
      unknown
    >;

    const output = await tool.execute(parsedArgs, {
      organizationId: params.organizationId,
      userId: params.approverId,
      userRole: params.approverRole,
      conversationId: row.conversation_id ?? undefined,
    });

    const updated = await db.query<ToolExecutionRow>(
      `
        UPDATE tool_executions
        SET status = 'executed',
            result = $3::jsonb,
            executed_at = NOW(),
            updated_at = NOW()
        WHERE id = $1
          AND organization_id = $2
        RETURNING *
      `,
      [row.id, params.organizationId, JSON.stringify(output)]
    );

    const execution = mapRow(updated.rows[0]);

    await writeAuditLog({
      organizationId: params.organizationId,
      userId: params.approverId,
      action: "tool.executed",
      resourceId: execution.id,
      metadata: {
        toolName: tool.name,
        riskLevel: tool.riskLevel,
        requestedBy: row.requested_by,
        approvedBy: params.approverId,
      },
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });

    return execution;
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Erro desconhecido";

    await db.query(
      `
        UPDATE tool_executions
        SET status = 'failed',
            error_message = $3,
            updated_at = NOW()
        WHERE id = $1
          AND organization_id = $2
      `,
      [row.id, params.organizationId, message]
    );

    await writeAuditLog({
      organizationId: params.organizationId,
      userId: params.approverId,
      action: "tool.failed",
      resourceId: row.id,
      metadata: {
        toolName: tool.name,
        riskLevel: tool.riskLevel,
        error: message,
      },
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });

    throw error;
  }
}

export interface RejectToolExecutionParams {
  executionId: string;
  organizationId: string;
  approverId: string;
  reason?: string;
  ipAddress?: string;
  userAgent?: string;
}

export async function rejectToolExecution(
  params: RejectToolExecutionParams
): Promise<ToolExecutionRecord> {
  const updated = await db.query<ToolExecutionRow>(
    `
      UPDATE tool_executions
      SET status = 'rejected',
          approved_by = $3,
          decision_reason = $4,
          decided_at = NOW(),
          updated_at = NOW()
      WHERE id = $1
        AND organization_id = $2
        AND status = 'pending_approval'
      RETURNING *
    `,
    [
      params.executionId,
      params.organizationId,
      params.approverId,
      params.reason ?? null,
    ]
  );

  if (!updated.rows[0]) {
    const existing = await getToolExecution(
      params.executionId,
      params.organizationId
    );
    if (!existing) {
      throw notFound(
        "Execução de ferramenta não encontrada",
        "TOOL_EXECUTION_NOT_FOUND"
      );
    }

    throw conflict(
      `Execução já está no status '${existing.status}' e não pode ser rejeitada`,
      "INVALID_TOOL_EXECUTION_STATE"
    );
  }

  const execution = mapRow(updated.rows[0]);

  await writeAuditLog({
    organizationId: params.organizationId,
    userId: params.approverId,
    action: "tool.rejected",
    resourceId: execution.id,
    metadata: {
      toolName: execution.toolName,
      riskLevel: execution.riskLevel,
      requestedBy: execution.requestedBy,
      reason: params.reason ?? null,
    },
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
  });

  return execution;
}
