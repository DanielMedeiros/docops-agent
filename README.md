# DocOps Agent

Assistente de documentação com RAG e ações seguras. Este projeto será desenvolvido em fases, com foco em uma arquitetura de aplicação de IA preparada para produção.

## Progresso

- [x] **Fase 1 — Configuração do ambiente local**
- [x] **Fase 2 — Autenticação, RBAC e estrutura base da API**
- [x] **Fase 3 — Upload e processamento assíncrono de documentos**
- [x] **Fase 4 — RAG com PostgreSQL e pgvector**
- [x] **Fase 5 — Chat com streaming**
- [x] **Fase 6 — Tool calling, validação e aprovação de ações**
- [ ] Fase 7 — Observabilidade
- [ ] Fase 8 — Segurança avançada e testes

---

# Fase 1 — Configuração do ambiente

## Objetivo

Preparar a infraestrutura local necessária para o desenvolvimento do DocOps Agent:

- **PostgreSQL 16** com a extensão **pgvector**
- **Redis 7**, que será usado posteriormente pelas filas
- **Jaeger**, para visualizar traces quando a aplicação estiver instrumentada
- Estrutura inicial de monorepo com npm workspaces
- Configuração centralizada de variáveis de ambiente com Zod

## Pré-requisitos

Instale e verifique:

- [Node.js](https://nodejs.org/)
- npm, incluído com Node.js
- [Docker Desktop](https://www.docker.com/products/docker-desktop/)
- Git

Comandos para conferir as versões:

```powershell
node --version
npm --version
docker --version
docker compose version
```

## Estrutura inicial

A estrutura criada na Fase 1:

```text
docops-agent/
├── apps/
│   ├── api/
│   └── worker/
├── packages/
│   ├── ai/
│   ├── config/
│   ├── database/
│   ├── observability/
│   ├── rag/
│   ├── security/
│   └── tools/
├── migrations/
├── .env
├── .env.example
├── .gitignore
├── docker-compose.yml
├── package.json
├── package-lock.json
└── tsconfig.json
```

> Os diretórios das próximas fases podem estar vazios neste momento. Eles serão preenchidos conforme o desenvolvimento avançar.

## Configuração local

### 1. Preparar as variáveis de ambiente

Na raiz do projeto, crie o `.env` a partir do exemplo:

```powershell
Copy-Item .env.example .env
```

Revise o arquivo `.env` antes de iniciar os serviços. Não faça commit desse arquivo: ele pode conter segredos e está listado no `.gitignore`.

Variáveis utilizadas nesta fase:

| Variável | Finalidade |
| --- | --- |
| `POSTGRES_USER` | Usuário do PostgreSQL |
| `POSTGRES_PASSWORD` | Senha local do PostgreSQL |
| `POSTGRES_DB` | Banco de dados do projeto |
| `DATABASE_URL` | String de conexão do PostgreSQL |
| `REDIS_URL` | String de conexão do Redis |
| `API_PORT` | Porta planejada para a API |
| `JWT_SECRET` | Segredo planejado para autenticação |
| `OPENAI_API_KEY` | Chave do provedor de IA, usada em fases futuras |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Endpoint planejado para envio de traces |

> A API, autenticação, embeddings e envio de traces ainda não fazem parte da Fase 1. As variáveis correspondentes serão utilizadas nas fases seguintes.

### 2. Iniciar a infraestrutura

Na raiz do projeto:

```powershell
docker compose up -d
```

Conferir o estado dos serviços:

```powershell
docker compose ps
```

O estado observado ao concluir a Fase 1 foi:

- PostgreSQL: `Up` e `healthy`
- Redis: `Up` e `healthy`
- Jaeger: `Up`

Para ver os logs:

```powershell
docker compose logs -f
```

Para encerrar os serviços sem apagar os dados:

```powershell
docker compose down
```

Para encerrar os serviços e apagar também os volumes locais:

```powershell
docker compose down -v
```

> O comando com `-v` apaga os dados persistidos do PostgreSQL e do Redis. Use-o apenas quando realmente quiser reiniciar os dados locais do projeto.

## Serviços locais

| Serviço | Endereço local | Uso |
| --- | --- | --- |
| PostgreSQL | `localhost:5432` | Banco relacional e vetorial |
| Redis | `localhost:6379` | Filas e processamento assíncrono, em fases futuras |
| Jaeger UI | [http://localhost:16686](http://localhost:16686) | Visualização de traces |
| Jaeger OTLP HTTP | `http://localhost:4318` | Recebimento de traces, após instrumentação |

O Jaeger pode estar sem traces nesta fase. Isso é esperado: a aplicação ainda não foi conectada ao coletor de observabilidade.

## Verificações da Fase 1

O script `test-fase-1.ps1`, executado na raiz do projeto, verifica os seguintes itens:

1. Serviços do Docker Compose em execução.
2. Conexão e versão do PostgreSQL.
3. Extensão `vector` instalada.
4. Criação, inserção e consulta de vetores.
5. Conectividade do Redis.

### Executar o script da Fase 1

```powershell
.\test-fase-1.ps1
```

Resultado confirmado ao concluir esta fase:

- PostgreSQL 16.15 disponível e saudável.
- Extensão pgvector 0.8.6 instalada.
- Operações básicas de vetores funcionando.
- Redis respondendo com `PONG`.
- Jaeger em execução.

## Critério de conclusão da Fase 1

- [x] O Docker Compose inicia os três serviços.
- [x] PostgreSQL e Redis ficam saudáveis.
- [x] A extensão `vector` aparece em `\dx`.
- [x] Uma consulta simples com vetores funciona.
- [x] Redis responde `PONG`.
- [x] O script `test-fase-1.ps1` termina sem erros.

**Status: concluída.**

---

# Fase 2 — Autenticação, RBAC e estrutura base da API

## Objetivo

Construir a base da API HTTP com Fastify, modelagem relacional multi-tenant com isolamento por organização, controle de acesso baseado em funções (RBAC), autenticação stateless com JWT e validação estrita de dados com Zod:

- **API HTTP em Fastify** estruturada por módulos (`auth`, `users`).
- **Esquema relacional no PostgreSQL**: tabelas `organizations`, `users`, `refresh_tokens` e `audit_logs`.
- **Scripts de migração e seed** automatizados para criação de tabelas e usuário administrador inicial.
- **Autenticação segura**: hashing de senhas com `bcryptjs` (12 rounds) e emissão de tokens JWT via `@fastify/jwt`.
- **Matriz de RBAC granular**: papéis `admin`, `manager` e `member` com decorators de verificação de permissões.
- **Segurança de cabeçalhos e CORS**: integração com `@fastify/helmet` e `@fastify/cors`.
- **Tratamento padronizado de erros**: interceptador global convertendo erros Zod (400), erros de aplicação (401, 403, 404, 409) e erros internos (500).

## Estrutura da API (`apps/api`)

```text
apps/api/
├── src/
│   ├── modules/
│   │   ├── auth/
│   │   │   ├── auth.routes.ts      # Endpoints /auth/register, /auth/login, /auth/me
│   │   │   ├── auth.schemas.ts     # Schemas Zod de login e registro
│   │   │   └── auth.service.ts     # Lógica de negócio de autenticação e hashing
│   │   └── users/
│   │       ├── users.routes.ts     # Endpoints CRUD de usuários com RBAC
│   │       └── users.schemas.ts    # Schemas Zod para criação e edição de usuários
│   ├── scripts/
│   │   ├── migrate.ts              # Execução dos arquivos SQL de migrations
│   │   └── seed.ts                 # Criação da organização e admin padrão
│   ├── types/
│   │   └── fastify.d.ts            # Extensões de tipo do Fastify (request.authUser, decorators)
│   ├── app.ts                      # Instância e plugins do Fastify (CORS, Helmet, JWT, ErrorHandler)
│   ├── config.ts                   # Validação de variáveis de ambiente com Zod
│   ├── db.ts                       # Pool de conexões do PostgreSQL (pg)
│   ├── errors.ts                   # Classes de erros semânticos (AppError, unauthorized, etc.)
│   ├── permissions.ts              # Matriz de RBAC e validação de papéis
│   └── server.ts                   # Ponto de entrada e bootstrap do servidor
├── tsconfig.json
└── package.json
```

## Banco de Dados e Migrações

### 1. Executar as migrações

Aplica o arquivo `migrations/001_initial_schema.sql` no banco de dados configurado no `.env`:

```powershell
npm run migrate --workspace=apps/api
```

Tabelas criadas:
- `organizations`: Dados da organização/tenant (`id`, `name`, `slug`, `created_at`, `updated_at`).
- `users`: Usuários associados a uma organização com campos de perfil e papel (`admin`, `manager`, `member`).
- `refresh_tokens`: Suporte a renovação de tokens JWT com expiração e revogação.
- `audit_logs`: Trilha de auditoria para ações executadas na plataforma.

### 2. Popular os dados iniciais (Seed)

Cria a organização padrão `DocOps Demo` e o usuário administrador inicial:

```powershell
npm run seed --workspace=apps/api
```

**Credenciais padrão criadas no seed:**
- **E-mail:** `admin@docops.local`
- **Senha:** `Admin123456!`
- **Organização:** `DocOps Demo` (`docops-demo`)
- **Papel:** `admin`

## Endpoints da API

A API executa por padrão em `http://localhost:3000`.

| Método | Endpoint | Protegido? | Permissão / Requisito | Descrição |
| --- | --- | :---: | --- | --- |
| `GET` | `/health` | Não | Público | Verifica se o serviço da API está ativo |
| `GET` | `/health/database` | Não | Público | Verifica conectividade com o banco PostgreSQL |
| `POST` | `/auth/register` | Não | Público | Cria uma nova organização e usuário administrador |
| `POST` | `/auth/login` | Não | Público | Autentica e retorna token JWT e dados do usuário |
| `GET` | `/auth/me` | Sim | JWT válido | Retorna perfil do usuário autenticado |
| `GET` | `/users` | Sim | `users:read` | Lista todos os usuários da organização |
| `POST` | `/users` | Sim | `users:write` | Cadastra novo usuário na organização |
| `PATCH` | `/users/:id` | Sim | `users:write` | Atualiza papel ou status ativo de um usuário |

## Sistema de RBAC (Controle de Acesso)

A matriz de permissões do sistema divide-se em 3 papéis:

| Permissão | Descrição | Admin | Manager | Member |
| --- | --- | :---: | :---: | :---: |
| `users:read` | Listar usuários da organização | ✅ | ✅ | ❌ |
| `users:write` | Criar/atualizar usuários | ✅ | ❌ | ❌ |
| `org:manage` | Gerenciar configurações da org | ✅ | ❌ | ❌ |
| `audit:read` | Visualizar logs de auditoria | ✅ | ✅ | ❌ |
| `docs:read` | Visualizar e buscar documentos | ✅ | ✅ | ✅ |
| `docs:write` | Upload e edição de documentos | ✅ | ✅ | ❌ |
| `docs:delete` | Excluir documentos | ✅ | ❌ | ❌ |
| `chat:use` | Utilizar assistente / chat | ✅ | ✅ | ✅ |
| `tools:execute` | Executar ações seguras | ✅ | ✅ | ❌ |
| `tools:approve` | Aprovar execuções sensíveis | ✅ | ❌ | ❌ |

## Como executar a API

### 1. Iniciar em modo de desenvolvimento (hot-reload)

Na raiz do projeto:

```powershell
npm run dev:api
```

A API estará disponível em `http://localhost:3000`.

### 2. Validar tipagem TypeScript

```powershell
npm run typecheck --workspace=apps/api
```

## Verificações da Fase 2

O script `test-fase-2.ps1` automatiza a validação de ponta a ponta de todos os componentes da Fase 2:

1. **Health Check da API (`GET /health`)**: Valida status 200 e resposta JSON.
2. **Health Check do Banco (`GET /health/database`)**: Testa conexão direta com PostgreSQL via pool.
3. **Login (`POST /auth/login`)**: Autentica o usuário admin e extrai o Bearer Token.
4. **Endpoint Protegido (`GET /auth/me`)**: Valida autenticação por token JWT e recuperação do usuário.
5. **RBAC (`GET /users`)**: Valida acesso à lista de usuários com papel de `admin`.
6. **Cadastro com Validação (`POST /auth/register`)**: Cria organização e usuário dinâmicos via payload validado por Zod.
7. **Bloqueio sem Token (`GET /auth/me`)**: Garante que requisições não autenticadas retornam HTTP 401.

### Executar o script da Fase 2

Com a API rodando em outro terminal (`npm run dev:api`):

```powershell
.\test-fase-2.ps1
```

Resultado confirmado:

```text
=== Teste 1: Health da API ===
API saudável.

=== Teste 2: Health do banco ===
Banco conectado.

=== Teste 3: Login ===
Login realizado.

=== Teste 4: Endpoint protegido /auth/me ===
Endpoint protegido funcionando.

=== Teste 5: RBAC /users ===
RBAC funcionando para admin.

=== Teste 6: Cadastro com validação ===
Cadastro funcionando.

=== Teste 7: Acesso sem token ===
Acesso sem token bloqueado.

=== Fase 2 validada ===
```

## Critério de conclusão da Fase 2

- [x] Estrutura da API em Fastify modularizada e tipada.
- [x] Esquema relacional inicial aplicado via migrações SQL.
- [x] Script de Seed criando admin padrão e organização base.
- [x] Autenticação com JWT e criptografia de senhas com bcrypt (12 rounds).
- [x] Decorators de autenticação e RBAC com permissões granulares.
- [x] Middlewares de segurança (`@fastify/helmet` e `@fastify/cors`) e handler central de erros.
- [x] O script `test-fase-2.ps1` termina com sucesso total.

**Status: concluída.**

---

# Fase 3 — Upload e processamento assíncrono de documentos

## Objetivo

Implementar a ingestão de arquivos e o pipeline assíncrono de processamento de documentos com filas no Redis, desacoplando o recebimento do arquivo na API da etapa pesada de extração de texto e segmentação em chunks:

- **Upload multipart na API Fastify** via `@fastify/multipart` com validação de tipo MIME e controle de tamanho máximo.
- **Modelagem relacional de documentos no PostgreSQL**: tabelas `documents` (armazenamento e status de processamento) e `document_chunks` (fragmentos de texto com metadados e suporte a vetor).
- **Fila assíncrona com BullMQ + Redis**: desacoplamento do processamento com retentativas exponenciais automáticas e políticas de retenção de jobs.
- **Worker dedicado (`apps/worker`)**: consumidor autônomo com concorrência configurável para processar jobs de documentos.
- **Processador e extrator de texto**: suporte a arquivos Markdown (`text/markdown`), texto puro (`text/plain`), HTML (`text/html`) e PDF (`application/pdf`).
- **Algoritmo de chunking deslizante**: segmentação de texto configurável (1000 caracteres por chunk com overlap de 200 caracteres) e cálculo estimado de tokens.
- **Isolamento multi-tenant**: garantia de que documentos e chunks pertencem e são acessíveis apenas pela organização proprietária.

## Estrutura do Worker e Módulo de Documentos

```text
apps/
├── api/
│   └── src/
│       └── modules/
│           └── documents/
│               ├── documents.routes.ts     # Endpoints POST /documents, GET /documents, GET /documents/:id, GET /documents/:id/chunks
│               ├── documents.schemas.ts    # Validação Zod de upload e tipos MIME permitidos
│               └── documents.service.ts    # Lógica de upload, persistência e enfileiramento de jobs no BullMQ
└── worker/
    ├── src/
    │   ├── processors/
    │   │   └── document.processor.ts       # Extração de texto, chunking e persistência dos fragmentos
    │   ├── config.ts                       # Validação de variáveis de ambiente com Zod (Redis, DB, Uploads)
    │   ├── queue.ts                        # Instância compartilhada da fila BullMQ ('document-processing')
    │   └── worker.ts                       # Bootstrap do worker, listeners de ciclo de vida e eventos de job
    ├── tsconfig.json
    └── package.json
```

## Banco de Dados e Migrações

### 1. Executar a migração de documentos

Aplica o arquivo `migrations/002_documents.sql`:

```powershell
npm run migrate --workspace=apps/api
```

Tabelas criadas:

- `documents`: Metadados do documento (`id`, `organization_id`, `uploaded_by`, `original_name`, `stored_name`, `mime_type`, `file_size_bytes`, `status`, `error_message`, `metadata`, `created_at`, `updated_at`).
  - Status suportados: `pending`, `processing`, `completed`, `failed`.
- `document_chunks`: Fragmentos de texto resultantes do chunking (`id`, `document_id`, `organization_id`, `chunk_index`, `content`, `token_count`, `metadata`, `embedding`, `created_at`).
  - Restrição única composta: `UNIQUE (document_id, chunk_index)`.
  - Índices criados para consultas eficientes por `organization_id`, `document_id` e `status`.

## Endpoints de Documentos

| Método | Endpoint | Protegido? | Permissão / Requisito | Descrição |
| --- | --- | :---: | --- | --- |
| `POST` | `/documents` | Sim | `documents:create` | Upload multipart (`file`) do documento e enfileiramento para processamento |
| `GET` | `/documents` | Sim | `documents:read` | Lista todos os documentos pertencentes à organização |
| `GET` | `/documents/:documentId` | Sim | `documents:read` | Retorna os detalhes e status de processamento de um documento |
| `GET` | `/documents/:documentId/chunks` | Sim | `documents:read` | Lista os chunks extraídos e ordenados por índice do documento |

### Tipos de arquivos aceitos

- `text/markdown` (`.md`)
- `text/plain` (`.txt`)
- `text/html` (`.html`)
- `application/pdf` (`.pdf`)

## Pipeline de Processamento Assíncrono

```mermaid
flowchart LR
    A[Cliente / Upload] -->|POST /documents| B(Fastify API)
    B -->|Grava arquivo| C[(Pasta uploads/)]
    B -->|Salva status 'pending'| D[(PostgreSQL)]
    B -->|Enfileira Job| E[Redis / BullMQ]
    E -->|Consome Job| F(Worker)
    F -->|Atualiza status 'processing'| D
    F -->|Lê arquivo e extrai texto| C
    F -->|Segmenta em Chunks| F
    F -->|Grava document_chunks| D
    F -->|Atualiza status 'completed'| D
    F -->|Remove arquivo temporário| C
```

1. **Upload**: A API recebe o payload multipart, valida o MIME type com Zod, salva o arquivo no diretório compartilhado `uploads/` e insere o registro com status `pending`.
2. **Enfileiramento**: Um job com identificador `process-document` é postado na fila `document-processing` no Redis via BullMQ.
3. **Consumo**: O worker retira o job da fila, altera o status para `processing` e lê o arquivo em disco.
4. **Extração e Chunking**: O texto é extraído e dividido em janelas de 1000 caracteres com sobreposição de 200 caracteres, calculando a contagem estimada de tokens.
5. **Persistência**: Os chunks são inseridos em transação atômica no PostgreSQL em `document_chunks`.
6. **Conclusão**: O documento tem seu status atualizado para `completed`, o arquivo temporário é removido e o job é finalizado com sucesso. Se houver falha, o status muda para `failed` com o log da mensagem de erro e política de retry do BullMQ.

## Como executar a Fase 3

### 1. Iniciar a API

Em um terminal:

```powershell
npm run dev:api
```

### 2. Iniciar o Worker

Em outro terminal:

```powershell
npm run dev:worker
```

### 3. Validar tipagem TypeScript de ambos os workspaces

```powershell
npm run typecheck --workspace=apps/api
npm run typecheck --workspace=apps/worker
```

## Verificações da Fase 3

O script `test-fase-3.ps1` automatiza o fluxo completo de teste de ponta a ponta da Fase 3:

1. **Login com Administrador (`POST /auth/login`)**: Obtém o token JWT.
2. **Criação de Documento Local**: Gera um arquivo Markdown sintético de teste com mais de 1200 caracteres.
3. **Upload de Documento (`POST /documents`)**: Envia o arquivo via form multipart e valida o status inicial `pending`.
4. **Processamento Assíncrono no Worker**: Aguarda o polling de status até transicionar para `completed`.
5. **Validação de Chunks (`GET /documents/:id/chunks`)**: Confirma que os fragmentos de texto foram gerados e persistidos no banco.
6. **Listagem de Documentos (`GET /documents`)**: Valida a recuperação da lista de documentos filtrada pelo tenant.
7. **Segurança e Isolamento (`POST /documents` sem token)**: Garante bloqueio com HTTP 401 para requisições sem credenciais.

### Executar o script da Fase 3

Com a API e o Worker em execução:

```powershell
.\test-fase-3.ps1
```

Resultado confirmado:

```text
=== Teste 1: Login ===
Login OK

=== Teste 2: Criar arquivo de teste ===
Arquivo criado

=== Teste 3: Upload do documento ===
Upload OK. Documento: 787f0d2c-49db-4a89-8c2a-eef9ea06e8c2

=== Teste 4: Aguardar processamento ===
Status: completed (2s)
Processamento concluído

=== Teste 5: Verificar chunks ===
Chunks: 2

=== Teste 6: Listar documentos ===
Documentos listados: 3

=== Teste 7: Upload sem token ===
Bloqueado sem token

=== Fase 3 validada ===
```

## Critério de conclusão da Fase 3

- [x] Módulo de upload multipart configurado com validação por Zod e limitação de tamanho.
- [x] Migração SQL `002_documents.sql` criando as tabelas `documents` e `document_chunks` com suporte ao `pgvector`.
- [x] Fila assíncrona gerenciada com **BullMQ + Redis** com política de retentativas.
- [x] Worker dedicado (`apps/worker`) executando de forma desacoplada com hot-reload e ciclo de vida de jobs.
- [x] Algoritmo de extração de texto e chunking deslizante com cálculo de tokens.
- [x] Endpoints CRUD e de chunks com proteção de autenticação e RBAC (`documents:create`, `documents:read`).
- [x] O script `test-fase-3.ps1` termina com sucesso total.

**Status: concluída.**

---

# Fase 4 — RAG com PostgreSQL e pgvector

## Objetivo

Implementar a indexação vetorial de chunks no PostgreSQL com `pgvector` e um endpoint de busca híbrida (vetorial + texto completo) com isolamento multi-tenant:

- **Provedor de embeddings configurável (`EMBEDDING_PROVIDER`)**:
  - `mock` (padrão para desenvolvimento local): gerador determinístico de vetores de **768 dimensões** normalizados em L2, permitindo testar todo o fluxo real de `pgvector`, HNSW e RRF sem dependência de chave externa.
  - `gemini`: integração via `@google/generative-ai` configurável por `GEMINI_API_KEY` e `GEMINI_EMBEDDING_MODEL`.
- **Migrações de índices e vetores**:
  - `migrations/003_rag_indexes.sql`: criação do índice **HNSW** (`vector_cosine_ops`) para busca vetorial aproximada, índice **GIN** (`to_tsvector('simple', content)`) para Full-Text Search e índice composto por tenant/documento.
  - `migrations/004_gemini_vector_dimensions.sql`: ajuste da coluna `document_chunks.embedding` para `vector(768)` e recriação do índice HNSW.
- **Indexação assíncrona no Worker**:
  - Job `embed-document` enfileirado automaticamente após o chunking (`process-document`).
  - Script `npm run index:existing --workspace=apps/worker` para reindexar documentos já concluídos que ainda não possuam embeddings.
- **Busca híbrida com Reciprocal Rank Fusion (RRF)**:
  - Endpoint `POST /rag/search` protegido por JWT e RBAC (`documents:read`), combinando ranking vetorial (`<=>`) e busca textual (`websearch_to_tsquery` + `ts_rank_cd`) filtrados por `organization_id`.

## Variáveis de ambiente da Fase 4

```env
# LLM Provider (mock | gemini)
EMBEDDING_PROVIDER=mock
GEMINI_API_KEY=
GEMINI_EMBEDDING_MODEL=gemini-embedding-001
GEMINI_CHAT_MODEL=gemini-1.5-flash
```

## Endpoints de RAG

| Método | Endpoint | Protegido? | Permissão / Requisito | Descrição |
| --- | --- | :---: | --- | --- |
| `POST` | `/rag/search` | Sim | `documents:read` | Executa busca híbrida (vetorial + full-text com RRF) nos chunks da organização |

## Como testar a Fase 4

Com a infraestrutura Docker, a API (`npm run dev:api`) e o Worker (`npm run dev:worker`) em execução:

1. Aplicar as migrações mais recentes:
   ```powershell
   npm run db:migrate
   ```

2. Enviar um documento de teste (ou indexar documentos já existentes):
   ```powershell
   .\test-fase-3.ps1
   npm run index:existing --workspace=apps/worker
   ```

3. Autenticar e consultar `POST /rag/search`:
   ```powershell
   $auth = Invoke-RestMethod -Method Post -Uri "http://localhost:3000/auth/login" -ContentType "application/json" -Body '{"email":"admin@docops.local","password":"Admin123456!"}'
   $token = $auth.data.accessToken

   Invoke-RestMethod -Method Post -Uri "http://localhost:3000/rag/search" -Headers @{ Authorization = "Bearer $token" } -ContentType "application/json" -Body '{"query":"documento de teste criado pelo script","limit":5}' | ConvertTo-Json -Depth 5
   ```

## Critério de conclusão da Fase 4

- [x] Índices HNSW (`pgvector`) e GIN (Full-Text Search) criados via migrações SQL.
- [x] Coluna `document_chunks.embedding` padronizada em `vector(768)`.
- [x] Provedor de embeddings configurável (`mock` determinístico para dev local e `gemini`).
- [x] Job `embed-document` no Worker e script `index:existing` para indexação retroativa.
- [x] Endpoint `POST /rag/search` com busca híbrida (RRF), autenticação JWT e isolamento por organização.

**Status: concluída.**

---

# Fase 5 — Chat com streaming

## Objetivo

Implementar o módulo de conversação com persistência multi-tenant, recuperação automática de contexto via RAG e resposta incremental em tempo real via **Server-Sent Events (SSE)**:

- **Persistência no PostgreSQL (`migrations/005_chat.sql`)**:
  - `conversations`: conversas isoladas por `organization_id` e `user_id`.
  - `messages`: mensagens com `role` (`user`, `assistant`, `system`), conteúdo, `sources` (JSONB com citações dos chunks recuperados) e `metadata` (provedor, modelo, contagem de chunks e latência).
- **Provedor de chat configurável (`CHAT_PROVIDER`)**:
  - `mock` (padrão para desenvolvimento local): gera respostas determinísticas em streaming com citações `[1]`, `[2]` dos chunks recuperados pelo RAG, permitindo testar o fluxo SSE de ponta a ponta sem dependência externa.
  - `gemini`: integração via `@google/generative-ai` usando `GEMINI_API_KEY` e `GEMINI_CHAT_MODEL` com `systemInstruction` e `sendMessageStream`.
- **RBAC granular**: nova permissão `chat:use` atribuída aos papéis `admin`, `manager` e `member`.
- **Tratamento seguro de streaming SSE**: uso de `reply.hijack()`, headers `text/event-stream` e `Cache-Control: no-cache, no-transform`, CORS explícito compatível com `CORS_ORIGIN`, cancelamento via `AbortController` no evento `close` de `reply.raw` e emissão de evento `error` padronizado sem expor stack trace.

## Variáveis de ambiente da Fase 5

```env
# LLM Provider (mock | gemini)
EMBEDDING_PROVIDER=mock
CHAT_PROVIDER=mock
GEMINI_API_KEY=
GEMINI_EMBEDDING_MODEL=gemini-embedding-001
GEMINI_CHAT_MODEL=gemini-1.5-flash
```

## Endpoints de Chat

| Método | Endpoint | Protegido? | Permissão / Requisito | Descrição |
| --- | --- | :---: | --- | --- |
| `POST` | `/chat/stream` | Sim | `chat:use` | Envia mensagem e retorna resposta em streaming SSE com citações do RAG |
| `POST` | `/chat` | Sim | `chat:use` | Versão síncrona (JSON) retornando conversa, mensagens e fontes |
| `GET` | `/chat/conversations` | Sim | `chat:use` | Lista conversas do usuário autenticado na organização |
| `GET` | `/chat/conversations/:conversationId/messages` | Sim | `chat:use` | Retorna os detalhes da conversa e o histórico ordenado de mensagens |
| `DELETE` | `/chat/conversations/:conversationId` | Sim | `chat:use` | Remove uma conversa e suas mensagens (cascata) |

### Eventos SSE emitidos por `POST /chat/stream`

- `meta`: `{ conversationId, userMessageId, provider, model }`
- `sources`: `{ sources: [{ chunkId, documentId, documentName, chunkIndex, score, excerpt }] }`
- `token`: `{ token }` (emitido incrementalmente)
- `done`: `{ conversationId, messageId, content, sources, metadata }`
- `error`: `{ code, message }` (em caso de falha durante a geração)

## Como testar a Fase 5

Com Docker, API (`npm run dev:api`) e Worker (`npm run dev:worker`) em execução:

1. Aplicar as migrações mais recentes:
   ```powershell
   npm run db:migrate
   ```

2. Executar o script automatizado de validação da Fase 5:
   ```powershell
   .\test-fase-5.ps1
   ```

## Critério de conclusão da Fase 5

- [x] Migração SQL `005_chat.sql` criando `conversations` e `messages` com índices por tenant/usuário.
- [x] Permissão `chat:use` configurada na matriz de RBAC.
- [x] Provedor de chat configurável (`mock` e `gemini`) com `systemInstruction` e citações `[1]`, `[2]`.
- [x] Endpoints `/chat/stream` (SSE), `/chat`, `/chat/conversations`, `/chat/conversations/:id/messages` e `DELETE /chat/conversations/:id`.
- [x] Cancelamento via `AbortController` no encerramento da resposta e isolamento multi-tenant.
- [x] Script `test-fase-5.ps1` validando streaming SSE, continuidade, histórico, isolamento, segurança (401/400) e exclusão.

**Status: concluída.**

---

# Fase 6 — Tool calling, validação e aprovação de ações

## Objetivo

Implementar execução controlada de ferramentas sobre o domínio do DocOps Agent com validação estrita de argumentos via **Zod**, classificação por nível de risco, fluxo de aprovação humana atômico contra condições de corrida e trilha completa de auditoria em `audit_logs`:

- **Persistência (`migrations/006_tool_executions.sql`)**:
  - Tabela `tool_executions` rastreando solicitante (`requested_by`), aprovador (`approved_by`), nível de risco (`low`, `medium`, `high`), status (`pending_approval`, `approved`, `rejected`, `executed`, `failed`), argumentos, resultado, motivo de decisão e timestamps.
- **RBAC granular**:
  - Nova permissão `tools:approve` concedida exclusivamente ao papel `admin`.
  - Permissão `tools:execute` mantida para `admin` e `manager` (`member` recebe `403`).
- **Usuários de demonstração no seed**:
  - `admin@docops.local` / `Admin123456!` (`admin`)
  - `manager@docops.local` / `Manager123456!` (`manager`)
  - `member@docops.local` / `Member123456!` (`member`)
- **Auditoria completa**: todas as transições gravam em `audit_logs` (`tool.requested`, `tool.approved`, `tool.rejected`, `tool.executed`, `tool.failed`).

## Catálogo de Ferramentas

| Ferramenta | Risco | Requer aprovação? | Descrição |
| --- | :---: | :---: | --- |
| `search_documents` | `low` | Não | Executa busca híbrida (vetorial + full-text) nos documentos da organização |
| `get_document_status` | `low` | Não | Consulta status e contagem de chunks/embeddings de um documento |
| `reindex_document` | `medium` | Sim | Limpa embeddings de documento `completed` e reenfileira job `embed-document` |
| `delete_document` | `high` | Sim | Remove permanentemente um documento e seus chunks (cascata) |

## Endpoints de Tools

| Método | Endpoint | Protegido? | Permissão / Requisito | Descrição |
| --- | --- | :---: | --- | --- |
| `GET` | `/tools` | Sim | `tools:execute` | Lista o catálogo de ferramentas, riscos e metadados de parâmetros |
| `POST` | `/tools/execute` | Sim | `tools:execute` | Valida e executa imediatamente (`200`) ou cria pendência de aprovação (`202`) |
| `GET` | `/tools/executions` | Sim | `tools:execute` | Lista execuções da organização (filtro opcional por `status`) |
| `GET` | `/tools/executions/:executionId` | Sim | `tools:execute` | Detalha uma execução específica da organização |
| `POST` | `/tools/executions/:executionId/approve` | Sim | `tools:approve` | Aprova atomicamente uma execução `pending_approval` e a executa |
| `POST` | `/tools/executions/:executionId/reject` | Sim | `tools:approve` | Rejeita atomicamente uma execução `pending_approval` |

## Como testar a Fase 6

Com Docker, API (`npm run dev:api`) e Worker (`npm run dev:worker`) em execução:

1. Aplicar as migrações e popular os usuários de demonstração:
   ```powershell
   npm run db:migrate
   npm run db:seed
   ```

2. Executar o script automatizado de validação da Fase 6:
   ```powershell
   .\test-fase-6.ps1
   ```

## Critério de conclusão da Fase 6

- [x] Migração SQL `006_tool_executions.sql` criando a tabela `tool_executions` e índices.
- [x] Permissão `tools:approve` restrita ao papel `admin` e usuários demo no seed.
- [x] Registro de 4 ferramentas com validação Zod estrita e classificação de risco.
- [x] Aprovação/rejeição condicional atômica prevenindo double-approval (`409`).
- [x] Auditoria em `audit_logs` e isolamento multi-tenant.
- [x] Script `test-fase-6.ps1` validando RBAC, validação, baixo risco, rejeição, aprovação, reindexação, exclusão e isolamento.

**Status: concluída.**

---

## Próxima fase

A **Fase 7** adicionará **Observabilidade** com OpenTelemetry exportando traces para o **Jaeger**, correlação de `traceId` nos logs estruturados e métricas operacionais básicas.
