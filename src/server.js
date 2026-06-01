import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import AdmZip from "adm-zip";
import cors from "cors";
import express from "express";
import multer from "multer";

import { config } from "./config.js";
import { COMEX_DOCUMENT_TYPES, normalizeDocumentType } from "./services/comexService.js";
import { generateAnalysis, generateComexExtraction, LLMError } from "./services/llmService.js";
import { closeOcrWorker, extractTextFromUpload, OCRError } from "./services/ocrService.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");
const staticDir = path.join(rootDir, "static");

const parseDocumentType = (rawValue) => {
  const raw = String(rawValue || "").trim();
  if (!raw) {
    return null;
  }

  const normalized = normalizeDocumentType(raw);
  if (!normalized) {
    throw new LLMError("Campo document_type invalido. Use dta ou di.", 400);
  }

  return normalized;
};

const app = express();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.maxFileSizeMb * 1024 * 1024
  }
});

const uploadBatch = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB por arquivo
    files: 20
  }
});

const MIME_BY_EXT = {
  ".pdf":  "application/pdf",
  ".png":  "image/png",
  ".jpg":  "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".tif":  "image/tiff",
  ".tiff": "image/tiff",
  ".bmp":  "image/bmp",
};

// Expande arquivos ZIP em uma lista de { originalname, mimetype, buffer }
function expandFiles(files) {
  const result = [];
  const ALLOWED_EXTS = new Set(Object.keys(MIME_BY_EXT));

  for (const file of files) {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext === ".zip") {
      const zip = new AdmZip(file.buffer);
      for (const entry of zip.getEntries()) {
        if (entry.isDirectory) continue;
        // Normaliza separadores (Windows ZIP pode usar \)
        const normalizedName = entry.entryName.replace(/\\/g, "/");
        const entryExt = path.extname(normalizedName).toLowerCase();
        console.log(`[ZIP] entry: ${normalizedName} | ext: ${entryExt} | size: ${entry.header.size}`);
        if (!ALLOWED_EXTS.has(entryExt)) {
          console.log(`[ZIP] ignorado: extensao nao suportada`);
          continue;
        }
        const buf = entry.getData();
        if (!buf || buf.length === 0) {
          console.log(`[ZIP] ignorado: buffer vazio`);
          continue;
        }
        result.push({
          originalname: normalizedName.split("/").pop(),
          mimetype: MIME_BY_EXT[entryExt],
          buffer: buf
        });
      }
    } else if (ALLOWED_EXTS.has(ext)) {
      result.push(file);
    }
  }
  console.log(`[ZIP] total expandido: ${result.length} arquivo(s)`);
  return result;
}

app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));
app.use("/static", express.static(staticDir, {
  etag: false,
  lastModified: false,
  setHeaders: (res) => {
    res.setHeader("Cache-Control", "no-store");
  }
}));

app.get("/", (_req, res) => {
  res.sendFile(path.join(staticDir, "index.html"));
});

app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    service: config.appName,
    version: config.appVersion
  });
});

app.get("/api/document-types", (_req, res) => {
  res.json([
    {
      value: COMEX_DOCUMENT_TYPES.DTA,
      label: "DTA - Declaracao de Transito Aduaneiro"
    },
    {
      value: COMEX_DOCUMENT_TYPES.DI,
      label: "DI - Declaracao de Importacao"
    }
  ]);
});

app.post("/api/ocr", upload.single("file"), async (req, res, next) => {
  try {
    const extracted = await extractTextFromUpload({ file: req.file });

    res.json({
      filename: extracted.filename,
      pages: extracted.pages,
      text: extracted.text,
      elapsed_ms: extracted.elapsedMs
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/analyze", async (req, res, next) => {
  try {
    const text = String(req.body?.text || "").trim();
    const instruction = String(req.body?.instruction || "Resuma o conteudo em portugues.").trim();
    const model = req.body?.model ? String(req.body.model) : undefined;
    const documentType = parseDocumentType(req.body?.document_type);

    if (!text) {
      return res.status(400).json({ detail: "Campo text e obrigatorio." });
    }

    if (documentType) {
      const result = await generateComexExtraction({
        text,
        documentType,
        modelOverride: model
      });

      return res.json({
        analysis: result.analysis,
        analysis_json: result.parsed,
        document_type: result.documentType,
        model: result.model
      });
    }

    const result = await generateAnalysis({
      text,
      instruction,
      modelOverride: model
    });

    res.json({
      analysis: result.analysis,
      model: result.model
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/process", upload.single("file"), async (req, res, next) => {
  try {
    const ext = path.extname(req.file?.originalname || "").toLowerCase();

    // ZIP recebido: processa como batch internamente
    if (ext === ".zip") {
      const documentType = parseDocumentType(req.body?.document_type);
      if (!documentType) {
        return res.status(400).json({ detail: "Para processar ZIP, selecione o tipo de documento (DTA ou DI)." });
      }
      const model = req.body?.model ? String(req.body.model) : undefined;
      const expanded = expandFiles([req.file]);
      if (expanded.length === 0) {
        return res.status(400).json({ detail: "Nenhum arquivo valido encontrado dentro do ZIP (aceitos: PDF, PNG, JPG, WEBP, TIFF)." });
      }
      const results = [];
      for (const f of expanded) {
        console.log(`[BATCH] processando: ${f.originalname} (${f.buffer?.length} bytes)`);
        try {
          const extracted = await extractTextFromUpload({ file: f });
          console.log(`[BATCH] OCR ok: ${f.originalname} | chars=${extracted.text.length} | pages=${extracted.pages}`);
          let analysis = "Nenhum texto detectado.";
          let usedModel = model || config.ollamaModel;
          let analysisJson = null;
          if (extracted.text.trim()) {
            const result = await generateComexExtraction({ text: extracted.text, documentType, modelOverride: model });
            analysis = result.analysis;
            usedModel = result.model;
            analysisJson = result.parsed;
          }
          results.push({ filename: extracted.filename, pages: extracted.pages, elapsed_ms: extracted.elapsedMs, text: extracted.text, analysis_json: analysisJson, analysis, document_type: documentType, model: usedModel, status: "ok" });
        } catch (err) {
          console.log(`[BATCH] ERRO em ${f.originalname}: ${err.message}`);
          results.push({ filename: f.originalname, status: "error", detail: err.message || "Erro ao processar arquivo." });
        }
      }
      console.log(`[BATCH] concluido: ${results.length} resultado(s)`);
      return res.json({ total: expanded.length, results });
    }
    const instruction = String(req.body?.instruction || "Resuma o conteudo e destaque pontos principais.").trim();
    const model = req.body?.model ? String(req.body.model) : undefined;
    const documentType = parseDocumentType(req.body?.document_type);

    const extracted = await extractTextFromUpload({ file: req.file });

    let analysis = "Nenhum texto foi detectado no OCR para enviar ao modelo.";
    let usedModel = model || config.ollamaModel;
    let analysisJson = null;

    if (extracted.text.trim()) {
      if (documentType) {
        const result = await generateComexExtraction({
          text: extracted.text,
          documentType,
          modelOverride: model
        });

        analysis = result.analysis;
        usedModel = result.model;
        analysisJson = result.parsed;
      } else {
        const result = await generateAnalysis({
          text: extracted.text,
          instruction,
          modelOverride: model
        });

        analysis = result.analysis;
        usedModel = result.model;
      }
    }

    res.json({
      filename: extracted.filename,
      pages: extracted.pages,
      text: extracted.text,
      elapsed_ms: extracted.elapsedMs,
      analysis_json: analysisJson,
      analysis,
      document_type: documentType,
      model: usedModel
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/process/comex", upload.single("file"), async (req, res, next) => {
  try {
    const documentType = parseDocumentType(req.body?.document_type);
    if (!documentType) {
      return res.status(400).json({ detail: "Campo document_type e obrigatorio. Use dta ou di." });
    }

    const model = req.body?.model ? String(req.body.model) : undefined;
    const extracted = await extractTextFromUpload({ file: req.file });

    let analysis = "Nenhum texto foi detectado no OCR para enviar ao modelo.";
    let usedModel = model || config.ollamaModel;
    let analysisJson = null;

    if (extracted.text.trim()) {
      const result = await generateComexExtraction({
        text: extracted.text,
        documentType,
        modelOverride: model
      });

      analysis = result.analysis;
      usedModel = result.model;
      analysisJson = result.parsed;
    }

    res.json({
      filename: extracted.filename,
      pages: extracted.pages,
      text: extracted.text,
      elapsed_ms: extracted.elapsedMs,
      analysis,
      analysis_json: analysisJson,
      document_type: documentType,
      model: usedModel
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/process/batch", uploadBatch.array("files", 20), async (req, res, next) => {
  try {
    const documentType = parseDocumentType(req.body?.document_type);
    const model = req.body?.model ? String(req.body.model) : undefined;
    const rawFiles = req.files || [];

    if (rawFiles.length === 0) {
      return res.status(400).json({ detail: "Nenhum arquivo enviado." });
    }

    const expanded = expandFiles(rawFiles);
    if (expanded.length === 0) {
      return res.status(400).json({ detail: "Nenhum arquivo valido encontrado (aceitos: PDF, PNG, JPG, WEBP, TIFF dentro do ZIP)." });
    }

    const results = [];
    for (const file of expanded) {
      try {
        const extracted = await extractTextFromUpload({ file });
        let analysis = "Nenhum texto detectado.";
        let usedModel = model || config.ollamaModel;
        let analysisJson = null;

        if (extracted.text.trim()) {
          const result = await generateComexExtraction({ text: extracted.text, documentType, modelOverride: model });
          analysis = result.analysis;
          usedModel = result.model;
          analysisJson = result.parsed;
        }

        results.push({
          filename: extracted.filename,
          pages: extracted.pages,
          elapsed_ms: extracted.elapsedMs,
          text: extracted.text,
          analysis_json: analysisJson,
          analysis,
          document_type: documentType,
          model: usedModel,
          status: "ok"
        });
      } catch (err) {
        results.push({
          filename: file.originalname,
          status: "error",
          detail: err.message || "Erro ao processar arquivo."
        });
      }
    }

    res.json({ total: expanded.length, results });
  } catch (error) {
    next(error);
  }
});

app.use((error, _req, res, _next) => {
  if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({
      detail: `Arquivo excede o limite de ${config.maxFileSizeMb}MB.`
    });
  }

  if (error instanceof OCRError || error instanceof LLMError) {
    return res.status(error.statusCode || 500).json({ detail: error.message });
  }

  return res.status(500).json({ detail: "Erro interno no servidor." });
});

const server = app.listen(config.port, () => {
  console.log(`${config.appName} v${config.appVersion} rodando em http://localhost:${config.port}`);

  // Aquece o modelo no Ollama para evitar cold start na primeira requisicao real
  setTimeout(async () => {
    try {
      await fetch(`${config.ollamaBaseUrl}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: config.ollamaModel, prompt: "ok", stream: false, think: false, options: { num_predict: 1 } })
      });
      console.log(`Modelo ${config.ollamaModel} aquecido.`);
    } catch {
      console.warn("Aviso: nao foi possivel aquecer o modelo Ollama.");
    }
  }, 5000);
});

const shutdown = async () => {
  await closeOcrWorker();
  server.close(() => process.exit(0));
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
