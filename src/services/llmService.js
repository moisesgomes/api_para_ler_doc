import { config } from "../config.js";
import { buildComexInstruction, normalizeDocumentType } from "./comexService.js";

export class LLMError extends Error {
  constructor(message, statusCode = 500) {
    super(message);
    this.name = "LLMError";
    this.statusCode = statusCode;
  }
}

const buildPrompt = ({ text, instruction }) => {
  return [
    "Voce e um assistente especializado em leitura de documentos OCR.",
    "Responda em portugues, de forma objetiva e estruturada quando fizer sentido.",
    "",
    "INSTRUCAO DO USUARIO:",
    (instruction || "Resuma o conteudo em portugues.").trim(),
    "",
    "TEXTO OCR:",
    text.trim(),
    "",
    "Se o texto estiver ruidoso, indique as incertezas e reconstrua os pontos principais."
  ].join("\n");
};

const extractLikelyJson = (text) => {
  const trimmed = String(text || "").trim();
  if (!trimmed) {
    return "";
  }

  const codeFence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (codeFence?.[1]) {
    return codeFence[1].trim();
  }

  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    return trimmed.slice(start, end + 1).trim();
  }

  return trimmed;
};

const parseModelJson = (analysisText) => {
  const candidate = extractLikelyJson(analysisText);
  if (!candidate) {
    return null;
  }

  try {
    return JSON.parse(candidate);
  } catch {
    return null;
  }
};

const buildComexPrompt = ({ text, instruction }) => {
  // Trunca o texto OCR para nao sobrecarregar o contexto do modelo
  const truncated = text.trim().slice(0, 3000);
  return [
    "Extraia campos do documento OCR abaixo. " + instruction,
    "",
    "TEXTO OCR:",
    truncated
  ].join("\n");
};

export async function generateAnalysis({ text, instruction, modelOverride }) {
  const model = (modelOverride || config.ollamaModel).trim() || config.ollamaModel;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.ollamaTimeoutMs);

  try {
    const response = await fetch(`${config.ollamaBaseUrl}/api/generate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        prompt: buildPrompt({ text, instruction }),
        stream: false,
        think: false,
        options: {
          temperature: 0.1,
          num_predict: 1024
        }
      })
    });

    if (!response.ok) {
      let detail = "";

      try {
        const payload = await response.json();
        detail = String(payload?.error || payload?.detail || "").trim();
      } catch {
        detail = "";
      }

      if (detail.toLowerCase().includes("requires more system memory")) {
        throw new LLMError(
          "O modelo local exige mais memoria do que a disponivel. Use um modelo menor (ex.: deepseek-r1:1.5b).",
          503
        );
      }

      const message = detail
        ? `Ollama retornou erro: ${detail}`
        : `Ollama retornou HTTP ${response.status}.`;
      throw new LLMError(message, response.status === 404 ? 503 : 502);
    }

    const payload = await response.json();
    const analysis = (payload?.response || "").trim();

    if (!analysis) {
      throw new LLMError("Modelo local nao retornou texto de resposta.", 502);
    }

    return {
      analysis,
      model
    };
  } catch (error) {
    if (error.name === "AbortError") {
      throw new LLMError("Timeout ao consultar o Ollama local.", 504);
    }

    if (error instanceof LLMError) {
      throw error;
    }

    throw new LLMError("Nao foi possivel conectar ao Ollama local.", 503);
  } finally {
    clearTimeout(timeout);
  }
}

export async function generateComexExtraction({ text, documentType, modelOverride }) {
  const normalizedType = normalizeDocumentType(documentType);
  if (!normalizedType) {
    throw new LLMError("Campo document_type invalido. Use dta ou di.", 400);
  }

  const instruction = buildComexInstruction(normalizedType);
  const model = (modelOverride || config.ollamaModel).trim() || config.ollamaModel;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.ollamaTimeoutMs);

  try {
    const response = await fetch(`${config.ollamaBaseUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        prompt: buildComexPrompt({ text, instruction }),
        stream: false,
        think: false,
        options: {
          temperature: 0.1,
          num_predict: 600,
          num_ctx: 2048
        }
      })
    });

    if (!response.ok) {
      let detail = "";
      try { const p = await response.json(); detail = String(p?.error || p?.detail || "").trim(); } catch { detail = ""; }
      if (detail.toLowerCase().includes("requires more system memory")) {
        throw new LLMError("O modelo local exige mais memoria do que a disponivel. Use um modelo menor (ex.: deepseek-r1:1.5b).", 503);
      }
      throw new LLMError(detail ? `Ollama retornou erro: ${detail}` : `Ollama retornou HTTP ${response.status}.`, response.status === 404 ? 503 : 502);
    }

    const payload = await response.json();
    const analysis = (payload?.response || "").trim();
    if (!analysis) throw new LLMError("Modelo local nao retornou texto de resposta.", 502);

    return {
      analysis,
      model,
      documentType: normalizedType,
      parsed: parseModelJson(analysis)
    };
  } catch (error) {
    if (error.name === "AbortError") throw new LLMError("Timeout ao consultar o Ollama local.", 504);
    if (error instanceof LLMError) throw error;
    throw new LLMError("Nao foi possivel conectar ao Ollama local.", 503);
  } finally {
    clearTimeout(timeout);
  }
}
