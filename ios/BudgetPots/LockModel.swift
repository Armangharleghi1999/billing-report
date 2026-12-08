import Foundation
import LocalAuthentication
import Observation

/// Face ID (or passcode) lock when the app opens or comes back.
@MainActor
@Observable
final class LockModel {
    var isLocked: Bool
    var enabled: Bool  // saved by BudgetPotsApp when it changes
    private var isAuthenticating = false

    init() {
        let stored = UserDefaults.standard.object(forKey: "faceIDEnabled") as? Bool ?? true
        enabled = stored
        isLocked = stored
    }

    func lock() {
        if enabled { isLocked = true }
    }

    func unlock() async {
        guard enabled else {
            isLocked = false
            return
        }
        guard !isAuthenticating else { return }
        isAuthenticating = true
        defer { isAuthenticating = false }
        let context = LAContext()
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            isLocked = false  // no passcode set on the device
            return
        }
        do {
            if try await context.evaluatePolicy(
                .deviceOwnerAuthentication, localizedReason: "Unlock your budget pots")
            {
                isLocked = false
            }
        } catch {
            // Stay locked; the lock screen offers a retry button.
        }
    }
}
