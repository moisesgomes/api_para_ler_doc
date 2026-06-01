import path from "node:path";

import pdfParse from "pdf-parse";
import { pdfToPng } from "pdf-to-png-converter";
import { createWorker } from "tesseract.js";

import { config } from "../config.js";

let workerPromise;

export class OCRError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = "OCRError";
    this.statusCode = statusCode;
  }
}

const imageMimeTypes = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/bmp",
  "image/tiff"
]);

const imageExtensions = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".bmp",
  ".tif",
  ".tiff"
]);

const isPdf = ({ filename, mimetype, buffer }) => {
  const lower = (filename || "").toLowerCase();
  const hasMagic = buffer?.length >= 4 && buffer.subarray(0, 4).toString("ascii") === "%PDF";
  return lower.endsWith(".pdf") || mimetype === "application/pdf" || hasMagic;
};

const isImage = ({ filename, mimetype }) => {
  const ext = path.extname(filename || "").toLowerCase();
  return imageMimeTypes.has((mimetype || "").toLowerCase()) || imageExtensions.has(ext);
};

const getWorker = async () => {
  if (!workerPromise) {
    workerPromise = createWorker(config.ocrLangs);
  }

  return workerPromise;
};

const recognizeImageBuffer = async (imageBuffer) => {
  try {
    const worker = await getWorker();
    const result = await worker.recognize(imageBuffer);
    return String(result?.data?.text || "").trim();
  } catch {
    throw new OCRError("Falha ao executar OCR no arquivo enviado.", 400);
  }
};

const extractNativePdfText = async (pdfBuffer) => {
  try {
    const metadata = await pdfParse(pdfBuffer);
    const pages = Number(metadata?.numpages || 0);
    return {
      text: String(metadata?.text || "").trim(),
      pages: pages > 0 ? pages : 1
    };
  } catch {
    return {
      text: "",
      pages: 1
    };
  }
};

const extractPdfWithOcr = async (pdfBuffer) => {
  let pngPages;

  try {
    pngPages = await pdfToPng(pdfBuffer, {
      viewportScale: 2,
      useSystemFonts: true,
      disableFontFace: false,
      returnPageContent: true,
      processPagesInParallel: false
    });
  } catch {
    throw new OCRError("Falha ao converter PDF para OCR.", 400);
  }

  if (!Array.isArray(pngPages) || pngPages.length === 0) {
    throw new OCRError("Nao foi possivel converter o PDF para OCR.", 400);
  }

  const blocks = [];

  for (let index = 0; index < pngPages.length; index += 1) {
    const page = pngPages[index];
    const pageNumber = Number(page?.pageNumber || index + 1);
    const content = page?.kind === "content" ? page?.content : undefined;
    const text = content ? await recognizeImageBuffer(content) : "";

    if (text) {
      blocks.push(`[Pagina ${pageNumber}]\n${text}`);
    } else {
      blocks.push(`[Pagina ${pageNumber}]`);
    }
  }

  return {
    text: blocks.join("\n\n").trim(),
    pages: pngPages.length
  };
};

export const extractTextFromUpload = async ({ file }) => {
  if (!file || !file.buffer || file.buffer.length === 0) {
    throw new OCRError("Arquivo vazio.", 400);
  }

  if (!isPdf(file) && !isImage(file)) {
    throw new OCRError("Formato nao suportado. Envie PDF, PNG, JPG, JPEG, WEBP ou BMP.", 415);
  }

  const started = Date.now();

  if (isPdf(file)) {
    const nativePdf = await extractNativePdfText(file.buffer);

    if (nativePdf.text.length >= 40) {
      return {
        filename: file.originalname || "arquivo",
        pages: nativePdf.pages,
        text: nativePdf.text,
        elapsedMs: Date.now() - started
      };
    }

    try {
      const ocrPdf = await extractPdfWithOcr(file.buffer);
      return {
        filename: file.originalname || "arquivo",
        pages: ocrPdf.pages,
        text: ocrPdf.text || nativePdf.text,
        elapsedMs: Date.now() - started
      };
    } catch (error) {
      if (nativePdf.text) {
        return {
          filename: file.originalname || "arquivo",
          pages: nativePdf.pages,
          text: nativePdf.text,
          elapsedMs: Date.now() - started
        };
      }

      throw error;
    }
  }

  const extractedText = await recognizeImageBuffer(file.buffer);

  return {
    filename: file.originalname || "arquivo",
    pages: 1,
    text: extractedText,
    elapsedMs: Date.now() - started
  };
};

export const closeOcrWorker = async () => {
  if (!workerPromise) {
    return;
  }

  try {
    const worker = await workerPromise;
    if (worker && typeof worker.terminate === "function") {
      await worker.terminate();
    }
  } finally {
    workerPromise = undefined;
  }
};
