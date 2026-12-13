import SwiftUI

// UNTESTED: written on Windows without Xcode (rules v2 phase 6). Build it and
// check it against the web app's To review; see ios/README.md.

/// Rules v2 To review: every payment that isn't confirmed, from every month.
/// Spending is grouped by merchant (one Confirm per merchant); merchants that
/// are asked about every time come one payment at a time; money in last.
struct ToReviewView: View {
    @Environment(AppModel.self) private var model
    @State private var choosing: Choice?
    @State private var moving: Item?
    @State private var busy: String?
    @State private var error: String?

    /// What the category sheet is for.
    enum Choice: Identifiable {
        case group(ReviewGroup)
        case payment(ReviewItem, everyTime: Bool)

        var id: String {
            switch self {
            case .group(let g): "g\(g.merchantId)"
            case .payment(let i, _): "p\(i.uid)"
            }
        }
    }

    var body: some View {
        List {
            if let review = model.review {
                if !review.live {
                    ContentUnavailableView(
                        "Not switched on yet", systemImage: "gearshape.2",
                        description: Text("The server still uses the old rules. Restart it to switch."))
                } else if review.count == 0 {
                    ContentUnavailableView(
                        "All reviewed", systemImage: "checkmark.circle",
                        description: Text("Every payment has a confirmed category."))
                } else {
                    content(review)
                }
            } else {
                ContentUnavailableView(
                    "Can't load To review", systemImage: "exclamationmark.triangle",
                    description: Text("Pull to try again. Older servers only have To sort."))
            }
        }
        .navigationTitle("To review")
        .refreshable { await model.load() }
        .sheet(item: $choosing) { choice in
            CategorySheet(choice: choice)
        }
        .sheet(item: $moving) { item in
            MovePotSheet(item: item)
        }
        .alert("Couldn't save", isPresented: Binding(
            get: { error != nil }, set: { if !$0 { error = nil } })
        ) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(error ?? "")
        }
    }

    @ViewBuilder
    private func content(_ review: ReviewResponse) -> some View {
        Section {
            VStack(alignment: .leading, spacing: 4) {
                Text("\(review.unconfirmedSpend.formatted) of spending is unconfirmed")
                    .font(.headline)
                Text("\(review.count) payment\(review.count == 1 ? "" : "s") to review. "
                     + "Budgets count them as To review until you confirm them.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        if !review.groups.isEmpty {
            Section("Spending") {
                ForEach(review.groups) { group in
                    GroupRow(
                        group: group,
                        busy: busy == "g\(group.merchantId)",
                        onConfirm: { confirm(group) },
                        onChange: { choosing = .group(group) },
                        onItem: { open($0, everyTime: false) })
                }
            }
        }
        if !review.each.isEmpty {
            Section {
                ForEach(review.each, id: \.uid) { item in
                    PaymentRow(
                        item: item,
                        busy: busy == item.uid,
                        onConfirm: { confirm(item) },
                        onChange: { open(item, everyTime: true) },
                        onPot: item.isTap ? nil : { moving = item.asItem })
                }
            } header: {
                Text("Asked about every time")
            } footer: {
                Text("These sell all sorts, so each payment is asked about. Split one across pots with Pot.")
            }
        }
        if !review.moneyIn.isEmpty {
            Section("Money in") {
                ForEach(review.moneyIn, id: \.uid) { item in
                    PaymentRow(
                        item: item,
                        busy: busy == item.uid,
                        onConfirm: { confirm(item) },
                        onChange: { open(item, everyTime: false) },
                        onPot: nil)
                }
            }
        }
    }

    /// Taps get a pot, not a category: the bank's own record gets the category.
    private func open(_ item: ReviewItem, everyTime: Bool) {
        if item.isTap {
            moving = item.asItem
        } else {
            choosing = .payment(item, everyTime: everyTime)
        }
    }

    private func confirm(_ group: ReviewGroup) {
        guard let cid = group.suggestedCategoryId else {
            choosing = .group(group)
            return
        }
        run("g\(group.merchantId)") { try await model.confirmGroup(group, categoryID: cid) }
    }

    private func confirm(_ item: ReviewItem) {
        guard item.suggestedCategoryId != nil, !item.isTap else {
            open(item, everyTime: false)
            return
        }
        run(item.uid) { try await model.confirmPayment(item) }
    }

    private func run(_ key: String, _ action: @escaping () async throws -> Void) {
        busy = key
        Task {
            defer { busy = nil }
            do { try await action() } catch { self.error = error.localizedDescription }
        }
    }
}

/// One merchant's waiting spending: Confirm its suggestion, or Change.
private struct GroupRow: View {
    let group: ReviewGroup
    let busy: Bool
    let onConfirm: () -> Void
    let onChange: () -> Void
    let onItem: (ReviewItem) -> Void
    @State private var open = false

    var body: some View {
        DisclosureGroup(isExpanded: $open) {
            ForEach(group.items, id: \.uid) { item in
                Button { onItem(item) } label: {
                    ReviewItemLine(item: item)
                }
                .buttonStyle(.plain)
            }
        } label: {
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline) {
                    Text(group.name).font(.body).lineLimit(1)
                    Spacer()
                    Text(group.total.formatted).font(.body.monospacedDigit())
                }
                Text("\(group.count) payment\(group.count == 1 ? "" : "s") · \(group.why)")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
                HStack {
                    if let name = group.suggestedCategory {
                        Button(busy ? "Saving…" : "\(name) ✓", action: onConfirm)
                            .buttonStyle(.borderedProminent)
                    }
                    Button(group.suggestedCategory == nil ? "Choose category" : "Change", action: onChange)
                        .buttonStyle(.bordered)
                }
                .controlSize(.small)
                .disabled(busy)
            }
        }
    }
}

/// A payment on its own: Confirm, Change, and (for spending) Pot.
private struct PaymentRow: View {
    let item: ReviewItem
    let busy: Bool
    let onConfirm: () -> Void
    let onChange: () -> Void
    let onPot: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ReviewItemLine(item: item)
            Text(item.why)
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(2)
            HStack {
                if let name = item.suggestedCategory, !item.isTap {
                    Button(busy ? "Saving…" : "\(name) ✓", action: onConfirm)
                        .buttonStyle(.borderedProminent)
                }
                Button(item.isTap ? "Choose pot" : (item.suggestedCategory == nil ? "Choose category" : "Change"),
                       action: onChange)
                    .buttonStyle(.bordered)
                if let onPot {
                    Button("Pot", action: onPot).buttonStyle(.bordered)
                }
            }
            .controlSize(.small)
            .disabled(busy)
        }
    }
}

private struct ReviewItemLine: View {
    let item: ReviewItem

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(item.merchant ?? item.description).lineLimit(1)
                HStack(spacing: 6) {
                    Text(ServerDate.parse(item.date)?.formatted(.dateTime.day().month()) ?? item.date)
                    if item.isTap {
                        Text("Apple Pay")
                    } else if item.status == "pending" {
                        Text("Pending")
                    }
                    if let origin = item.origin, origin != "bank", !item.isTap {
                        Text(origin)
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
    }
}

private struct ScopeOption: Hashable {
    let scope: LabelScope
    let label: String
}

/// Choose a category, and how far it reaches.
private struct CategorySheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let choice: ToReviewView.Choice

    @State private var categoryID: Int?
    @State private var scope: LabelScope = .one
    @State private var saving = false
    @State private var error: String?
    @State private var offerEveryTime = false

    private var isCredit: Bool {
        if case .payment(let item, _) = choice { return item.isCredit }
        return false
    }

    private var title: String {
        switch choice {
        case .group(let g): g.name
        case .payment(let i, _): i.merchant ?? i.description
        }
    }

    /// Spending: just this one or this and future. Money in: also "only when
    /// it's £X". Merchants asked about every time: just this one.
    private var scopes: [ScopeOption] {
        guard case .payment(let item, let everyTime) = choice else { return [] }
        if everyTime { return [] }
        if item.isCredit {
            return [
                ScopeOption(scope: .one, label: "Just this one"),
                ScopeOption(scope: .payerAmount, label: "Only when it's \(item.amount.formatted)"),
                ScopeOption(scope: .future, label: "Always for this payer"),
            ]
        }
        return [
            ScopeOption(scope: .one, label: "Just this one"),
            ScopeOption(scope: .future, label: "This and future"),
        ]
    }

    var body: some View {
        NavigationStack {
            Form {
                if case .group(let g) = choice {
                    Section {
                        Text("\(g.name)'s usual category from now on: its \(g.count) waiting "
                             + "payment\(g.count == 1 ? "" : "s") and future ones.")
                            .font(.callout)
                            .foregroundStyle(.secondary)
                    }
                }
                if !scopes.isEmpty {
                    Section("How far") {
                        Picker("How far", selection: $scope) {
                            ForEach(scopes, id: \.scope) { Text($0.label).tag($0.scope) }
                        }
                        .pickerStyle(.inline)
                        .labelsHidden()
                    }
                }
                Section("Category") {
                    ForEach(model.categories.filter { $0.fits(isCredit: isCredit) }) { cat in
                        Button {
                            categoryID = cat.id
                        } label: {
                            HStack {
                                Text(cat.name).foregroundStyle(Color.primary)
                                Spacer()
                                if categoryID == cat.id {
                                    Image(systemName: "checkmark").foregroundStyle(.tint)
                                }
                            }
                        }
                    }
                }
                if case .payment(let item, false) = choice, !item.isCredit, let mid = item.merchantId {
                    Section {
                        Button("Ask me about every payment from \(title)") {
                            Task { await askEveryTime(mid) }
                        }
                    } footer: {
                        Text("For shops that sell all sorts: no usual category, each payment waits here.")
                    }
                }
                if let error {
                    Section { Text(error).foregroundStyle(.red) }
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(saving ? "Saving…" : "Save") { Task { await save() } }
                        .disabled(saving || categoryID == nil)
                }
            }
            .onAppear(perform: start)
            .alert("Ask every time?", isPresented: $offerEveryTime) {
                Button("Ask every time") {
                    if case .payment(let item, _) = choice, let mid = item.merchantId {
                        Task { await askEveryTime(mid) }
                    }
                }
                Button("Not now", role: .cancel) { dismiss() }
            } message: {
                Text("You've given \(title) several different categories. Ask about each payment instead?")
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func start() {
        switch choice {
        case .group(let g): categoryID = g.suggestedCategoryId
        case .payment(let i, _): categoryID = i.suggestedCategoryId
        }
    }

    private func save() async {
        guard let categoryID else { return }
        saving = true
        defer { saving = false }
        do {
            switch choice {
            case .group(let g):
                try await model.confirmGroup(g, categoryID: categoryID)
                dismiss()
            case .payment(let item, _):
                let suggest = try await model.label(item, categoryID: categoryID, scope: scope)
                if suggest { offerEveryTime = true } else { dismiss() }
            }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func askEveryTime(_ merchantID: Int) async {
        do {
            try await model.alwaysReview(merchantID: merchantID)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
