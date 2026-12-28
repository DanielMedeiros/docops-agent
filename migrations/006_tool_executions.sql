CREATE TABLE IF NOT EXISTS tool_executions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  requested_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  tool_name VARCHAR(100) NOT NULL,
  risk_level VARCHAR(20) NOT NULL
    CHECK (risk_level IN ('low', 'medium', 'high')),
  requires_approval BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(30) NOT NULL
    CHECK (status IN ('pending_approval', 'approved', 'rejected', 'executed', 'failed')),
  arguments JSONB NOT NULL DEFAULT '{}'::jsonb,
  result JSONB,
  error_message TEXT,
  decision_reason TEXT,
  decided_at TIMESTAMPTZ,
  executed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS tool_executions_org_status_created_idx
  ON tool_executions (organization_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS tool_executions_org_requested_by_idx
  ON tool_executions (organization_id, requested_by, created_at DESC);

CREATE INDEX IF NOT EXISTS tool_executions_conversation_id_idx
  ON tool_executions (conversation_id)
  WHERE conversation_id IS NOT NULL;
