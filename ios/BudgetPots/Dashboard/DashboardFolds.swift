import Charts
import SwiftUI

// UNTESTED: written on Windows without Xcode (iPhone Dashboard).
// The folded sections under the main cards: Spending by category, Spending flow,
// and Categories by month (where a payment's category and its merchant's note change).

/// The pot ink a category's money goes to; categories in no pot are the faint ink.
private func potIndex(of category: String, in figures: DashFigures?) -> Int {
    figures?.series.first { $0.categories.contains(category) }?.index ?? -1
}

// MARK: - Spending by category

/// A month's spending as a ring, one piece per category in its pot's ink. Choose one of
/// the last three months; tap a piece or a row to see that category month by month.
struct CategoryPieFold: View {
    let figures: DashFigures
    let store: DashboardStore

    private struct Slice: Identifiable, Hashable {
        let name: String
        let value: Double
        let index: Int
        /// Its place among its pot's pieces: later ones are lighter so they tell apart.
        let shade: Int
        var id: String { name }
    }

    @State private var month: String?
    @State private var selected: String?
    @State private var angle: Double?
    @State private var grow = 0.0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var months: [String] {
        Array(Array(Set(figures.monthly.filter { $0.total.double > 0 }.map(\.month))).sorted().suffix(3))
    }

    private var current: String? {
        if let month, months.contains(month) { return month }
        return months.last
    }

    private var slices: [Slice] {
        guard let current else { return [] }
        let rows = figures.monthly.filter { $0.month == current && $0.total.double > 0 }
            .sorted { $0.total.double > $1.total.double }
        var seen: [Int: Int] = [:]
        return rows.map { r in
            let i = potIndex(of: r.category, in: figures)
            let shade = seen[i, default: 0]
            seen[i] = shade + 1
            return Slice(name: r.category, value: r.total.double, index: i, shade: shade)
        }
    }

    private func color(_ s: Slice) -> Color {
        BK.pot(s.index).opacity([1, 0.72, 0.5, 0.34][min(s.shade, 3)] * (BK.repeats(s.index) ? 0.6 : 1))
    }

    var body: some View {
        let slices = self.slices
        let total = slices.reduce(0) { $0 + $1.value }
        VStack(alignment: .leading, spacing: 14) {
            if figures.monthly.isEmpty {
                Text("No spending data yet").font(.footnote).foregroundStyle(BK.ink3)
            } else {
                HStack(spacing: 8) {
                    ForEach(months, id: \.self) { m in
                        DashChip(title: DashMonth.short(m), on: m == current) {
                            withAnimation(reduceMotion ? nil : BKMotion.chartChange) { month = m }
                        }
                    }
                }
                if slices.isEmpty {
                    Text("No data for \(current.map(DashMonth.short) ?? "this month")")
                        .font(.footnote).foregroundStyle(BK.ink3)
                } else {
                    ring(slices, total)
                        .frame(height: 230)
                    legend(slices, total)
                }
                if let selected {
                    CategoryDrillView(category: selected, store: store, ink: BK.pot(potIndex(of: selected, in: figures)))
                        .transition(.opacity.combined(with: .move(edge: .top)))
                }
            }
        }
        .drawIn("pie", store, $grow)
        .onChange(of: angle) { _, a in
            guard let a else { return }
            var acc = 0.0
            for s in slices {
                acc += s.value
                if a <= acc { return choose(s.name) }
            }
        }
    }

    private func choose(_ name: String) {
        withAnimation(reduceMotion ? nil : BKMotion.chartChange) {
            selected = selected == name ? nil : name
        }
    }

    private func ring(_ slices: [Slice], _ total: Double) -> some View {
        Chart {
            ForEach(slices) { s in
                SectorMark(angle: .value("Spent", s.value), innerRadius: .ratio(0.6), angularInset: 1.2)
                    .cornerRadius(2)
                    .foregroundStyle(color(s))
                    .opacity(selected == nil || selected == s.name ? 1 : 0.3)
                    .accessibilityLabel(s.name)
                    .accessibilityValue("\(gbpWhole(s.value)), \(Int((s.value / max(total, 1) * 100).rounded()))%")
            }
            // The ring sweeps round the first time it's seen: an empty piece takes the
            // rest of the circle and shrinks to nothing.
            SectorMark(angle: .value("Spent", total * (1 - grow) / max(grow, 0.001)), innerRadius: .ratio(0.6))
                .foregroundStyle(.clear)
                .accessibilityHidden(true)
        }
        .chartLegend(.hidden)
        .chartAngleSelection(value: $angle)
        .chartBackground { proxy in
            GeometryReader { geo in
                if let frame = proxy.plotFrame {
                    let r = geo[frame]
                    let value = selected.flatMap { name in slices.first { $0.name == name }?.value } ?? total
                    VStack(spacing: 2) {
                        Text(selected ?? "Spent")
                            .font(.caption)
                            .foregroundStyle(BK.ink2)
                            .lineLimit(2)
                            .multilineTextAlignment(.center)
                        Text(gbpWhole(value))
                            .font(.system(.title2, design: .serif).weight(.semibold).monospacedDigit())
                            .foregroundStyle(BK.ink)
                            .contentTransition(.numericText(value: value))
                    }
                    .frame(width: r.width * 0.5)
                    .position(x: r.midX, y: r.midY)
                }
            }
        }
        .sensoryFeedback(.selection, trigger: selected)
    }

    private func legend(_ slices: [Slice], _ total: Double) -> some View {
        VStack(spacing: 0) {
            ForEach(slices) { s in
                Button { choose(s.name) } label: {
                    HStack(spacing: 10) {
                        Circle().fill(color(s)).frame(width: 10, height: 10)
                        Text(s.name).foregroundStyle(BK.ink).lineLimit(1)
                        Spacer(minLength: 8)
                        Text("\(Int((s.value / max(total, 1) * 100).rounded()))%")
                            .font(.footnote).foregroundStyle(BK.ink3).monospacedDigit()
                        Text(gbpWhole(s.value)).monospacedDigit().foregroundStyle(BK.ink)
                            .frame(minWidth: 64, alignment: .trailing)
                    }
                    .font(.subheadline)
                    .frame(minHeight: 40)
                    .contentShape(Rectangle())
                    .opacity(selected == nil || selected == s.name ? 1 : 0.5)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(selected == s.name ? .isSelected : [])
                if s != slices.last { Divider().overlay(BK.hair2) }
            }
        }
    }
}

/// One category month by month across the Dashboard's dates: its total, or each
/// description on its own line, to tick on and off.
struct CategoryDrillView: View {
    @Environment(AppModel.self) private var model
    let category: String
    let store: DashboardStore
    let ink: Color

    @State private var rows: [DrillRow]?
    @State private var mode = PotDrillCard.Mode.total
    @State private var hidden: Set<String> = []
    @State private var grow = 0.0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let dashes: [[CGFloat]] = [[], [6, 4], [2, 3], [9, 3, 2, 3], [1, 4]]

    private var months: [String] { Array(Set((rows ?? []).map(\.month))).sorted() }

    /// Descriptions, biggest first.
    private var descriptions: [String] {
        var totals: [String: Double] = [:]
        for r in rows ?? [] { totals[r.description, default: 0] += r.total.double }
        return totals.sorted { $0.value > $1.value }.map(\.key)
    }

    private func value(_ desc: String?, _ month: String) -> Double {
        (rows ?? []).filter { $0.month == month && (desc == nil || $0.description == desc) }
            .reduce(0) { $0 + $1.total.double }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text(category).font(.bkPanelTitle).foregroundStyle(BK.ink).lineLimit(1)
                Spacer()
                Picker("Show", selection: Binding(
                    get: { mode },
                    set: { m in withAnimation(reduceMotion ? nil : BKMotion.chartChange) { mode = m } })
                ) {
                    ForEach(PotDrillCard.Mode.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
                .frame(width: 170)
            }
            if let rows, rows.isEmpty {
                Text("No payments for \(category) in these months.").font(.footnote).foregroundStyle(BK.ink3)
            } else if rows == nil {
                ProgressView().frame(maxWidth: .infinity, minHeight: 180)
            } else {
                chart.frame(height: 200)
                if mode == .items { toggles }
            }
        }
        .padding(.top, 6)
        .task(id: "\(category)|\(store.startDate)|\(store.endDate)|\(store.version)") { await load() }
        .onAppear {
            if reduceMotion { grow = 1 } else { withAnimation(BKMotion.chartIn.delay(0.1)) { grow = 1 } }
        }
    }

    private var chart: some View {
        let shown: [String?] = mode == .total ? [nil] : descriptions.filter { !hidden.contains($0) }.map { Optional($0) }
        let top = max(1, shown.flatMap { d in months.map { value(d, $0) } }.max() ?? 1) * 1.1
        return Chart {
            ForEach(shown, id: \.self) { d in
                let n = d.flatMap { descriptions.firstIndex(of: $0) } ?? 0
                ForEach(months, id: \.self) { m in
                    LineMark(x: .value("Month", m), y: .value("Spent", value(d, m) * grow), series: .value("Line", d ?? "Total"))
                        .interpolationMethod(.monotone)
                        .foregroundStyle(d == nil ? ink : BK.pot(n))
                        .lineStyle(StrokeStyle(lineWidth: d == nil ? 2.5 : 1.8, lineCap: .round,
                                               dash: d == nil ? [] : Self.dashes[n % Self.dashes.count]))
                        .symbol {
                            Circle().fill(d == nil ? ink : BK.pot(n)).frame(width: d == nil ? 6 : 4, height: d == nil ? 6 : 4)
                        }
                        .accessibilityLabel("\(d ?? category), \(DashMonth.long(m))")
                        .accessibilityValue(gbpWhole(value(d, m)))
                }
            }
        }
        .chartYScale(domain: 0...top)
        .chartXAxis {
            AxisMarks(values: months) { v in
                AxisValueLabel { if let m = v.as(String.self) { Text(DashMonth.short(m)) } }
                    .foregroundStyle(BK.ink3)
            }
        }
        .chartYAxis {
            AxisMarks(position: .trailing, values: .automatic(desiredCount: 4)) { v in
                AxisGridLine().foregroundStyle(BK.hair)
                AxisValueLabel { if let d = v.as(Double.self) { Text(gbpWhole(d)) } }
                    .foregroundStyle(BK.ink3)
            }
        }
    }

    private var toggles: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 16) {
                Button("Tick all") { withAnimation(BKMotion.chartChange) { hidden = [] } }
                Button("Untick all") { withAnimation(BKMotion.chartChange) { hidden = Set(descriptions) } }
            }
            .font(.footnote)
            .foregroundStyle(BK.link)
            .frame(minHeight: 44)
            ForEach(Array(descriptions.enumerated()), id: \.element) { n, d in
                let off = hidden.contains(d)
                Button {
                    withAnimation(reduceMotion ? nil : BKMotion.chartChange) {
                        if off { hidden.remove(d) } else { hidden.insert(d) }
                    }
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: off ? "square" : "checkmark.square.fill")
                            .foregroundStyle(off ? BK.ink3 : BK.act)
                        DashSwatch(color: BK.pot(n), dash: Self.dashes[n % Self.dashes.count], width: 1.8)
                        Text(d).font(.footnote).foregroundStyle(BK.ink).lineLimit(1)
                        Spacer()
                    }
                    .frame(minHeight: 40)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(off ? [] : .isSelected)
            }
        }
    }

    private func load() async {
        guard let client = model.client else { return }
        let list = (try? await client.drilldown(category: category, start: store.startDate, end: store.endDate)) ?? []
        if Task.isCancelled { return }
        withAnimation(DashboardStore.motion) {
            hidden = []
            rows = list
        }
    }
}

// MARK: - Spending flow

/// Where the income went: ribbons from income to each category and to what was saved.
/// Tap a category to follow it on to its merchants.
struct SpendingFlowFold: View {
    @Environment(AppModel.self) private var model
    let store: DashboardStore

    private struct Row: Identifiable, Hashable {
        let name: String
        let value: Double
        let index: Int  // pot ink; -2 is saved
        let opens: Bool
        var id: String { name }
        var color: Color { index == -2 ? BK.moneyIn : BK.pot(index) }
    }

    @State private var flow: SpendingFlowData?
    @State private var failed = false
    @State private var focus: String?
    @State private var grow = 0.0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var rows: [Row] {
        guard let flow else { return [] }
        if let focus, let cat = flow.categories.first(where: { $0.name == focus }) {
            let i = potIndex(of: cat.name, in: store.figures)
            var out = cat.merchants.map { Row(name: $0.name, value: $0.total.double, index: i, opens: false) }
            let other = cat.total.double - cat.merchants.reduce(0) { $0 + $1.total.double }
            if other > 0.01 { out.append(Row(name: "\(cat.name) (other)", value: other, index: i, opens: false)) }
            return out
        }
        var out = flow.categories.map {
            Row(name: $0.name, value: $0.total.double, index: potIndex(of: $0.name, in: store.figures), opens: !$0.merchants.isEmpty)
        }
        if flow.unspent.double > 0 {
            out.append(Row(name: "Unspent / Savings", value: flow.unspent.double, index: -2, opens: false))
        }
        return out
    }

    private var source: (name: String, value: Double, color: Color) {
        if let focus, let cat = flow?.categories.first(where: { $0.name == focus }) {
            return (cat.name, cat.total.double, BK.pot(potIndex(of: cat.name, in: store.figures)))
        }
        return ("Income", flow?.income.double ?? 0, BK.moneyIn)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if failed {
                Text("Couldn't load the spending flow.").font(.footnote).foregroundStyle(BK.over)
            } else if let flow {
                if flow.income.double == 0 && flow.categories.isEmpty {
                    Text("No spending flow data yet").font(.footnote).foregroundStyle(BK.ink3)
                } else {
                    header
                    diagram
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, minHeight: 160)
            }
        }
        .task(id: "\(store.startDate)|\(store.endDate)|\(store.version)") { await load() }
    }

    private var header: some View {
        HStack(spacing: 10) {
            if focus != nil {
                Button {
                    show(nil)
                } label: {
                    Label("All spending", systemImage: "chevron.left").font(.subheadline)
                }
                .buttonStyle(BouncyPress())
                .foregroundStyle(BK.link)
                .frame(minHeight: 44)
            }
            Spacer()
            Text("\(source.name) \(gbpWhole(source.value))")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(source.color)
                .monospacedDigit()
                .contentTransition(.numericText(value: source.value))
        }
    }

    private func show(_ name: String?) {
        if reduceMotion {
            focus = name
            return
        }
        grow = 0
        withAnimation(BKMotion.chartChange) { focus = name }
        withAnimation(BKMotion.chartIn.delay(0.05)) { grow = 1 }
    }

    /// The ribbons in a Canvas, the rows to tap on top. Each row is at least tall enough
    /// to read; its node is as tall as its money.
    private var diagram: some View {
        let rows = self.rows
        let total = max(1, rows.reduce(0) { $0 + $1.value })
        let scale = 230 / total
        let nodeH: [CGFloat] = rows.map { CGFloat(max(2, $0.value * scale)) }
        let rowH: [CGFloat] = nodeH.map { max(36, $0 + 6) }
        let height: CGFloat = rowH.reduce(0, +)
        let leftH: CGFloat = nodeH.reduce(0, +)
        return GeometryReader { geo in
            let w = geo.size.width
            let x0: CGFloat = 10, x1 = w * 0.34
            ZStack(alignment: .topLeading) {
                Canvas { ctx, _ in
                    var top = (height - leftH) / 2
                    var rowTop: CGFloat = 0
                    for (i, row) in rows.enumerated() {
                        let h = nodeH[i]
                        let ry = rowTop + (rowH[i] - h) / 2
                        let mid = (x0 + x1) / 2
                        var p = Path()
                        p.move(to: CGPoint(x: x0, y: top))
                        p.addCurve(to: CGPoint(x: x1, y: ry), control1: CGPoint(x: mid, y: top), control2: CGPoint(x: mid, y: ry))
                        p.addLine(to: CGPoint(x: x1, y: ry + h))
                        p.addCurve(to: CGPoint(x: x0, y: top + h), control1: CGPoint(x: mid, y: ry + h), control2: CGPoint(x: mid, y: top + h))
                        p.closeSubpath()
                        ctx.fill(p, with: .color(row.color.opacity(0.3)))
                        top += h
                        rowTop += rowH[i]
                    }
                    let source = Path(roundedRect: CGRect(x: 0, y: (height - leftH) / 2, width: x0, height: leftH), cornerRadius: 2)
                    ctx.fill(source, with: .color(self.source.color))
                }
                .mask(alignment: .leading) {
                    Rectangle().frame(width: max(0, w * grow))
                }
                VStack(spacing: 0) {
                    ForEach(Array(rows.enumerated()), id: \.element.id) { i, row in
                        Button {
                            if row.opens { show(row.name) }
                        } label: {
                            HStack(spacing: 8) {
                                RoundedRectangle(cornerRadius: 2).fill(row.color).frame(width: 8, height: nodeH[i])
                                Text(row.name).font(.footnote).foregroundStyle(BK.ink).lineLimit(1)
                                Spacer(minLength: 4)
                                Text(gbpWhole(row.value)).font(.footnote).monospacedDigit().foregroundStyle(BK.ink2)
                                if row.opens {
                                    Image(systemName: "chevron.right").font(.caption2).foregroundStyle(BK.ink3)
                                }
                            }
                            .frame(height: rowH[i])
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(!row.opens)
                        .accessibilityLabel("\(row.name), \(gbpWhole(row.value))")
                        .accessibilityHint(row.opens ? "Shows its merchants" : "")
                    }
                }
                .padding(.leading, x1)
                .opacity(grow)
            }
        }
        .frame(height: height)
        .animation(reduceMotion ? nil : BKMotion.chartChange, value: rows)
    }

    private func load() async {
        guard let client = model.client else { return }
        do {
            let data = try await client.spendingFlow(start: store.startDate, end: store.endDate)
            if Task.isCancelled { return }
            failed = false
            if flow == nil && !reduceMotion {
                flow = data
                withAnimation(BKMotion.chartIn.delay(0.05)) { grow = 1 }
            } else {
                withAnimation(DashboardStore.motion) { flow = data }
                grow = 1
            }
            if let focus, !data.categories.contains(where: { $0.name == focus }) { self.focus = nil }
        } catch {
            failed = flow == nil
        }
    }
}

// MARK: - Categories by month

/// Changes waiting to be saved: payments' categories and merchants' notes.
@MainActor
@Observable
final class TableEdits {
    struct Change: Hashable {
        let payment: Payment
        let category: String
    }

    var categories: [Int: Change] = [:]
    var notes: [String: String] = [:]
    var saved: [String: String] = [:]
    var saving = false
    var error: String?

    var count: Int { categories.count + notes.count }

    func category(of p: Payment) -> String { categories[p.id]?.category ?? p.category ?? "" }

    func set(_ p: Payment, to category: String) {
        if category == (p.category ?? "") { categories[p.id] = nil } else { categories[p.id] = Change(payment: p, category: category) }
    }

    func note(_ merchant: String) -> String { notes[merchant] ?? saved[merchant] ?? "" }

    func setNote(_ merchant: String, _ note: String) {
        if note == (saved[merchant] ?? "") { notes[merchant] = nil } else { notes[merchant] = note }
    }

    struct Conflict: Hashable {
        let merchant: String
        let saved: String
        let new: String
    }

    /// Notes typed over one already saved: asked about before saving, as on the web.
    var conflicts: [Conflict] {
        var out: [Conflict] = []
        for (merchant, new) in notes {
            if let old = saved[merchant], old != new { out.append(Conflict(merchant: merchant, saved: old, new: new)) }
        }
        return out.sorted { $0.merchant < $1.merchant }
    }
}

/// The last three months by category, biggest first. Tap a month to see its payments,
/// change their categories and their merchants' notes, then save them together.
struct CategoryMonthsFold: View {
    @Environment(AppModel.self) private var model
    let store: DashboardStore

    private struct Cell: Identifiable, Hashable {
        let category: String
        let month: String
        var id: String { "\(category)|\(month)" }
    }

    @State private var edits = TableEdits()
    @State private var open: Cell?
    @State private var asking = false

    private var months: [String] { Array(Set(store.table.map(\.month))).sorted() }

    private var cells: [String: [String: Double]] {
        var out: [String: [String: Double]] = [:]
        for r in store.table { out[r.category, default: [:]][r.month, default: 0] += r.total.double }
        return out
    }

    private var categories: [String] {
        let c = cells
        return c.keys.sorted { (c[$0]?.values.reduce(0, +) ?? 0) > (c[$1]?.values.reduce(0, +) ?? 0) }
    }

    var body: some View {
        let cells = self.cells
        VStack(alignment: .leading, spacing: 12) {
            if store.table.isEmpty {
                Text("No data for this period").font(.footnote).foregroundStyle(BK.ink3)
            } else {
                if edits.count > 0 { saveBar }
                Grid(alignment: .trailing, horizontalSpacing: 6, verticalSpacing: 0) {
                    GridRow {
                        Text("Category").gridColumnAlignment(.leading)
                        ForEach(months, id: \.self) { Text(DashMonth.short($0)) }
                        Text("Total")
                    }
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(BK.ink3)
                    .padding(.bottom, 6)
                    Divider().overlay(BK.hair).gridCellUnsizedAxes(.horizontal)
                    ForEach(categories, id: \.self) { cat in
                        GridRow {
                            Text(cat).lineLimit(1).truncationMode(.tail).foregroundStyle(BK.ink)
                                .frame(maxWidth: 130, alignment: .leading)
                            ForEach(months, id: \.self) { m in
                                let v = cells[cat]?[m] ?? 0
                                Button {
                                    if v != 0 { open = Cell(category: cat, month: m) }
                                } label: {
                                    Text(v == 0 ? "–" : gbpWhole(v))
                                        .monospacedDigit()
                                        .foregroundStyle(v == 0 ? BK.ink3 : BK.link)
                                        .frame(minWidth: 52, minHeight: 40, alignment: .trailing)
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(BouncyPress())
                                .disabled(v == 0)
                                .accessibilityLabel("\(cat), \(DashMonth.long(m)), \(gbpWhole(v))")
                                .accessibilityHint(v == 0 ? "" : "Shows the payments")
                            }
                            Text(gbpWhole(cells[cat]?.values.reduce(0, +) ?? 0))
                                .monospacedDigit().fontWeight(.semibold).foregroundStyle(BK.ink)
                        }
                        .font(.footnote)
                        Divider().overlay(BK.hair2).gridCellUnsizedAxes(.horizontal)
                    }
                    GridRow {
                        Text("Total").gridColumnAlignment(.leading)
                        ForEach(months, id: \.self) { m in
                            Text(gbpWhole(categories.reduce(0) { $0 + (cells[$1]?[m] ?? 0) })).monospacedDigit()
                        }
                        Text(gbpWhole(store.table.reduce(0) { $0 + $1.total.double })).monospacedDigit()
                    }
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(BK.ink)
                    .padding(.top, 8)
                }
            }
        }
        .task { await loadNotes() }
        .sheet(item: $open) { cell in
            CellPaymentsSheet(category: cell.category, month: cell.month, edits: edits, store: store)
                .presentationDetents([.medium, .large])
        }
        .confirmationDialog("Replace saved notes?", isPresented: $asking, titleVisibility: .visible) {
            Button("Use the new notes") { Task { await save(keepSaved: false) } }
            Button("Keep the saved notes") { Task { await save(keepSaved: true) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(edits.conflicts.map { "\($0.merchant): “\($0.saved)” → “\($0.new)”" }.joined(separator: "\n"))
        }
    }

    private var saveBar: some View {
        HStack {
            Text("\(edits.count) unsaved change\(edits.count == 1 ? "" : "s")")
                .font(.subheadline)
                .foregroundStyle(BK.ink2)
            Spacer()
            Button {
                if edits.conflicts.isEmpty { Task { await save(keepSaved: false) } } else { asking = true }
            } label: {
                Text(edits.saving ? "Saving…" : "Save")
                    .font(.subheadline.weight(.semibold))
                    .padding(.horizontal, 18)
                    .frame(minHeight: 36)
                    .foregroundStyle(BK.actInk)
                    .background(BK.act, in: Capsule())
            }
            .buttonStyle(BouncyPress())
            .disabled(edits.saving)
        }
        .padding(10)
        .background(BK.moneyIn.opacity(0.08), in: RoundedRectangle(cornerRadius: 4))
        .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(BK.moneyIn.opacity(0.35)))
        .overlay(alignment: .bottomLeading) {
            if let error = edits.error {
                Text(error).font(.caption).foregroundStyle(BK.over).offset(y: 18)
            }
        }
        .transition(.move(edge: .top).combined(with: .opacity))
    }

    private func loadNotes() async {
        guard let client = model.client, let notes = try? await client.merchantNotes() else { return }
        edits.saved = notes
    }

    /// Categories first (each for that payment only), then notes.
    private func save(keepSaved: Bool) async {
        guard let client = model.client else { return }
        edits.saving = true
        edits.error = nil
        defer { edits.saving = false }
        do {
            if !edits.categories.isEmpty {
                try await client.setCategories(edits.categories.values.map { CategoryChange(id: $0.payment.id, category: $0.category) })
            }
            var notes = edits.notes
            if keepSaved { for c in edits.conflicts { notes[c.merchant] = nil } }
            if !notes.isEmpty {
                try await client.saveMerchantNotes(notes.map { MerchantNote(merchant: $0.key, note: $0.value) })
                edits.saved.merge(notes) { _, new in new }
            }
            withAnimation(BKMotion.press) {
                edits.categories = [:]
                edits.notes = [:]
            }
            await store.load(client, pots: model.pots?.pots, categories: store.categories)
        } catch {
            edits.error = "Couldn't save: \(error.localizedDescription)"
        }
    }
}

/// A cell's payments: change a payment's category (that payment only) or its
/// merchant's note. Nothing is saved until Save under the table.
private struct CellPaymentsSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let category: String
    let month: String
    let edits: TableEdits
    let store: DashboardStore

    @State private var payments: [Payment]?
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                if let error {
                    Text(error).foregroundStyle(BK.over).paperRow()
                } else if let payments {
                    if payments.isEmpty {
                        Text("No payments").foregroundStyle(BK.ink3).paperRow()
                    }
                    ForEach(payments) { p in
                        PaymentEditRow(payment: p, edits: edits, choices: choices(for: p))
                            .paperRow()
                    }
                } else {
                    ProgressView().frame(maxWidth: .infinity).paperRow()
                }
            }
            .paperList()
            .navigationTitle("\(category), \(DashMonth.short(month))")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }.fontWeight(.semibold)
                }
            }
        }
        .task { await load() }
    }

    private func choices(for p: Payment) -> [String] {
        let names = store.categories.filter { $0.fits(isCredit: p.isCredit) }.map(\.name).sorted()
        return names.isEmpty ? [p.category ?? category] : names
    }

    private func load() async {
        guard let client = model.client else { return }
        let days = DashMonth.days(month)
        do {
            payments = try await client.payments(category: category, start: days.start, end: days.end)
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct PaymentEditRow: View {
    let payment: Payment
    let edits: TableEdits
    let choices: [String]

    var body: some View {
        let changed = edits.categories[payment.id] != nil
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(payment.merchantName ?? payment.description).foregroundStyle(BK.ink).lineLimit(1)
                    Text("\(ServerDate.parse(payment.date).map { $0.formatted(.dateTime.day().month()) } ?? payment.date) · \(payment.description)")
                        .font(.caption).foregroundStyle(BK.ink3).lineLimit(1)
                }
                Spacer(minLength: 8)
                Text(payment.amount.formatted).monospacedDigit().foregroundStyle(payment.isCredit ? BK.moneyIn : BK.ink)
            }
            Menu {
                Picker("Category", selection: Binding(
                    get: { edits.category(of: payment) },
                    set: { c in withAnimation(BKMotion.press) { edits.set(payment, to: c) } })
                ) {
                    ForEach(choices, id: \.self) { Text($0).tag($0) }
                }
            } label: {
                HStack(spacing: 6) {
                    Text(edits.category(of: payment)).lineLimit(1)
                    Image(systemName: "chevron.up.chevron.down").font(.caption2)
                }
                .font(.subheadline.weight(changed ? .semibold : .regular))
                .foregroundStyle(changed ? BK.act : BK.link)
                .frame(minHeight: 36)
            }
            .accessibilityLabel("Category, \(edits.category(of: payment))")
            if let merchant = payment.merchant, !merchant.isEmpty {
                TextField("Note for \(merchant)", text: Binding(
                    get: { edits.note(merchant) },
                    set: { edits.setNote(merchant, $0) }))
                    .font(.subheadline)
                    .textFieldStyle(.roundedBorder)
            }
        }
        .padding(.vertical, 4)
    }
}
