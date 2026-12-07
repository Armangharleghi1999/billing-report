import Foundation

struct Pot: Codable, Identifiable, Hashable {
    let id: Int
    let name: String
    let budget: Money
    let spent: Money
    let pending: Money
    let income: Money
    let remaining: Money
    let usedFraction: Double
    let status: String  // ok | ahead | over
}

struct Account: Codable, Identifiable, Hashable {
    let id: Int
    let name: String
    let institution: String?
    let balance: Money?
    let lastSyncedAt: String?
    let lastSyncError: String?
    let walletCardNames: String?
}

struct PotsResponse: Codable {
    let month: String
    let dayOfMonth: Int
    let daysInMonth: Int
    let monthFraction: Double
    let totalBudget: Money
    let totalSpent: Money
    let totalIncome: Money
    let totalRemaining: Money
    let salary: Money
    let unallocatedIncome: Money
    let unallocatedCount: Int
    let unpottedSpend: Money
    let pots: [Pot]
    let accounts: [Account]
    let lastSyncedAt: String?
}

struct RefreshResponse: Codable {
    let synced: Bool
    let message: String
    let pots: PotsResponse
}

/// A bank transaction or an Apple Pay tap in a pot.
struct Item: Codable, Hashable {
    let kind: String  // transaction | tap
    let id: Int
    let date: String
    let description: String
    let merchant: String?
    let amount: Money
    let isCredit: Bool
    let status: String  // booked | pending | tap
    let category: String?
    let potId: Int?
    let potSource: String?
    let cardName: String?

    var uid: String { "\(kind)-\(id)" }
    var isTap: Bool { kind == "tap" }
}

struct SetPotBody: Encodable {
    let potId: Int?
    let saveRule: Bool
    let matchAmount: Bool

    enum CodingKeys: String, CodingKey { case potId, saveRule, matchAmount }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(potId, forKey: .potId)  // sends null to clear
        try container.encode(saveRule, forKey: .saveRule)
        try container.encode(matchAmount, forKey: .matchAmount)
    }
}

struct BudgetBody: Encodable {
    let monthlyBudget: Money
}

enum ServerDate {
    private static let london = TimeZone(identifier: "Europe/London") ?? .current

    private static let dateTime: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = london
        f.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
        return f
    }()

    private static let day: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = london
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    /// The server sends naive UK local times such as 2026-12-07T21:30:00.123456.
    static func parse(_ text: String?) -> Date? {
        guard let text, text.count >= 10 else { return nil }
        if text.count >= 19, let date = dateTime.date(from: String(text.prefix(19))) {
            return date
        }
        return day.date(from: String(text.prefix(10)))
    }

    static func monthTitle(_ month: String) -> String {
        guard let date = day.date(from: month + "-01") else { return month }
        return date.formatted(.dateTime.month(.wide).year())
    }
}
