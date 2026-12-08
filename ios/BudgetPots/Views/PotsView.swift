import SwiftUI

/// Home screen: what's left in each pot this month.
struct PotsView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        NavigationStack {
            content
                .navigationTitle(model.pots.map { ServerDate.monthTitle($0.month) } ?? "Pots")
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        NavigationLink {
                            ToSortView()
                        } label: {
                            Label(toSortLabel, systemImage: model.toSort.isEmpty ? "tray" : "tray.full")
                                .labelStyle(.titleAndIcon)
                        }
                    }
                    ToolbarItem(placement: .topBarTrailing) {
                        NavigationLink {
                            SettingsView()
                        } label: {
                            Image(systemName: "gearshape")
                        }
                        .accessibilityLabel("Settings")
                    }
                }
                .navigationDestination(for: Pot.self) { pot in
                    PotDetailView(pot: pot)
                }
                .task {
                    await model.load()
                    await model.refresh()
                }
        }
    }

    private var toSortLabel: String {
        model.toSort.isEmpty ? "To sort" : "To sort (\(model.toSort.count))"
    }

    @ViewBuilder
    private var content: some View {
        if !model.isConfigured {
            ContentUnavailableView {
                Label("Connect your server", systemImage: "server.rack")
            } description: {
                Text("Add your server's Tailscale address and device token in Settings.")
            } actions: {
                NavigationLink("Open Settings") { SettingsView() }
                    .buttonStyle(.borderedProminent)
            }
        } else if let pots = model.pots {
            List {
                Section {
                    SummaryHeader(pots: pots, status: model.statusMessage, error: model.errorMessage)
                }
                Section {
                    ForEach(pots.pots) { pot in
                        NavigationLink(value: pot) {
                            PotRow(pot: pot, monthFraction: pots.monthFraction)
                        }
                    }
                }
                if pots.unallocatedCount > 0 {
                    Section {
                        NavigationLink {
                            ToSortView()
                        } label: {
                            Label(
                                "\(pots.unallocatedIncome.formatted) received with no pot",
                                systemImage: "arrow.down.circle")
                        }
                    }
                }
            }
            .refreshable {
                await model.refresh()
            }
        } else if model.isLoading {
            ProgressView("Loading pots")
        } else {
            ContentUnavailableView {
                Label("Couldn't load pots", systemImage: "wifi.exclamationmark")
            } description: {
                Text(model.errorMessage ?? "Pull to try again.")
            } actions: {
                Button("Try again") { Task { await model.refresh() } }
                    .buttonStyle(.borderedProminent)
            }
        }
    }
}

struct SummaryHeader: View {
    let pots: PotsResponse
    let status: String?
    let error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Left this month")
                .font(.subheadline)
                .foregroundStyle(.secondary)
            Text(pots.totalRemaining.formatted)
                .font(.system(size: 40, weight: .bold, design: .rounded).monospacedDigit())
                .foregroundStyle(pots.totalRemaining.isNegative ? Color.red : Color.primary)
            Text("of \(pots.totalBudget.formatted) · day \(pots.dayOfMonth) of \(pots.daysInMonth)")
                .font(.subheadline)
                .foregroundStyle(.secondary)
            ProgressView(value: min(max(pots.monthFraction, 0), 1))
                .tint(.secondary)
            if let error {
                Label(error, systemImage: "exclamationmark.triangle")
                    .font(.caption)
                    .foregroundStyle(.orange)
            } else if let updated = ServerDate.parse(pots.lastSyncedAt) {
                Text("Bank data updated \(updated.formatted(.relative(presentation: .named)))")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
    }
}

struct PotRow: View {
    let pot: Pot
    let monthFraction: Double

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(pot.name)
                    .font(.headline)
                Spacer()
                Text(pot.remaining.formatted)
                    .font(.headline.monospacedDigit())
                    .foregroundStyle(pot.remaining.isNegative ? Color.red : Color.primary)
            }
            PaceBar(used: pot.usedFraction, pace: monthFraction, status: pot.status)
            HStack(spacing: 4) {
                Text("\(pot.spent.formatted) of \(pot.budget.formatted)")
                if pot.pending.value > 0 {
                    Text("· \(pot.pending.formatted) pending")
                }
                if pot.income.value > 0 {
                    Text("· \(pot.income.formatted) in")
                }
            }
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}

/// Bar of money used, with a tick showing how far through the month we are.
struct PaceBar: View {
    let used: Double
    let pace: Double
    let status: String

    private var color: Color {
        switch status {
        case "over": return .red
        case "ahead": return .orange
        default: return .green
        }
    }

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.secondary.opacity(0.2))
                Capsule()
                    .fill(color)
                    .frame(width: geo.size.width * min(max(used, 0), 1))
                Rectangle()
                    .fill(Color.primary.opacity(0.7))
                    .frame(width: 2, height: 14)
                    .offset(x: geo.size.width * min(max(pace, 0), 1) - 1)
            }
        }
        .frame(height: 8)
        .padding(.vertical, 3)
        .accessibilityHidden(true)
    }
}
