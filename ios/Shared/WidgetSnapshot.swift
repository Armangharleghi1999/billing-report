import Foundation

/// What the app hands to the home-screen widget through the shared App Group.
struct WidgetSnapshot: Codable {
    struct PotLine: Codable, Hashable {
        let name: String
        let remaining: Decimal
        let budget: Decimal
        let status: String
    }

    let updatedAt: Date
    let month: String
    let totalRemaining: Decimal
    let totalBudget: Decimal
    let monthFraction: Double
    let pots: [PotLine]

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
        totalRemaining: 1842.50,
        totalBudget: 5000,
        monthFraction: 0.45,
        pots: [
            PotLine(name: "Groceries", remaining: 212.40, budget: 400, status: "ok"),
            PotLine(name: "Eating out", remaining: 96.10, budget: 600, status: "ahead"),
            PotLine(name: "Transport", remaining: 131.00, budget: 200, status: "ok"),
            PotLine(name: "Shopping", remaining: -24.99, budget: 300, status: "over"),
        ]
    )
}
