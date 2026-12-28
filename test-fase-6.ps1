$ErrorActionPreference = "Stop"
$baseUrl = "http://localhost:3000"
$tempDir = Join-Path $env:TEMP "docops-test-fase6"
New-Item -ItemType Directory -Path $tempDir -Force | Out-Null

function Invoke-Login($email, $password) {
    $body = @{ email = $email; password = $password } | ConvertTo-Json
    $res = Invoke-RestMethod -Method Post -Uri "$baseUrl/auth/login" -ContentType "application/json" -Body $body
    if ([string]::IsNullOrWhiteSpace($res.data.accessToken)) {
        throw "Falha no login para $email"
    }
    return $res.data.accessToken
}

function Assert-HttpError($method, $uri, $headers, $body, $expectedStatus, $label) {
    try {
        $params = @{
            Method          = $method
            Uri             = $uri
            UseBasicParsing = $true
        }
        if ($headers) { $params.Headers = $headers }
        if ($null -ne $body) {
            $params.ContentType = "application/json"
            $params.Body = $body
        }
        $resp = Invoke-WebRequest @params
        throw "$label deveria retornar HTTP $expectedStatus, mas retornou $($resp.StatusCode)."
    } catch {
        if (-not $_.Exception.Response) {
            throw
        }
        $actualStatus = [int]$_.Exception.Response.StatusCode
        if ($actualStatus -ne $expectedStatus) {
            throw "$label deveria retornar HTTP $expectedStatus, mas retornou $actualStatus."
        }
    }
}

try {
    Write-Host "=== Teste 1: Login (admin, manager, member) ===" -ForegroundColor Cyan
    $adminToken = Invoke-Login "admin@docops.local" "Admin123456!"
    $managerToken = Invoke-Login "manager@docops.local" "Manager123456!"
    $memberToken = Invoke-Login "member@docops.local" "Member123456!"

    $adminHeaders = @{ Authorization = "Bearer $adminToken" }
    $managerHeaders = @{ Authorization = "Bearer $managerToken" }
    $memberHeaders = @{ Authorization = "Bearer $memberToken" }
    Write-Host "Logins OK" -ForegroundColor Green

    Write-Host "`n=== Teste 2: RBAC em GET /tools ===" -ForegroundColor Cyan
    $adminTools = Invoke-RestMethod -Method Get -Uri "$baseUrl/tools" -Headers $adminHeaders
    $managerTools = Invoke-RestMethod -Method Get -Uri "$baseUrl/tools" -Headers $managerHeaders
    if ($adminTools.data.tools.Count -ne 4) {
        throw "Esperadas 4 ferramentas para admin, recebidas: $($adminTools.data.tools.Count)"
    }
    if ($managerTools.data.tools.Count -ne 4) {
        throw "Esperadas 4 ferramentas para manager, recebidas: $($managerTools.data.tools.Count)"
    }
    Assert-HttpError "Get" "$baseUrl/tools" $memberHeaders $null 403 "member em GET /tools"
    Write-Host "RBAC GET /tools OK (admin=4, manager=4, member=403)" -ForegroundColor Green

    Write-Host "`n=== Teste 3: Segurança (401) e validação (400) em POST /tools/execute ===" -ForegroundColor Cyan
    $validToolBody = @{ toolName = "search_documents"; arguments = @{ query = "teste" } } | ConvertTo-Json
    Assert-HttpError "Post" "$baseUrl/tools/execute" $null $validToolBody 401 "POST /tools/execute sem token"

    $unknownToolBody = @{ toolName = "drop_database"; arguments = @{} } | ConvertTo-Json
    Assert-HttpError "Post" "$baseUrl/tools/execute" $managerHeaders $unknownToolBody 400 "Ferramenta desconhecida"

    $invalidUuidBody = @{ toolName = "get_document_status"; arguments = @{ documentId = "nao-eh-uuid" } } | ConvertTo-Json
    Assert-HttpError "Post" "$baseUrl/tools/execute" $managerHeaders $invalidUuidBody 400 "UUID inválido"
    Write-Host "Segurança e validação OK (401, 400, 400)" -ForegroundColor Green

    Write-Host "`n=== Teste 4: Upload de documento temporário da Fase 6 ===" -ForegroundColor Cyan
    $docFile = Join-Path $tempDir "test-fase6-tool.md"
    $docContent = "# Documento de Teste Fase 6`n`nEste documento valida o tool calling seguro com aprovacao humana e auditoria no DocOps Agent.`n`n## Politica de Exclusao`n`nA exclusao de documentos exige aprovacao explicita de um administrador."
    Set-Content -Path $docFile -Value $docContent -Encoding UTF8

    $uploadRaw = & curl.exe -s -X POST "$baseUrl/documents" -H "Authorization: Bearer $managerToken" -F "file=@$docFile;type=text/markdown"
    $uploadResponse = $uploadRaw | ConvertFrom-Json
    if (-not $uploadResponse.data.document.id) {
        throw "Falha no upload de documento temporário: $uploadRaw"
    }
    $docId = $uploadResponse.data.document.id

    $waited = 0
    do {
        Start-Sleep -Seconds 2
        $waited += 2
        $docCheck = Invoke-RestMethod -Method Get -Uri "$baseUrl/documents/$docId" -Headers $managerHeaders
    } while (($docCheck.data.document.status -eq "pending" -or $docCheck.data.document.status -eq "processing") -and $waited -lt 20)

    if ($docCheck.data.document.status -ne "completed") {
        throw "Documento temporário não foi processado. Status: $($docCheck.data.document.status)"
    }
    Start-Sleep -Seconds 2
    Write-Host "Documento temporário processado: $docId" -ForegroundColor Green

    Write-Host "`n=== Teste 5: Ferramentas de baixo risco (execução imediata 200) ===" -ForegroundColor Cyan
    $searchBody = @{
        toolName  = "search_documents"
        arguments = @{ query = "aprovacao explicita de um administrador"; limit = 5 }
    } | ConvertTo-Json -Depth 4
    $searchWeb = Invoke-WebRequest -Method Post -Uri "$baseUrl/tools/execute" -Headers $managerHeaders -ContentType "application/json" -Body $searchBody -UseBasicParsing
    if ([int]$searchWeb.StatusCode -ne 200) {
        throw "search_documents deveria retornar 200, retornou $($searchWeb.StatusCode)"
    }
    $searchData = ($searchWeb.Content | ConvertFrom-Json).data.execution
    if ($searchData.status -ne "executed" -or $searchData.result.count -lt 1) {
        throw "search_documents não executou conforme esperado: $($searchWeb.Content)"
    }

    $statusBody = @{
        toolName  = "get_document_status"
        arguments = @{ documentId = $docId }
    } | ConvertTo-Json -Depth 4
    $statusWeb = Invoke-WebRequest -Method Post -Uri "$baseUrl/tools/execute" -Headers $managerHeaders -ContentType "application/json" -Body $statusBody -UseBasicParsing
    if ([int]$statusWeb.StatusCode -ne 200) {
        throw "get_document_status deveria retornar 200, retornou $($statusWeb.StatusCode)"
    }
    $statusData = ($statusWeb.Content | ConvertFrom-Json).data.execution
    if ($statusData.status -ne "executed" -or $statusData.result.status -ne "completed" -or $statusData.result.totalChunks -lt 1) {
        throw "get_document_status retornou dados inesperados: $($statusWeb.Content)"
    }
    Write-Host "Baixo risco OK (search_documents count=$($searchData.result.count), totalChunks=$($statusData.result.totalChunks))" -ForegroundColor Green

    Write-Host "`n=== Teste 6: Fluxo de aprovação - rejeição e RBAC ===" -ForegroundColor Cyan
    $deleteReqBody = @{
        toolName  = "delete_document"
        arguments = @{ documentId = $docId; reason = "Teste de rejeicao de exclusao" }
    } | ConvertTo-Json -Depth 4
    $rejectReqWeb = Invoke-WebRequest -Method Post -Uri "$baseUrl/tools/execute" -Headers $managerHeaders -ContentType "application/json" -Body $deleteReqBody -UseBasicParsing
    if ([int]$rejectReqWeb.StatusCode -ne 202) {
        throw "delete_document deveria retornar 202 pending_approval, retornou $($rejectReqWeb.StatusCode)"
    }
    $rejectedExecId = ($rejectReqWeb.Content | ConvertFrom-Json).data.execution.id

    Assert-HttpError "Post" "$baseUrl/tools/executions/$rejectedExecId/approve" $managerHeaders '{"reason":"tentativa manager"}' 403 "manager tentando aprovar"

    $rejectDecision = Invoke-RestMethod -Method Post -Uri "$baseUrl/tools/executions/$rejectedExecId/reject" -Headers $adminHeaders -ContentType "application/json" -Body '{"reason":"Documento ainda necessario"}'
    if ($rejectDecision.data.execution.status -ne "rejected") {
        throw "Execução deveria estar com status 'rejected', está '$($rejectDecision.data.execution.status)'"
    }

    Assert-HttpError "Post" "$baseUrl/tools/executions/$rejectedExecId/approve" $adminHeaders '{}' 409 "aprovar execução já rejeitada"

    $docStillExists = Invoke-RestMethod -Method Get -Uri "$baseUrl/documents/$docId" -Headers $adminHeaders
    if ($docStillExists.data.document.id -ne $docId) {
        throw "Documento não deveria ter sido removido após rejeição."
    }
    Write-Host "Rejeição OK (202 -> manager 403 -> admin reject 200 -> reapprove 409 -> doc preservado)" -ForegroundColor Green

    Write-Host "`n=== Teste 7: Fluxo de aprovação - reindex_document e delete_document ===" -ForegroundColor Cyan
    $reindexReqBody = @{
        toolName  = "reindex_document"
        arguments = @{ documentId = $docId; reason = "Reindexacao de validacao Fase 6" }
    } | ConvertTo-Json -Depth 4
    $reindexReqWeb = Invoke-WebRequest -Method Post -Uri "$baseUrl/tools/execute" -Headers $managerHeaders -ContentType "application/json" -Body $reindexReqBody -UseBasicParsing
    if ([int]$reindexReqWeb.StatusCode -ne 202) {
        throw "reindex_document deveria retornar 202, retornou $($reindexReqWeb.StatusCode)"
    }
    $reindexExecId = ($reindexReqWeb.Content | ConvertFrom-Json).data.execution.id

    $reindexApproved = Invoke-RestMethod -Method Post -Uri "$baseUrl/tools/executions/$reindexExecId/approve" -Headers $adminHeaders -ContentType "application/json" -Body '{"reason":"Aprovado para reindexacao"}'
    if ($reindexApproved.data.execution.status -ne "executed" -or $reindexApproved.data.execution.result.enqueuedJob -ne "embed-document") {
        throw "Aprovação de reindex_document falhou: $($reindexApproved | ConvertTo-Json -Depth 5)"
    }

    $deleteReq2Body = @{
        toolName  = "delete_document"
        arguments = @{ documentId = $docId; reason = "Limpeza pos teste aprovado Fase 6" }
    } | ConvertTo-Json -Depth 4
    $deleteReq2Web = Invoke-WebRequest -Method Post -Uri "$baseUrl/tools/execute" -Headers $managerHeaders -ContentType "application/json" -Body $deleteReq2Body -UseBasicParsing
    if ([int]$deleteReq2Web.StatusCode -ne 202) {
        throw "delete_document (2) deveria retornar 202, retornou $($deleteReq2Web.StatusCode)"
    }
    $deleteExecId = ($deleteReq2Web.Content | ConvertFrom-Json).data.execution.id

    $deleteApproved = Invoke-RestMethod -Method Post -Uri "$baseUrl/tools/executions/$deleteExecId/approve" -Headers $adminHeaders -ContentType "application/json" -Body '{"reason":"Aprovado para exclusao"}'
    if ($deleteApproved.data.execution.status -ne "executed" -or $deleteApproved.data.execution.result.deleted -ne $true) {
        throw "Aprovação de delete_document falhou: $($deleteApproved | ConvertTo-Json -Depth 5)"
    }

    Assert-HttpError "Get" "$baseUrl/documents/$docId" $adminHeaders $null 404 "GET documento excluído"
    Write-Host "Aprovações OK (reindex_document -> executed, delete_document -> executed e doc removido)" -ForegroundColor Green

    Write-Host "`n=== Teste 8: Listagem e isolamento multi-tenant ===" -ForegroundColor Cyan
    $executedList = Invoke-RestMethod -Method Get -Uri "$baseUrl/tools/executions?status=executed" -Headers $adminHeaders
    if ($executedList.data.executions.Count -lt 2) {
        throw "Listagem de execuções retornou menos de 2 registros."
    }

    $tenantBEmail = "tenant-b-t6-$([Guid]::NewGuid().ToString('N').Substring(0, 8))@example.local"
    $registerBody = @{
        organizationName = "Tenant B Teste Fase 6"
        name             = "Admin Tenant B"
        email            = $tenantBEmail
        password         = "SenhaForte123!"
    } | ConvertTo-Json
    $tenantBAuth = Invoke-RestMethod -Method Post -Uri "$baseUrl/auth/register" -ContentType "application/json" -Body $registerBody
    $tenantBHeaders = @{ Authorization = "Bearer $($tenantBAuth.data.accessToken)" }

    Assert-HttpError "Get" "$baseUrl/tools/executions/$deleteExecId" $tenantBHeaders $null 404 "GET execução cross-tenant"
    Assert-HttpError "Post" "$baseUrl/tools/executions/$deleteExecId/approve" $tenantBHeaders '{}' 404 "APPROVE execução cross-tenant"
    Write-Host "Listagem e isolamento OK (total executed=$($executedList.data.executions.Count), cross-tenant=404/404)" -ForegroundColor Green

    Write-Host "`n=== Fase 6 validada ===" -ForegroundColor Green
} finally {
    Remove-Item -Path $tempDir -Recurse -Force -ErrorAction SilentlyContinue
}
