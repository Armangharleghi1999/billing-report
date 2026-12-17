import SwiftUI
import UIKit

@main
struct BudgetPotsApp: App {
    @State private var model = AppModel()
    @State private var lock = LockModel()
    @AppStorage(BKAppearance.storageKey) private var appearance = BKAppearance.system
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            ZStack {
                RootView()
                if lock.isLocked {
                    LockView()
                        .transition(.opacity)
                }
            }
            .tint(BK.link)
            .environment(model)
            .environment(lock)
            .task {
                if lock.isLocked { await lock.unlock() }
            }
            .onAppear { appearance.apply(animated: false) }
            .onChange(of: appearance) { _, new in new.apply(animated: true) }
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

/// Pots, Dashboard, To review and Settings. Pull to refresh on each list replaces the Refresh button.
struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        TabView(selection: $model.tab) {
            PotsView()
                .tabItem { Label("Pots", systemImage: "circle.circle") }
                .tag(AppTab.pots)
            DashboardView()
                .tabItem { Label("Dashboard", systemImage: "chart.bar.xaxis") }
                .tag(AppTab.dashboard)
            ReviewTab()
                .tabItem { Label(model.review != nil ? "To review" : "To sort", systemImage: "tray") }
                .badge(model.toReviewCount)
                .tag(AppTab.review)
            NavigationStack {
                SettingsView()
            }
            .tabItem { Label("Settings", systemImage: "gearshape") }
            .tag(AppTab.settings)
        }
        .task {
            await model.load()
            await model.refresh()
        }
    }
}

/// To review on a rules v2 server; To sort on an older one.
struct ReviewTab: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        NavigationStack {
            if !model.isConfigured {
                ConnectServerView()
            } else if model.review != nil {
                ToReviewView()
            } else {
                ToSortView()
            }
        }
    }
}

/// Face ID on open: the web sidebar's violet, with the guilloche.
struct LockView: View {
    @Environment(LockModel.self) private var lock

    var body: some View {
        ZStack {
            BK.side.ignoresSafeArea()
            GuillocheBand(lines: 16)
                .stroke(BK.side2.opacity(0.55), lineWidth: 0.7)
                .ignoresSafeArea()
                .accessibilityHidden(true)
            VStack(spacing: 16) {
                PotsMark()
                    .stroke(BK.sideInk, lineWidth: 1.6)
                    .frame(width: 92, height: 92)
                    .accessibilityHidden(true)
                Text("Pots is locked")
                    .font(.system(.title, design: .serif).weight(.semibold))
                    .foregroundStyle(BK.sideInk)
                Image(systemName: "faceid")
                    .font(.system(size: 50, weight: .light))
                    .foregroundStyle(BK.side2)
                    .padding(.top, 20)
                    .accessibilityHidden(true)
                Button {
                    Task { await lock.unlock() }
                } label: {
                    Text("Unlock")
                        .font(.headline)
                        .frame(width: 220, height: 50)
                        .background(BK.sideInk, in: Capsule())
                        .foregroundStyle(BK.side)
                }
                .padding(.top, 18)
            }
            .padding(.bottom, 80)
        }
        .environment(\.colorScheme, .dark)
    }
}

/// An empty or failed screen: a large symbol, a serif title, a line, and one button.
struct BKUnavailable: View {
    let symbol: String
    let title: String
    let message: String
    let button: String
    let action: () -> Void

    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: symbol)
                .font(.system(size: 52, weight: .light))
                .foregroundStyle(BK.ink3)
                .accessibilityHidden(true)
            Text(title)
                .font(.system(.title2, design: .serif).weight(.semibold))
                .foregroundStyle(BK.ink)
                .padding(.top, 6)
            Text(message)
                .font(.subheadline)
                .foregroundStyle(BK.ink2)
                .multilineTextAlignment(.center)
            Button(action: action) {
                Text(button)
                    .font(.headline)
                    .padding(.horizontal, 20)
                    .frame(height: 40)
                    .background(BK.act, in: Capsule())
                    .foregroundStyle(BK.actInk)
            }
            .padding(.top, 10)
        }
        .padding(.horizontal, 44)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(BK.paper)
    }
}

/// First run: no server address or token yet.
struct ConnectServerView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        BKUnavailable(
            symbol: "link", title: "Connect your server",
            message: "Add your server's Tailscale address and device token in Settings.",
            button: "Open Settings"
        ) { model.tab = .settings }
    }
}

/// The app's look, as on the web's Settings: Light, Night (Banknote's dark paper) or
/// Match system. Kept on this iPhone; widgets follow the system.
enum BKAppearance: String, CaseIterable, Identifiable {
    case light, night, system

    static let storageKey = "appearance"
    var id: String { rawValue }

    var label: String {
        switch self {
        case .light: return "Light"
        case .night: return "Night"
        case .system: return "Match system"
        }
    }

    private var style: UIUserInterfaceStyle {
        switch self {
        case .light: return .light
        case .night: return .dark
        case .system: return .unspecified
        }
    }

    /// Sets every window's look, so sheets and alerts follow too, with a short cross-fade
    /// (none under Reduce Motion). A window override also goes back to the system
    /// cleanly, which `preferredColorScheme(nil)` doesn't always do.
    @MainActor
    func apply(animated: Bool) {
        let fade = animated && !UIAccessibility.isReduceMotionEnabled
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
            for window in scene.windows where window.overrideUserInterfaceStyle != style {
                if fade {
                    UIView.transition(with: window, duration: 0.3, options: .transitionCrossDissolve) {
                        window.overrideUserInterfaceStyle = style
                    }
                } else {
                    window.overrideUserInterfaceStyle = style
                }
            }
        }
    }
}
