import SwiftUI
import WidgetKit

// UNTESTED: rewritten on Windows without Xcode (Banknote redesign, step 6).
// Check both Home Screen sizes, both Lock Screen widgets and the tinted Home
// Screen; see ios/README.md.

struct PotsEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot?
}

/// The widgets show the last numbers the app loaded. The app refreshes them
/// every time it opens or you pull to refresh.
struct PotsProvider: TimelineProvider {
    func placeholder(in context: Context) -> PotsEntry {
        PotsEntry(date: .now, snapshot: .sample)
    }

    func getSnapshot(in context: Context, completion: @escaping (PotsEntry) -> Void) {
        let snapshot = context.isPreview ? .sample : (WidgetSnapshot.load() ?? .sample)
        completion(PotsEntry(date: .now, snapshot: snapshot))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<PotsEntry>) -> Void) {
        let entry = PotsEntry(date: .now, snapshot: WidgetSnapshot.load())
        completion(Timeline(entries: [entry], policy: .after(.now.addingTimeInterval(30 * 60))))
    }
}

private func whole(_ value: Decimal) -> String { Money(value).formattedWhole }
private func double(_ value: Decimal?) -> Double {
    guard let value else { return 0 }
    return NSDecimalNumber(decimal: value).doubleValue
}

/// The month as one bar: everything spent against everything budgeted.
private struct MonthBar: View {
    let s: WidgetSnapshot
    var height: CGFloat = 10

    var body: some View {
        EngravedBar(
            budget: double(s.totalBudget),
            net: double(s.net),
            pending: double(s.totalPending),
            upfront: double(s.upfront),
            today: s.monthFraction,
            ink: BK.pot(0),
            height: height,
            animated: false)
    }
}

// MARK: Home Screen

struct PotsWidgetView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.widgetRenderingMode) private var renderingMode
    let entry: PotsEntry

    var body: some View {
        Group {
            if let snapshot = entry.snapshot {
                switch family {
                case .systemSmall: small(snapshot)
                default: medium(snapshot)
                }
            } else {
                VStack(alignment: .leading, spacing: 6) {
                    PotsMark()
                        .stroke(BK.ink3, lineWidth: 1.2)
                        .frame(width: 28, height: 28)
                    Text("Open Pots to load your budgets")
                        .font(.footnote)
                        .foregroundStyle(BK.ink2)
                }
            }
        }
        .containerBackground(for: .widget) { BK.paper }
    }

    private func leftFigure(_ s: WidgetSnapshot, size: CGFloat) -> some View {
        Text(whole(s.totalRemaining))
            .font(.system(size: size, weight: .semibold, design: .serif).monospacedDigit())
            .foregroundStyle(s.totalRemaining < 0 ? BK.over : BK.ink)
            .minimumScaleFactor(0.6)
            .lineLimit(1)
            .widgetAccentable()
    }

    private func small(_ s: WidgetSnapshot) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Left this month")
                .font(.caption.weight(.semibold))
                .foregroundStyle(BK.ink2)
            leftFigure(s, size: 34)
            Text("of \(whole(s.totalBudget))")
                .font(.caption)
                .foregroundStyle(BK.ink3)
            Spacer(minLength: 4)
            MonthBar(s: s, height: 9)
            ForEach(s.pots.filter { $0.status == "over" }.prefix(1), id: \.self) { pot in
                Text("\(pot.name) over by \(whole(-pot.remaining))")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(BK.over)
                    .lineLimit(1)
                    .padding(.top, 4)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func medium(_ s: WidgetSnapshot) -> some View {
        HStack(alignment: .top, spacing: 16) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Left this month")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(BK.ink2)
                leftFigure(s, size: 30)
                Text("of \(whole(s.totalBudget))")
                    .font(.caption)
                    .foregroundStyle(BK.ink3)
                Spacer(minLength: 4)
                if let day = s.dayOfMonth {
                    Text("Day \(day)")
                        .font(.caption2)
                        .foregroundStyle(BK.ink3)
                }
                Text(s.updatedAt, style: .relative)
                    .font(.caption2)
                    .foregroundStyle(BK.ink3)
            }
            .frame(width: 112, alignment: .leading)

            VStack(alignment: .leading, spacing: 7) {
                ForEach(Array(s.pots.prefix(4).enumerated()), id: \.element) { i, pot in
                    VStack(alignment: .leading, spacing: 1) {
                        HStack(spacing: 5) {
                            PotKey(index: pot.ink ?? i, size: 7)
                            Text(pot.name)
                                .lineLimit(1)
                                .foregroundStyle(BK.ink)
                            Spacer(minLength: 4)
                            Text(whole(pot.remaining))
                                .font(.system(.caption, design: .serif).weight(.semibold).monospacedDigit())
                                .foregroundStyle(pot.remaining < 0 ? BK.over : BK.ink)
                        }
                        .font(.caption)
                        EngravedBar(
                            budget: double(pot.budget),
                            net: double(pot.budget - pot.remaining),
                            pending: double(pot.pending),
                            today: nil,
                            ink: renderingMode == .fullColor ? BK.pot(pot.ink ?? i) : .primary,
                            height: 5,
                            animated: false)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
    }
}

struct PotsWidget: Widget {
    let kind = "BudgetPotsWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: PotsProvider()) { entry in
            PotsWidgetView(entry: entry)
        }
        .configurationDisplayName("Pots left")
        .description("What's left in your budget pots this month.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

// MARK: Lock Screen

struct PotsLockView: View {
    @Environment(\.widgetFamily) private var family
    let entry: PotsEntry

    /// What's left as a share of the budget, for the gauges.
    private func leftShare(_ s: WidgetSnapshot) -> Double {
        let budget = double(s.totalBudget)
        guard budget > 0 else { return 0 }
        return min(max(double(s.totalRemaining) / budget, 0), 1)
    }

    var body: some View {
        Group {
            if let s = entry.snapshot {
                switch family {
                case .accessoryCircular: circular(s)
                default: rectangular(s)
                }
            } else {
                Text("Open Pots").font(.caption)
            }
        }
        .containerBackground(for: .widget) { Color.clear }
    }

    private func rectangular(_ s: WidgetSnapshot) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Left this month")
                .font(.caption2.weight(.semibold))
                .widgetAccentable()
            Text(whole(s.totalRemaining))
                .font(.system(.title3, design: .serif).weight(.semibold).monospacedDigit())
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            Gauge(value: leftShare(s)) {
                Text("Left")
            }
            .gaugeStyle(.accessoryLinearCapacity)
            .accessibilityLabel("\(whole(s.totalRemaining)) left of \(whole(s.totalBudget))")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func circular(_ s: WidgetSnapshot) -> some View {
        Gauge(value: leftShare(s)) {
            Text("Left")
        } currentValueLabel: {
            VStack(spacing: -1) {
                Text(whole(s.totalRemaining))
                    .font(.system(size: 12, weight: .semibold, design: .serif).monospacedDigit())
                    .minimumScaleFactor(0.5)
                Text("left").font(.system(size: 9))
            }
        }
        .gaugeStyle(.accessoryCircularCapacity)
        .widgetAccentable()
        .accessibilityLabel("\(whole(s.totalRemaining)) left this month")
    }
}

struct PotsLockWidget: Widget {
    let kind = "BudgetPotsLockWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: PotsProvider()) { entry in
            PotsLockView(entry: entry)
        }
        .configurationDisplayName("Left this month")
        .description("What's left across every pot, on the Lock Screen.")
        .supportedFamilies([.accessoryRectangular, .accessoryCircular])
    }
}

@main
struct BudgetPotsWidgets: WidgetBundle {
    var body: some Widget {
        PotsWidget()
        PotsLockWidget()
    }
}
