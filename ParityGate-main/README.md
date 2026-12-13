# ParityGate

ParityGate is an AI-assisted COBOL modernization demonstration. It treats generated Python as an untrusted candidate and focuses on comparing the original and translated program outputs before human approval.

The interface presents a modernization workflow with COBOL source and copybook inspection, generated Python, test cases, execution and byte-level parity views, a bounded repair loop, human review, and an evidence and run-history area.

## Verification workflow

1. Capture the original program's output as a baseline.
2. Translate COBOL into a Python candidate.
3. Compare output records and bytes, including field-level differences.
4. Optionally request a bounded AI repair based on mismatch evidence.
5. Require a human decision; generated output is never automatically approved.

Parity applies only to the inputs that have actually been run. It is not a proof of universal behavioral equivalence.

## Requirements

- Node.js 18 or later
- npm
- Optional: a Gemini API key to use live translation and repair

## Getting started

Install dependencies and start the Vite development server:

```sh
npm install
npm run dev
```

Open the local URL printed by Vite (by default, `http://127.0.0.1:5273`). The app works without an API key using clearly labelled demonstration data.

To enable live Gemini requests, create a local `.env` file from the example and add your key:

```sh
cp .env.example .env
```

Set `GEMINI_API_KEY` in `.env`. Optionally set `GEMINI_MODEL` to choose a model; the default is `gemini-2.5-flash`. The key is read by the development server or Node server and is not included in the browser bundle. Do not commit `.env`.

## Production build

Build the frontend and start the Node server:

```sh
npm run build
npm start
```

The server listens on `http://127.0.0.1:8787` by default. Configure `HOST` or `PORT` with environment variables if needed. The server serves the built `dist/` frontend and the Gemini API endpoints.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server |
| `npm run build` | Type-check and create the production frontend in `dist/` |
| `npm run preview` | Preview the production build with Vite |
| `npm start` | Serve `dist/` and the API using the Node server |

## Demonstration scope

The workspace includes synthetic sample modules and recorded execution data to illustrate the workflow. The current execution interface replays demonstration results; it does not launch GnuCOBOL or CPython to execute uploaded programs. Do not interpret displayed sample metrics as production measurements or actual validation of your code.

When configured, Gemini can provide translation and repair candidates. Those candidates remain unverified until separately executed and checked; model output is not a substitute for byte-level comparison or human review.
