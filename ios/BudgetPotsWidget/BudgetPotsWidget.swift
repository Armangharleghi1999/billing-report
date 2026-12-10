import SwiftUI
import WidgetKit

struct PotsEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot?
}

/// The widget shows the last numbers the app loaded. The app refreshes them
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

private func money(_ value: Decimal) -> String {
    Money(value).formattedWhole
}

private func color(for status: String) -> Color {
    switch status {
    case "over": return .red
    case "ahead": return .orange
    default: return .green
    }
}

struct PotsWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: PotsEntry

    var body: some View {
        Group {
            if let snapshot = entry.snapshot {
                switch family {
                case .systemSmall:
                    small(snapshot)
                default:
                    medium(snapshot)
                }
            } else {
                Text("Open Pots to load your budgets")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .containerBackground(.fill.tertiary, for: .widget)
    }

    private func small(_ s: WidgetSnapshot) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Left this month")
                .font(.caption)
                .foregroundStyle(.secondary)
            Text(money(s.totalRemaining))
                .font(.system(.title, design: .rounded).bold().monospacedDigit())
                .minimumScaleFactor(0.6)
                .lineLimit(1)
                .foregroundStyle(s.totalRemaining < 0 ? Color.red : Color.primary)
            Spacer(minLength: 0)
            ForEach(s.pots.filter { $0.status != "ok" }.prefix(2), id: \.self) { pot in
                HStack(spacing: 4) {
                    Circle().fill(color(for: pot.status)).frame(width: 6, height: 6)
                    Text(pot.name).lineLimit(1)
                    Spacer(minLength: 2)
                    Text(money(pot.remaining)).monospacedDigit()
                }
                .font(.caption2)
            }
            Text(s.updatedAt, style: .relative)
                .font(.caption2)
                .foregroundStyle(.secondary)
        }
    }

    private func medium(_ s: WidgetSnapshot) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(money(s.totalRemaining))
                    .font(.system(.title2, design: .rounded).bold().monospacedDigit())
                    .foregroundStyle(s.totalRemaining < 0 ? Color.red : Color.primary)
                Text("left")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Spacer()
                Text(s.updatedAt, style: .relative)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
            ForEach(s.pots.prefix(4), id: \.self) { pot in
                HStack(spacing: 6) {
                    Text(pot.name)
                        .lineLimit(1)
                        .frame(width: 92, alignment: .leading)
                    ProgressView(value: fraction(pot))
                        .tint(color(for: pot.status))
                    Text(money(pot.remaining))
                        .monospacedDigit()
                        .frame(width: 56, alignment: .trailing)
                }
                .font(.caption)
            }
        }
    }

    private func fraction(_ pot: WidgetSnapshot.PotLine) -> Double {
        guard pot.budget > 0 else { return 1 }
        let used = (pot.budget - pot.remaining) / pot.budget
        return min(max(NSDecimalNumber(decimal: used).doubleValue, 0), 1)
    }
}

@main
struct BudgetPotsWidget: Widget {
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
