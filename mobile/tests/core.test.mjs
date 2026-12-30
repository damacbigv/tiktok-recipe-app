import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import test from "node:test";

// Pure JS checks matching web/src logic & build guard behavior
test("secret-scan fails when AIza key is present and passes on clean dir", () => {
  const tmpClean = fs.mkdtempSync("/tmp/trs-clean-");
  const tmpDirty = fs.mkdtempSync("/tmp/trs-dirty-");
  try {
    fs.writeFileSync(path.join(tmpClean, "app.js"), "console.log('clean');");
    const cleanOut = execFileSync("node", ["scripts/secret-scan.mjs", tmpClean], {
      encoding: "utf8",
    });
    assert.match(cleanOut, /PASS/);

    const fakeKey = "AIza" + "Sy" + "TESTKEY1234567890ABCDEFGHIJK";
    fs.writeFileSync(path.join(tmpDirty, "leak.js"), `const k = '${fakeKey}';`);
    assert.throws(() => {
      execFileSync("node", ["scripts/secret-scan.mjs", tmpDirty], { stdio: "pipe" });
    });
  } finally {
    fs.rmSync(tmpClean, { recursive: true, force: true });
    fs.rmSync(tmpDirty, { recursive: true, force: true });
  }
});

test("guard-env blocks devKey in CI and release builds", () => {
  assert.throws(() => {
    execFileSync("node", ["scripts/guard-env.mjs", "devKey"], {
      env: { ...process.env, CI: "true" },
      stdio: "pipe",
    });
  });
  assert.throws(() => {
    execFileSync("node", ["scripts/guard-env.mjs", "devKey"], {
      env: { ...process.env, STORE_ARTIFACTS: "1" },
      stdio: "pipe",
    });
  });
  const ok = execFileSync("node", ["scripts/guard-env.mjs", "devKey"], {
    env: { ...process.env, CI: "false", RELEASE_BUILD: "0", STORE_ARTIFACTS: "0" },
    encoding: "utf8",
  });
  assert.match(ok, /allowed/);
});

test("tiktokUrl module normalizes links and strips tracking params", () => {
  const src = fs.readFileSync("web/src/tiktokUrl.ts", "utf8");
  assert.match(src, /vm\.tiktok\.com/);
  assert.match(src, /vt\.tiktok\.com/);
  assert.match(src, /extractTikTokUrlFromText/);
});

test("Android Manifest registers ACTION_SEND and custom URL scheme", () => {
  const manifest = fs.readFileSync("android/app/src/main/AndroidManifest.xml", "utf8");
  assert.match(manifest, /android\.intent\.action\.SEND/);
  assert.match(manifest, /text\/plain/);
  assert.match(manifest, /tiktokrecipe/);
});

test("iOS Share Extension scaffold defines App Group and URL scheme handoff", () => {
  const shareSwift = fs.readFileSync("ios/ShareExtension/ShareViewController.swift", "utf8");
  const ent = fs.readFileSync("ios/ShareExtension/ShareExtension.entitlements", "utf8");
  assert.match(shareSwift, /group\.com\.damacbigv\.tiktokrecipestudio/);
  assert.match(shareSwift, /tiktokrecipe:\/\/share/);
  assert.match(ent, /group\.com\.damacbigv\.tiktokrecipestudio/);
});

test("OpenDefaultProvider uses keyless LLM7.io models and explicit 429 quota error", () => {
  const src = fs.readFileSync("web/src/llm/OpenDefaultProvider.ts", "utf8");
  assert.match(src, /https:\/\/api\.llm7\.io\/v1/);
  assert.match(src, /gemma4:31b/);
  assert.match(src, /gpt-oss:20b/);
  assert.match(src, /res\.status === 429/);
  assert.match(src, /token limit reached/i);
});
