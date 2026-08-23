# lms-embed

`lms-embed` is a small macOS/Node.js wrapper for an LM Studio / `lms` edge case: a real GGUF **embedding model** can sometimes be indexed by `llmster` as an **LLM**. If it stays classified as an LLM, loading it can expose it as a chat model instead of making it usable at `POST /v1/embeddings`.

The wrapper changes that one model's local LM Studio classification to `embedding`, restarts the daemon only if necessary, reloads models that were in memory before the restart, loads the embedder, and sends a health check to the OpenAI-compatible embeddings endpoint.

It was built and tested with a Qwen-architecture legal embedding GGUF, but is not specific to legal documents or to AnythingLLM.

> **Important:** this is not an official LM Studio command. It uses the local, undocumented `overrideDomainType` field maintained by llmster. Treat it as a version-sensitive workaround and validate it after each LM Studio update.

## What problem it solves

This is the expected state after the wrapper succeeds:

```text
$ lms ls --embedding
EMBEDDING
text-embedding-dinghy-law-4b-v1    ...

$ lms ps
qwen-chat      llm
dinghy-law     embedding
```

Both a chat model and an embedding model can then run through the **same** LM Studio server, normally at `http://127.0.0.1:1234`.

## Requirements

- macOS with Node.js 18 or newer (`node --version`)
- LM Studio initialized once and its `lms` command available (`lms --help`)
- an LM Studio server that can be started with `lms server start`
- a downloaded GGUF which the model publisher explicitly documents as an embedding model

`lms` itself is open source and documented by LM Studio. This wrapper does not bundle LM Studio, `llmster`, a model, or model weights.

## Install

Clone this repository and place the executable somewhere in your `PATH`:

```bash
git clone https://github.com/slavko-at-klincov-it/lms-embed.git
cd lms-embed
chmod +x lms-embed
mkdir -p /Users/"$USER"/.local/bin
ln -sf "$PWD/lms-embed" /Users/"$USER"/.local/bin/lms-embed
```

If `~/.local/bin` is not already on your `PATH`, add this to `~/.zshrc`, open a new terminal, and verify the installation:

```bash
export PATH="$HOME/.local/bin:$PATH"
lms-embed --help
```

## Complete worked example

The example uses the Q6_K GGUF of [`Hanno-Labs/dinghy-law-4b-v1-gguf`](https://huggingface.co/Hanno-Labs/dinghy-law-4b-v1-gguf). Read that model card and its licence yourself before using the model.

### 1. Start LM Studio's local service

```bash
lms daemon up
lms server start
```

### 2. Download the GGUF

Use the direct Hugging Face file URL so `lms get` selects the intended quantization:

```bash
lms get https://huggingface.co/Hanno-Labs/dinghy-law-4b-v1-gguf/resolve/main/dinghy-law-4b-v1-Q6_K.gguf -y
```

Inspect how your daemon indexed it:

```bash
lms ls
lms ls --embedding
```

If it is already under **EMBEDDING**, `lms-embed` simply loads and validates it. If it is shown under **LLM**, use the next command.

### 3. Promote, load, and validate it

```bash
lms-embed load dinghy-law-4b-v1 --identifier dinghy-law
```

For an unknown model, the wrapper deliberately refuses to make the change without an explicit acknowledgement:

```bash
lms-embed load some-embedding-model \
  --identifier my-embedder \
  --confirm-embedding
```

Use `--confirm-embedding` **only** after checking the publisher's model card: this wrapper cannot discover whether arbitrary model weights really implement an embedding head.

Successful output looks like this:

```text
Set overrideDomainType=embedding for publisher/repository/model.gguf
Backup: /Users/.../.lmstudio/.internal/model-data.json.before-lms-embed-....bak
Restarting llmster so it re-indexes the model as an embedding model ...
Loading text-embedding-dinghy-law-4b-v1 as dinghy-law ...
Ready: dinghy-law (2560 dimensions, L2 norm 1.000000)
```

### 4. Prove that the endpoint is an embedder

```bash
curl -s http://127.0.0.1:1234/v1/embeddings \
  -H 'Content-Type: application/json' \
  -d '{"model":"dinghy-law","input":"Welche Ausschlüsse gelten bei grober Fahrlässigkeit?"}' \
| node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const v=JSON.parse(s).data[0].embedding; console.log(`Dimensionen: ${v.length}`); console.log(`L2-Norm: ${Math.hypot(...v).toFixed(6)}`)})'
```

The command must print a non-zero dimension count and a norm near `1.000000`. A malformed result, a zero-length vector, or a norm far from one is a failure; do not index documents with that model.

### 5. Run the included retrieval check

The repository contains a tiny German policy excerpt with three sections. This does not benchmark model quality; it proves that the newly loaded model accepts documents and a query through the embedding endpoint.

```bash
node examples/verify-retrieval.mjs dinghy-law
```

Expected ordering:

```text
1. § 4 Grobe Fahrlässigkeit | cosine=...
2. § 5 Selbstbehalt         | cosine=...
3. § 6 Kündigung            | cosine=...
```

## What `lms-embed` changes

The wrapper finds the downloaded model in `lms ls --json` and writes one local override for its exact `indexedModelIdentifier` to:

```text
~/.lmstudio/.internal/model-data.json
```

The field is:

```json
"overrideDomainType": "embedding"
```

Before writing, the wrapper copies the original file next to it with a dated `.bak` suffix. It then executes:

```text
lms daemon down
lms daemon up
lms server start
```

The restart is required because classification happens when the daemon indexes models. The wrapper asks `lms ps --json` beforehand and reloads those models afterward using their previous identifiers and context lengths.

## Use with another embedding model

1. Verify from the model publisher's card that the exact file is an embedding model and note its expected vector dimension.
2. Download the exact file using `lms get <Hugging-Face-file-URL> -y`.
3. Run `lms ls`. If it appears under **EMBEDDING**, only load it normally or run `lms-embed load <model-key> --identifier <name>` for endpoint validation.
4. If it appears under **LLM**, run:

   ```bash
   lms-embed load <model-key> \
     --identifier <name> \
     --confirm-embedding
   ```

5. Confirm both results:

   ```bash
   lms ls --embedding
   lms ps
   ```

6. Test `POST /v1/embeddings` before integrating the model elsewhere.

## Environment variables

Defaults work for the common local setup. These variables are useful if your LM Studio data directory or server address differs:

| Variable | Default | Purpose |
| --- | --- | --- |
| `LMS_EMBED_LM_STUDIO_DIR` | `~/.lmstudio` | Base directory for LM Studio's local data |
| `LMS_EMBED_MODEL_DATA_PATH` | `<base>/.internal/model-data.json` | Explicit location of the internal per-model settings |
| `LMS_EMBED_MODEL_INDEX_PATH` | `<base>/.internal/model-index-cache.json` | Optional metadata cache used for dimension validation |
| `LMS_EMBED_SERVER` | `http://127.0.0.1:1234` | LM Studio OpenAI-compatible server |

Example:

```bash
LMS_EMBED_SERVER=http://127.0.0.1:1234 \
lms-embed load dinghy-law-4b-v1 --identifier dinghy-law
```

## Limits and safety

- This modifies an **undocumented internal LM Studio file**. A daemon update can change its format or make the workaround unnecessary.
- It is intentionally conservative: a misclassified, unknown LLM requires `--confirm-embedding`; it will not silently reclassify a chat model.
- A correct HTTP response is not a quality benchmark. Validate retrieval on your own corpus before production use.
- The wrapper does not implement BM25, RAG, OCR, document storage, or a chat UI. It only supplies a correctly loaded local embedding endpoint.
- Never place API keys, private model files, `~/.lmstudio` contents, or private documents in this repository.

## Validation performed for this project

The generic `--confirm-embedding` path was tested end-to-end with the separate [`dinghy-law-0.6b-v1` Q6_K GGUF](https://huggingface.co/Hanno-Labs/dinghy-law-0.6b-v1-gguf):

1. `lms get` initially listed it as an LLM.
2. `lms-embed ... --confirm-embedding` moved it into `lms ls --embedding`.
3. It loaded as `dinghy-wrapper-test` alongside a chat model and Dinghy 4B.
4. `/v1/embeddings` returned 1024 numeric, unit-normalized dimensions.
5. The included German test query ranked `§ 4 Grobe Fahrlässigkeit` ahead of `§ 5 Selbstbehalt` and `§ 6 Kündigung`.

## Licence

[MIT](LICENSE)
