import { GoogleGenerativeAI } from "@google/generative-ai";
import { config } from "../../config.js";

export interface ChatHistoryMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatSource {
  chunkId: string;
  documentId: string;
  documentName: string;
  chunkIndex: number;
  score: number;
  excerpt: string;
}

export interface StreamChatParams {
  message: string;
  history: ChatHistoryMessage[];
  sources: ChatSource[];
  signal?: AbortSignal;
}

export interface ChatProviderResult {
  provider: "mock" | "gemini";
  model: string;
  stream: AsyncGenerator<string, void, unknown>;
}

const MOCK_MODEL_NAME = "mock-docops-v1";
const MOCK_CHUNK_DELAY_MS = 5;

function buildSystemPrompt(sources: ChatSource[]): string {
  const contextBlock =
    sources.length > 0
      ? sources
          .map(
            (source, index) =>
              `[${index + 1}] Documento: ${source.documentName} (chunk ${source.chunkIndex})\n${source.excerpt}`
          )
          .join("\n\n")
      : "Nenhum trecho relevante foi encontrado nos documentos indexados.";

  return [
    "Você é o DocOps Agent, um assistente de documentação interna.",
    "Responda em português de forma clara, objetiva e estritamente baseada nos trechos de documentação fornecidos abaixo.",
    "Sempre que utilizar uma informação de um trecho, cite a fonte correspondente usando colchetes, por exemplo [1] ou [2].",
    "Se os trechos fornecidos não contiverem a informação necessária, informe claramente que não encontrou evidência suficiente na documentação indexada.",
    "",
    "Trechos de documentação:",
    contextBlock,
  ].join("\n");
}

function splitIntoChunks(text: string, wordsPerChunk = 4): string[] {
  const parts = text.match(/\S+\s*/g);
  if (!parts || parts.length === 0) {
    return [text];
  }

  const chunks: string[] = [];
  for (let i = 0; i < parts.length; i += wordsPerChunk) {
    chunks.push(parts.slice(i, i + wordsPerChunk).join(""));
  }
  return chunks;
}

function buildMockAnswer(params: StreamChatParams): string {
  if (params.sources.length === 0) {
    return [
      `Não encontrei trechos relevantes nos documentos indexados da sua organização para responder à pergunta: "${params.message}".`,
      "",
      "Sugestão: envie e indexe um documento relacionado ou reformule a consulta com termos mais específicos.",
    ].join("\n");
  }

  const lines: string[] = [];

  if (params.history.length > 0) {
    lines.push(
      `Considerando o contexto anterior da conversa (${params.history.length} mensagem(ns) prévia(s)), analisei os documentos indexados para "${params.message}".`
    );
  } else {
    lines.push(
      `Com base nos documentos indexados da sua organização, encontrei as seguintes informações relevantes para "${params.message}":`
    );
  }

  lines.push("");

  params.sources.slice(0, 3).forEach((source, index) => {
    lines.push(
      `- [${index + 1}] **${source.documentName}** (chunk ${source.chunkIndex}, score ${source.score.toFixed(4)}): ${source.excerpt}`
    );
  });

  lines.push("");
  const citations = params.sources
    .slice(0, 3)
    .map((_, index) => `[${index + 1}]`)
    .join(", ");
  lines.push(`Fontes consultadas: ${citations}.`);

  return lines.join("\n");
}

async function* streamMockAnswer(
  params: StreamChatParams
): AsyncGenerator<string, void, unknown> {
  const answer = buildMockAnswer(params);
  const chunks = splitIntoChunks(answer, 4);

  for (const chunk of chunks) {
    if (params.signal?.aborted) {
      return;
    }

    yield chunk;

    if (MOCK_CHUNK_DELAY_MS > 0) {
      await new Promise<void>((resolve) =>
        setTimeout(resolve, MOCK_CHUNK_DELAY_MS)
      );
    }
  }
}

async function* streamGeminiAnswer(
  params: StreamChatParams
): AsyncGenerator<string, void, unknown> {
  if (!config.GEMINI_API_KEY) {
    throw new Error(
      "GEMINI_API_KEY é obrigatória quando CHAT_PROVIDER=gemini."
    );
  }

  const genAI = new GoogleGenerativeAI(config.GEMINI_API_KEY);
  const model = genAI.getGenerativeModel({
    model: config.GEMINI_CHAT_MODEL,
    systemInstruction: buildSystemPrompt(params.sources),
  });

  const chat = model.startChat({
    history: params.history.map((item) => ({
      role: item.role === "assistant" ? "model" : "user",
      parts: [{ text: item.content }],
    })),
  });

  const result = await chat.sendMessageStream(params.message);

  for await (const chunk of result.stream) {
    if (params.signal?.aborted) {
      return;
    }

    const text = chunk.text();
    if (text) {
      yield text;
    }
  }
}

export function createChatStream(
  params: StreamChatParams
): ChatProviderResult {
  if (config.CHAT_PROVIDER === "gemini") {
    return {
      provider: "gemini",
      model: config.GEMINI_CHAT_MODEL,
      stream: streamGeminiAnswer(params),
    };
  }

  return {
    provider: "mock",
    model: MOCK_MODEL_NAME,
    stream: streamMockAnswer(params),
  };
}
