#!/usr/bin/env node

import fs from "node:fs";

const [model, documentPath = new URL("./test-document.txt", import.meta.url)] = process.argv.slice(2);
const server = (process.env.LMS_EMBED_SERVER || "http://127.0.0.1:1234").replace(/\/$/, "");

if (!model) {
  console.error("Usage: node examples/verify-retrieval.mjs <embedding-model-identifier> [document-path]");
  process.exit(1);
}

const text = fs.readFileSync(documentPath, "utf8");
const passages = text.split(/\n\n/).slice(1);
const query = "Instruct: Retrieve the German insurance-policy passage that directly determines coverage, exclusions, conditions, limits, deductibles, deadlines, or definitions.\nQuery: Welche Folge hat grobe Fahrlässigkeit für die Versicherungsleistung?";

async function embed(input) {
  const response = await fetch(`${server}/v1/embeddings`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, input }),
  });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()).data.map((item) => item.embedding);
}

function cosine(a, b) {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let index = 0; index < a.length; index += 1) {
    dot += a[index] * b[index];
    aa += a[index] * a[index];
    bb += b[index] * b[index];
  }
  return dot / Math.sqrt(aa * bb);
}

try {
  const [queryVector] = await embed(query);
  const passageVectors = await embed(passages);
  passages
    .map((passage, index) => ({
      section: passage.split("\n")[0],
      score: cosine(queryVector, passageVectors[index]),
    }))
    .sort((left, right) => right.score - left.score)
    .forEach((result, index) => console.log(`${index + 1}. ${result.section} | cosine=${result.score.toFixed(4)}`));
} catch (error) {
  console.error(`Verification failed: ${error.message}`);
  process.exit(1);
}
