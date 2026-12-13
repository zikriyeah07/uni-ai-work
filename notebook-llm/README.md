# Notebook LLM

A small study assistant for a GSAI course project. Add class notes or PDFs to a notebook, ask questions, and open citations to inspect the passages behind an answer.

## Run it

Requires Node.js 18 or newer. The app has no package dependencies.

```sh
cp .env.example .env
npm start
```

Open [http://localhost:3000](http://localhost:3000). The sample notebook works in local evidence mode without an API key. To enable model-backed answers, set `OPENAI_API_KEY` in your shell before starting the server. `OPENAI_MODEL` and `OPENAI_BASE_URL` can be set for a compatible chat completions endpoint.

```sh
OPENAI_API_KEY=your-key npm start
```

The key stays on the server and is not stored in browser code. Only the retrieved passages and the question are sent to the configured model endpoint. Without a key, the app ranks note paragraphs by keyword overlap and quotes matching passages with citations.

## Current scope

- Create notebooks and add selectable-text PDFs, `.txt`, `.md`, or pasted text sources.
- Ask questions against the active notebook, with model-backed or local evidence answers.
- Click a citation to open its source and highlight the cited passage.
- Store notebooks and chat history in browser `localStorage`.

PDF text extraction uses Poppler's `pdftotext` command and accepts files up to 2.8 MB. Install Poppler if it is not already available on your system. Scanned image-only PDFs need OCR, which is not included. This first version does not sync data between devices; it can be extended with embeddings, more advanced chunking, and a database.

The `public/` folder contains the static notebook UI. `integration/notebook-llm.service.js` is the API service used when this folder is mounted inside the `uni-ai-work` Express app; it reuses that app's AI provider clients and PDF parser.
