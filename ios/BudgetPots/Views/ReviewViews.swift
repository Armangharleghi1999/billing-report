import SwiftUI

// UNTESTED: written on Windows without Xcode (Banknote redesign, step 6). Build it
// and check it against the web app's To review; see ios/README.md.

/// To review: every payment that isn't confirmed, from every month.
/// Out: spending grouped by merchant, one Confirm each. Asked every time: one
/// payment at a time, with a split across pots. In: money in. Apple Pay: taps,
/// which get a pot (the bank's own record gets the category).
struct ToReviewView: View {
    @Environment(AppModel.self) private var model
    @State private var choosing: Choice?
    @State private var everyTime: ReviewItem?
    @State private var moving: Item?
    @State private var busy: String?
    @State private var error: String?

    /// What the category sheet is for.
    enum Choice: Identifiable {
        case group(ReviewGroup)
        case payment(ReviewItem)

        var id: String {
            switch self {
            case .group(let g): "g\(g.merchantId)"
            case .payment(let i): "p\(i.uid)"
            }
        }
    }

    private var canConfirmAll: Bool {
        model.review?.groups.contains { $0.suggestedCategoryId != nil } ?? false
    }

    var body: some View {
        List {
            if let review = model.review {
                if !review.live {
                    ContentUnavailableView(
                        "Not switched on yet", systemImage: "gearshape.2",
                        description: Text("The server still uses the old rules. Restart it to switch."))
                        .listRowBackground(Color.clear)
                } else if review.count == 0 {
                    ContentUnavailableView(
                        "All reviewed", systemImage: "checkmark.seal",
                        description: Text("Every payment has a confirmed category."))
                        .listRowBackground(Color.clear)
                } else {
                    content(review)
                }
            } else {
                ContentUnavailableView(
                    "Can't load To review", systemImage: "exclamationmark.triangle",
                    description: Text("Pull to try again. Older servers only have To sort."))
                    .listRowBackground(Color.clear)
            }
        }
        .paperList()
        .navigationTitle("To review")
        .toolbar {
            if canConfirmAll {
                ToolbarItem(placement: .primaryAction) {
                    Button(busy == "all" ? "Confirming…" : "Confirm all") {
                        run("all") { try await model.confirmAllGroups() }
                    }
                    .disabled(busy != nil)
                }
            }
        }
        .refreshable { await model.load() }
        .sheet(item: $choosing) { choice in
            CategorySheet(choice: choice)
        }
        .sheet(item: $everyTime) { item in
            EveryTimeSheet(item: item)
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
        let asked = review.each.filter { !$0.isTap }
        let taps = review.each.filter(\.isTap)

        Section {
            VStack(alignment: .leading, spacing: 3) {
                Text("\(review.unconfirmedSpend.formatted) of spending is unconfirmed")
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(BK.ink)
                Text("\(review.count) payment\(review.count == 1 ? "" : "s"). "
                     + "Budgets count them as To review until you confirm them.")
                    .font(.footnote)
                    .foregroundStyle(BK.ink2)
            }
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 4, trailing: 20))
        }

        if !review.groups.isEmpty {
            Section("Out") {
                ForEach(review.groups) { group in
                    ReviewCell(
                        name: group.name,
                        figure: group.total.formatted,
                        meta: "\(group.count) payment\(group.count == 1 ? "" : "s") · \(day(group.latest))",
                        why: group.why,
                        tag: categoryTag(group.suggestedCategoryId, group.suggestedCategory),
                        busy: busy == "g\(group.merchantId)",
                        onConfirm: group.suggestedCategoryId == nil ? nil : { confirm(group) },
                        onOpen: { choosing = .group(group) })
                    .paperRow()
                }
            }
        }
        if !asked.isEmpty {
            Section {
                ForEach(asked, id: \.uid) { item in
                    ReviewCell(
                        name: item.merchant ?? item.description,
                        figure: item.amount.formatted,
                        meta: meta(item),
                        why: nil,
                        tag: categoryTag(item.suggestedCategoryId, item.suggestedCategory),
                        busy: busy == item.uid,
                        onConfirm: item.suggestedCategoryId == nil ? nil : { confirm(item) },
                        onOpen: { everyTime = item })
                    .paperRow()
                    .swipeActions(edge: .trailing) {
                        Button("Pot") { moving = item.asItem }.tint(BK.act)
                    }
                }
            } header: {
                Text("Asked every time")
            } footer: {
                Text("These sell all sorts, so each payment is asked about. Tap one to split it across pots.")
            }
        }
        if !review.moneyIn.isEmpty {
            Section("In") {
                ForEach(review.moneyIn, id: \.uid) { item in
                    ReviewCell(
                        name: item.merchant ?? item.description,
                        figure: "+" + item.amount.formatted,
                        meta: "\(day(item.date)) · \(item.why)",
                        why: nil,
                        tag: categoryTag(item.suggestedCategoryId, item.suggestedCategory),
                        moneyIn: true,
                        busy: busy == item.uid,
                        onConfirm: item.suggestedCategoryId == nil ? nil : { confirm(item) },
                        onOpen: { choosing = .payment(item) })
                    .paperRow()
                }
            }
        }
        if !taps.isEmpty {
            Section {
                ForEach(taps, id: \.uid) { item in
                    ReviewCell(
                        name: item.merchant ?? item.description,
                        figure: item.amount.formatted,
                        meta: meta(item),
                        why: nil,
                        tag: CategoryTag(
                            name: model.potName(item.potId) ?? "Choose a pot",
                            potIndex: model.potIndex(item.potId),
                            chosen: item.potId != nil),
                        busy: false,
                        onConfirm: nil,
                        onOpen: { moving = item.asItem })
                    .paperRow()
                }
            } header: {
                Text("Apple Pay")
            } footer: {
                Text("A tap waits here until the bank's record of it arrives.")
            }
        }
    }

    private func categoryTag(_ id: Int?, _ name: String?) -> CategoryTag {
        CategoryTag(
            name: name ?? "Choose a category",
            potIndex: model.potIndex(model.potID(forCategory: id)),
            chosen: name != nil)
    }

    private func day(_ date: String) -> String {
        ServerDate.parse(date)?.formatted(.dateTime.day().month()) ?? date
    }

    private func meta(_ item: ReviewItem) -> String {
        var bits = [day(item.date)]
        if item.isTap {
            bits.append("Apple Pay")
        } else if item.status == "pending" {
            bits.append("Pending")
        }
        if let origin = item.origin, origin != "bank", !item.isTap {
            bits.append(origin)
        }
        return bits.joined(separator: " · ")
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
            choosing = .payment(item)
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

/// The category a payment will get, keyed by the pot it lands in. Unchosen: a dashed key.
struct CategoryTag: View {
    let name: String
    let potIndex: Int
    let chosen: Bool

    var body: some View {
        HStack(spacing: 6) {
            PotKey(index: chosen ? potIndex : -1, size: 9)
            Text(name)
                .font(.subheadline.weight(chosen ? .semibold : .regular))
                .foregroundStyle(chosen ? BK.ink : BK.ink3)
                .lineLimit(1)
        }
    }
}

/// One row of To review: name and figure, a meta line, the category it will get,
/// and Confirm. Tapping the row opens the choice.
private struct ReviewCell: View {
    let name: String
    let figure: String
    let meta: String
    let why: String?
    let tag: CategoryTag
    var moneyIn = false
    let busy: Bool
    let onConfirm: (() -> Void)?
    let onOpen: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button(action: onOpen) {
                VStack(alignment: .leading, spacing: 3) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(name)
                            .font(.system(.body, design: .serif).weight(.semibold))
                            .foregroundStyle(BK.ink)
                            .lineLimit(1)
                        Spacer(minLength: 8)
                        Text(figure)
                            .font(.system(.body, design: .serif).weight(.semibold).monospacedDigit())
                            .foregroundStyle(moneyIn ? BK.moneyIn : BK.ink)
                    }
                    Text(meta)
                        .font(.footnote)
                        .foregroundStyle(BK.ink2)
                        .lineLimit(1)
                    if let why, !why.isEmpty {
                        Text(why)
                            .font(.footnote)
                            .foregroundStyle(BK.ink3)
                            .lineLimit(2)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            HStack {
                Button(action: onOpen) { tag }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Category: \(tag.name). Change")
                Spacer()
                if let onConfirm {
                    Button(action: onConfirm) {
                        Group {
                            if busy {
                                ProgressView().tint(BK.actInk)
                            } else {
                                Text("Confirm")
                            }
                        }
                        .font(.subheadline.weight(.semibold))
                        .frame(minWidth: 76, minHeight: 32)
                        .padding(.horizontal, 6)
                        .background(BK.act, in: Capsule())
                        .foregroundStyle(BK.actInk)
                    }
                    .buttonStyle(.plain)
                    .disabled(busy)
                    .accessibilityLabel("Confirm \(tag.name) for \(name)")
                }
            }
        }
        .padding(.vertical, 4)
    }
}

/// The figure at the top of a sheet: big serif amount, the date and where it came from.
private struct SheetFigure: View {
    let figure: String
    let sub: String
    var moneyIn = false

    var body: some View {
        VStack(spacing: 4) {
            Text(figure)
                .font(.system(size: 40, weight: .semibold, design: .serif).monospacedDigit())
                .foregroundStyle(moneyIn ? BK.moneyIn : BK.ink)
                .minimumScaleFactor(0.6)
                .lineLimit(1)
            Text(sub)
                .font(.footnote)
                .foregroundStyle(BK.ink2)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 8, trailing: 16))
    }
}

private struct ScopeOption: Hashable {
    let scope: LabelScope
    let label: String
}

/// Choose a category, and how far it reaches. A sheet of its own; a group's
/// payments can be opened one at a time inside it.
private struct CategorySheet: View {
    @Environment(\.dismiss) private var dismiss
    let choice: ToReviewView.Choice

    var body: some View {
        NavigationStack {
            CategoryForm(choice: choice, isRoot: true, close: { dismiss() })
        }
        .presentationDetents([.large])
        .presentationBackground(BK.paper)
    }
}

private struct CategoryForm: View {
    @Environment(AppModel.self) private var model
    let choice: ToReviewView.Choice
    let isRoot: Bool
    let close: () -> Void

    @State private var categoryID: Int?
    @State private var scope: LabelScope = .future
    @State private var saving = false
    @State private var error: String?
    @State private var offerEveryTime = false

    private var isCredit: Bool {
        if case .payment(let item) = choice { return item.isCredit }
        return false
    }

    private var title: String {
        switch choice {
        case .group(let g): g.name
        case .payment(let i): i.merchant ?? i.description
        }
    }

    private var merchantID: Int? {
        switch choice {
        case .group(let g): g.merchantId
        case .payment(let i): i.merchantId
        }
    }

    /// Spending: just this one or this and future. Money in: also "only when
    /// it's £X". A group is always this and future.
    private var scopes: [ScopeOption] {
        guard case .payment(let item) = choice else { return [] }
        if item.isCredit {
            return [
                ScopeOption(scope: .one, label: "Just this one"),
                ScopeOption(scope: .payerAmount, label: "Only when it's \(item.amount.formatted)"),
                ScopeOption(scope: .future, label: "Always for this payer"),
            ]
        }
        return [
            ScopeOption(scope: .one, label: "Just this one"),
            ScopeOption(scope: .future, label: "This and future payments"),
        ]
    }

    private var categories: [LabelCategory] {
        model.categories.filter { $0.fits(isCredit: isCredit) }
    }

    var body: some View {
        List {
            switch choice {
            case .group(let g):
                SheetFigure(
                    figure: g.total.formatted,
                    sub: "\(g.count) payment\(g.count == 1 ? "" : "s") · its usual category from now on")
            case .payment(let item):
                SheetFigure(
                    figure: (item.isCredit ? "+" : "") + item.amount.formatted,
                    sub: ServerDate.parse(item.date)?.formatted(.dateTime.day().month().year()) ?? item.date,
                    moneyIn: item.isCredit)
            }

            if !scopes.isEmpty {
                Section("How far") {
                    ForEach(scopes, id: \.scope) { option in
                        Button {
                            scope = option.scope
                        } label: {
                            HStack {
                                Text(option.label).foregroundStyle(BK.ink)
                                Spacer()
                                if scope == option.scope {
                                    Image(systemName: "checkmark")
                                        .fontWeight(.semibold)
                                        .foregroundStyle(BK.link)
                                }
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(scope == option.scope ? .isSelected : [])
                        .paperRow()
                    }
                }
            }

            Section("Category") {
                ForEach(categories) { cat in
                    Button {
                        categoryID = cat.id
                    } label: {
                        HStack(spacing: 12) {
                            PotKey(index: model.potIndex(model.potID(forCategory: cat.id)))
                            VStack(alignment: .leading, spacing: 1) {
                                Text(cat.name)
                                    .fontWeight(categoryID == cat.id ? .semibold : .regular)
                                    .foregroundStyle(BK.ink)
                                if let pot = model.potName(model.potID(forCategory: cat.id)) {
                                    Text(pot).font(.caption).foregroundStyle(BK.ink3)
                                }
                            }
                            Spacer()
                            if categoryID == cat.id {
                                Image(systemName: "checkmark")
                                    .fontWeight(.semibold)
                                    .foregroundStyle(BK.link)
                            }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(categoryID == cat.id ? .isSelected : [])
                    .paperRow()
                }
            }

            if case .group(let g) = choice, g.items.count > 1 {
                Section {
                    ForEach(g.items, id: \.uid) { item in
                        NavigationLink(value: item) {
                            HStack {
                                Text(ServerDate.parse(item.date)?.formatted(.dateTime.day().month()) ?? item.date)
                                    .foregroundStyle(BK.ink)
                                Spacer()
                                Text(item.amount.formatted)
                                    .monospacedDigit()
                                    .foregroundStyle(BK.ink2)
                            }
                        }
                        .paperRow()
                    }
                } header: {
                    Text("Payments")
                } footer: {
                    Text("Open one to give it a different category on its own.")
                }
            }

            if !isCredit, let mid = merchantID, isAskable {
                Section {
                    Button("Ask about every \(title) payment") {
                        Task { await askEveryTime(mid) }
                    }
                    .foregroundStyle(BK.link)
                    .paperRow()
                } footer: {
                    Text("For shops that sell all sorts: no usual category, each payment waits here.")
                }
            }

            if let error {
                Section { Text(error).foregroundStyle(BK.over).paperRow() }
            }
        }
        .paperList()
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(for: ReviewItem.self) { item in
            CategoryForm(choice: .payment(item), isRoot: false, close: close)
        }
        .toolbar {
            if isRoot {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", action: close)
                }
            }
            ToolbarItem(placement: .confirmationAction) {
                Button(saving ? "Saving…" : "Save") { Task { await save() } }
                    .fontWeight(.semibold)
                    .disabled(saving || categoryID == nil)
            }
        }
        .onAppear(perform: start)
        .alert("Ask every time?", isPresented: $offerEveryTime) {
            Button("Not now", role: .cancel, action: close)
            Button("Ask every time") {
                if let mid = merchantID {
                    Task { await askEveryTime(mid) }
                }
            }
        } message: {
            Text("You've given \(title) several different categories. Ask about each payment instead?")
        }
    }

    /// A payment opened from inside a group belongs to that group's merchant,
    /// so only the group itself offers "ask about every payment".
    private var isAskable: Bool { isRoot }

    private func start() {
        switch choice {
        case .group(let g): categoryID = g.suggestedCategoryId
        case .payment(let i):
            categoryID = i.suggestedCategoryId
            scope = i.isCredit ? .one : (isRoot ? .future : .one)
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
                close()
            case .payment(let item):
                let suggest = try await model.label(item, categoryID: categoryID, scope: scope)
                if suggest && merchantID != nil { offerEveryTime = true } else { close() }
            }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func askEveryTime(_ merchantID: Int) async {
        do {
            try await model.alwaysReview(merchantID: merchantID)
            close()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// A payment from a merchant that's asked about every time: pick its category,
/// or split it across pots by percentage, and keep the split for next time.
private struct EveryTimeSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let item: ReviewItem

    struct Part: Identifiable {
        let id = UUID()
        var potId: Int?
        var percent: String
        var value: Int { Int(percent.trimmingCharacters(in: .whitespaces)) ?? 0 }
    }

    @State private var categoryID: Int?
    @State private var splitting = false
    @State private var parts: [Part] = []
    @State private var keepSplit = false
    @State private var saving = false
    @State private var error: String?

    private var name: String { item.merchant ?? item.description }
    private var pots: [Pot] { model.pots?.pots ?? [] }
    private var total: Int { parts.reduce(0) { $0 + $1.value } }

    /// The suggestion first, then the first few spending categories; the chosen
    /// one is always among the chips.
    private var chips: [LabelCategory] {
        let fit = model.categories.filter { $0.fits(isCredit: false) }
        var ids: [Int] = []
        for id in [item.suggestedCategoryId, categoryID].compactMap({ $0 }) where !ids.contains(id) {
            ids.append(id)
        }
        for cat in fit where ids.count < 3 && !ids.contains(cat.id) { ids.append(cat.id) }
        return ids.compactMap { id in fit.first { $0.id == id } }
    }

    private var splitProblem: String? {
        if parts.contains(where: { $0.potId == nil }) { return "Choose a pot for every part." }
        if Set(parts.compactMap(\.potId)).count != parts.count { return "Each pot once." }
        if parts.contains(where: { $0.value <= 0 }) { return "Every part needs a percentage." }
        if total != 100 { return "\(100 - total)% left to allocate" }
        return nil
    }

    private var canSave: Bool {
        if saving { return false }
        if splitting { return splitProblem == nil }
        return categoryID != nil
    }

    var body: some View {
        NavigationStack {
            List {
                SheetFigure(
                    figure: item.amount.formatted,
                    sub: (ServerDate.parse(item.date)?.formatted(.dateTime.day().month()) ?? item.date)
                        + (item.origin.map { $0 == "bank" ? "" : " · \($0)" } ?? ""))

                Section("Category") {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(chips) { cat in
                                Chip(title: cat.name, on: categoryID == cat.id) { categoryID = cat.id }
                            }
                            Menu {
                                ForEach(model.categories.filter { $0.fits(isCredit: false) }) { cat in
                                    Button(cat.name) { categoryID = cat.id }
                                }
                            } label: {
                                Chip(title: "More", on: false, action: nil)
                            }
                        }
                        .padding(.vertical, 2)
                    }
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
                }

                Section {
                    Toggle("Split across pots", isOn: $splitting.animation(reduceMotion ? nil : BKMotion.bar))
                        .tint(BK.act)
                        .paperRow()
                    if splitting {
                        ForEach($parts) { $part in
                            HStack(spacing: 12) {
                                PotKey(index: model.potIndex(part.potId))
                                VStack(alignment: .leading, spacing: 1) {
                                    Picker("Pot", selection: $part.potId) {
                                        Text("Choose a pot").tag(Int?.none)
                                        ForEach(pots) { pot in
                                            Text(pot.name).tag(Int?.some(pot.id))
                                        }
                                    }
                                    .labelsHidden()
                                    .pickerStyle(.menu)
                                    .tint(BK.ink)
                                    Text(Money(amount(for: part.value)).formatted)
                                        .font(.caption)
                                        .foregroundStyle(BK.ink3)
                                        .padding(.leading, 12)
                                }
                                Spacer()
                                HStack(spacing: 2) {
                                    TextField("0", text: $part.percent)
                                        .keyboardType(.numberPad)
                                        .multilineTextAlignment(.trailing)
                                        .monospacedDigit()
                                        .frame(width: 44)
                                    Text("%").foregroundStyle(BK.ink3)
                                }
                                .padding(.horizontal, 8)
                                .padding(.vertical, 4)
                                .background(BK.selected, in: RoundedRectangle(cornerRadius: 8))
                                .accessibilityElement(children: .combine)
                                .accessibilityLabel("Percent for \(model.potName(part.potId) ?? "this part")")
                            }
                            .paperRow()
                        }
                        .onDelete { offsets in
                            if parts.count - offsets.count >= 2 { parts.remove(atOffsets: offsets) }
                        }
                        HStack {
                            Button("Add a part", systemImage: "plus") {
                                let used = Set(parts.compactMap(\.potId))
                                parts.append(Part(
                                    potId: pots.first { !used.contains($0.id) }?.id,
                                    percent: total < 100 ? "\(100 - total)" : ""))
                            }
                            .foregroundStyle(BK.link)
                            .disabled(parts.count >= pots.count)
                            Spacer()
                            if let splitProblem {
                                Text(splitProblem).font(.footnote).foregroundStyle(BK.over)
                            } else {
                                Label("100%", systemImage: "checkmark")
                                    .font(.footnote.weight(.semibold))
                                    .foregroundStyle(BK.moneyIn)
                            }
                        }
                        .paperRow()
                    }
                } footer: {
                    if splitting {
                        Text("Amounts are worked out from the percentages; the last part takes any odd penny.")
                    }
                }

                if splitting, item.merchantId != nil {
                    Section {
                        Toggle("Always split \(name) this way", isOn: $keepSplit)
                            .tint(BK.act)
                            .paperRow()
                    } footer: {
                        Text("Stops asking for \(name).")
                    }
                }

                if let error {
                    Section { Text(error).foregroundStyle(BK.over).paperRow() }
                }
            }
            .paperList()
            .navigationTitle(name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(saving ? "Saving…" : "Save") { Task { await save() } }
                        .fontWeight(.semibold)
                        .disabled(!canSave)
                }
            }
            .onAppear(perform: start)
        }
        .presentationDetents([.large])
        .presentationBackground(BK.paper)
    }

    private func start() {
        categoryID = item.suggestedCategoryId
        let first = model.potID(forCategory: item.suggestedCategoryId) ?? item.potId ?? pots.first?.id
        parts = [
            Part(potId: first, percent: "50"),
            Part(potId: pots.first { $0.id != first }?.id, percent: "50"),
        ]
    }

    /// A part's share of the payment, to the penny.
    private func amount(for percent: Int) -> Decimal {
        roundPence(item.amount.value * Decimal(percent) / 100)
    }

    private func roundPence(_ value: Decimal) -> Decimal {
        var source = value
        var result = Decimal()
        NSDecimalRound(&result, &source, 2, .plain)
        return result
    }

    /// Each part rounded to the penny; the last part takes what's left, so the
    /// parts always add up to the payment.
    private func splitAmounts() -> [Split] {
        var given: Decimal = 0
        var out: [Split] = []
        for (i, part) in parts.enumerated() {
            guard let potId = part.potId else { continue }
            let value = i == parts.count - 1 ? item.amount.value - given : amount(for: part.value)
            given += value
            out.append(Split(potId: potId, amount: Money(value)))
        }
        return out
    }

    private func save() async {
        saving = true
        defer { saving = false }
        do {
            if let categoryID {
                _ = try await model.label(item, categoryID: categoryID, scope: .one)
            }
            if splitting {
                try await model.split(item.asItem, parts: splitAmounts())
                if keepSplit, let mid = item.merchantId {
                    try await model.saveSplitRule(
                        merchantID: mid,
                        parts: parts.compactMap { p in p.potId.map { (potID: $0, percent: p.value) } })
                }
            }
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// A category chip: filled when chosen.
private struct Chip: View {
    let title: String
    let on: Bool
    let action: (() -> Void)?

    var body: some View {
        if let action {
            Button(action: action) { label }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
        } else {
            label
        }
    }

    private var label: some View {
        Text(title)
            .font(.subheadline.weight(on ? .semibold : .regular))
            .padding(.horizontal, 14)
            .frame(minHeight: 34)
            .foregroundStyle(on ? BK.actInk : BK.ink)
            .background(on ? BK.act : BK.paperCell, in: Capsule())
            .overlay(Capsule().strokeBorder(on ? Color.clear : BK.hair))
    }
}
