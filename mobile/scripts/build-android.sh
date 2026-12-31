#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

export JAVA_HOME="/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"

if [[ ! -d "$JAVA_HOME" ]]; then
  echo "ERROR: JDK 21 not found at $JAVA_HOME"
  exit 1
fi
if [[ ! -d "$ANDROID_HOME/platforms/android-36" ]]; then
  echo "ERROR: Android SDK API 36 not found at $ANDROID_HOME/platforms/android-36"
  exit 1
fi

echo "sdk.dir=$ANDROID_HOME" > android/local.properties

echo "=== 1/5 Building releaseClean web bundle + secret scan ==="
npm run build:releaseClean

echo "=== 2/5 Syncing web bundle into Android project ==="
npx cap copy android
npx cap update android

echo "=== 3/5 Scanning packaged Android web assets for secrets ==="
node scripts/secret-scan.mjs android/app/src/main/assets/public

# Generate local release upload keystore once (strictly gitignored!) if none exists
KEYSTORE_DIR="$ROOT/android/keystore"
KEYSTORE_FILE="$KEYSTORE_DIR/release-upload.jks"
KEYSTORE_PROPS="$ROOT/android/keystore.properties"

if [[ ! -f "$KEYSTORE_PROPS" ]]; then
  echo "=== Generating local upload keystore (gitignored) ==="
  mkdir -p "$KEYSTORE_DIR"
  STORE_PW="$(openssl rand -base64 24 | tr -d '/+=' | cut -c1-24)"
  keytool -genkeypair -v \
    -keystore "$KEYSTORE_FILE" \
    -alias trs-upload \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$STORE_PW" -keypass "$STORE_PW" \
    -dname "CN=TikTok Recipe Studio, OU=Mobile, O=damacbigv, L=Unknown, S=Unknown, C=US" >/dev/null 2>&1
  cat > "$KEYSTORE_PROPS" <<EOF
storeFile=keystore/release-upload.jks
storePassword=$STORE_PW
keyAlias=trs-upload
keyPassword=$STORE_PW
EOF
  chmod 600 "$KEYSTORE_PROPS" "$KEYSTORE_FILE"
fi

echo "=== 4/5 Building Android artifacts (API 36) ==="
mkdir -p "$ROOT/artifacts"
cd "$ROOT/android"

# QA / local devKey debug APK (embedded LiteRT-LM for direct sideloading)
./gradlew assembleDevKeyDebug -PembedLocalGemma=true --no-daemon
cp app/build/outputs/apk/devKey/debug/app-devKey-debug.apk "$ROOT/artifacts/app-devkey-debug.apk"

# Clean QA APK (releaseClean debug-installable, embedded LiteRT-LM for direct sideloading)
./gradlew assembleReleaseCleanDebug -PembedLocalGemma=true --no-daemon
cp app/build/outputs/apk/releaseClean/debug/app-releaseClean-debug.apk "$ROOT/artifacts/app-debug-or-qa.apk"

# Signed Store AAB (storeArtifactsRelease, API 36, R8 minified, Play On-Demand :local_gemma)
./gradlew bundleStoreArtifactsRelease --no-daemon
cp app/build/outputs/bundle/storeArtifactsRelease/app-storeArtifacts-release.aab "$ROOT/artifacts/android-release.aab"

echo "=== 5/5 Verifying artifacts ==="
cd "$ROOT"
ls -lh artifacts/
echo "DONE: Signed AAB and QA APKs ready in artifacts/."
