import UIKit
import UniformTypeIdentifiers

/**
 * Native iOS/iPadOS Share Extension for TikTok Recipe Studio.
 * Receives a shared TikTok URL or text, stores it in the shared App Group container,
 * and hands off directly to the main app via the `tiktokrecipe://share?url=...` scheme.
 */
final class ShareViewController: UIViewController {
    private let appGroup = "group.com.damacbigv.tiktokrecipestudio"
    private let pendingUrlKey = "pendingSharedTikTokUrl"

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        extractAndForward()
    }

    private func extractAndForward() {
        guard let items = extensionContext?.inputItems as? [NSExtensionItem] else {
            complete()
            return
        }

        let providers = items.flatMap { $0.attachments ?? [] }
        for provider in providers {
            if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                provider.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) { [weak self] item, _ in
                    if let url = item as? URL {
                        self?.handoff(url.absoluteString)
                    } else {
                        self?.complete()
                    }
                }
                return
            }
            if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                provider.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) { [weak self] item, _ in
                    if let text = item as? String {
                        self?.handoff(text)
                    } else {
                        self?.complete()
                    }
                }
                return
            }
        }
        complete()
    }

    private func handoff(_ rawValue: String) {
        let trimmed = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
        if let defaults = UserDefaults(suiteName: appGroup) {
            defaults.set(trimmed, forKey: pendingUrlKey)
            defaults.synchronize()
        }

        let allowed = CharacterSet.urlQueryAllowed
        let encoded = trimmed.addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
        if let schemeUrl = URL(string: "tiktokrecipe://share?url=\(encoded)") {
            DispatchQueue.main.async { [weak self] in
                self?.openContainerApp(url: schemeUrl)
                self?.complete()
            }
        } else {
            complete()
        }
    }

    private func openContainerApp(url: URL) {
        var responder: UIResponder? = self
        while let current = responder {
            if let application = current as? UIApplication {
                application.open(url, options: [:], completionHandler: nil)
                return
            }
            responder = current.next
        }
    }

    private func complete() {
        DispatchQueue.main.async { [weak self] in
            self?.extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
        }
    }
}
