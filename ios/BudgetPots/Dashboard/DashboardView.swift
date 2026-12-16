import SwiftUI

// UNTESTED: written on Windows without Xcode (iPhone Dashboard).

/// The Dashboard tab: the web Dashboard's cards in the same order, one column.
/// Each chart draws in the first time it scrolls into view and springs to new
/// figures when the months, the pot or the category change.
struct DashboardView: View {
    @Environment(AppModel.self) private var model
    @State private var store = DashboardStore()
    /// The pot chosen under Each month; nil starts on the pot that moves most.
    @State private var picked: Int?
    @State private var shown: Set<DashGraph> = Set(DashGraph.allCases)
    @State private var choosingDates = false

    var body: some View {
        NavigationStack {
            content
                .navigationTitle("Dashboard")
                .toolbar { toolbar }
                .background(BK.paper)
                .sheet(isPresented: $choosingDates) {
                    DateRangeSheet(store: store)
                        .presentationDetents([.medium])
                }
        }
        .onAppear { shown = Set(DashGraph.allCases.filter(\.isShown)) }
        .task(id: "\(store.startDate)|\(store.endDate)|\(model.isConfigured)|\(potsKey)") { await load() }
    }

    /// The pots' order, budgets and last sync: a change to any of them loads again, so
    /// pot colours, budget lines and new payments follow Pots.
    private var potsKey: String {
        guard let p = model.pots else { return "" }
        return "\(p.pots.map(\.id))|\(p.totalBudget.value)|\(p.lastSyncedAt ?? "")"
    }

    private func load() async {
        await store.load(model.client, pots: model.pots?.pots, categories: model.categories)
    }

    // MARK: Toolbar

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        if model.isConfigured {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Picker("Months shown", selection: Binding(
                        get: { store.preset },
                        set: { p in
                            store.choose(p)
                            if p == .custom { choosingDates = true }
                        })
                    ) {
                        ForEach(DashPreset.allCases.filter { $0 != .statements || store.statementsRange != nil }) { p in
                            Text(p.label).tag(p)
                        }
                    }
                } label: {
                    Label("Months shown", systemImage: "calendar")
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button {
                        Task { await store.recategorise(model.client, pots: model.pots?.pots, categories: model.categories) }
                    } label: {
                        Label(store.recategorising ? "Recategorising…" : "Recategorise", systemImage: "arrow.triangle.2.circlepath")
                    }
                    .disabled(store.recategorising)
                } label: {
                    Label("More", systemImage: "ellipsis.circle")
                }
            }
        }
    }

    // MARK: Content

    @ViewBuilder
    private var content: some View {
        if !model.isConfigured {
            ConnectServerView()
        } else if let figures = store.figures {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 16) {
                    header
                    if figures.months.isEmpty {
                        DashCard(title: "Nothing to show yet") {
                            Text("Once payments come in from a bank or a statement, each month appears here.")
                                .foregroundStyle(BK.ink2)
                        }
                    } else {
                        cards(figures)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 24)
            }
            .refreshable { await load() }
        } else if let error = store.errorMessage {
            BKUnavailable(symbol: "exclamationmark.triangle", title: "Couldn't load the Dashboard",
                          message: error, button: "Try again") { Task { await load() } }
        } else {
            ProgressView("Loading…")
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(store.rangeLabel)
                .font(.subheadline)
                .foregroundStyle(BK.ink2)
                .contentTransition(.opacity)
                .animation(BKMotion.press, value: store.rangeLabel)
            if let error = store.errorMessage {
                Text(error).font(.footnote).foregroundStyle(BK.over)
            }
            if let note = store.note {
                HStack(spacing: 10) {
                    Image(systemName: "checkmark").foregroundStyle(BK.moneyIn)
                    Text(note).font(.subheadline).foregroundStyle(BK.ink)
                    Spacer()
                    Button {
                        withAnimation(BKMotion.press) { store.note = nil }
                    } label: {
                        Image(systemName: "xmark").font(.footnote.weight(.semibold))
                    }
                    .buttonStyle(BouncyPress())
                    .accessibilityLabel("Dismiss")
                }
                .padding(12)
                .background(BK.paperCell, in: RoundedRectangle(cornerRadius: 4))
                .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(BK.hair))
                .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
    }

    @ViewBuilder
    private func cards(_ f: DashFigures) -> some View {
        let sel = picked.flatMap { $0 < f.series.count ? $0 : nil } ?? f.biggest
        let drill = shown.contains(.potDrilldown)
        if shown.contains(.monthlySpend) {
            EachMonthCard(figures: f, selected: drill ? sel : nil, store: store) { i in
                withAnimation(DashboardStore.motion) { picked = i }
            }
        }
        if drill, f.series.indices.contains(sel) {
            PotDrillCard(pot: f.series[sel], figures: f, store: store)
        }
        if shown.contains(.monthlySpend) || drill {
            YearCard(figures: f, store: store)
        }
        if shown.contains(.incomeVsExpenses) {
            InAndOutCard(figures: f, store: store)
        }
        if shown.contains(.spendingByCategory) {
            WhereItWentCard(figures: f, store: store)
        }
        if shown.contains(.topMerchants) {
            TopMerchantsCard(figures: f, store: store)
        }
        if shown.contains(.unspentMoney) {
            SavedEachCard(figures: f, store: store)
        }
        if shown.contains(.spendingByCategory) {
            FoldCard(title: "Spending by category") {
                CategoryPieFold(figures: f, store: store)
            }
        }
        if shown.contains(.spendingFlow) {
            FoldCard(title: "Spending flow") {
                SpendingFlowFold(store: store)
            }
        }
        if shown.contains(.categoryMonthTable) {
            FoldCard(title: "Categories by month, last 3 months") {
                CategoryMonthsFold(store: store)
            }
        }
    }
}

// MARK: - Choose dates

private struct DateRangeSheet: View {
    let store: DashboardStore
    @Environment(\.dismiss) private var dismiss
    @State private var start = Date.now
    @State private var end = Date.now

    var body: some View {
        NavigationStack {
            Form {
                DatePicker("From", selection: $start, in: ...end, displayedComponents: .date)
                DatePicker("To", selection: $end, in: start..., displayedComponents: .date)
            }
            .tint(BK.act)
            .paperList()
            .navigationTitle("Choose dates")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Show") {
                        store.setCustom(start: start, end: end)
                        dismiss()
                    }
                    .fontWeight(.semibold)
                }
            }
        }
        .onAppear {
            start = store.customStart
            end = store.customEnd
        }
    }
}

// MARK: - Cards

extension Font {
    /// Panel titles: the web's serif panel heading.
    static let bkPanelTitle = Font.system(.headline, design: .serif).weight(.semibold)
}

/// A Dashboard panel on paper: a serif title, anything beside it, then the chart.
struct DashCard<Trailing: View, Content: View>: View {
    let title: String
    var potKey: Int?
    let trailing: Trailing
    let content: Content

    init(title: String, potKey: Int? = nil, @ViewBuilder trailing: () -> Trailing, @ViewBuilder content: () -> Content) {
        self.title = title
        self.potKey = potKey
        self.trailing = trailing()
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .center, spacing: 8) {
                if let potKey { PotKey(index: potKey, size: 12) }
                Text(title)
                    .font(.bkPanelTitle)
                    .foregroundStyle(BK.ink)
                    .lineLimit(2)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 8)
                trailing
            }
            content
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(BK.paperCell, in: RoundedRectangle(cornerRadius: 4))
        .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(BK.hair, lineWidth: 1))
    }
}

extension DashCard where Trailing == EmptyView {
    init(title: String, potKey: Int? = nil, @ViewBuilder content: () -> Content) {
        self.init(title: title, potKey: potKey, trailing: { EmptyView() }, content: content)
    }
}

/// A panel folded away until asked for: the detailed charts below the main ones.
struct FoldCard<Content: View>: View {
    let title: String
    @ViewBuilder let content: () -> Content
    @State private var open = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        DashCard(title: title) {
            Button {
                withAnimation(reduceMotion ? nil : BKMotion.press) { open.toggle() }
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: "chevron.right")
                        .font(.caption.weight(.semibold))
                        .rotationEffect(.degrees(open ? 90 : 0))
                    Text(open ? "Hide" : "Show")
                }
                .font(.subheadline)
                .foregroundStyle(BK.link)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(BouncyPress())
            .accessibilityValue(open ? "Shown" : "Hidden")
        } content: {
            if open {
                content()
                    .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
    }
}

/// Presses squash a little and spring back.
struct BouncyPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.94 : 1)
            .animation(BKMotion.press, value: configuration.isPressed)
    }
}

/// A choice chip: the web's .chip, ink-filled when on.
struct DashChip: View {
    let title: String
    let on: Bool
    var potKey: Int?
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let potKey { PotKey(index: potKey) }
                Text(title)
                    .font(.subheadline.weight(on ? .semibold : .regular))
                    .lineLimit(1)
            }
            .padding(.horizontal, 12)
            .frame(minHeight: 34)
            .foregroundStyle(on ? BK.actInk : BK.ink)
            .background(on ? BK.act : BK.paperCell, in: Capsule())
            .overlay(Capsule().strokeBorder(on ? Color.clear : BK.hair))
            .contentShape(Capsule())
            .padding(.vertical, 5)  // 44 pt to tap
        }
        .buttonStyle(BouncyPress())
        .accessibilityAddTraits(on ? .isSelected : [])
        .sensoryFeedback(.selection, trigger: on) { _, isOn in isOn }
    }
}

/// The first time a chart is seen it grows from nothing with a spring; after that it
/// shows at once. Reduce Motion shows it at once every time.
struct DrawIn: ViewModifier {
    let id: String
    let store: DashboardStore
    @Binding var progress: Double
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content.onAppear {
            guard progress < 1 else { return }
            if reduceMotion || store.drawn.contains(id) {
                progress = 1
            } else {
                store.drawn.insert(id)
                withAnimation(BKMotion.chartIn.delay(0.06)) { progress = 1 }
            }
        }
    }
}

extension View {
    func drawIn(_ id: String, _ store: DashboardStore, _ progress: Binding<Double>) -> some View {
        modifier(DrawIn(id: id, store: store, progress: progress))
    }
}
