# iOS / iPadOS Xcode Scaffold & Share Extension Guide

Capacitor 8 generated `ios/App/` using **Swift Package Manager** (`Package.swift`) with zero CocoaPods required.

Because full Xcode (`Xcode.app`) is not currently selected on this Mac (`xcode-select` points to Command Line Tools), the Share Extension and Keychain plugin sources are scaffolded and ready to attach once you open `ios/App/App.xcodeproj` in Xcode.

## Scaffolded Files
- `ios/App/App/Info.plist` — Includes custom URL scheme `tiktokrecipe://`, iPhone + iPad multitasking (`UIApplicationSupportsMultipleScenes = true`), and all orientations.
- `ios/App/App/App.entitlements` — Declares App Group `group.com.damacbigv.tiktokrecipestudio`.
- `ios/App/App/KeychainVaultPlugin.swift` — Native `SecureVault` Capacitor plugin backed by Apple **iOS Keychain** (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`) + App Group URL handoff reader.
- `ios/ShareExtension/ShareViewController.swift` — Native Share Extension extracting shared TikTok URLs/text, writing to the App Group container, and launching `tiktokrecipe://share?url=...`.
- `ios/ShareExtension/Info.plist` — Declares `com.apple.share-services` activation rule (URLs & plain text).
- `ios/ShareExtension/ShareExtension.entitlements` — Matching App Group entitlement.

## Attaching Targets & Signing in Xcode
1. Install full Xcode from the Mac App Store, then run:
   ```bash
   sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
   open ios/App/App.xcodeproj
   ```
2. Select the **App** target → **Signing & Capabilities**:
   - Choose your Apple Developer Team.
   - Add **App Groups** → `group.com.damacbigv.tiktokrecipestudio` (or point Code Signing Entitlements to `App/App.entitlements`).
   - Drag `KeychainVaultPlugin.swift` into the **App** target sources and register it in `AppDelegate.swift` / `CAPBridgeViewController` if auto-discovery isn't enabled.
3. Click **File → New → Target → Share Extension**:
   - Product Name: `ShareExtension`
   - Bundle Identifier: `com.damacbigv.tiktokrecipestudio.ShareExtension`
   - Replace the generated `ShareViewController.swift`, `Info.plist`, and entitlements with the files in `ios/ShareExtension/`.
   - Enable the identical **App Group** (`group.com.damacbigv.tiktokrecipestudio`).
4. Set **Deployment Target** to match Capacitor 8 (iOS 15.0+) and **Supported Destinations** to **iPhone + iPad**.
5. Run **Product → Archive** to upload to App Store Connect / TestFlight.
