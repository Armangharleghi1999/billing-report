import Foundation

/// What the app hands to the home-screen widget through the shared App Group.
struct WidgetSnapshot: Codable {
    struct PotLine: Codable, Hashable {
        let name: String
        let remaining: Decimal
        let budget: Decimal
        let status: String
        /// Its place in the pot order, for its ink. Optional: older snapshots lack it.
        var ink: Int? = nil
        var pending: Decimal? = nil
    }

    let updatedAt: Date
    let month: String
    let totalRemaining: Decimal
    let totalBudget: Decimal
    let monthFraction: Double
    let pots: [PotLine]
    var dayOfMonth: Int? = nil
    var totalPending: Decimal? = nil
    var upfront: Decimal? = nil

    private static let key = "widgetSnapshot"

    static var appGroupID: String? {
        Bundle.main.object(forInfoDictionaryKey: "AppGroupID") as? String
    }

    private static var defaults: UserDefaults? {
        guard let id = appGroupID, !id.isEmpty else { return nil }
        return UserDefaults(suiteName: id)
    }

    func save() {
        guard let data = try? JSONEncoder().encode(self) else { return }
        Self.defaults?.set(data, forKey: Self.key)
    }

    static func load() -> WidgetSnapshot? {
        guard let data = defaults?.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(WidgetSnapshot.self, from: data)
    }

    static let sample = WidgetSnapshot(
        updatedAt: .now,
        month: "2026-12",
        totalRemaining: 508.24,
        totalBudget: 2590,
        monthFraction: 0.45,
        pots: [
            PotLine(name: "Rent & bills", remaining: 157.51, budget: 1450, status: "ok", ink: 0),
            PotLine(name: "Groceries", remaining: 179.48, budget: 380, status: "ok", ink: 1, pending: 30.60),
            PotLine(name: "Eating out", remaining: -2.80, budget: 300, status: "over", ink: 2),
            PotLine(name: "Transport", remaining: 136.30, budget: 160, status: "ok", ink: 3),
            PotLine(name: "Everything else", remaining: 37.75, budget: 300, status: "ahead", ink: 4),
        ],
        dayOfMonth: 13,
        totalPending: 30.60
    )

    /// Spent less money in, across every pot.
    var net: Decimal { totalBudget - totalRemaining }
}
