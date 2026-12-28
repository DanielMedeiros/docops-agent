import type { FastifyInstance, FastifyRequest } from "fastify";
import { forbidden, notFound } from "../../errors.js";
import { roleHasPermission, type Permission } from "../../permissions.js";
import { listToolDefinitions } from "./tool.registry.js";
import {
  decisionBodySchema,
  executeToolSchema,
  executionParamsSchema,
  listExecutionsQuerySchema,
} from "./tools.schemas.js";
import {
  approveToolExecution,
  getToolExecution,
  listToolExecutions,
  rejectToolExecution,
  requestToolExecution,
} from "./tools.service.js";

function getUserAgent(request: FastifyRequest): string | undefined {
  const header = request.headers["user-agent"];
  return typeof header === "string" ? header : undefined;
}

export async function toolsRoutes(app: FastifyInstance): Promise<void> {
  const requirePermission = (permission: Permission) => {
    return async (request: FastifyRequest): Promise<void> => {
      const user = await app.getAuthUser(request);
      if (!roleHasPermission(user.role, permission)) {
        throw forbidden(
          `Permissão ${permission} necessária`,
          "MISSING_PERMISSION"
        );
      }
    };
  };

  app.get(
    "/",
    {
      preHandler: [app.authenticate, requirePermission("tools:execute")],
    },
    async () => {
      return {
        data: {
          tools: listToolDefinitions(),
        },
      };
    }
  );

  app.post(
    "/execute",
    {
      preHandler: [app.authenticate, requirePermission("tools:execute")],
    },
    async (request, reply) => {
      const input = executeToolSchema.parse(request.body);

      const { execution, httpStatus } = await requestToolExecution({
        organizationId: request.user.organizationId,
        userId: request.user.sub,
        userRole: request.authUser.role,
        toolName: input.toolName,
        rawArguments: input.arguments,
        conversationId: input.conversationId,
        ipAddress: request.ip,
        userAgent: getUserAgent(request),
      });

      return reply.code(httpStatus).send({
        data: {
          execution,
        },
      });
    }
  );

  app.get(
    "/executions",
    {
      preHandler: [app.authenticate, requirePermission("tools:execute")],
    },
    async (request) => {
      const query = listExecutionsQuerySchema.parse(request.query);

      const executions = await listToolExecutions({
        organizationId: request.user.organizationId,
        status: query.status,
        limit: query.limit,
      });

      return {
        data: {
          executions,
        },
      };
    }
  );

  app.get(
    "/executions/:executionId",
    {
      preHandler: [app.authenticate, requirePermission("tools:execute")],
    },
    async (request) => {
      const params = executionParamsSchema.parse(request.params);

      const execution = await getToolExecution(
        params.executionId,
        request.user.organizationId
      );

      if (!execution) {
        throw notFound(
          "Execução de ferramenta não encontrada",
          "TOOL_EXECUTION_NOT_FOUND"
        );
      }

      return {
        data: {
          execution,
        },
      };
    }
  );

  app.post(
    "/executions/:executionId/approve",
    {
      preHandler: [app.authenticate, requirePermission("tools:approve")],
    },
    async (request, reply) => {
      const params = executionParamsSchema.parse(request.params);
      const body = decisionBodySchema.parse(request.body ?? {});

      const execution = await approveToolExecution({
        executionId: params.executionId,
        organizationId: request.user.organizationId,
        approverId: request.user.sub,
        approverRole: request.authUser.role,
        reason: body.reason,
        ipAddress: request.ip,
        userAgent: getUserAgent(request),
      });

      return reply.code(200).send({
        data: {
          execution,
        },
      });
    }
  );

  app.post(
    "/executions/:executionId/reject",
    {
      preHandler: [app.authenticate, requirePermission("tools:approve")],
    },
    async (request, reply) => {
      const params = executionParamsSchema.parse(request.params);
      const body = decisionBodySchema.parse(request.body ?? {});

      const execution = await rejectToolExecution({
        executionId: params.executionId,
        organizationId: request.user.organizationId,
        approverId: request.user.sub,
        reason: body.reason,
        ipAddress: request.ip,
        userAgent: getUserAgent(request),
      });

      return reply.code(200).send({
        data: {
          execution,
        },
      });
    }
  );
}
