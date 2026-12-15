import SwiftUI

struct PotDetailView: View {
    @Environment(AppModel.self) private var model
    let pot: Pot
    @State private var items: [Item] = []
    @State private var error: String?
    @State private var moving: Item?

    private var current: Pot {
        model.pots?.pots.first { $0.id == pot.id } ?? pot
    }

    var body: some View {
        let p = current
        let index = model.potIndex(p.id)
        List {
            Section {
                VStack(alignment: .leading, spacing: 0) {
                    Text(p.remaining.formatted)
                        .font(.system(size: 52, weight: .semibold, design: .serif).monospacedDigit())
                        .foregroundStyle(p.remaining.isNegative ? BK.over : BK.ink)
                        .minimumScaleFactor(0.5)
                        .lineLimit(1)
                    HStack(spacing: 8) {
                        Text("left of \(p.budget.formattedWhole)")
                            .font(.subheadline)
                            .foregroundStyle(BK.ink2)
                        StatusPill(status: p.status)
                    }
                    .padding(.top, 2)
                    .padding(.bottom, 14)
                    EngravedBar(
                        budget: p.budget.double, net: p.used.double, pending: p.pending.double,
                        upfront: p.upfront?.double ?? 0, today: model.pots?.monthFraction,
                        ink: BK.pot(index), height: 16)
                    HStack(spacing: 22) {
                        Text("Spent ").foregroundStyle(BK.ink2)
                            + Text(p.spent.formatted).fontWeight(.semibold).foregroundStyle(BK.ink)
                        if p.income.value > 0 {
                            Text("In ").foregroundStyle(BK.ink2)
                                + Text("+" + p.income.formatted).fontWeight(.semibold).foregroundStyle(BK.moneyIn)
                        }
                        if p.pending.value > 0 {
                            Text("Pending ").foregroundStyle(BK.ink2)
                                + Text(p.pending.formatted).fontWeight(.semibold).foregroundStyle(BK.ink)
                        }
                    }
                    .font(.footnote.monospacedDigit())
                    .padding(.top, 12)
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 4, leading: 4, bottom: 8, trailing: 4))
            }
            if let error {
                Section {
                    Label(error, systemImage: "exclamationmark.triangle")
                        .foregroundStyle(BK.over)
                        .paperRow()
                }
            }
            Section(items.isEmpty ? "Nothing yet this month" : "Payments") {
                ForEach(items, id: \.uid) { item in
                    ItemRow(item: item)
                        .contentShape(Rectangle())
                        .onTapGesture { moving = item }
                        .accessibilityAddTraits(.isButton)
                        .accessibilityHint("Move it to another pot or split it")
                        .swipeActions(edge: .trailing) {
                            if item.isTap {
                                Button(role: .destructive) {
                                    Task { await delete(item) }
                                } label: {
                                    Label("Remove", systemImage: "trash")
                                }
                                .tint(BK.over)
                            }
                            Button {
                                moving = item
                            } label: {
                                Label("Move", systemImage: "arrow.right.circle")
                            }
                            .tint(BK.act)
                        }
                        .paperRow()
                }
            }
        }
        .listStyle(.insetGrouped)
        .paperList()
        .navigationTitle(pot.name)
        .navigationBarTitleDisplayMode(.inline)
        .task { await reload() }
        .refreshable {
            await model.refresh()
            await reload()
        }
        .sheet(item: $moving) { item in
            MovePotSheet(item: item) { await reload() }
        }
    }

    private func reload() async {
        do {
            items = try await model.items(for: pot)
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func delete(_ item: Item) async {
        do {
            try await model.deleteTap(item)
            await reload()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// `.sheet(item:)` needs Identifiable; the numeric id is enough for a sheet.
extension Item: Identifiable {}

struct ItemRow: View {
    let item: Item

    /// In a pot's list, a split payment shows only that pot's part of it.
    private var part: Money? {
        guard let potAmount = item.potAmount, potAmount != item.amount else { return nil }
        return potAmount
    }

    private var meta: String {
        var bits = [ServerDate.parse(item.date)?.formatted(.dateTime.day().month()) ?? item.date]
        if item.isTap {
            bits.append("Apple Pay · \(item.cardName ?? "card")")
        } else if item.status == "pending" {
            bits.append("Pending")
        }
        if let category = item.category { bits.append(category) }
        return bits.joined(separator: " · ")
    }

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(item.merchant ?? item.description)
                    .fontWeight(item.isCredit ? .semibold : .medium)
                    .foregroundStyle(item.isCredit ? BK.moneyIn : BK.ink)
                    .lineLimit(1)
                Text(meta)
                    .font(.footnote)
                    .foregroundStyle(BK.ink2)
                    .lineLimit(1)
            }
            Spacer(minLength: 6)
            if item.isSplit {
                Text("Split")
                    .font(.caption)
                    .foregroundStyle(BK.ink2)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 2)
                    .overlay(Capsule().strokeBorder(BK.hair))
            }
            VStack(alignment: .trailing, spacing: 2) {
                Text((item.isCredit ? "+" : "") + (part ?? item.amount).formatted)
                    .fontWeight(.medium)
                    .monospacedDigit()
                    .foregroundStyle(item.isCredit ? BK.moneyIn : BK.ink)
                if part != nil {
                    Text("of \(item.amount.formatted)")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(BK.ink3)
                }
            }
        }
        .opacity(item.isTap || item.status == "pending" ? 0.8 : 1)
    }
}

/// One editable part of a split, before it is saved.
private struct PartDraft: Identifiable {
    let id = UUID()
    var potId: Int?
    var amount: String

    var value: Decimal {
        Decimal(
            string: amount.replacingOccurrences(of: ",", with: "."),
            locale: Locale(identifier: "en_US_POSIX")) ?? 0
    }
}

/// Pick the pot for a transaction or tap, or split it across pots.
struct MovePotSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let item: Item
    var onDone: () async -> Void = {}

    private enum Mode: Hashable { case pot, split }

    @State private var mode: Mode = .pot
    @State private var selected: Int?
    @State private var parts: [PartDraft] = []
    @State private var saveRule = false
    @State private var matchAmount = false
    @State private var error: String?
    @State private var saving = false

    private var pots: [Pot] { model.pots?.pots ?? [] }

    private var left: Decimal {
        item.amount.value - parts.reduce(Decimal(0)) { $0 + $1.value }
    }

    private var splitProblem: String? {
        if parts.count < 2 { return "Choose at least two pots" }
        if parts.contains(where: { $0.potId == nil }) { return "Choose a pot for each part" }
        if Set(parts.compactMap(\.potId)).count != parts.count { return "Each pot can appear only once" }
        if left > 0 { return "\(Money(left).formatted) still to allocate" }
        if left < 0 { return "\(Money(-left).formatted) too much" }
        if parts.contains(where: { $0.value <= 0 }) { return "Give each part an amount, or remove it" }
        return nil
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    VStack(spacing: 2) {
                        Text(item.amount.formatted)
                            .font(.system(size: 40, weight: .semibold, design: .serif).monospacedDigit())
                            .foregroundStyle(item.isCredit ? BK.moneyIn : BK.ink)
                        Text([
                            ServerDate.parse(item.date)?.formatted(.dateTime.day().month()) ?? item.date,
                            item.merchant ?? item.description,
                        ].joined(separator: " · "))
                            .font(.subheadline)
                            .foregroundStyle(BK.ink2)
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity)
                    .listRowBackground(Color.clear)
                }
                if !item.isTap {
                    Section {
                        Picker("Allocate", selection: $mode) {
                            Text("One pot").tag(Mode.pot)
                            Text("Split across pots").tag(Mode.split)
                        }
                        .pickerStyle(.segmented)
                    }
                }
                if mode == .pot {
                    potSections
                } else {
                    splitSections
                }
                if let error {
                    Section { Text(error).foregroundStyle(BK.over).paperRow() }
                }
            }
            .paperList()
            .navigationTitle(mode == .split ? "Customise allocation" : "Move to pot")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await save() } }
                        .fontWeight(.semibold)
                        .disabled(saving || (mode == .pot ? selected == nil : splitProblem != nil))
                }
            }
            .onAppear(perform: start)
        }
        .presentationDetents([.medium, .large])
    }

    @ViewBuilder
    private var potSections: some View {
        Section("Pot") {
            ForEach(Array(pots.enumerated()), id: \.element.id) { index, pot in
                Button {
                    selected = pot.id
                } label: {
                    HStack(spacing: 10) {
                        PotKey(index: index)
                        Text(pot.name)
                            .fontWeight(selected == pot.id ? .semibold : .regular)
                            .foregroundStyle(BK.ink)
                        Spacer()
                        if selected == pot.id {
                            Image(systemName: "checkmark").foregroundStyle(BK.link)
                        }
                    }
                }
                .accessibilityAddTraits(selected == pot.id ? .isSelected : [])
                .paperRow()
            }
        }
        if item.isCredit && !item.isTap {
            Section {
                Group {
                    Toggle("Always use this pot for this payer", isOn: $saveRule)
                    if saveRule {
                        Toggle("Only when the amount is \(item.amount.formatted)", isOn: $matchAmount)
                    }
                }
                .tint(BK.act)
                .paperRow()
            } footer: {
                Text("Future payments from them go straight to this pot.")
            }
        }
    }

    @ViewBuilder
    private var splitSections: some View {
        Section {
            ForEach($parts) { $part in
                HStack {
                    PotKey(index: pots.firstIndex { $0.id == part.potId } ?? -1)
                    Picker("Pot", selection: $part.potId) {
                        Text("Choose a pot").tag(Int?.none)
                        ForEach(pots) { pot in
                            Text(pot.name).tag(Int?.some(pot.id))
                        }
                    }
                    .labelsHidden()
                    Spacer()
                    Text("£").foregroundStyle(.secondary)
                    TextField("0.00", text: $part.amount)
                        .keyboardType(.decimalPad)
                        .multilineTextAlignment(.trailing)
                        .monospacedDigit()
                        .frame(maxWidth: 90)
                }
            }
            .onDelete { offsets in
                if parts.count - offsets.count >= 2 { parts.remove(atOffsets: offsets) }
            }
            Button("Add a pot", systemImage: "plus") {
                let used = Set(parts.compactMap(\.potId))
                parts.append(
                    PartDraft(
                        potId: pots.first { !used.contains($0.id) }?.id,
                        amount: left > 0 ? "\(left)" : ""))
            }
            .disabled(parts.count >= pots.count)
        } header: {
            Text("Split \(item.amount.formatted)")
        } footer: {
            Text(splitProblem ?? "All allocated")
                .foregroundStyle(splitProblem == nil ? BK.moneyIn : BK.over)
        }
        if item.isSplit {
            Section {
                Button("Remove split", role: .destructive) {
                    Task { await removeSplit() }
                }
            } footer: {
                Text("The payment goes back to its usual pot, or to sort.")
            }
        }
    }

    private func start() {
        selected = item.potId
        if let splits = item.splits, !splits.isEmpty {
            mode = .split
            parts = splits.map { PartDraft(potId: $0.potId, amount: "\($0.amount.value)") }
        } else {
            let first = item.potId ?? pots.first?.id
            parts = [
                PartDraft(potId: first, amount: "\(item.amount.value)"),
                PartDraft(potId: pots.first { $0.id != first }?.id, amount: ""),
            ]
        }
    }

    private func save() async {
        saving = true
        defer { saving = false }
        do {
            if mode == .split {
                let split = parts.compactMap { part in
                    part.potId.map { Split(potId: $0, amount: Money(part.value)) }
                }
                try await model.split(item, parts: split)
            } else {
                try await model.move(item, to: selected, saveRule: saveRule, matchAmount: matchAmount)
            }
            await onDone()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func removeSplit() async {
        saving = true
        defer { saving = false }
        do {
            try await model.clearSplit(item)
            await onDone()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// Money in with no pot yet, and spending no rule recognised.
struct ToSortView: View {
    @Environment(AppModel.self) private var model
    @State private var moving: Item?

    var body: some View {
        List {
            if model.toSort.isEmpty {
                ContentUnavailableView(
                    "All sorted", systemImage: "checkmark.circle",
                    description: Text("Every payment this month has a pot."))
            } else {
                Section {
                    ForEach(model.toSort, id: \.uid) { item in
                        Button { moving = item } label: {
                            HStack {
                                ItemRow(item: item)
                                Image(systemName: "chevron.right")
                                    .font(.footnote.weight(.semibold))
                                    .foregroundStyle(BK.ink3)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .paperRow()
                    }
                } footer: {
                    Text("Tap a payment to choose its pot.")
                }
            }
        }
        .paperList()
        .navigationTitle("To sort")
        .refreshable { await model.load() }
        .sheet(item: $moving) { item in
            MovePotSheet(item: item)
        }
    }
}
