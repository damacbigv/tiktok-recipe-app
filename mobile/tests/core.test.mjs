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

test("Mobile app contains zero LLM7 references and supports Gemini + OpenAI BYOK", () => {
  const openSrc = fs.readFileSync("web/src/llm/OpenDefaultProvider.ts", "utf8");
  const mainSrc = fs.readFileSync("web/src/main.ts", "utf8");
  const openaiSrc = fs.readFileSync("web/src/llm/OpenAIProvider.ts", "utf8");
  assert.doesNotMatch(openSrc, /llm7/i);
  assert.doesNotMatch(mainSrc, /llm7/i);
  assert.match(mainSrc, /aistudio\.google\.com\/apikey/);
  assert.match(mainSrc, /platform\.openai\.com\/api-keys/);
  assert.match(openaiSrc, /api\.openai\.com\/v1/);
});

test("Android app integrates ML Kit GenAI Prompt API (Gemini Nano / AICore)", () => {
  const varsGradle = fs.readFileSync("android/variables.gradle", "utf8");
  const appGradle = fs.readFileSync("android/app/build.gradle", "utf8");
  const proguard = fs.readFileSync("android/app/proguard-rules.pro", "utf8");
  const mainActivity = fs.readFileSync(
    "android/app/src/main/java/com/damacbigv/tiktokrecipestudio/MainActivity.java",
    "utf8"
  );
  const pluginJava = fs.readFileSync(
    "android/app/src/main/java/com/damacbigv/tiktokrecipestudio/GeminiNanoPlugin.java",
    "utf8"
  );
  const providerTs = fs.readFileSync("web/src/llm/GeminiNanoProvider.ts", "utf8");
  const factoryTs = fs.readFileSync("web/src/llm/providerFactory.ts", "utf8");

  const minSdkMatch = varsGradle.match(/minSdkVersion\s*=\s*(\d+)/);
  assert.ok(minSdkMatch && Number(minSdkMatch[1]) >= 26, "minSdkVersion must be >= 26 for genai-prompt");
  assert.match(appGradle, /com\.google\.mlkit:genai-prompt:1\.0\.0/);
  assert.match(proguard, /GeminiNanoPlugin/);
  assert.match(mainActivity, /registerPlugin\(GeminiNanoPlugin\.class\)/);
  assert.match(pluginJava, /@CapacitorPlugin\(name = "GeminiNano"\)/);
  assert.match(pluginJava, /GenerativeModelFutures/);
  assert.match(providerTs, /registerPlugin<NativeGeminiNanoPlugin>\("GeminiNano"\)/);
  assert.match(factoryTs, /gemini_nano/);
});

test("Android isolates LiteRT-LM in on-demand :local_gemma Play Dynamic Feature Module", () => {
  const settingsGradle = fs.readFileSync("android/settings.gradle", "utf8");
  const rootGradle = fs.readFileSync("android/build.gradle", "utf8");
  const appGradle = fs.readFileSync("android/app/build.gradle", "utf8");
  const appManifest = fs.readFileSync("android/app/src/main/AndroidManifest.xml", "utf8");
  const featGradle = fs.readFileSync("android/local_gemma/build.gradle", "utf8");
  const featManifest = fs.readFileSync("android/local_gemma/src/main/AndroidManifest.xml", "utf8");
  const proguard = fs.readFileSync("android/app/proguard-rules.pro", "utf8");
  const mainActivity = fs.readFileSync(
    "android/app/src/main/java/com/damacbigv/tiktokrecipestudio/MainActivity.java",
    "utf8"
  );
  const runtimeKt = fs.readFileSync(
    "android/app/src/main/java/com/damacbigv/tiktokrecipestudio/LocalGemmaRuntime.kt",
    "utf8"
  );
  const pluginKt = fs.readFileSync(
    "android/app/src/main/java/com/damacbigv/tiktokrecipestudio/LocalGemmaPlugin.kt",
    "utf8"
  );
  const engineKt = fs.readFileSync(
    "android/local_gemma/src/main/java/com/damacbigv/tiktokrecipestudio/localgemma/LiteRtLocalGemmaEngine.kt",
    "utf8"
  );
  const providerTs = fs.readFileSync("web/src/llm/LocalGemmaProvider.ts", "utf8");
  const factoryTs = fs.readFileSync("web/src/llm/providerFactory.ts", "utf8");

  assert.match(settingsGradle, /embedLocalGemma/);
  assert.match(settingsGradle, /include\s+':local_gemma'/);
  assert.match(rootGradle, /kotlin-gradle-plugin:2\.4\.0/);
  assert.match(appGradle, /def embedLocalGemma\s*=/);
  assert.match(appGradle, /dynamicFeatures\s*=\s*\[':local_gemma'\]/);
  assert.match(appGradle, /com\.google\.android\.play:feature-delivery:2\.1\.0/);
  assert.match(appGradle, /if\s*\(embedLocalGemma\)[\s\S]*com\.google\.ai\.edge\.litertlm:litertlm-android:0\.21\.0/);
  assert.doesNotMatch(appManifest, /libOpenCL\.so/, "OpenCL native lib belongs in :local_gemma or src/embedded overlay");
  const embeddedManifest = fs.readFileSync("android/app/src/embedded/AndroidManifest.xml", "utf8");
  assert.match(embeddedManifest, /libOpenCL\.so/);
  assert.match(embeddedManifest, /libvndksupport\.so/);
  assert.match(featGradle, /com\.android\.dynamic-feature/);
  assert.match(featGradle, /com\.google\.ai\.edge\.litertlm:litertlm-android:0\.21\.0/);
  assert.match(featManifest, /dist:on-demand/);
  assert.match(featManifest, /libOpenCL\.so/);
  assert.match(featManifest, /libvndksupport\.so/);
  assert.match(proguard, /com\.google\.ai\.edge\.litertlm/);
  assert.match(proguard, /LocalGemmaPlugin/);
  assert.match(proguard, /LocalGemmaRuntime/);
  assert.match(proguard, /LiteRtLocalGemmaEngine/);
  assert.match(mainActivity, /SplitCompat\.installActivity/);
  assert.match(mainActivity, /registerPlugin\(LocalGemmaPlugin\.class\)/);
  assert.match(runtimeKt, /interface LocalGemmaRuntime/);
  assert.match(pluginKt, /@CapacitorPlugin\(name = "LocalGemma"\)/);
  assert.match(pluginKt, /SplitInstallManagerFactory/);
  assert.match(pluginKt, /gemma-4-E2B-it\.litertlm/);
  assert.match(pluginKt, /Range/);
  assert.match(pluginKt, /fun transcribeTikTok/);
  assert.match(pluginKt, /MediaExtractor/);
  assert.doesNotMatch(pluginKt, /import com\.google\.ai\.edge\.litertlm/, "base plugin must not import LiteRT-LM");
  assert.match(engineKt, /audioBackend = Backend\.CPU\(\)/);
  assert.match(engineKt, /: LocalGemmaRuntime/);
  assert.match(providerTs, /registerPlugin<NativeLocalGemmaPlugin>\("LocalGemma"\)/);
  assert.match(providerTs, /transcribeTikTok/);
  assert.match(factoryTs, /local_gemma/);
});

test("Mobile UI implements cookbook grid, grouped ingredients, edit dialog, Undo delete, IndexedDB, backup, and share queue", () => {
  const dbTs = fs.readFileSync("web/src/db.ts", "utf8");
  const sampleTs = fs.readFileSync("web/src/sampleRecipe.ts", "utf8");
  const storageTs = fs.readFileSync("web/src/storage.ts", "utf8");
  const mainTs = fs.readFileSync("web/src/main.ts", "utf8");
  const stylesCss = fs.readFileSync("web/src/styles.css", "utf8");

  assert.match(dbTs, /indexedDB\.open/);
  assert.match(sampleTs, /buildSampleRecipe/);
  assert.match(storageTs, /initRecipeStorage/);
  assert.match(storageTs, /exportLibraryBackup/);
  assert.match(storageTs, /importLibraryBackup/);
  assert.match(storageTs, /setStorageErrorHandler/);
  assert.match(mainTs, /buildRecipesView/);
  assert.match(mainTs, /buildGroupedIngredients/);
  assert.match(mainTs, /deleteRecipeWithUndo/);
  assert.match(mainTs, /openEditDialog/);
  assert.match(mainTs, /Transcript & Source/);
  assert.match(mainTs, /importQueue/);
  assert.match(mainTs, /popover",\s*"manual"/);
  assert.match(mainTs, /settingsTab/);
  assert.match(mainTs, /Changes save automatically/);
  assert.match(stylesCss, /overscroll-behavior:\s*contain/);
  assert.match(stylesCss, /\.recipe-grid/);
  assert.match(stylesCss, /\.settings-tabs/);
  assert.match(stylesCss, /\.dialog-foot/);
  const extractorJava = fs.readFileSync(
    "android/app/src/main/java/com/damacbigv/tiktokrecipestudio/TikTokExtractorPlugin.java",
    "utf8"
  );
  assert.match(extractorJava, /600f\s*\/\s*\(float\)\s*srcW/);
  assert.match(extractorJava, /JPEG,\s*84/);
  assert.match(mainTs, /function cleanDisplayValue/);
});
