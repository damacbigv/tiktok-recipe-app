# Release Checklist — TikTok Recipe Studio Mobile ($0.99 Paid App)

## 1. Security & Build Variant Verification
- [x] `releaseClean` build passes `node scripts/secret-scan.mjs dist` with **0 secrets found**.
- [x] `devKey` build is blocked in CI / release / store builds (`scripts/guard-env.mjs` + Gradle `whenTaskAdded` guard).
- [x] Zero hardcoded API keys in source; BYOK Gemini keys are stored exclusively in **Android Keystore (AES-256-GCM)** / **iOS Keychain (`ThisDeviceOnly`)**.
- [ ] **Important:** Back up your real Play Upload Key (`android/keystore/release-upload.jks` & `android/keystore.properties`, strictly gitignored) securely before uploading the first production AAB. Do **not** commit them to Git.
- [ ] Test `artifacts/app-debug-or-qa.apk` on a physical Android phone + tablet/foldable:
  - Share a TikTok link via **Share → TikTok Recipe Studio** and verify the auto-queued banner + Cancel/Edit guard.
  - Test **Kitchen Mode (High-Contrast)**, **Dark**, **Light**, and accent presets across portrait & landscape.
  - Test **Storage Policy**: `Auto-Delete After Processing (Default)` and **Clear Cached Media**.
  - Test **Advanced / BYOK**: save a Gemini key, tap **Test Key / Ping**, switch model tier, tap **Clear Key**.

## 2. Google Play Console ($0.99 Paid App Setup)
1. Create a new app in **Play Console**:
   - Name: **TikTok Recipe Studio**
   - Default language: English (United States)
   - Type: **App**
   - Free or Paid: **Paid** (must be selected before first production release)
2. Go to **Monetize → Products → App pricing**:
   - Set base price to **$0.99 USD** (auto-convert regional prices or customize per market).
   - Confirm: **No ads**, **No in-app purchases**, **No paywalled core features**.
3. Complete **App content** declarations:
   - **Ads:** No, my app does not contain ads.
   - **Target audience:** 13+ (cooking/utility app).
   - **Data safety:** Disclose that the app:
     - Processes user-submitted **TikTok URLs** (and optional transcripts) solely to generate recipes.
     - Sends requests directly to **Google Gemini API** (or user-configured endpoints) **only** if the user supplies their own key/URL (BYOK).
     - Does not collect analytics, crash telemetry, or advertising identifiers.
     - Stores BYOK keys locally encrypted in Android Keystore and clears temporary media automatically by default.
4. Upload **`artifacts/android-release.aab`** (API 36+, R8 minified) to **Internal testing** first, then **Production**.

## 3. Privacy Policy URL (Required by Google Play & App Store)
Host a public HTTPS privacy policy page (e.g., GitHub Pages on a public repo) covering:
- What data stays on device (saved recipe library, ingredient checkboxes, theme preferences, encrypted BYOK key).
- What data leaves the device:
  - TikTok URLs submitted by the user (sent only to the user's chosen Companion Backend or LLM endpoint).
  - Transcripts / temporary media streams sent directly to Google Gemini API **only** when the user enables **BYOK Gemini mode** with their own key (referencing Google's Gemini API Terms & Privacy Policy).
- Explicit statement of **no ads, no tracking, no data selling, and no account required**.
- Contact email for privacy/support requests.
- Clear explanation of **Auto-Delete After Processing** default storage behavior and **Clear Cached Media**.

## 4. iOS / iPadOS App Store Submission ($0.99 Tier)
1. Complete the Xcode steps in [`ios/README_IOS_SCAFFOLD.md`](ios/README_IOS_SCAFFOLD.md) on macOS with full Xcode installed:
   - Attach `ShareExtension` target and matching App Group (`group.com.damacbigv.tiktokrecipestudio`).
   - Register `SecureVaultPlugin` (`KeychainVaultPlugin.swift`) in the App target.
   - Verify iPad Split View / Slide Over multitasking and landscape orientation.
2. In **App Store Connect**:
   - Create app record for bundle ID `com.damacbigv.tiktokrecipestudio`.
   - Set **Pricing and Availability** → **$0.99**.
   - Fill **App Privacy** nutrition label (matches Play Data Safety disclosures above — *Data Not Linked to You / Not Used to Track You*).
   - Paste your HTTPS Privacy Policy URL.
   - Upload Archive via Xcode Organizer → TestFlight → Submit for Review.
   - Note for App Review: Explain clearly that core app features work in **Open / Default mode** with **no API key required**, and **BYOK Gemini** is an optional power-user setting.

## 5. Companion Backend Note (Optional)
If you later host a cloud Companion Backend for streaming `yt-dlp` extraction for mobile users, review [`docs/PORT_NOTES.md`](docs/PORT_NOTES.md) for the required CORS allowlist, `Cross-Origin-Resource-Policy` changes on `/api/media/*`, and `X-Storage-Policy: auto_delete` cleanup hook.
