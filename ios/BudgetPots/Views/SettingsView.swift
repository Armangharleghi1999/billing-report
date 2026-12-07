import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(LockModel.self) private var lock
    @State private var serverURL = ""
    @State private var token = ""
    @State private var testResult: String?
    @State private var testing = false

    var body: some View {
        @Bindable var lock = lock
        Form {
            Section {
                TextField("https://your-server.tailnet.ts.net", text: $serverURL)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                SecureField("Device token", text: $token)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                Button {
                    Task { await saveAndTest() }
                } label: {
                    if testing {
                        ProgressView()
                    } else {
                        Text("Save and test connection")
                    }
                }
                .disabled(testing)
                if let testResult {
                    Text(testResult)
                        .font(.caption)
                        .foregroundStyle(testResult == "Connected" ? Color.green : Color.red)
                }
            } header: {
                Text("Server")
            } footer: {
                Text("Create a token on the server with: python -m app.cli create-device iPhone")
            }

            Section("Security") {
                Toggle("Lock with Face ID", isOn: $lock.enabled)
            }

            if let pots = model.pots {
                Section("Linked accounts") {
                    if pots.accounts.isEmpty {
                        Text("No bank linked on the server yet")
                            .foregroundStyle(.secondary)
                    }
                    ForEach(pots.accounts) { account in
                        AccountRow(account: account)
                    }
                }
                Section {
                    NavigationLink("Monthly budgets") { BudgetsView() }
                }
            }
        }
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
        testResult = await model.testConnection()
        if testResult == "Connected" {
            await model.refresh()
        }
    }
}

struct AccountRow: View {
    let account: Account

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text([account.institution, account.name].compactMap { $0 }.joined(separator: " "))
                Spacer()
                if let balance = account.balance {
                    Text(balance.formatted).monospacedDigit()
                }
            }
            if let error = account.lastSyncError {
                Text(error).font(.caption).foregroundStyle(.red)
            } else if let synced = ServerDate.parse(account.lastSyncedAt) {
                Text("Synced \(synced.formatted(.relative(presentation: .named)))")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            if let cards = account.walletCardNames {
                Text("Apple Pay taps matched for cards named: \(cards)")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }
}

struct BudgetsView: View {
    @Environment(AppModel.self) private var model
    @State private var drafts: [Int: Decimal] = [:]
    @State private var error: String?

    var body: some View {
        Form {
            Section {
                ForEach(model.pots?.pots ?? []) { pot in
                    HStack {
                        Text(pot.name)
                        Spacer()
                        TextField(
                            "Budget",
                            value: Binding(
                                get: { drafts[pot.id] ?? pot.budget.value },
                                set: { drafts[pot.id] = $0 }
                            ),
                            format: .currency(code: "GBP")
                        )
                        .keyboardType(.decimalPad)
                        .multilineTextAlignment(.trailing)
                        .frame(maxWidth: 140)
                    }
                }
            } footer: {
                Text("Total \(totalFormatted) a month")
            }
            if let error {
                Section { Text(error).foregroundStyle(.red) }
            }
        }
        .navigationTitle("Monthly budgets")
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") { Task { await save() } }
                    .disabled(drafts.isEmpty)
            }
        }
    }

    private var totalFormatted: String {
        let total = (model.pots?.pots ?? []).reduce(Decimal(0)) { sum, pot in
            sum + (drafts[pot.id] ?? pot.budget.value)
        }
        return Money(total).formatted
    }

    private func save() async {
        for pot in model.pots?.pots ?? [] {
            guard let amount = drafts[pot.id], amount != pot.budget.value else { continue }
            do {
                try await model.setBudget(pot, amount: amount)
            } catch {
                self.error = error.localizedDescription
                return
            }
        }
        drafts = [:]
    }
}
