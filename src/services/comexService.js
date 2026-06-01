export const COMEX_DOCUMENT_TYPES = Object.freeze({
  DTA: "dta",
  DI: "di"
});

const SUPPORTED_COMEX_TYPES = new Set(Object.values(COMEX_DOCUMENT_TYPES));

export function normalizeDocumentType(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized) {
    return null;
  }

  return SUPPORTED_COMEX_TYPES.has(normalized) ? normalized : null;
}

const COMMON_OUTPUT_RULES = [
  "Retorne APENAS JSON valido, sem markdown e sem comentarios.",
  "Use null quando um campo nao estiver visivel no documento.",
  "Nao invente dados."
].join("\n");

const DTA_FIELD_GUIDE = [
  "numero_dta",
  "data_registro",
  "recinto_origem",
  "recinto_destino",
  "importador_nome",
  "importador_cnpj",
  "consignatario",
  "transportador",
  "conhecimento_transporte",
  "manifesto",
  "lacre",
  "quantidade_volumes",
  "peso_bruto_kg",
  "observacoes"
];

const DI_FIELD_GUIDE = [
  "numero_di",
  "data_registro",
  "importador_nome",
  "importador_cnpj",
  "exportador_nome",
  "pais_origem",
  "incoterm",
  "moeda",
  "valor_aduaneiro",
  "ii",
  "ipi",
  "pis",
  "cofins",
  "icms",
  "canal_parametrizacao",
  "ncm_itens",
  "observacoes"
];

const DTA_FIELDS = "numero_dta, data_registro, recinto_origem, recinto_destino, importador_nome, importador_cnpj, consignatario, transportador, conhecimento_transporte, manifesto, lacre, quantidade_volumes, peso_bruto_kg, observacoes";
const DI_FIELDS  = "numero_di, data_registro, importador_nome, importador_cnpj, exportador_nome, pais_origem, incoterm, moeda, valor_aduaneiro, ii, ipi, pis, cofins, icms, canal_parametrizacao, ncm_itens, observacoes";

export function buildComexInstruction(documentType) {
  const normalized = normalizeDocumentType(documentType);

  if (!normalized) {
    throw new Error("Tipo de documento COMEX invalido. Use dta ou di.");
  }

  const fields = normalized === COMEX_DOCUMENT_TYPES.DTA ? DTA_FIELDS : DI_FIELDS;

  return [
    `Tipo de documento: ${normalized.toUpperCase()}`,
    `Campos: ${fields}`,
    `Formato de saida: {"document_type":"${normalized}","confidence":"alta|media|baixa","fields":{...},"missing_fields":[],"warnings":[]}`,
    "Retorne APENAS JSON valido. Use null para campos ausentes. Nao invente dados."
  ].join("\n");
}
