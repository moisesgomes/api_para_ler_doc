# DeepDoc OCR API + Web UI (Node)

Projeto de OCR com API em Node.js (Express), interface web simples e analise com DeepSeek local via Ollama.

## Stack

- API: Express
- OCR de imagem: tesseract.js
- OCR de PDF escaneado: pdf-to-png-converter + tesseract.js
- PDF textual: extracao nativa com pdf-parse
- LLM local: Ollama (`/api/generate`) com modelo DeepSeek
- Leitura estruturada COMEX para DTA e DI (JSON)
- Frontend: HTML + CSS + JavaScript puro

## Requisitos

- Node.js 22+
- Ollama instalado e em execucao
- Modelo local no Ollama (ex.: `deepseek-r1:1.5b`)

## Como subir no Windows (PowerShell)

```powershell
Set-Location c:\Users\Colaborador\Desktop\deep_doc\api_para_ler_doc
npm install
Copy-Item .env.example .env
```

## Subir o modelo local (Ollama)

```powershell
ollama pull deepseek-r1:1.5b
```

Se quiser outro modelo, ajuste `OLLAMA_MODEL` no arquivo `.env`.

## Rodar API + UI

```powershell
npm run dev
```

Para producao local:

```powershell
npm start
```

Acesse: `http://localhost:8000`

## Subir com Docker (API + Ollama)

Com um comando, sobe:

- API Node em `http://localhost:8000`
- Ollama em `http://localhost:11434`
- Pull automatico do modelo definido em `OLLAMA_MODEL`

```powershell
Set-Location c:\Users\Colaborador\Desktop\deep_doc\api_para_ler_doc
if (!(Test-Path .env)) { Copy-Item .env.example .env }
docker.exe compose up --build
```

Se seu terminal aceitar `docker` normalmente, pode usar `docker compose up --build`.

Para subir em background:

```powershell
docker.exe compose up --build -d
```

Para parar tudo:

```powershell
docker.exe compose down
```

## Endpoints principais

- `GET /health`
- `GET /api/document-types` (tipos documentais suportados)
- `POST /api/ocr` (arquivo -> texto)
- `POST /api/analyze` (texto -> resposta do modelo)
- `POST /api/process` (arquivo -> OCR + resposta do modelo, opcional `document_type=dta|di`)
- `POST /api/process/comex` (arquivo -> OCR + extracao estruturada DTA/DI)

## Teste rapido com cURL no Windows

```powershell
curl.exe -X POST "http://localhost:8000/api/ocr" -F "file=@C:/caminho/seu_arquivo.pdf"
```

```powershell
curl.exe -X POST "http://localhost:8000/api/process" \
  -F "file=@C:/caminho/seu_arquivo.pdf" \
  -F "instruction=Extraia os campos importantes e retorne em formato estruturado" \
  -F "model=deepseek-r1:1.5b"
```

## Exemplo DTA/DI com saida estruturada

```powershell
curl.exe -X POST "http://localhost:8000/api/process/comex" \
  -F "file=@C:/caminho/seu_documento.pdf" \
  -F "document_type=dta" \
  -F "model=deepseek-r1:1.5b"
```

```powershell
curl.exe -X POST "http://localhost:8000/api/process/comex" \
  -F "file=@C:/caminho/seu_documento.pdf" \
  -F "document_type=di" \
  -F "model=deepseek-r1:1.5b"
```

## Observacoes

- Se a API retornar erro de conexao com Ollama, confirme se o Ollama esta ativo em `http://localhost:11434`.
- O endpoint de OCR funciona sem modelo; apenas os endpoints de analise usam Ollama.
- Limite de upload configuravel em `.env` via `MAX_FILE_SIZE_MB`.
- Idiomas OCR configuraveis em `.env` via `OCR_LANGS` (padrao: `por+eng`).
- Para leitura DTA/DI, envie `document_type=dta` ou `document_type=di`; a resposta inclui `analysis_json` com campos estruturados.
