$ErrorActionPreference = "Stop"
$baseUrl = "http://localhost:3000"

$tempDir = Join-Path $env:TEMP "docops-test-fase5"
New-Item -ItemType Directory -Path $tempDir -Force | Out-Null

try {
    Write-Host "=== Teste 1: Login ===" -ForegroundColor Cyan
    $loginBody = @{
        email    = "admin@docops.local"
        password = "Admin123456!"
    } | ConvertTo-Json

    $loginResponse = Invoke-RestMethod `
        -Method Post `
        -Uri "$baseUrl/auth/login" `
        -ContentType "application/json" `
        -Body $loginBody

    $token = $loginResponse.data.accessToken
    if ([string]::IsNullOrWhiteSpace($token)) {
        throw "Token JWT não retornado no login."
    }

    $headers = @{ Authorization = "Bearer $token" }
    Write-Host "Login OK" -ForegroundColor Green

    Write-Host "`n=== Teste 2: Garantir documento indexado ===" -ForegroundColor Cyan
    $docsResponse = Invoke-RestMethod -Method Get -Uri "$baseUrl/documents" -Headers $headers
    $completedDoc = $docsResponse.data.documents | Where-Object { $_.status -eq "completed" } | Select-Object -First 1

    if (-not $completedDoc) {
        $docFile = Join-Path $tempDir "docops-chat-test.md"
        $docContent = "# Politica de Teste Fase 5`n`nEste documento de teste criado pelo script valida o chat com streaming SSE e citacoes de fontes no DocOps Agent.`n`n## Procedimento`n`nPara testar o fluxo completo, envie uma pergunta ao endpoint /chat/stream."
        Set-Content -Path $docFile -Value $docContent -Encoding UTF8

        $uploadRaw = & curl.exe -s -X POST "$baseUrl/documents" -H "Authorization: Bearer $token" -F "file=@$docFile;type=text/markdown"
        $uploadResponse = $uploadRaw | ConvertFrom-Json
        if (-not $uploadResponse.data.document.id) {
            throw "Falha ao enviar documento de apoio: $uploadRaw"
        }

        $docId = $uploadResponse.data.document.id
        $waited = 0
        do {
            Start-Sleep -Seconds 2
            $waited += 2
            $docCheck = Invoke-RestMethod -Method Get -Uri "$baseUrl/documents/$docId" -Headers $headers
        } while (($docCheck.data.document.status -eq "pending" -or $docCheck.data.document.status -eq "processing") -and $waited -lt 20)

        if ($docCheck.data.document.status -ne "completed") {
            throw "Documento de apoio não foi processado. Status: $($docCheck.data.document.status)"
        }

        Start-Sleep -Seconds 2
        Write-Host "Documento de apoio enviado e processado: $docId" -ForegroundColor Green
    } else {
        Write-Host "Documento concluído encontrado: $($completedDoc.id) ($($completedDoc.original_name))" -ForegroundColor Green
    }

    Write-Host "`n=== Teste 3: Streaming SSE em POST /chat/stream ===" -ForegroundColor Cyan
    $streamPayloadFile = Join-Path $tempDir "stream-payload.json"
    @{
        message = "documento de teste criado pelo script"
        topK    = 5
    } | ConvertTo-Json | Set-Content -Path $streamPayloadFile -Encoding UTF8

    $sseLines = & curl.exe -s -i -N `
        -X POST "$baseUrl/chat/stream" `
        -H "Authorization: Bearer $token" `
        -H "Content-Type: application/json" `
        --data-binary "@$streamPayloadFile"

    $sseText = ($sseLines -join "`n")

    if ($sseText -notmatch "HTTP/\d\.\d\s+200") {
        throw "POST /chat/stream não retornou HTTP 200:`n$sseText"
    }

    if ($sseText -notmatch "(?i)content-type:\s*text/event-stream") {
        throw "Header content-type não é text/event-stream:`n$sseText"
    }

    $metaMatches = [regex]::Matches($sseText, "(?m)^event:\s*meta\r?$")
    $sourcesMatches = [regex]::Matches($sseText, "(?m)^event:\s*sources\r?$")
    $tokenMatches = [regex]::Matches($sseText, "(?m)^event:\s*token\r?$")
    $doneMatches = [regex]::Matches($sseText, "(?m)^event:\s*done\r?$")

    if ($metaMatches.Count -lt 1) { throw "Evento SSE 'meta' ausente." }
    if ($sourcesMatches.Count -lt 1) { throw "Evento SSE 'sources' ausente." }
    if ($tokenMatches.Count -lt 2) { throw "Esperados ao menos 2 eventos SSE 'token', recebidos: $($tokenMatches.Count)." }
    if ($doneMatches.Count -lt 1) { throw "Evento SSE 'done' ausente." }

    $doneMatch = [regex]::Match($sseText, "(?m)^event:\s*done\r?\ndata:\s*(.+)$")
    if (-not $doneMatch.Success) {
        throw "Não foi possível extrair o payload JSON do evento 'done'."
    }

    $doneData = $doneMatch.Groups[1].Value.Trim() | ConvertFrom-Json
    $conversationId = $doneData.conversationId
    if ([string]::IsNullOrWhiteSpace($conversationId)) {
        throw "conversationId ausente no evento 'done'."
    }
    if ([string]::IsNullOrWhiteSpace($doneData.content)) {
        throw "Conteúdo da resposta ausente no evento 'done'."
    }
    if (-not $doneData.sources -or $doneData.sources.Count -lt 1) {
        throw "Esperada ao menos 1 fonte citada no evento 'done'."
    }

    Write-Host "SSE OK. Conversa: $conversationId | Tokens: $($tokenMatches.Count) | Fontes: $($doneData.sources.Count)" -ForegroundColor Green

    Write-Host "`n=== Teste 4: Continuidade em POST /chat (JSON) ===" -ForegroundColor Cyan
    $chatBody = @{
        conversationId = $conversationId
        message        = "pode resumir o documento de teste?"
        topK           = 5
    } | ConvertTo-Json

    $chatResponse = Invoke-RestMethod `
        -Method Post `
        -Uri "$baseUrl/chat" `
        -Headers $headers `
        -ContentType "application/json" `
        -Body $chatBody

    if ([string]::IsNullOrWhiteSpace($chatResponse.data.assistantMessage.content)) {
        throw "POST /chat retornou assistantMessage.content vazio."
    }
    if (-not $chatResponse.data.sources -or $chatResponse.data.sources.Count -lt 1) {
        throw "POST /chat não retornou fontes."
    }
    Write-Host "Continuidade JSON OK. Fontes: $($chatResponse.data.sources.Count)" -ForegroundColor Green

    Write-Host "`n=== Teste 5: Listar conversas GET /chat/conversations ===" -ForegroundColor Cyan
    $listResponse = Invoke-RestMethod `
        -Method Get `
        -Uri "$baseUrl/chat/conversations" `
        -Headers $headers

    $foundConv = $listResponse.data.conversations | Where-Object { $_.id -eq $conversationId }
    if (-not $foundConv) {
        throw "Conversa $conversationId não encontrada em GET /chat/conversations."
    }
    Write-Host "Listagem OK. Total de conversas: $($listResponse.data.conversations.Count)" -ForegroundColor Green

    Write-Host "`n=== Teste 6: Histórico GET /chat/conversations/:id/messages ===" -ForegroundColor Cyan
    $messagesResponse = Invoke-RestMethod `
        -Method Get `
        -Uri "$baseUrl/chat/conversations/$conversationId/messages" `
        -Headers $headers

    $msgs = $messagesResponse.data.messages
    if ($msgs.Count -ne 4) {
        throw "Esperadas 4 mensagens persistidas, recebidas: $($msgs.Count)."
    }

    $expectedRoles = @("user", "assistant", "user", "assistant")
    for ($i = 0; $i -lt 4; $i++) {
        if ($msgs[$i].role -ne $expectedRoles[$i]) {
            throw "Mensagem $i deveria ter role '$($expectedRoles[$i])', mas tem '$($msgs[$i].role)'."
        }
    }

    if (-not $msgs[1].sources -or $msgs[1].sources.Count -lt 1) {
        throw "Primeira resposta do assistente não possui sources persistidas."
    }
    if (-not $msgs[3].sources -or $msgs[3].sources.Count -lt 1) {
        throw "Segunda resposta do assistente não possui sources persistidas."
    }
    Write-Host "Histórico OK. 4 mensagens na ordem correta com sources persistidas." -ForegroundColor Green

    Write-Host "`n=== Teste 7: Isolamento multi-tenant ===" -ForegroundColor Cyan
    $otherEmail = "tenant-b-$([Guid]::NewGuid().ToString('N').Substring(0, 8))@example.local"
    $registerBody = @{
        organizationName = "Tenant B Teste Fase 5"
        name             = "Usuário Tenant B"
        email            = $otherEmail
        password         = "SenhaForte123!"
    } | ConvertTo-Json

    $otherAuth = Invoke-RestMethod `
        -Method Post `
        -Uri "$baseUrl/auth/register" `
        -ContentType "application/json" `
        -Body $registerBody

    $otherHeaders = @{ Authorization = "Bearer $($otherAuth.data.accessToken)" }

    try {
        Invoke-RestMethod `
            -Method Get `
            -Uri "$baseUrl/chat/conversations/$conversationId/messages" `
            -Headers $otherHeaders
        throw "Tenant B conseguiu ler mensagens do Tenant A!"
    } catch {
        if ($_.Exception.Response.StatusCode.value__ -ne 404) {
            throw "Leitura cross-tenant deveria retornar 404, retornou: $($_.Exception.Response.StatusCode.value__)"
        }
    }

    try {
        $crossBody = @{
            conversationId = $conversationId
            message        = "tentativa cross-tenant"
        } | ConvertTo-Json

        Invoke-RestMethod `
            -Method Post `
            -Uri "$baseUrl/chat" `
            -Headers $otherHeaders `
            -ContentType "application/json" `
            -Body $crossBody
        throw "Tenant B conseguiu enviar mensagem na conversa do Tenant A!"
    } catch {
        if ($_.Exception.Response.StatusCode.value__ -ne 404) {
            throw "Escrita cross-tenant deveria retornar 404, retornou: $($_.Exception.Response.StatusCode.value__)"
        }
    }
    Write-Host "Isolamento multi-tenant OK (ambas as tentativas retornaram 404)." -ForegroundColor Green

    Write-Host "`n=== Teste 8: Segurança (401 sem token) e validação (400 mensagem vazia) ===" -ForegroundColor Cyan
    $unauthStatus = (& curl.exe -s -o NUL -w "%{http_code}" `
        -X POST "$baseUrl/chat/stream" `
        -H "Content-Type: application/json" `
        --data-binary "@$streamPayloadFile").Trim()

    if ($unauthStatus -ne "401") {
        throw "POST /chat/stream sem token deveria retornar 401, retornou: $unauthStatus"
    }

    $emptyPayloadFile = Join-Path $tempDir "empty-payload.json"
    '{"message":""}' | Set-Content -Path $emptyPayloadFile -Encoding UTF8

    $validationStatus = (& curl.exe -s -o NUL -w "%{http_code}" `
        -X POST "$baseUrl/chat/stream" `
        -H "Authorization: Bearer $token" `
        -H "Content-Type: application/json" `
        --data-binary "@$emptyPayloadFile").Trim()

    if ($validationStatus -ne "400") {
        throw "POST /chat/stream com mensagem vazia deveria retornar 400, retornou: $validationStatus"
    }
    Write-Host "Segurança e validação OK (401 e 400)." -ForegroundColor Green

    Write-Host "`n=== Teste 9: Exclusão DELETE /chat/conversations/:id ===" -ForegroundColor Cyan
    $deleteResponse = Invoke-RestMethod `
        -Method Delete `
        -Uri "$baseUrl/chat/conversations/$conversationId" `
        -Headers $headers

    if ($deleteResponse.data.deleted -ne $true) {
        throw "DELETE /chat/conversations/:id não retornou deleted: true."
    }

    try {
        Invoke-RestMethod `
            -Method Get `
            -Uri "$baseUrl/chat/conversations/$conversationId/messages" `
            -Headers $headers
        throw "Conversa excluída ainda está acessível."
    } catch {
        if ($_.Exception.Response.StatusCode.value__ -ne 404) {
            throw "GET após DELETE deveria retornar 404, retornou: $($_.Exception.Response.StatusCode.value__)"
        }
    }
    Write-Host "Exclusão OK (200 seguido de 404)." -ForegroundColor Green

    Write-Host "`n=== Fase 5 validada ===" -ForegroundColor Green
} finally {
    Remove-Item -Path $tempDir -Recurse -Force -ErrorAction SilentlyContinue
}
