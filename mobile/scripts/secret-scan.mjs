#!/usr/bin/env node
/**
 * Automated secret scanner for releaseClean and storeArtifacts bundles.
 * Fails with exit code 1 if any API key or private key pattern is detected.
 */
import fs from "node:fs";
import path from "node:path";

const TARGET_DIR = path.resolve(process.argv[2] || "dist");

const SECRET_PATTERNS = [
  { name: "Google API key (AIza...)", regex: /AIza[0-9A-Za-z_-]{20,}/g },
  { name: "Google AI Studio token (AQ.Ab8...)", regex: /AQ\.Ab8[0-9A-Za-z_-]{16,}/g },
  { name: "OpenAI-style key (sk-...)", regex: /\bsk-[0-9A-Za-z_-]{24,}\b/g },
  { name: "GitHub PAT (ghp_/github_pat_)", regex: /\b(?:ghp_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,})\b/g },
  { name: "AWS Access Key (AKIA...)", regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: "Private key block", regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
];

const TEXT_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".css",
  ".html",
  ".json",
  ".xml",
  ".txt",
  ".map",
  ".svg",
  ".properties",
  ".ts",
  ".tsx",
  ".kt",
  ".java",
  ".swift",
]);

function walk(dir, files = []) {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (["node_modules", ".git", ".gradle", "Pods", "DerivedData"].includes(entry.name)) continue;
      walk(full, files);
    } else if (TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      files.push(full);
    }
  }
  return files;
}

if (!fs.existsSync(TARGET_DIR)) {
  console.error(`[secret-scan] Target directory not found: ${TARGET_DIR}`);
  process.exit(1);
}

const files = walk(TARGET_DIR);
const findings = [];

for (const file of files) {
  const content = fs.readFileSync(file, "utf8");
  for (const pattern of SECRET_PATTERNS) {
    pattern.regex.lastIndex = 0;
    const match = pattern.regex.exec(content);
    if (match) {
      findings.push({
        file: path.relative(process.cwd(), file),
        rule: pattern.name,
        preview: match[0].slice(0, 8) + "…",
      });
    }
  }
}

if (findings.length > 0) {
  console.error("[secret-scan] FAILED — potential secret(s) detected:");
  for (const f of findings) {
    console.error(`  - ${f.file}: ${f.rule} (${f.preview})`);
  }
  process.exit(1);
}

console.log(`[secret-scan] PASS — scanned ${files.length} file(s) in ${path.relative(process.cwd(), TARGET_DIR) || TARGET_DIR}; 0 secrets found.`);
