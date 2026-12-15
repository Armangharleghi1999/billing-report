import SwiftUI

/// Home screen: what's left in each pot this month.
struct PotsView: View {
    @Environment(AppModel.self) private var model
    /// Edit pots: the budget typed for each pot, by pot id. nil when not editing.
    @State private var drafts: [Int: String]?
    @State private var saving = false
    @State private var editError: String?

    private var editing: Bool { drafts != nil }

    var body: some View {
        NavigationStack {
            content
                .navigationTitle(model.pots.map { ServerDate.monthTitle($0.month) } ?? "Pots")
                .toolbar { toolbar }
                .scrollDismissesKeyboard(.interactively)
                .navigationDestination(for: Pot.self) { pot in
                    PotDetailView(pot: pot)
                }
                .task {
                    await model.load()
                    await model.refresh()
                }
        }
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        if editing {
            ToolbarItem(placement: .cancellationAction) {
                Button("Cancel") { stopEditing() }
                    .disabled(saving)
            }
            ToolbarItem(placement: .confirmationAction) {
                Button(saving ? "Saving…" : "Save") { Task { await saveBudgets() } }
                    .disabled(saving || !parsed.invalid.isEmpty)
            }
        } else {
            ToolbarItem(placement: .topBarLeading) {
                NavigationLink {
                    reviewScreen
                } label: {
                    Label(toSortLabel, systemImage: model.toReviewCount == 0 ? "tray" : "tray.full")
                        .labelStyle(.titleAndIcon)
                }
            }
            ToolbarItemGroup(placement: .topBarTrailing) {
                if let pots = model.pots, !pots.pots.isEmpty {
                    Button("Edit pots") { startEditing(pots) }
                }
                NavigationLink {
                    SettingsView()
                } label: {
                    Image(systemName: "gearshape")
                }
                .accessibilityLabel("Settings")
            }
        }
    }

    /// The typed budgets as amounts; any that aren't £0 or more, to the penny, are invalid
    /// and leave their pot showing its saved budget.
    private var parsed: (values: [Int: Decimal], invalid: Set<Int>) {
        var values: [Int: Decimal] = [:]
        var invalid = Set<Int>()
        for (id, raw) in drafts ?? [:] {
            let text = raw.trimmingCharacters(in: .whitespaces)
                .replacingOccurrences(of: "£", with: "")
                .replacingOccurrences(of: ",", with: "")
            if text.range(of: #"^\d+(\.\d{0,2})?$|^\.\d{1,2}$"#, options: .regularExpression) != nil,
               let value = Decimal(string: text, locale: Locale(identifier: "en_US_POSIX")) {
                values[id] = value
            } else {
                invalid.insert(id)
            }
        }
        return (values, invalid)
    }

    private func startEditing(_ pots: PotsResponse) {
        editError = nil
        drafts = Dictionary(uniqueKeysWithValues: pots.pots.map {
            ($0.id, NSDecimalNumber(decimal: $0.budget.value).stringValue)
        })
    }

    private func stopEditing() {
        drafts = nil
        editError = nil
    }

    private func saveBudgets() async {
        guard let pots = model.pots, parsed.invalid.isEmpty else { return }
        let changed = parsed.values.filter { id, value in
            pots.pots.first { $0.id == id }?.budget.value != value
        }
        guard !changed.isEmpty else { return stopEditing() }
        saving = true
        defer { saving = false }
        do {
            try await model.setBudgets(changed)
            stopEditing()
        } catch {
            editError = error.localizedDescription
        }
    }

    private func draftBinding(_ id: Int) -> Binding<String> {
        Binding(
            get: { drafts?[id] ?? "" },
            set: { drafts?[id] = $0 }
        )
    }

    /// To review on a rules v2 server; To sort on an older one.
    private var toSortLabel: String {
        let name = model.review != nil ? "To review" : "To sort"
        return model.toReviewCount == 0 ? name : "\(name) (\(model.toReviewCount))"
    }

    @ViewBuilder
    private var reviewScreen: some View {
        if model.review != nil {
            ToReviewView()
        } else {
            ToSortView()
        }
    }

    @ViewBuilder
    private var content: some View {
        if !model.isConfigured {
            ContentUnavailableView {
                Label("Connect your server", systemImage: "server.rack")
            } description: {
                Text("Add your server's Tailscale address and device token in Settings.")
            } actions: {
                NavigationLink("Open Settings") { SettingsView() }
                    .buttonStyle(.borderedProminent)
            }
        } else if let saved = model.pots {
            let pots = editing ? saved.withBudgets(parsed.values) : saved
            List {
                Section {
                    SummaryHeader(
                        pots: pots, status: model.statusMessage, error: model.errorMessage,
                        budgetChange: pots.totalBudget.value - saved.totalBudget.value)
                }
                if editing {
                    Section {
                        Text("Each budget applies to every month. The total and what's left update as you type.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                        if !parsed.invalid.isEmpty {
                            Text("Enter an amount of £0 or more for every pot.")
                                .font(.footnote)
                                .foregroundStyle(.red)
                        }
                        if let editError {
                            Text(editError).font(.footnote).foregroundStyle(.red)
                        }
                    }
                }
                Section {
                    ForEach(pots.pots) { pot in
                        if editing {
                            PotRow(
                                pot: pot, monthFraction: pots.monthFraction,
                                budgetText: draftBinding(pot.id),
                                budgetInvalid: parsed.invalid.contains(pot.id))
                        } else {
                            NavigationLink(value: pot) {
                                PotRow(pot: pot, monthFraction: pots.monthFraction)
                            }
                        }
                    }
                }
                if pots.unallocatedCount > 0 && !editing {
                    Section {
                        NavigationLink {
                            reviewScreen
                        } label: {
                            Label(
                                "\(pots.unallocatedIncome.formatted) received with no pot",
                                systemImage: "arrow.down.circle")
                        }
                    }
                }
            }
            .refreshable {
                await model.refresh()
            }
        } else if model.isLoading {
            ProgressView("Loading pots")
        } else {
            ContentUnavailableView {
                Label("Couldn't load pots", systemImage: "wifi.exclamationmark")
            } description: {
                Text(model.errorMessage ?? "Pull to try again.")
            } actions: {
                Button("Try again") { Task { await model.refresh() } }
                    .buttonStyle(.borderedProminent)
            }
        }
    }
}

struct SummaryHeader: View {
    let pots: PotsResponse
    let status: String?
    let error: String?
    /// While editing pots: how far the total budget has moved from the saved one.
    var budgetChange: Decimal = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Left this month")
                .font(.subheadline)
                .foregroundStyle(.secondary)
            Text(pots.totalRemaining.formatted)
                .font(.system(size: 40, weight: .bold, design: .rounded).monospacedDigit())
                .foregroundStyle(pots.totalRemaining.isNegative ? Color.red : Color.primary)
            HStack(spacing: 4) {
                Text("of \(pots.totalBudget.formatted)")
                if budgetChange != 0 {
                    Text("(\(budgetChange > 0 ? "+" : "−")\(Money(budgetChange.magnitude).formatted))")
                        .fontWeight(.semibold)
                        .foregroundStyle(budgetChange > 0 ? Color.green : Color.red)
                }
                Text("· day \(pots.dayOfMonth) of \(pots.daysInMonth)")
            }
            .font(.subheadline.monospacedDigit())
            .foregroundStyle(.secondary)
            ProgressView(value: min(max(pots.monthFraction, 0), 1))
                .tint(.secondary)
            if let error {
                Label(error, systemImage: "exclamationmark.triangle")
                    .font(.caption)
                    .foregroundStyle(.orange)
            } else if let updated = ServerDate.parse(pots.lastSyncedAt) {
                Text("Bank data updated \(updated.formatted(.relative(presentation: .named)))")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
    }
}

/// One pot: what's left in large type, then net spent / budget. Given a
/// `budgetText` (Edit pots), the budget becomes a field.
struct PotRow: View {
    let pot: Pot
    let monthFraction: Double
    var budgetText: Binding<String>?
    var budgetInvalid = false

    private var isOver: Bool { pot.remaining.isNegative }
    private var left: Money { Money(pot.remaining.value.magnitude) }

    private var statusText: String? {
        switch pot.status {
        case "over": return "Over budget"
        case "ahead": return "Ahead of the month"
        default: return nil
        }
    }

    private var details: String? {
        var parts: [String] = []
        if pot.income.value > 0 {
            parts.append("\(pot.spent.formatted) spent − \(pot.income.formatted) paid back")
        }
        if pot.pending.value > 0 {
            parts.append("\(pot.pending.formatted) pending")
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                Text(pot.name)
                    .font(.headline)
                Spacer()
                if let statusText {
                    Text(statusText)
                        .font(.caption)
                        .foregroundStyle(pot.status == "over" ? Color.red : Color.orange)
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(left.formatted)
                    .font(.system(size: 30, weight: .bold, design: .rounded).monospacedDigit())
                    .foregroundStyle(isOver ? Color.red : Color.primary)
                Text(isOver ? "over" : "left")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            if let budgetText {
                HStack(spacing: 6) {
                    Text("\(pot.used.formatted) /")
                        .foregroundStyle(.secondary)
                    HStack(spacing: 2) {
                        Text("£").foregroundStyle(.secondary)
                        TextField("0.00", text: budgetText)
                            .keyboardType(.decimalPad)
                            .fontWeight(.semibold)
                            .accessibilityLabel("\(pot.name) monthly budget")
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 5)
                    .frame(maxWidth: 140)
                    .background(
                        RoundedRectangle(cornerRadius: 8)
                            .strokeBorder(budgetInvalid ? Color.red : Color.secondary.opacity(0.4)))
                }
                .font(.subheadline.monospacedDigit())
            } else {
                Text("\(pot.used.formatted) / \(pot.budget.formatted)")
                    .font(.subheadline.monospacedDigit())
                    .foregroundStyle(.secondary)
            }
            PaceBar(used: pot.usedFraction, pace: monthFraction, status: pot.status)
            if let details {
                Text(details)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: budgetText == nil ? .ignore : .contain)
        .accessibilityLabel(
            "\(pot.name): \(left.formatted) \(isOver ? "over" : "left"). "
                + "\(pot.used.formatted) of \(pot.budget.formatted) used. \(statusText ?? "On track")")
    }
}

/// Bar of money used, with a tick showing how far through the month we are.
struct PaceBar: View {
    let used: Double
    let pace: Double
    let status: String

    private var color: Color {
        switch status {
        case "over": return .red
        case "ahead": return .orange
        default: return .green
        }
    }

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.secondary.opacity(0.2))
                Capsule()
                    .fill(color)
                    .frame(width: geo.size.width * min(max(used, 0), 1))
                Rectangle()
                    .fill(Color.primary.opacity(0.7))
                    .frame(width: 2, height: 14)
                    .offset(x: geo.size.width * min(max(pace, 0), 1) - 1)
            }
        }
        .frame(height: 8)
        .padding(.vertical, 3)
        .accessibilityHidden(true)
    }
}
