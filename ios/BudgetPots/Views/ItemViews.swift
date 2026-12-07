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
        List {
            Section {
                PotRow(pot: current, monthFraction: model.pots?.monthFraction ?? 0)
            }
            if let error {
                Section { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.orange) }
            }
            Section(items.isEmpty ? "Nothing yet this month" : "This month") {
                ForEach(items, id: \.uid) { item in
                    ItemRow(item: item)
                        .contentShape(Rectangle())
                        .onTapGesture { moving = item }
                        .swipeActions(edge: .trailing) {
                            if item.isTap {
                                Button(role: .destructive) {
                                    Task { await delete(item) }
                                } label: {
                                    Label("Remove", systemImage: "trash")
                                }
                            }
                            Button {
                                moving = item
                            } label: {
                                Label("Move", systemImage: "arrow.right.circle")
                            }
                            .tint(.blue)
                        }
                }
            }
        }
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

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 3) {
                Text(item.merchant ?? item.description)
                    .font(.body)
                    .lineLimit(1)
                HStack(spacing: 6) {
                    Text(ServerDate.parse(item.date)?.formatted(.dateTime.day().month()) ?? item.date)
                    if item.isTap {
                        Text("Apple Pay · \(item.cardName ?? "card")")
                    } else if item.status == "pending" {
                        Text("Pending")
                    }
                    if let category = item.category {
                        Text(category)
                    }
                }
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
            }
            Spacer()
            Text((item.isCredit ? "+" : "") + item.amount.formatted)
                .font(.body.monospacedDigit())
                .foregroundStyle(item.isCredit ? Color.green : Color.primary)
        }
        .opacity(item.isTap || item.status == "pending" ? 0.75 : 1)
    }
}

/// Pick the pot for a transaction or tap.
struct MovePotSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let item: Item
    var onDone: () async -> Void = {}

    @State private var selected: Int?
    @State private var saveRule = false
    @State private var matchAmount = false
    @State private var error: String?
    @State private var saving = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    ItemRow(item: item)
                }
                Section("Pot") {
                    ForEach(model.pots?.pots ?? []) { pot in
                        Button {
                            selected = pot.id
                        } label: {
                            HStack {
                                Text(pot.name).foregroundStyle(Color.primary)
                                Spacer()
                                if selected == pot.id {
                                    Image(systemName: "checkmark").foregroundStyle(.tint)
                                }
                            }
                        }
                    }
                }
                if item.isCredit && !item.isTap {
                    Section {
                        Toggle("Always use this pot for this payer", isOn: $saveRule)
                        if saveRule {
                            Toggle("Only when the amount is \(item.amount.formatted)", isOn: $matchAmount)
                        }
                    } footer: {
                        Text("Future payments from them go straight to this pot.")
                    }
                }
                if let error {
                    Section { Text(error).foregroundStyle(.red) }
                }
            }
            .navigationTitle("Move to pot")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await save() } }
                        .disabled(selected == nil || saving)
                }
            }
            .onAppear { selected = item.potId }
        }
        .presentationDetents([.medium, .large])
    }

    private func save() async {
        saving = true
        defer { saving = false }
        do {
            try await model.move(item, to: selected, saveRule: saveRule, matchAmount: matchAmount)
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
                        ItemRow(item: item)
                            .contentShape(Rectangle())
                            .onTapGesture { moving = item }
                    }
                } footer: {
                    Text("Tap a payment to choose its pot.")
                }
            }
        }
        .navigationTitle("To sort")
        .refreshable { await model.load() }
        .sheet(item: $moving) { item in
            MovePotSheet(item: item)
        }
    }
}
