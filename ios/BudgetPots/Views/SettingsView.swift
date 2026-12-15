import SwiftUI

// UNTESTED: restyled on Windows without Xcode (Banknote redesign, step 6).

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(LockModel.self) private var lock
    @State private var serverURL = ""
    @State private var token = ""
    @State private var testResult: String?
    @State private var testing = false

    private var connected: Bool { testResult == "Connected" }

    /// Every card name the accounts match Apple Pay taps against.
    private var walletCards: String? {
        let names = (model.pots?.accounts ?? []).compactMap(\.walletCardNames).filter { !$0.isEmpty }
        return names.isEmpty ? nil : names.joined(separator: ", ")
    }

    var body: some View {
        @Bindable var lock = lock
        List {
            Section {
                // Label above the field: a Tailscale address is too long to
                // share a line with its label, and it squeezed the token field.
                VStack(alignment: .leading, spacing: 4) {
                    Text("Address").font(.footnote).foregroundStyle(BK.ink2)
                    TextField("https://your-pc.tailnet.ts.net", text: $serverURL)
                        .keyboardType(.URL)
                        .textContentType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .foregroundStyle(BK.ink)
                }
                .paperRow()
                VStack(alignment: .leading, spacing: 4) {
                    Text("Device token").font(.footnote).foregroundStyle(BK.ink2)
                    SecureField("Paste the token", text: $token)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .foregroundStyle(BK.ink)
                }
                .paperRow()
                Button {
                    Task { await saveAndTest() }
                } label: {
                    HStack {
                        Text("Save and test connection").foregroundStyle(BK.link)
                        Spacer()
                        if testing {
                            ProgressView()
                        } else if connected {
                            Stamp(text: "Connected")
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(testing)
                .paperRow()
                if let testResult, !connected {
                    Text(testResult)
                        .font(.footnote)
                        .foregroundStyle(BK.over)
                        .paperRow()
                }
            } header: {
                Text("Server")
            } footer: {
                Text("Create a token on the server with: python -m app.cli create-device iPhone")
            }

            Section {
                AppearancePicker().paperRow()
            } header: {
                Text("Appearance")
            } footer: {
                Text("Night is Banknote's dark paper. Match system follows the iPhone.")
            }

            Section {
                ForEach(DashGraph.allCases) { graph in
                    GraphToggle(graph: graph).paperRow()
                }
            } header: {
                Text("Dashboard graphs")
            } footer: {
                Text("Choose which graphs the Dashboard shows on this iPhone.")
            }

            Section("Security") {
                Toggle("Lock with Face ID", isOn: $lock.enabled)
                    .tint(BK.act)
                    .paperRow()
            }

            if let pots = model.pots {
                Section {
                    if pots.accounts.isEmpty {
                        Text("No bank linked on the server yet")
                            .foregroundStyle(BK.ink2)
                            .paperRow()
                    }
                    ForEach(pots.accounts) { account in
                        AccountRow(account: account).paperRow()
                    }
                } header: {
                    Text("Linked accounts")
                } footer: {
                    if let walletCards {
                        Text("Apple Pay taps matched for cards named: \(walletCards)")
                    }
                }
            }
        }
        .paperList()
        .navigationTitle("Settings")
        .onAppear {
            serverURL = model.serverURL
            token = model.token
        }
    }

    private func saveAndTest() async {
        testing = true
        defer { testing = false }
        model.saveSettings(serverURL: serverURL, token: token)
        serverURL = model.serverURL
        testResult = await model.testConnection()
        if connected {
            await model.refresh()
        }
    }
}

/// Light, Night or Match system, kept on this iPhone.
private struct AppearancePicker: View {
    @AppStorage(BKAppearance.storageKey) private var appearance = BKAppearance.system

    var body: some View {
        Picker("Appearance", selection: $appearance) {
            ForEach(BKAppearance.allCases) { Text($0.label).tag($0) }
        }
        .pickerStyle(.segmented)
        .sensoryFeedback(.selection, trigger: appearance)
    }
}

/// Shows or hides one Dashboard graph; kept on this iPhone, like the web keeps it per browser.
private struct GraphToggle: View {
    let graph: DashGraph
    @AppStorage private var on: Bool

    init(graph: DashGraph) {
        self.graph = graph
        _on = AppStorage(wrappedValue: true, graph.storageKey)
    }

    var body: some View {
        Toggle(graph.label, isOn: $on).tint(BK.act)
    }
}

/// A small inked stamp with a tick: Connected, Live.
struct Stamp: View {
    let text: String

    var body: some View {
        Label(text, systemImage: "checkmark")
            .font(.caption.weight(.semibold))
            .foregroundStyle(BK.moneyIn)
            .padding(.horizontal, 8)
            .padding(.vertical, 2)
            .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(BK.moneyIn, lineWidth: 1.2))
    }
}

struct AccountRow: View {
    let account: Account

    private var name: String {
        [account.institution, account.name].compactMap { $0 }.joined(separator: " ")
    }

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(name).foregroundStyle(BK.ink)
                if let error = account.lastSyncError {
                    Text(error).font(.footnote).foregroundStyle(BK.over).lineLimit(2)
                } else if let synced = ServerDate.parse(account.lastSyncedAt) {
                    Text("Synced \(synced.formatted(.relative(presentation: .named)))")
                        .font(.footnote)
                        .foregroundStyle(BK.ink2)
                } else {
                    Text("Statements uploaded on the web")
                        .font(.footnote)
                        .foregroundStyle(BK.ink2)
                }
            }
            Spacer()
            if let balance = account.balance {
                Text(balance.formatted)
                    .font(.system(.body, design: .serif).monospacedDigit())
                    .foregroundStyle(BK.ink)
            }
            if account.lastSyncError == nil, account.lastSyncedAt != nil {
                Stamp(text: "Live")
            }
        }
        .accessibilityElement(children: .combine)
    }
}
