import Foundation
import Security

/// Keeps the cloud address + key in the iOS Keychain next to the database.
/// The database lives inside the app's container and is wiped when the app is deleted (a free developer profile expires
/// every 7 days, so the app has to be re-installed from time to time). The Keychain survives that, so a fresh install
/// reconnects to the cloud by itself, pulls the calendar back and the widget fills up without any set-up.
enum CloudKeychain {
    #if os(iOS)
    private static let base: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.gomini.studio.cloud",
        kSecAttrAccount as String: "cloud",
    ]

    static func save(url: String, key: String) {
        guard let d = try? JSONSerialization.data(withJSONObject: ["url": url, "key": key]) else { return }
        if let cur = load(), cur.url == url, cur.key == key { return }
        SecItemDelete(base as CFDictionary)
        var add = base
        add[kSecValueData as String] = d
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }

    static func load() -> (url: String, key: String)? {
        var q = base
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data,
              let j = try? JSONSerialization.jsonObject(with: d) as? [String: String], let u = j["url"], let k = j["key"] else { return nil }
        return (u, k)
    }

    static func clear() { SecItemDelete(base as CFDictionary) }
    #else
    static func save(url: String, key: String) {}
    static func load() -> (url: String, key: String)? { nil }
    static func clear() {}
    #endif
}
