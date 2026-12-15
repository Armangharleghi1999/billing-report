import SwiftUI

/// Home: the month's rosette, then each pot as a row with its engraved bar.
/// Press and hold a pot, then drag it up or down to reorder; the order is saved on the
/// server, so it stays the same on the web and every time the app opens.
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
                .navigationTitle(model.pots.map { ServerDate.monthName($0.month) } ?? "Pots")
                .toolbar { toolbar }
                .scrollDismissesKeyboard(.interactively)
                .navigationDestination(for: Pot.self) { pot in
                    PotDetailView(pot: pot)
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
            ToolbarItem(placement: .principal) {
                Text("Edit pots").font(.headline)
            }
            ToolbarItem(placement: .confirmationAction) {
                Button(saving ? "Saving…" : "Save") { Task { await saveBudgets() } }
                    .fontWeight(.semibold)
                    .disabled(saving || !parsed.invalid.isEmpty)
            }
        } else if let pots = model.pots, !pots.pots.isEmpty {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Edit") { startEditing(pots) }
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

    private func move(from source: IndexSet, to destination: Int) {
        guard var ids = model.pots?.pots.map(\.id) else { return }
        ids.move(fromOffsets: source, toOffset: destination)
        Task { await model.reorderPots(ids) }
    }

    @ViewBuilder
    private var content: some View {
        if !model.isConfigured {
            ConnectServerView()
        } else if let saved = model.pots {
            let pots = editing ? saved.withBudgets(parsed.values) : saved
            List {
                if editing {
                    editHeader(pots: pots, saved: saved)
                } else {
                    overview(pots)
                }
                Section {
                    ForEach(Array(pots.pots.enumerated()), id: \.element.id) { index, pot in
                        if editing {
                            PotEditRow(
                                pot: pot, index: index, budgetText: draftBinding(pot.id),
                                budgetInvalid: parsed.invalid.contains(pot.id))
                                .paperRow()
                        } else {
                            NavigationLink(value: pot) {
                                PotRow(pot: pot, index: index, monthFraction: pots.monthFraction)
                            }
                            .paperRow()
                        }
                    }
                    .onMove(perform: move)
                } header: {
                    if !editing { Text("Pots") }
                } footer: {
                    if editing {
                        Text("Each budget applies to every month. Drag a pot by its handle to reorder.")
                    } else if let updated = ServerDate.parse(pots.lastSyncedAt) {
                        Text("Bank data updated \(updated.formatted(.relative(presentation: .named))). Hold a pot and drag to reorder.")
                    }
                }
                if pots.unallocatedCount > 0 && !editing {
                    Section {
                        Button {
                            model.tab = .review
                        } label: {
                            Label {
                                Text("\(pots.unallocatedIncome.formatted) received with no pot")
                                    .foregroundStyle(BK.ink)
                            } icon: {
                                Image(systemName: "arrow.down.circle").foregroundStyle(BK.moneyIn)
                            }
                        }
                        .paperRow()
                    }
                }
            }
            .listStyle(.insetGrouped)
            .paperList()
            .environment(\.editMode, .constant(editing ? .active : .inactive))
            .refreshable {
                await model.refresh()
            }
        } else if model.isLoading {
            ProgressView("Loading pots")
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(BK.paper)
        } else {
            BKUnavailable(
                symbol: "exclamationmark.triangle", title: "Couldn't load pots",
                message: model.errorMessage ?? "Pull to try again.", button: "Try again"
            ) { Task { await model.refresh() } }
        }
    }

    @ViewBuilder
    private func overview(_ pots: PotsResponse) -> some View {
        Section {
            VStack(spacing: 6) {
                Text("Day \(pots.dayOfMonth) of \(pots.daysInMonth)")
                    .font(.subheadline)
                    .foregroundStyle(BK.ink2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                MonthRosette(
                    budget: pots.totalBudget.double,
                    net: pots.totalBudget.double - pots.totalRemaining.double,
                    pending: NSDecimalNumber(decimal: pots.totalPending).doubleValue,
                    upfront: pots.pots.reduce(0) { $0 + ($1.upfront?.double ?? 0) },
                    today: pots.monthFraction,
                    size: 224,
                    label: "\(pots.totalRemaining.formatted) left of \(pots.totalBudget.formattedWhole) this month"
                ) {
                    VStack(spacing: 2) {
                        Text(pots.totalRemaining.formatted)
                            .font(.system(size: 33, weight: .semibold, design: .serif).monospacedDigit())
                            .foregroundStyle(pots.totalRemaining.isNegative ? BK.over : BK.ink)
                            .minimumScaleFactor(0.6)
                            .lineLimit(1)
                        Text("LEFT OF \(pots.totalBudget.formattedWhole)")
                            .font(.caption2.weight(.semibold))
                            .tracking(1.2)
                            .foregroundStyle(BK.ink2)
                    }
                    .frame(width: 140)
                }
                if let error = model.errorMessage {
                    Label(error, systemImage: "exclamationmark.triangle")
                        .font(.footnote)
                        .foregroundStyle(BK.over)
                } else if let status = model.statusMessage {
                    Text(status).font(.footnote).foregroundStyle(BK.ink3)
                }
            }
            .frame(maxWidth: .infinity)
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets(top: 0, leading: 4, bottom: 8, trailing: 4))
        }
        Section {
            SummaryLine(title: "Spent", value: pots.totalSpent.formatted)
            SummaryLine(title: "In", value: "+" + pots.totalIncome.formatted, color: BK.moneyIn)
            if pots.unpottedSpend.value > 0 {
                SummaryLine(title: "Not in a pot", value: pots.unpottedSpend.formatted)
            }
        }
    }

    @ViewBuilder
    private func editHeader(pots: PotsResponse, saved: PotsResponse) -> some View {
        Section {
            HStack {
                Text("Total budget")
                Spacer()
                if pots.totalBudget != saved.totalBudget {
                    Text(saved.totalBudget.formattedWhole)
                        .strikethrough()
                        .foregroundStyle(BK.ink3)
                }
                Text(pots.totalBudget.formattedWhole)
                    .fontWeight(.semibold)
                    .monospacedDigit()
            }
            .paperRow()
            if !parsed.invalid.isEmpty {
                Text("Enter an amount of £0 or more for every pot.")
                    .font(.footnote)
                    .foregroundStyle(BK.over)
                    .paperRow()
            }
            if let editError {
                Text(editError).font(.footnote).foregroundStyle(BK.over).paperRow()
            }
        }
    }
}

private struct SummaryLine: View {
    let title: String
    let value: String
    var color: Color = BK.ink

    var body: some View {
        HStack {
            Text(title).foregroundStyle(BK.ink2)
            Spacer()
            Text(value).fontWeight(.medium).monospacedDigit().foregroundStyle(color)
        }
        .paperRow()
    }
}

/// One pot: its key and name, what's left, the engraved bar with today's notch, then its pace.
struct PotRow: View {
    let pot: Pot
    let index: Int
    let monthFraction: Double
    var showsToday = true

    private var isOver: Bool { pot.remaining.isNegative }

    private var details: String? {
        var parts: [String] = []
        if pot.income.value > 0 { parts.append("\(pot.income.formatted) paid back") }
        if pot.pending.value > 0 { parts.append("\(pot.pending.formatted) pending") }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                PotKey(index: index)
                Text(pot.name)
                    .font(.bkPotName)
                    .foregroundStyle(BK.ink)
                    .lineLimit(1)
                Spacer(minLength: 8)
                Text(pot.remaining.formatted)
                    .font(.bkFigure)
                    .foregroundStyle(isOver ? BK.over : BK.ink)
            }
            EngravedBar(
                budget: pot.budget.double, net: pot.used.double, pending: pot.pending.double,
                upfront: pot.upfront?.double ?? 0, today: showsToday ? monthFraction : nil,
                ink: BK.pot(index))
                .padding(.top, 9)
                .padding(.bottom, 8)
            HStack(spacing: 8) {
                StatusPill(status: pot.status)
                if pot.isDefault == true {
                    Text("Default")
                        .font(.caption)
                        .foregroundStyle(BK.ink2)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 2)
                        .overlay(Capsule().strokeBorder(BK.hair))
                }
                Spacer()
                Text("of \(pot.budget.formattedWhole)")
                    .font(.subheadline)
                    .foregroundStyle(BK.ink2)
            }
            if let details {
                Text(details)
                    .font(.footnote)
                    .foregroundStyle(BK.ink3)
                    .padding(.top, 6)
            }
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(
            "\(pot.name): \(Money(pot.remaining.value.magnitude).formatted) \(isOver ? "over" : "left") of \(pot.budget.formattedWhole). "
                + (pot.status == "over" ? "Over budget" : pot.status == "ahead" ? "Ahead of the month" : "On pace"))
        .accessibilityHint("Hold and drag to reorder")
    }
}

/// Edit pots: the budget becomes a field; the bar and what's left redraw as you type.
private struct PotEditRow: View {
    let pot: Pot
    let index: Int
    let budgetText: Binding<String>
    let budgetInvalid: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                PotKey(index: index)
                Text(pot.name).font(.bkPotName).lineLimit(1)
                Spacer()
                HStack(spacing: 2) {
                    Text("£").foregroundStyle(BK.ink3)
                    TextField("0.00", text: budgetText)
                        .keyboardType(.decimalPad)
                        .multilineTextAlignment(.trailing)
                        .monospacedDigit()
                        .accessibilityLabel("\(pot.name) monthly budget")
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .frame(width: 110)
                .background(BK.selected, in: RoundedRectangle(cornerRadius: 8))
                .overlay(
                    RoundedRectangle(cornerRadius: 8)
                        .strokeBorder(budgetInvalid ? BK.over : Color.clear))
            }
            HStack(spacing: 10) {
                EngravedBar(
                    budget: pot.budget.double, net: pot.used.double, pending: pot.pending.double,
                    ink: BK.pot(index), height: 9)
                Text("\(pot.remaining.formatted) left")
                    .font(.subheadline.monospacedDigit())
                    .foregroundStyle(pot.remaining.isNegative ? BK.over : BK.ink2)
                    .fixedSize()
            }
        }
        .padding(.vertical, 4)
    }
}

extension Money {
    var double: Double { NSDecimalNumber(decimal: value).doubleValue }
}

extension ServerDate {
    /// "December": the large title, with the year left to the day line.
    static func monthName(_ month: String) -> String {
        let title = monthTitle(month)
        return title.split(separator: " ").first.map(String.init) ?? title
    }
}
