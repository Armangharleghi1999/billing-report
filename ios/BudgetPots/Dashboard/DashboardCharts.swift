import Charts
import SwiftUI

// UNTESTED: written on Windows without Xcode (iPhone Dashboard).
// The Dashboard's main cards. Every chart keeps a fixed value axis while it grows,
// so the first draw rises from the baseline instead of the axis stretching with it.

/// Month ticks: about six across a phone.
private func tickMonths(_ months: [String]) -> [String] {
    let every = max(1, Int((Double(months.count) / 6).rounded(.up)))
    return months.enumerated().filter { $0.offset % every == 0 }.map(\.element)
}

/// A round, readable top for a value axis.
private func niceTop(_ v: Double) -> Double {
    guard v > 0 else { return 1 }
    let mag = pow(10, floor(log10(v)))
    for step in [1.0, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10] where step * mag >= v { return step * mag }
    return 10 * mag
}

/// The month axis and a trailing value axis in whole pounds, drawn in hairline ink.
private struct DashAxes: ViewModifier {
    let months: [String]

    func body(content: Content) -> some View {
        content
            .chartXAxis {
                AxisMarks(values: tickMonths(months)) { v in
                    AxisValueLabel {
                        if let m = v.as(String.self) { Text(DashMonth.short(m)) }
                    }
                    .foregroundStyle(BK.ink3)
                }
            }
            .chartYAxis {
                AxisMarks(position: .trailing, values: .automatic(desiredCount: 4)) { v in
                    AxisGridLine().foregroundStyle(BK.hair)
                    AxisValueLabel {
                        if let d = v.as(Double.self) { Text(gbpWhole(d)).monospacedDigit() }
                    }
                    .foregroundStyle(BK.ink3)
                }
            }
    }
}

extension View {
    fileprivate func dashAxes(_ months: [String]) -> some View { modifier(DashAxes(months: months)) }
}

/// The month under a finger on a chart, and the value at its height.
private func chartPoint(_ location: CGPoint, _ proxy: ChartProxy, _ geo: GeometryProxy) -> (month: String?, value: Double?) {
    guard let frame = proxy.plotFrame else { return (nil, nil) }
    let origin = geo[frame].origin
    return (proxy.value(atX: location.x - origin.x, as: String.self),
            proxy.value(atY: location.y - origin.y, as: Double.self))
}

/// Press and hold, then slide along a chart to read each month; let go to put it away.
/// A plain swipe still scrolls the page.
private struct Scrub: ViewModifier {
    @Binding var month: String?
    var onTap: ((CGPoint, ChartProxy, GeometryProxy) -> Void)?

    func body(content: Content) -> some View {
        content
            .chartOverlay { proxy in
                GeometryReader { geo in
                    Rectangle().fill(.clear).contentShape(Rectangle())
                        .gesture(
                            LongPressGesture(minimumDuration: 0.18)
                                .sequenced(before: DragGesture(minimumDistance: 0))
                                .onChanged { value in
                                    if case .second(true, let drag?) = value,
                                       let m = chartPoint(drag.location, proxy, geo).month, m != month {
                                        month = m
                                    }
                                }
                                .onEnded { _ in
                                    withAnimation(BKMotion.press) { month = nil }
                                }
                        )
                        .simultaneousGesture(
                            SpatialTapGesture().onEnded { tap in onTap?(tap.location, proxy, geo) }
                        )
                }
            }
            .sensoryFeedback(.selection, trigger: month)
    }
}

/// The figures for one month, floating over a chart while it's held.
private struct Callout: View {
    let title: String
    let lines: [(String, String, Color)]
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).font(.caption.weight(.semibold)).foregroundStyle(BK.ink)
            ForEach(lines.indices, id: \.self) { i in
                HStack(spacing: 10) {
                    Text(lines[i].0).foregroundStyle(BK.ink2)
                    Spacer(minLength: 0)
                    Text(lines[i].1).monospacedDigit().foregroundStyle(lines[i].2)
                }
                .font(.caption)
            }
        }
        .padding(8)
        .frame(minWidth: 150)
        .background(BK.paperCell, in: RoundedRectangle(cornerRadius: 4))
        .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(BK.hair))
        .shadow(color: .black.opacity(scheme == .dark ? 0.5 : 0.08), radius: 6, y: 2)  // Night needs a deeper lift
    }
}

// MARK: - The held month

/// The month held on a chart: a dashed line down it, with that month's figures over the top.
private func heldLine<C: View>(_ month: String, _ callout: C) -> some ChartContent {
    RuleMark(x: .value("Month", month))
        .foregroundStyle(BK.ink2)
        .lineStyle(StrokeStyle(lineWidth: 1.25, dash: [4, 4]))
        .annotation(position: .top, spacing: 0,
                    overflowResolution: .init(x: .fit(to: .chart), y: .fit(to: .chart))) {
            callout
        }
        .accessibilityHidden(true)
}

/// A ringed dot where a line crosses the held month.
private struct HeldDot: View {
    let color: Color

    var body: some View {
        Circle()
            .fill(BK.paperCell)
            .overlay(Circle().strokeBorder(color, lineWidth: 2.25))
            .frame(width: 11, height: 11)
    }
}

/// A rounded axis bottom for net spending that dipped below nothing.
private func niceBottom(_ values: [Double]) -> Double {
    let low = values.min() ?? 0
    return low < 0 ? -niceTop(-low * 1.08) : 0
}

// MARK: - Each month

/// Each month's spending stacked by pot, against the budget. The pot in focus (from the
/// box above, or a tap on its band) drops to the bottom of each bar in full ink while the
/// others fade back; a category in focus sits under the rest of its pot. Hold and slide
/// to read a month.
struct EachMonthCard: View {
    let figures: DashFigures
    let focus: DashFocus
    let store: DashboardStore
    /// A tap on a pot's band: the parent brings it forward, or lets it go.
    let onPick: (String) -> Void

    @State private var grow = 0.0
    @State private var scrub: String?

    /// One band in each bar, bottom first.
    private struct Band: Identifiable {
        let id: String
        let name: String
        let pot: String
        let ink: Color
        let opacity: Double
        let vals: [Double]
    }

    private var bands: [Band] {
        let s = figures.series
        func plain(_ p: PotSeries, _ opacity: Double) -> Band {
            Band(id: p.name, name: p.name, pot: p.name, ink: p.ink, opacity: opacity, vals: p.vals)
        }
        guard let fi = figures.focusPot(focus) else {
            return s.map { plain($0, $0.repeats ? 0.42 : 1) }
        }
        let p = s[fi]
        var out: [Band] = []
        if let c = focus.category {
            let cv = figures.categoryVals(c)
            out.append(Band(id: "category:" + c, name: c, pot: p.name, ink: p.ink, opacity: 1, vals: cv))
            out.append(Band(id: p.name, name: p.name, pot: p.name, ink: p.ink, opacity: 0.34,
                            vals: zip(p.vals, cv).map { $0 - $1 }))
        } else {
            out.append(plain(p, p.repeats ? 0.62 : 1))
        }
        for (i, o) in s.enumerated() where i != fi { out.append(plain(o, 0.16)) }
        return out
    }

    /// The axis stays the same whatever is in focus, so bars glide rather than rescale.
    private var top: Double {
        let budgets = [figures.budgetTotal ?? 0] + figures.series.map { $0.budget ?? 0 }
        return niceTop(max(figures.totals.max() ?? 0, budgets.max() ?? 0) * 1.08)
    }

    private var budget: (label: String, value: Double)? {
        guard let b = figures.focusBudget(focus), b > 0 else { return nil }
        return (focus.isEverything ? "Budget" : "\(figures.focusTitle(focus)) budget", b)
    }

    var body: some View {
        DashCard(title: "Each month") {
            chart.frame(height: 240)
        }
        .drawIn("each-month", store, $grow)
    }

    private var chart: some View {
        Chart {
            ForEach(bands) { b in
                ForEach(Array(figures.months.enumerated()), id: \.element) { mi, m in
                    BarMark(x: .value("Month", m), y: .value("Spent", max(0, b.vals[mi]) * grow), width: .ratio(0.62))
                        .foregroundStyle(b.ink.opacity(b.opacity))
                        .accessibilityLabel("\(b.name), \(DashMonth.long(m))")
                        .accessibilityValue(gbpWhole(b.vals[mi]))
                }
            }
            if let budget {
                RuleMark(y: .value("Budget", budget.value * grow))
                    .foregroundStyle(BK.ink2)
                    .lineStyle(StrokeStyle(lineWidth: 1.5, dash: [6, 4]))
                    .annotation(position: .top, alignment: .leading, spacing: 2) {
                        Text("\(budget.label) \(gbpWhole(budget.value))").font(.caption2).foregroundStyle(BK.ink2)
                    }
                    .accessibilityHidden(true)
            }
            if let scrub, let i = figures.months.firstIndex(of: scrub) {
                heldLine(scrub, callout(i))
            }
        }
        .chartYScale(domain: 0...top)
        .dashAxes(figures.months)
        .modifier(Scrub(month: $scrub, onTap: { pick($0, $1, $2) }))
    }

    private func callout(_ i: Int) -> some View {
        let spent = focus.isEverything ? figures.totals[i] : figures.focusVals(focus)[i]
        var lines: [(String, String, Color)] = [(focus.isEverything ? "Spent" : figures.focusTitle(focus), gbpWhole(spent), BK.ink)]
        if let budget {
            let left = budget.value - spent
            lines.append(left >= 0 ? ("Under budget", gbpWhole(left), BK.ink) : ("Over budget", gbpWhole(-left), BK.over))
        }
        if !focus.isEverything {
            lines.append(("All pots", gbpWhole(figures.totals[i]), BK.ink2))
        }
        return Callout(title: DashMonth.long(figures.months[i]), lines: lines)
    }

    /// Which band a tap landed in: they stack bottom first, in the order drawn.
    private func pick(_ location: CGPoint, _ proxy: ChartProxy, _ geo: GeometryProxy) {
        let point = chartPoint(location, proxy, geo)
        guard let m = point.month, let y = point.value, let i = figures.months.firstIndex(of: m) else { return }
        var acc = 0.0
        for b in bands {
            acc += max(0, b.vals[i])
            if y <= acc, b.vals[i] > 0 { return onPick(b.pot) }
        }
    }
}

// MARK: - The line below

/// The focus month by month: every pot together, one pot, or one category, against its
/// budget; or itemised by merchant. A new focus, or Itemised, moves the lines to their
/// new places.
struct PotDrillCard: View {
    @Environment(AppModel.self) private var model
    let figures: DashFigures
    let focus: DashFocus
    let store: DashboardStore

    enum Mode: String, CaseIterable { case total = "Total", items = "Itemised" }

    private struct Line: Identifiable, Hashable {
        let name: String
        let vals: [Double]
        var id: String { name }
        var total: Double { vals.reduce(0, +) }
    }

    @State private var mode = Mode.total
    @State private var items: [Line]?
    @State private var hidden: Set<String> = ["Everything else"]
    @State private var grow = 0.0
    @State private var scrub: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let dashes: [[CGFloat]] = [[], [6, 4], [2, 3], [9, 3, 2, 3], [1, 4]]
    private var months: [String] { figures.months }
    private var potIndex: Int? { figures.focusPot(focus) }
    private var ink: Color { potIndex.map { figures.series[$0].ink } ?? BK.ink }
    private var vals: [Double] { figures.focusVals(focus) }
    private var budget: Double? { figures.focusBudget(focus).flatMap { $0 > 0 ? $0 : nil } }
    private var title: String { figures.focusTitle(focus) }

    private var visible: [Line] { (items ?? []).filter { !hidden.contains($0.name) } }

    private func color(_ line: Line) -> Color {
        line.name == "Everything else" ? BK.ink3 : BK.pot((items ?? []).firstIndex(of: line) ?? 0)
    }

    private func dash(_ line: Line) -> [CGFloat] {
        Self.dashes[((items ?? []).firstIndex(of: line) ?? 0) % Self.dashes.count]
    }

    private var domain: ClosedRange<Double> {
        let values = mode == .total ? vals + [budget ?? 0] : visible.flatMap(\.vals)
        let top = niceTop(max(1, values.max() ?? 0) * 1.08)
        return niceBottom(values)...top
    }

    private var itemsKey: String {
        "\(mode.rawValue)|\(focus.pot ?? "")|\(focus.category ?? "")|\(store.startDate)|\(store.endDate)|\(store.version)"
    }

    var body: some View {
        DashCard(title: title, potKey: potIndex.map { figures.series[$0].index }.flatMap { $0 >= 0 ? $0 : nil }) {
            Picker("Show", selection: Binding(
                get: { mode },
                set: { m in withAnimation(reduceMotion ? nil : BKMotion.chartChange) { mode = m } })
            ) {
                ForEach(Mode.allCases, id: \.self) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented)
            .frame(width: 170)
        } content: {
            VStack(alignment: .leading, spacing: 12) {
                if mode == .total, let budget {
                    HStack(spacing: 8) {
                        DashSwatch(color: BK.ink2, dash: [6, 4], width: 1.5)
                        Text("Budget \(gbpWhole(budget))")
                    }
                    .font(.footnote)
                    .foregroundStyle(BK.ink2)
                    .transition(.opacity)
                }
                if mode == .items && items == nil {
                    ProgressView().frame(maxWidth: .infinity, minHeight: 200)
                } else {
                    chart.frame(height: 210)
                }
                if mode == .items, let items {
                    itemList(items)
                }
            }
        }
        .drawIn("pot-drill", store, $grow)
        .task(id: itemsKey) { await loadItems() }
    }

    private var chart: some View {
        let low = domain.lowerBound
        return Chart {
            if mode == .total {
                if let budget {
                    RuleMark(y: .value("Budget", budget * grow))
                        .foregroundStyle(BK.ink2)
                        .lineStyle(StrokeStyle(lineWidth: 1.5, dash: [6, 4]))
                        .accessibilityHidden(true)
                }
                let vals = self.vals
                ForEach(Array(months.enumerated()), id: \.element) { i, m in
                    LineMark(x: .value("Month", m), y: .value("Spent", vals[i] * grow), series: .value("Line", "Total"))
                        .interpolationMethod(.monotone)
                        .foregroundStyle(ink)
                        .lineStyle(StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))
                        .symbol {
                            Circle().fill(ink).frame(width: 6, height: 6)
                        }
                        .accessibilityLabel(DashMonth.long(m))
                        .accessibilityValue(gbpWhole(vals[i]))
                }
                if low < 0 {
                    RuleMark(y: .value("Nothing", 0.0))
                        .foregroundStyle(BK.ink3)
                        .lineStyle(StrokeStyle(lineWidth: 1))
                        .accessibilityHidden(true)
                }
                if let scrub, let i = months.firstIndex(of: scrub) {
                    heldLine(scrub, Callout(title: DashMonth.long(scrub), lines: totalLines(i)))
                    PointMark(x: .value("Month", scrub), y: .value("Spent", vals[i] * grow))
                        .symbol { HeldDot(color: ink) }
                        .accessibilityHidden(true)
                }
            } else {
                ForEach(visible) { line in
                    ForEach(Array(months.enumerated()), id: \.element) { i, m in
                        LineMark(x: .value("Month", m), y: .value("Spent", line.vals[i] * grow), series: .value("Merchant", line.name))
                            .interpolationMethod(.monotone)
                            .foregroundStyle(color(line))
                            .lineStyle(StrokeStyle(lineWidth: 2.25, lineCap: .round, dash: dash(line)))
                            .accessibilityLabel("\(line.name), \(DashMonth.long(m))")
                            .accessibilityValue(gbpWhole(line.vals[i]))
                    }
                }
                if let scrub, let i = months.firstIndex(of: scrub) {
                    heldLine(scrub, Callout(title: DashMonth.long(scrub),
                                            lines: visible.prefix(6).map { ($0.name, gbpWhole($0.vals[i]), BK.ink) }))
                    ForEach(visible) { line in
                        PointMark(x: .value("Month", scrub), y: .value("Spent", line.vals[i] * grow))
                            .symbol { HeldDot(color: color(line)) }
                            .accessibilityHidden(true)
                    }
                }
            }
        }
        .chartYScale(domain: domain)
        .dashAxes(months)
        .modifier(Scrub(month: $scrub))
        .accessibilityLabel("\(title) each month\(mode == .items ? ", by merchant" : "")")
    }

    private func totalLines(_ i: Int) -> [(String, String, Color)] {
        var lines: [(String, String, Color)] = [("Spent", gbpWhole(vals[i]), vals[i] < 0 ? BK.moneyIn : BK.ink)]
        if let budget {
            let left = budget - vals[i]
            lines.append(left >= 0 ? ("Under budget", gbpWhole(left), BK.ink) : ("Over budget", gbpWhole(-left), BK.over))
        }
        return lines
    }

    private func itemList(_ items: [Line]) -> some View {
        VStack(spacing: 0) {
            if items.isEmpty {
                Text("No payments in these months.").font(.footnote).foregroundStyle(BK.ink3)
            }
            ForEach(items) { line in
                let off = hidden.contains(line.name)
                Button {
                    withAnimation(reduceMotion ? nil : BKMotion.chartChange) {
                        if off { hidden.remove(line.name) } else { hidden.insert(line.name) }
                    }
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: off ? "square" : "checkmark.square.fill")
                            .foregroundStyle(off ? BK.ink3 : BK.act)
                            .font(.body)
                        DashSwatch(color: color(line), dash: dash(line), width: 2.25)
                        Text(line.name)
                            .foregroundStyle(line.name == "Everything else" ? BK.ink2 : BK.ink)
                            .lineLimit(1)
                        Spacer(minLength: 8)
                        Text(gbpWhole(line.total)).font(.footnote).monospacedDigit().foregroundStyle(BK.ink3)
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(off ? [] : .isSelected)
                if line != items.last { Divider().overlay(BK.hair2) }
            }
        }
    }

    /// Itemised: the focus's payments by description, gathered into merchants; the top
    /// five and everything else.
    private func loadItems() async {
        guard mode == .items, let client = model.client else { return }
        let cats: [String]
        if let c = focus.category {
            cats = [c]
        } else if let i = potIndex {
            cats = figures.series[i].categories
        } else {
            cats = figures.allCategories
        }
        let start = store.startDate, end = store.endDate
        var rows: [DrillRow] = []
        await withTaskGroup(of: [DrillRow].self) { group in
            for c in cats {
                group.addTask { (try? await client.drilldown(category: c, start: start, end: end)) ?? [] }
            }
            for await list in group { rows += list }
        }
        if Task.isCancelled { return }
        let at = Dictionary(uniqueKeysWithValues: months.enumerated().map { ($1, $0) })
        var by: [String: [Double]] = [:]
        for row in rows {
            guard let i = at[row.month] else { continue }
            let name = shortMerchantName(row.description)
            var v = by[name] ?? months.map { _ in 0 }
            v[i] += row.total.double
            by[name] = v
        }
        let ranked = by.map { Line(name: $0.key, vals: $0.value) }.sorted { $0.total > $1.total }
        var top = Array(ranked.prefix(5))
        let rest = ranked.dropFirst(5)
        if !rest.isEmpty {
            top.append(Line(name: "Everything else",
                            vals: months.indices.map { i in rest.reduce(0) { $0 + $1.vals[i] } }))
        }
        withAnimation(DashboardStore.motion) { items = top }
    }
}

/// A short line in a series' ink and dash, for keys.
struct DashSwatch: View {
    let color: Color
    var dash: [CGFloat] = []
    var width: CGFloat = 2

    var body: some View {
        Canvas { ctx, size in
            var p = Path()
            p.move(to: CGPoint(x: 0, y: size.height / 2))
            p.addLine(to: CGPoint(x: size.width, y: size.height / 2))
            ctx.stroke(p, with: .color(color), style: StrokeStyle(lineWidth: width, dash: dash))
        }
        .frame(width: 24, height: 8)
        .accessibilityHidden(true)
    }
}

// MARK: - The year so far

/// What was saved, the average month, and the highest and lowest months.
struct YearCard: View {
    let figures: DashFigures
    let store: DashboardStore
    @State private var grow = 0.0

    private var rows: [InOut] { figures.inOut }
    private var n: Double { Double(max(rows.count, 1)) }
    private var saved: Double { rows.reduce(0) { $0 + $1.saved } }

    private var title: String {
        let m = figures.inOutMonths
        if let first = m.first, let last = m.last, first.prefix(4) == last.prefix(4), first.hasSuffix("-01") {
            return "The year so far"
        }
        return "These months"
    }

    var body: some View {
        DashCard(title: title) {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .top, spacing: 16) {
                    figure("Saved", saved)
                    figure("A month", saved / n)
                }
                VStack(spacing: 0) {
                    row("Average month out", gbpWhole(rows.reduce(0) { $0 + $1.out } / n))
                    row("Average month in", gbpWhole(rows.reduce(0) { $0 + $1.moneyIn } / n))
                    if let budget = figures.budgetTotal {
                        let totals = figures.months.indices
                            .filter { figures.inOutMonths.contains(figures.months[$0]) }
                            .map { figures.totals[$0] }
                        let over = totals.filter { $0 > budget }.count
                        row("Months over budget", "\(over) of \(figures.inOutMonths.count)", over > 0 ? BK.over : BK.ink)
                    }
                    if let hi = rows.max(by: { $0.out < $1.out }) {
                        row("Highest month", "\(DashMonth.short(hi.month)) · \(gbpWhole(hi.out))")
                    }
                    if let lo = rows.min(by: { $0.out < $1.out }) {
                        row("Lowest month", "\(DashMonth.short(lo.month)) · \(gbpWhole(lo.out))", last: true)
                    }
                }
            }
        }
        .drawIn("year", store, $grow)
    }

    /// A big serif figure that rolls up to its value the first time it's seen.
    private func figure(_ label: String, _ value: Double) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.footnote).foregroundStyle(BK.ink3)
            Text(gbpWhole(value * grow))
                .font(.system(.largeTitle, design: .serif).weight(.semibold).monospacedDigit())
                .foregroundStyle(value >= 0 ? BK.moneyIn : BK.over)
                .contentTransition(.numericText(value: value * grow))
                .minimumScaleFactor(0.6)
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private func row(_ label: String, _ value: String, _ color: Color = BK.ink, last: Bool = false) -> some View {
        VStack(spacing: 0) {
            HStack {
                Text(label).foregroundStyle(BK.ink2)
                Spacer()
                Text(value).monospacedDigit().foregroundStyle(color)
                    .contentTransition(.numericText())
            }
            .font(.subheadline)
            .padding(.vertical, 9)
            if !last { Divider().overlay(BK.hair2) }
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - In and out

/// Money in against money out each month.
struct InAndOutCard: View {
    let figures: DashFigures
    let store: DashboardStore
    @State private var grow = 0.0
    @State private var scrub: String?

    private var months: [String] { figures.inOutMonths }
    private var byMonth: [String: InOut] { Dictionary(figures.inOut.map { ($0.month, $0) }, uniquingKeysWith: { a, _ in a }) }
    private var inVals: [Double] { months.map { byMonth[$0]?.moneyIn ?? 0 } }
    private var outVals: [Double] { months.map { byMonth[$0]?.out ?? 0 } }

    private var domain: ClosedRange<Double> {
        let all = (inVals + outVals).filter { $0 > 0 }
        let lo = max(0, (all.min() ?? 0) * 0.9)
        let hi = niceTop(max(1, all.max() ?? 1) * 1.05)
        return lo...max(hi, lo + 1)
    }

    var body: some View {
        DashCard(title: "In and out") {
            HStack(spacing: 12) {
                key("In", BK.moneyIn)
                key("Out", BK.ink)
            }
        } content: {
            chart.frame(height: 230)
        }
        .drawIn("in-out", store, $grow)
    }

    private func key(_ label: String, _ color: Color) -> some View {
        HStack(spacing: 6) {
            Circle().fill(color).frame(width: 9, height: 9)
            Text(label).font(.footnote).foregroundStyle(BK.ink2)
        }
    }

    private var chart: some View {
        let lo = domain.lowerBound
        let names = ["In", "Out"]
        let values = [inVals, outVals]
        let colors = [BK.moneyIn, BK.ink]
        return Chart {
            ForEach(names.indices, id: \.self) { s in
                let name = names[s], vals = values[s], color = colors[s]
                ForEach(Array(months.enumerated()), id: \.element) { i, m in
                    LineMark(x: .value("Month", m), y: .value(name, lo + (vals[i] - lo) * grow), series: .value("Line", name))
                        .interpolationMethod(.monotone)
                        .foregroundStyle(color)
                        .lineStyle(StrokeStyle(lineWidth: 2.25, lineCap: .round, lineJoin: .round))
                        .annotation(position: .trailing, spacing: 4) {
                            if i == months.count - 1 {
                                Text(name).font(.caption.weight(.semibold)).foregroundStyle(color)
                            }
                        }
                        .accessibilityLabel("\(name), \(DashMonth.long(m))")
                        .accessibilityValue(gbpWhole(vals[i]))
                }
            }
            if let scrub, let i = months.firstIndex(of: scrub) {
                let saved = inVals[i] - outVals[i]
                heldLine(scrub, Callout(title: DashMonth.long(scrub), lines: [
                    ("In", gbpWhole(inVals[i]), BK.moneyIn),
                    ("Out", gbpWhole(outVals[i]), BK.ink),
                    (saved >= 0 ? "Saved" : "Overspent", gbpWhole(abs(saved)), saved >= 0 ? BK.moneyIn : BK.over),
                ]))
                ForEach(names.indices, id: \.self) { s in
                    PointMark(x: .value("Month", scrub), y: .value(names[s], lo + (values[s][i] - lo) * grow))
                        .symbol { HeldDot(color: colors[s]) }
                        .accessibilityHidden(true)
                }
            }
        }
        .chartYScale(domain: domain)
        .dashAxes(months)
        .modifier(Scrub(month: $scrub))
        .padding(.trailing, 8)
        .accessibilityLabel("Money in against money out each month")
    }
}

// MARK: - Where the money went

/// The last whole month: each pot's share, and what was saved.
struct WhereItWentCard: View {
    let figures: DashFigures
    let store: DashboardStore
    @State private var grow = 0.0

    private var month: String? {
        let thisMonth = DashMonth.key(.now)
        return figures.months.last { $0 < thisMonth } ?? figures.months.last
    }

    var body: some View {
        if let month {
            let i = figures.months.firstIndex(of: month) ?? -1
            let spent = figures.series.compactMap { p -> Share? in
                let v = i >= 0 ? p.vals[i] : 0
                return v > 0 ? Share(pot: p, value: v) : nil
            }
            let row = figures.inOut.first { $0.month == month }
            let saved = max(0, (row?.moneyIn ?? 0) - spent.reduce(0) { $0 + $1.value })
            DashCard(title: "Where \(DashMonth.name(month))'s money went") {
                VStack(alignment: .leading, spacing: 12) {
                    bar(spent, saved)
                    VStack(spacing: 0) {
                        ForEach(spent) { share in
                            HStack(spacing: 8) {
                                PotKey(index: share.pot.index)
                                Text(share.pot.name).foregroundStyle(BK.ink)
                                Spacer()
                                Text(gbpWhole(share.value)).monospacedDigit().foregroundStyle(BK.ink)
                            }
                            .font(.subheadline)
                            .padding(.vertical, 8)
                            .accessibilityElement(children: .combine)
                            Divider().overlay(BK.hair2)
                        }
                        if saved > 0 {
                            HStack {
                                Text("Saved")
                                Spacer()
                                Text(gbpWhole(saved)).monospacedDigit()
                            }
                            .font(.subheadline)
                            .foregroundStyle(BK.moneyIn)
                            .padding(.vertical, 8)
                            .accessibilityElement(children: .combine)
                        }
                    }
                }
            }
            .drawIn("where", store, $grow)
        }
    }

    /// One bar shared out between the pots, then what was saved; it unrolls from the left.
    private struct Share: Identifiable {
        let pot: PotSeries
        let value: Double
        var id: String { pot.id }
    }

    private func bar(_ spent: [Share], _ saved: Double) -> some View {
        let total = max(1, spent.reduce(0) { $0 + $1.value } + saved)
        return GeometryReader { geo in
            let usable = geo.size.width - CGFloat(max(0, spent.count + (saved > 0 ? 1 : 0) - 1)) * 2
            HStack(spacing: 2) {
                ForEach(spent) { share in
                    Rectangle()
                        .fill(share.pot.ink.opacity(share.pot.repeats ? 0.42 : 1))
                        .frame(width: max(2, usable * share.value / total))
                }
                if saved > 0 {
                    Rectangle()
                        .fill(BK.moneyIn.opacity(0.18))
                        .overlay(Rectangle().strokeBorder(BK.moneyIn, style: StrokeStyle(lineWidth: 1, dash: [3, 2])))
                        .frame(width: max(2, usable * saved / total))
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 2))
            .scaleEffect(x: grow, anchor: .leading)
        }
        .frame(height: 26)
        .accessibilityElement()
        .accessibilityLabel(spent.map { "\($0.pot.name) \(gbpWhole($0.value))" }.joined(separator: ", ")
                            + (saved > 0 ? ", saved \(gbpWhole(saved))" : ""))
    }
}

// MARK: - Top merchants

struct TopMerchantsCard: View {
    let figures: DashFigures
    let store: DashboardStore
    @State private var grow = 0.0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        DashCard(title: "Top merchants") {
            if figures.merchants.isEmpty {
                Text("No merchants in these months.").font(.footnote).foregroundStyle(BK.ink3)
            } else {
                let most = max(1, figures.merchants.first?.total.double ?? 1)
                VStack(spacing: 12) {
                    ForEach(Array(figures.merchants.enumerated()), id: \.element.id) { i, m in
                        VStack(alignment: .leading, spacing: 5) {
                            HStack(spacing: 8) {
                                Text(m.merchant).foregroundStyle(BK.ink).lineLimit(1)
                                Spacer(minLength: 6)
                                Text("\(m.count)×").font(.footnote).foregroundStyle(BK.ink3)
                                Text(gbpWhole(m.total.double)).fontWeight(.semibold).monospacedDigit().foregroundStyle(BK.ink)
                            }
                            .font(.subheadline)
                            GeometryReader { geo in
                                ZStack(alignment: .leading) {
                                    Capsule().fill(BK.hair2)
                                    Capsule().fill(BK.act)
                                        .frame(width: geo.size.width * m.total.double / most * grow)
                                        // Each bar follows the one above it by a beat.
                                        .animation(reduceMotion ? nil : BKMotion.chartIn.delay(Double(i) * 0.05), value: grow)
                                }
                            }
                            .frame(height: 5)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            }
        }
        .drawIn("merchants", store, $grow)
    }
}

// MARK: - Saved each month

/// Money in less money out for each month: above the line saved, below it overspent.
/// Tap a month to read it.
struct SavedEachCard: View {
    let figures: DashFigures
    let store: DashboardStore
    @State private var grow = 0.0
    @State private var picked: String?

    private var shown: [String] { Array(figures.inOutMonths.suffix(14)) }
    private var vals: [String: Double] {
        Dictionary(figures.inOut.map { ($0.month, $0.saved) }, uniquingKeysWith: { a, _ in a })
    }

    var body: some View {
        let vals = self.vals
        let most = niceTop(max(1, shown.map { abs(vals[$0] ?? 0) }.max() ?? 1) * 1.15)
        let labelAll = shown.count <= 7
        DashCard(title: "Saved each month") {
            Chart {
                RuleMark(y: .value("Zero", 0.0)).foregroundStyle(BK.ink3).lineStyle(StrokeStyle(lineWidth: 1))
                ForEach(shown, id: \.self) { m in
                    let v = vals[m] ?? 0
                    BarMark(x: .value("Month", m), y: .value("Saved", v * grow), width: .ratio(0.58))
                        .foregroundStyle(v >= 0 ? BK.moneyIn : BK.over)
                        .opacity(picked == nil || picked == m ? 1 : 0.4)
                        .annotation(position: v >= 0 ? .top : .bottom, spacing: 3) {
                            if labelAll || picked == m {
                                Text((v < 0 ? "−" : "") + gbpWhole(abs(v)))
                                    .font(.caption2.weight(picked == m ? .semibold : .regular))
                                    .monospacedDigit()
                                    .foregroundStyle(v >= 0 ? BK.moneyIn : BK.over)
                            }
                        }
                        .accessibilityLabel(DashMonth.long(m))
                        .accessibilityValue((v < 0 ? "overspent " : "saved ") + gbpWhole(abs(v)))
                }
            }
            .chartYScale(domain: -most...most)
            .chartYAxis(.hidden)
            .chartXAxis {
                AxisMarks(values: tickMonths(shown)) { v in
                    AxisValueLabel {
                        if let m = v.as(String.self) { Text(DashMonth.short(m)) }
                    }
                    .foregroundStyle(BK.ink3)
                }
            }
            .chartOverlay { proxy in
                GeometryReader { geo in
                    Rectangle().fill(.clear).contentShape(Rectangle())
                        .onTapGesture { location in
                            let m = chartPoint(location, proxy, geo).month
                            withAnimation(BKMotion.press) { picked = (m == picked) ? nil : m }
                        }
                }
            }
            .sensoryFeedback(.selection, trigger: picked)
            .frame(height: 210)
        }
        .drawIn("saved", store, $grow)
    }
}
