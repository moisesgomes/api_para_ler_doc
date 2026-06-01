console.log("[DeepDoc] app.js v20260601b carregado");
const processForm = document.getElementById("processForm");
const fileInput = document.getElementById("fileInput");
const documentTypeInput = document.getElementById("documentTypeInput");
const modelInput = document.getElementById("modelInput");
const ocrOnlyButton = document.getElementById("ocrOnlyButton");
const processButton = document.getElementById("processButton");
const ocrOutput = document.getElementById("ocrOutput");
const jsonOutput = document.getElementById("jsonOutput");
const analysisOutput = document.getElementById("analysisOutput");
const metaLine = document.getElementById("metaLine");
const healthBadge = document.getElementById("healthBadge");

// Validation modal elements
const validationOverlay = document.getElementById("validationOverlay");
const valSubtitle = document.getElementById("valSubtitle");
const valStats = document.getElementById("valStats");
const valBody = document.getElementById("valBody");
const toggleValidBtn = document.getElementById("toggleValidBtn");
const closeValBtn = document.getElementById("closeValBtn");
const cancelValBtn = document.getElementById("cancelValBtn");
const saveCorrectionsBtn = document.getElementById("saveCorrectionsBtn");

let currentPayload = null;
let showOnlyDivergent = false;

function setBusy(isBusy) {
  processButton.disabled = isBusy;
  ocrOnlyButton.disabled = isBusy;
  if (!isBusy) processButton.textContent = "Rodar OCR + IA";
}

function setOutputs({ ocrText = "", jsonText = "", analysisText = "", meta = "" }) {
  ocrOutput.textContent = ocrText || "Sem texto detectado.";
  jsonOutput.textContent = jsonText || "Sem estrutura retornada.";
  analysisOutput.textContent = analysisText || "Sem analise do modelo.";
  metaLine.textContent = meta || "Aguardando processamento";
}

function formatAnalysisJson(value) {
  if (!value) return "";
  try { return JSON.stringify(value, null, 2); } catch (_) { return ""; }
}

function showToast(message) {
  const template = document.getElementById("toastTemplate");
  const toast = template.content.firstElementChild.cloneNode(true);
  toast.textContent = message;
  document.body.appendChild(toast);
  window.setTimeout(() => toast.remove(), 3600);
}

// Atualiza hint de arquivos selecionados
fileInput.addEventListener("change", () => {
  const count = fileInput.files.length;
  const hint = document.getElementById("fileHint");
  if (count === 0) {
    hint.textContent = "Selecione um ou mais arquivos, ou um ZIP com vários documentos.";
  } else if (count === 1) {
    hint.textContent = `1 arquivo selecionado: ${fileInput.files[0].name}`;
  } else {
    hint.textContent = `${count} arquivos selecionados`;
  }
});

function buildFormData() {
  if (!fileInput.files || fileInput.files.length === 0) {
    throw new Error("Selecione um arquivo antes de processar.");
  }

  const formData = new FormData();

  // Multiplos arquivos ou unico
  for (const f of fileInput.files) {
    formData.append("files", f);
  }
  // Compatibilidade com endpoint single (usa o primeiro)
  formData.append("file", fileInput.files[0]);

  const documentType = documentTypeInput.value.trim();
  if (documentType) formData.append("document_type", documentType);

  const model = modelInput.value.trim();
  if (model) formData.append("model", model);

  return formData;
}

// ─── Validation modal ────────────────────────────────────────────────────────

function confidenceLevel(fieldName, missingFields, warnings) {
  if (missingFields && missingFields.includes(fieldName)) return "critical";
  if (warnings && warnings.some(w => w.toLowerCase().includes(fieldName))) return "medium";
  return "valid";
}

function confidenceLabel(level) {
  if (level === "critical") return "crítico";
  if (level === "medium") return "médio";
  return "válido";
}

function confidencePct(analysisJson, level) {
  if (level === "critical") return "0%";
  const conf = (analysisJson?.confidence || "").toLowerCase();
  if (conf === "alta") return "100%";
  if (conf === "media" || conf === "média") return "60%";
  return "30%";
}

function renderValidation(payload) {
  const aj = payload.analysis_json || {};
  const fields = aj.fields || {};
  const missing = aj.missing_fields || [];
  const warnings = aj.warnings || [];

  const fieldEntries = Object.entries(fields);
  const divergentFields = fieldEntries.filter(([k]) => missing.includes(k));
  const validFields = fieldEntries.filter(([k]) => !missing.includes(k));

  const totalValid = validFields.length;
  const totalDivergent = divergentFields.length + warnings.length;

  // Subtitle
  valSubtitle.textContent = totalDivergent > 0
    ? `${totalDivergent} campo(s) precisam de atenção • Campos válidos também podem ser corrigidos`
    : "Todos os campos foram extraídos com sucesso";

  // Stats
  valStats.innerHTML = `
    <span class="val-stat ok">${totalValid} campos válidos</span>
    <span class="val-stat ${totalDivergent > 0 ? "err" : "ok"}">${totalDivergent} correções necessárias</span>
    <span class="val-stat neu">${payload.filename || "arquivo"}</span>
    <span class="val-stat neu">${payload.elapsed_ms || 0} ms • ${payload.model || ""}</span>
  `;

  // Field cards
  function buildCard(key, value, level) {
    const pct = confidencePct(aj, level);
    const label = confidenceLabel(level);
    const isDivergent = level !== "valid";
    return `
      <div class="val-field ${isDivergent ? "divergent" : "ok-field"}" data-divergent="${isDivergent}">
        <div class="val-field-header">
          <span class="val-field-name">${key}</span>
          <span class="val-conf-badge ${level}">${label}</span>
          <span class="val-conf-pct">Confiança: ${pct}</span>
        </div>
        <div class="val-field-body">
          <div class="val-col">
            <span class="val-col-label">Valor Extraído (Original)</span>
            <div class="val-extracted ${isDivergent ? "error-box" : ""}">${value !== null && value !== undefined ? value : "<em>não encontrado</em>"}</div>
            ${isDivergent ? `<span class="val-err-msg">${key} não foi encontrado no documento</span>` : ""}
          </div>
          <div class="val-col">
            <span class="val-col-label">Valor Corrigido</span>
            <input class="val-correction-input" data-field="${key}" type="text" value="${value !== null && value !== undefined ? value : ""}" placeholder="Insira o valor correto" />
          </div>
        </div>
      </div>
    `;
  }

  let html = "";

  if (divergentFields.length > 0) {
    html += `<div class="val-section-title">Campos com Divergências (${divergentFields.length})</div>`;
    for (const [k, v] of divergentFields) html += buildCard(k, v, "critical");
  }

  if (warnings.length > 0) {
    html += `<div class="val-section-title">Avisos (${warnings.length})</div>`;
    for (const w of warnings) {
      html += `<div class="val-warning-card">⚠ ${w}</div>`;
    }
  }

  if (validFields.length > 0) {
    html += `<div class="val-section-title val-valid-section">Campos Válidos (${validFields.length})</div>`;
    for (const [k, v] of validFields) html += buildCard(k, v, "valid");
  }

  valBody.innerHTML = html;
  showOnlyDivergent = false;
  toggleValidBtn.textContent = "Ocultar Campos Válidos";

  validationOverlay.classList.remove("hidden");
  document.body.style.overflow = "hidden";
}

function closeValidation() {
  validationOverlay.classList.add("hidden");
  document.body.style.overflow = "";
}

function collectCorrections() {
  const corrections = {};
  valBody.querySelectorAll(".val-correction-input").forEach(input => {
    corrections[input.dataset.field] = input.value.trim();
  });
  return corrections;
}

toggleValidBtn.addEventListener("click", () => {
  showOnlyDivergent = !showOnlyDivergent;
  valBody.querySelectorAll(".ok-field").forEach(el => {
    el.style.display = showOnlyDivergent ? "none" : "";
  });
  valBody.querySelectorAll(".val-valid-section").forEach(el => {
    el.style.display = showOnlyDivergent ? "none" : "";
  });
  toggleValidBtn.textContent = showOnlyDivergent ? "Mostrar Campos Válidos" : "Ocultar Campos Válidos";
});

closeValBtn.addEventListener("click", closeValidation);
cancelValBtn.addEventListener("click", closeValidation);

saveCorrectionsBtn.addEventListener("click", () => {
  if (!currentPayload) return;
  const corrections = collectCorrections();
  const output = {
    document_type: currentPayload.analysis_json?.document_type || documentTypeInput.value || "desconhecido",
    filename: currentPayload.filename,
    processed_at: new Date().toISOString(),
    ocr_text: currentPayload.text,
    original_fields: currentPayload.analysis_json?.fields || {},
    corrected_fields: corrections,
    model: currentPayload.model,
  };

  const blob = new Blob([JSON.stringify(output, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `correcoes_${output.document_type}_${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("Correções salvas com sucesso.");
  closeValidation();
});

// ─── Health ───────────────────────────────────────────────────────────────────

async function requestHealth() {
  try {
    const response = await fetch("/health");
    if (!response.ok) throw new Error("status not ok");
    healthBadge.className = "badge ok";
    healthBadge.textContent = "api online";
  } catch (_) {
    healthBadge.className = "badge warning";
    healthBadge.textContent = "api offline";
  }
}

// ─── OCR only ────────────────────────────────────────────────────────────────

async function runOcrOnly() {
  setBusy(true);
  setOutputs({
    ocrText: "Executando OCR...",
    jsonText: "Nao aplicavel neste modo.",
    analysisText: "Nao aplicavel neste modo."
  });

  try {
    const formData = buildFormData();
    const response = await fetch("/api/ocr", { method: "POST", body: formData });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.detail || "Falha no OCR");

    const meta = `${payload.filename} | ${payload.pages} pagina(s) | ${payload.elapsed_ms} ms`;
    setOutputs({
      ocrText: payload.text,
      jsonText: "Executado em modo OCR somente.",
      analysisText: "Executado em modo OCR somente.",
      meta,
    });
  } catch (error) {
    showToast(error.message || "Falha ao executar OCR.");
    setOutputs({ ocrText: "Erro no OCR.", jsonText: "", analysisText: "", meta: "Falha" });
  } finally {
    setBusy(false);
  }
}

// ─── Process + IA ────────────────────────────────────────────────────────────

async function runProcess(event) {
  event.preventDefault();
  setBusy(true);
  setOutputs({
    ocrText: "Executando OCR...",
    jsonText: "Gerando estrutura...",
    analysisText: "Consultando modelo local..."
  });

  let elapsed = 0;
  const timer = setInterval(() => {
    elapsed += 1;
    processButton.textContent = `Processando... ${elapsed}s`;
  }, 1000);

  const controller = new AbortController();
  const clientTimeout = setTimeout(() => controller.abort(), 320000);

  try {
    const formData = buildFormData();
    const isZip = fileInput.files.length === 1 && fileInput.files[0].name.toLowerCase().endsWith(".zip");
    const isBatch = fileInput.files.length > 1 || isZip;
    const documentType = documentTypeInput.value.trim();

    if (isZip && !documentType) {
      clearInterval(timer);
      clearTimeout(clientTimeout);
      setBusy(false);
      showToast("Selecione o tipo de documento (DTA ou DI) para processar um ZIP.");
      setOutputs({ ocrText: "", jsonText: "", analysisText: "", meta: "" });
      return;
    }

    const endpoint = isBatch ? "/api/process/batch" : "/api/process";

    const response = await fetch(endpoint, {
      method: "POST",
      body: formData,
      signal: controller.signal,
    });

    const payload = await response.json();
    if (!response.ok) throw new Error(payload.detail || "Falha no processamento");

    // Batch: array de resultados
    if (payload.results) {
      const ok = payload.results.filter(r => r.status === "ok");
      const errs = payload.results.filter(r => r.status === "error");
      setOutputs({
        ocrText: ok.map(r => `── ${r.filename} ──\n${r.text}`).join("\n\n"),
        jsonText: ok.map(r => `── ${r.filename} ──\n${formatAnalysisJson(r.analysis_json)}`).join("\n\n"),
        analysisText: ok.map(r => `── ${r.filename} ──\n${r.analysis}`).join("\n\n"),
        meta: `${payload.total} arquivo(s) | ${ok.length} ok | ${errs.length} erros`,
      });
      if (errs.length > 0) showToast(`${errs.length} arquivo(s) com erro: ${errs.map(e => e.filename).join(", ")}`);

      // Abre validação do primeiro resultado com JSON
      const firstWithJson = ok.find(r => r.analysis_json && r.analysis_json.fields);
      if (firstWithJson) {
        currentPayload = firstWithJson;
        // guarda todos para navegar futuramente
        currentPayload._batchResults = ok.filter(r => r.analysis_json && r.analysis_json.fields);
        renderValidation(firstWithJson);
      }
      return;
    }

    // Single
    const docType = payload.document_type ? ` | ${String(payload.document_type).toUpperCase()}` : "";
    const meta = `${payload.filename} | ${payload.pages} pagina(s) | ${payload.elapsed_ms} ms | ${payload.model}${docType}`;
    setOutputs({
      ocrText: payload.text,
      jsonText: formatAnalysisJson(payload.analysis_json),
      analysisText: payload.analysis,
      meta,
    });

    if (payload.analysis_json && payload.analysis_json.fields) {
      currentPayload = payload;
      renderValidation(payload);
    }
  } catch (error) {
    const msg = error.name === "AbortError"
      ? "Timeout: o modelo demorou muito. Tente com um documento menor ou aguarde."
      : (error.message || "Falha ao processar arquivo.");
    showToast(msg);
    setOutputs({ ocrText: "Erro no processamento.", jsonText: "", analysisText: "", meta: "Falha" });
  } finally {
    clearInterval(timer);
    clearTimeout(clientTimeout);
    setBusy(false);
  }
}

processForm.addEventListener("submit", runProcess);
ocrOnlyButton.addEventListener("click", runOcrOnly);
requestHealth();

function setBusy(isBusy) {
  processButton.disabled = isBusy;
  ocrOnlyButton.disabled = isBusy;
  processButton.textContent = isBusy ? "Processando..." : "Rodar OCR + IA";
}

function setOutputs({ ocrText = "", jsonText = "", analysisText = "", meta = "" }) {
  ocrOutput.textContent = ocrText || "Sem texto detectado.";
  jsonOutput.textContent = jsonText || "Sem estrutura retornada.";
  analysisOutput.textContent = analysisText || "Sem analise do modelo.";
  metaLine.textContent = meta || "Aguardando processamento";
}

function formatAnalysisJson(value) {
  if (!value) {
    return "";
  }

  try {
    return JSON.stringify(value, null, 2);
  } catch (_) {
    return "";
  }
}

function showToast(message) {
  const template = document.getElementById("toastTemplate");
  const toast = template.content.firstElementChild.cloneNode(true);
  toast.textContent = message;
  document.body.appendChild(toast);
  window.setTimeout(() => toast.remove(), 3600);
}

function buildFormData() {
  const selected = fileInput.files[0];
  if (!selected) {
    throw new Error("Selecione um arquivo antes de processar.");
  }

  const formData = new FormData();
  formData.append("file", selected);

  const documentType = documentTypeInput.value.trim();
  if (documentType) {
    formData.append("document_type", documentType);
  }

  const model = modelInput.value.trim();
  if (model) {
    formData.append("model", model);
  }

  return formData;
}

async function requestHealth() {
  try {
    const response = await fetch("/health");
    if (!response.ok) {
      throw new Error("status not ok");
    }

    healthBadge.className = "badge ok";
    healthBadge.textContent = "api online";
  } catch (_) {
    healthBadge.className = "badge warning";
    healthBadge.textContent = "api offline";
  }
}

async function runOcrOnly() {
  setBusy(true);
  setOutputs({
    ocrText: "Executando OCR...",
    jsonText: "Nao aplicavel neste modo.",
    analysisText: "Nao aplicavel neste modo."
  });

  try {
    const formData = buildFormData();
    const response = await fetch("/api/ocr", {
      method: "POST",
      body: formData,
    });

    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.detail || "Falha no OCR");
    }

    const meta = `${payload.filename} | ${payload.pages} pagina(s) | ${payload.elapsed_ms} ms`;
    setOutputs({
      ocrText: payload.text,
      jsonText: "Executado em modo OCR somente.",
      analysisText: "Executado em modo OCR somente.",
      meta,
    });
  } catch (error) {
    showToast(error.message || "Falha ao executar OCR.");
    setOutputs({
      ocrText: "Erro no OCR.",
      jsonText: "",
      analysisText: "",
      meta: "Falha",
    });
  } finally {
    setBusy(false);
  }
}

async function runProcess(event) {
  event.preventDefault();
  setBusy(true);
  setOutputs({
    ocrText: "Executando OCR...",
    jsonText: "Gerando estrutura...",
    analysisText: "Consultando modelo local..."
  });

  let elapsed = 0;
  const timer = setInterval(() => {
    elapsed += 1;
    processButton.textContent = `Processando... ${elapsed}s`;
  }, 1000);

  const controller = new AbortController();
  const clientTimeout = setTimeout(() => controller.abort(), 320000);

  try {
    const formData = buildFormData();
    const response = await fetch("/api/process", {
      method: "POST",
      body: formData,
      signal: controller.signal,
    });

    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.detail || "Falha no processamento");
    }

    const documentType = payload.document_type ? ` | ${String(payload.document_type).toUpperCase()}` : "";
    const meta = `${payload.filename} | ${payload.pages} pagina(s) | ${payload.elapsed_ms} ms | ${payload.model}${documentType}`;
    setOutputs({
      ocrText: payload.text,
      jsonText: formatAnalysisJson(payload.analysis_json),
      analysisText: payload.analysis,
      meta,
    });
  } catch (error) {
    const msg = error.name === "AbortError"
      ? "Timeout: o modelo demorou muito. Tente com um documento menor ou aguarde."
      : (error.message || "Falha ao processar arquivo.");
    showToast(msg);
    setOutputs({
      ocrText: "Erro no processamento.",
      jsonText: "",
      analysisText: "",
      meta: "Falha",
    });
  } finally {
    clearInterval(timer);
    clearTimeout(clientTimeout);
    setBusy(false);
  }
}

processForm.addEventListener("submit", runProcess);
ocrOnlyButton.addEventListener("click", runOcrOnly);
requestHealth();
