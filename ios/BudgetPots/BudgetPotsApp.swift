import SwiftUI

@main
struct BudgetPotsApp: App {
    @State private var model = AppModel()
    @State private var lock = LockModel()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            ZStack {
                PotsView()
                if lock.isLocked {
                    LockView()
                        .transition(.opacity)
                }
            }
            .environment(model)
            .environment(lock)
            .task {
                if lock.isLocked { await lock.unlock() }
            }
            .onChange(of: lock.enabled) { _, enabled in
                UserDefaults.standard.set(enabled, forKey: "faceIDEnabled")
            }
            .onChange(of: scenePhase) { _, phase in
                switch phase {
                case .background:
                    lock.lock()
                case .active:
                    if lock.isLocked {
                        Task { await lock.unlock() }
                    }
                    Task { await model.refresh() }
                default:
                    break
                }
            }
        }
    }
}

struct LockView: View {
    @Environment(LockModel.self) private var lock

    var body: some View {
        ZStack {
            Rectangle().fill(.background).ignoresSafeArea()
            VStack(spacing: 16) {
                Image(systemName: "lock.fill")
                    .font(.system(size: 44))
                    .foregroundStyle(.secondary)
                Text("Pots is locked")
                    .font(.headline)
                Button("Unlock") {
                    Task { await lock.unlock() }
                }
                .buttonStyle(.borderedProminent)
            }
        }
    }
}
