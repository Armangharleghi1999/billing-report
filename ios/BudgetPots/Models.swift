import Foundation

struct Pot: Codable, Identifiable, Hashable {
    let id: Int
    let name: String
    let budget: Money
    let spent: Money
    let pending: Money
    let income: Money
    let netSpent: Money?  // spent - income; optional so older servers still decode
    let remaining: Money
    let upfront: Money?  // part of spent paid upfront (rent, a trip): left out of the pace
    let usedFraction: Double
    let status: String  // ok | ahead | over
    /// Catches spending whose category has no pot; optional so older servers still decode.
    let isDefault: Bool?

    /// What the pot has really used: spending less money paid back into it.
    var used: Money { netSpent ?? Money(spent.value - income.value) }

    /// The pot as it would look with another budget (Edit pots preview).
    /// Same rules as the server's build_pots.
    func withBudget(_ newBudget: Decimal, monthFraction: Double) -> Pot {
        let net = used.value
        let left = newBudget - net
        let usedFraction: Double
        if newBudget > 0 {
            usedFraction = NSDecimalNumber(decimal: net / newBudget).doubleValue
        } else {
            usedFraction = net > 0 ? 1 : 0
        }
        // Pace leaves out payments made upfront (rent, a trip).
        let paidUpfront = upfront?.value ?? 0
        let rest = newBudget - paidUpfront
        let pace = rest > 0 ? NSDecimalNumber(decimal: (net - paidUpfront) / rest).doubleValue : 0
        let status = left < 0 ? "over" : (pace > monthFraction + 0.1 ? "ahead" : "ok")
        return Pot(
            id: id, name: name, budget: Money(newBudget), spent: spent, pending: pending,
            income: income, netSpent: netSpent, remaining: Money(left), upfront: upfront,
            usedFraction: usedFraction, status: status, isDefault: isDefault)
    }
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

extension PotsResponse {
    /// The pots with these budgets in place, totals included (Edit pots preview).
    func withBudgets(_ budgets: [Int: Decimal]) -> PotsResponse {
        let edited = pots.map { pot in
            budgets[pot.id].map { pot.withBudget($0, monthFraction: monthFraction) } ?? pot
        }
        return PotsResponse(
            month: month, dayOfMonth: dayOfMonth, daysInMonth: daysInMonth,
            monthFraction: monthFraction,
            totalBudget: Money(edited.reduce(Decimal(0)) { $0 + $1.budget.value }),
            totalSpent: totalSpent, totalIncome: totalIncome,
            totalRemaining: Money(edited.reduce(Decimal(0)) { $0 + $1.remaining.value }),
            salary: salary, unallocatedIncome: unallocatedIncome,
            unallocatedCount: unallocatedCount, unpottedSpend: unpottedSpend,
            pots: edited, accounts: accounts, lastSyncedAt: lastSyncedAt)
    }

    /// The pots in this order (drag to reorder shows it before the server answers).
    func withOrder(_ ids: [Int]) -> PotsResponse {
        let byID = Dictionary(uniqueKeysWithValues: pots.map { ($0.id, $0) })
        let ordered = ids.compactMap { byID[$0] } + pots.filter { !ids.contains($0.id) }
        return PotsResponse(
            month: month, dayOfMonth: dayOfMonth, daysInMonth: daysInMonth,
            monthFraction: monthFraction, totalBudget: totalBudget, totalSpent: totalSpent,
            totalIncome: totalIncome, totalRemaining: totalRemaining, salary: salary,
            unallocatedIncome: unallocatedIncome, unallocatedCount: unallocatedCount,
            unpottedSpend: unpottedSpend, pots: ordered, accounts: accounts,
            lastSyncedAt: lastSyncedAt)
    }

    /// Everything the pots count as pending this month.
    var totalPending: Decimal { pots.reduce(Decimal(0)) { $0 + $1.pending.value } }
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
    /// Customise allocation: the pots this payment is split across.
    let splits: [Split]?
    /// In a pot's list: the part of this payment that is in that pot.
    let potAmount: Money?

    var uid: String { "\(kind)-\(id)" }
    var isTap: Bool { kind == "tap" }
    var isSplit: Bool { !(splits ?? []).isEmpty }
}

/// One part of a split payment.
struct Split: Codable, Hashable {
    let potId: Int
    let amount: Money
}

struct SplitsBody: Encodable {
    let splits: [Split]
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

/// Edit pots: every changed budget, saved together.
struct BudgetsBody: Encodable {
    struct Entry: Encodable {
        let potId: Int
        let monthlyBudget: Money
    }
    let budgets: [Entry]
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

// MARK: - To review (rules v2)

/// A payment waiting in To review: a bank transaction or an Apple Pay tap.
struct ReviewItem: Codable, Hashable, Identifiable {
    let kind: String  // transaction | tap
    let id: Int
    let date: String
    let description: String
    let amount: Money
    let isCredit: Bool
    let status: String
    let origin: String?
    let merchantId: Int?
    let merchant: String?
    let suggestedCategoryId: Int?
    let suggestedCategory: String?
    let why: String
    let potId: Int?

    var uid: String { "\(kind)-\(id)" }
    var isTap: Bool { kind == "tap" }

    /// The same payment as a pot list item, for the Move to pot sheet.
    var asItem: Item {
        Item(
            kind: kind, id: id, date: date, description: description, merchant: merchant,
            amount: amount, isCredit: isCredit, status: status, category: nil, potId: potId,
            potSource: nil, cardName: nil, splits: nil, potAmount: nil)
    }
}

/// Spending from one merchant, confirmed with one tap.
struct ReviewGroup: Codable, Hashable, Identifiable {
    let merchantId: Int
    let name: String
    let isPayee: Bool
    let count: Int
    let total: Money
    let latest: String
    let suggestedCategoryId: Int?
    let suggestedCategory: String?
    let why: String
    let items: [ReviewItem]

    var id: Int { merchantId }
}

struct ReviewResponse: Codable {
    let live: Bool
    let count: Int
    let unconfirmedSpend: Money
    let groups: [ReviewGroup]
    /// Merchants asked about every time: one payment at a time.
    let each: [ReviewItem]
    let moneyIn: [ReviewItem]
}

struct LabelCategory: Codable, Hashable, Identifiable {
    let id: Int
    let key: String
    let name: String
    let kind: String  // spend | income | salary | internal
    let hidden: Bool
    /// The pot its money goes to; nil means the default pot. Optional for older servers.
    let potId: Int?

    /// Income categories are only for money in (the web's categoriesFor).
    func fits(isCredit: Bool) -> Bool {
        !hidden && (isCredit || (kind != "income" && kind != "salary"))
    }
}

struct LabelResult: Codable {
    let changed: Int
    /// Three or more different one-off answers for this merchant.
    let suggestAlwaysReview: Bool?
}

struct ConfirmGroupBody: Encodable {
    let merchantId: Int
    let categoryId: Int
}

/// How far a category change reaches.
enum LabelScope: String, Encodable, CaseIterable {
    case one
    case future
    case payerAmount = "payer_amount"
}

struct LabelBody: Encodable {
    let categoryId: Int
    let scope: LabelScope
}

/// Drag to reorder: every pot id, once, in the new order.
struct PotOrderBody: Encodable {
    let potIds: [Int]
}

/// A rule saved from the phone. Only what the app makes: always split a merchant's
/// spending across pots by percentage.
struct SplitRuleBody: Encodable {
    struct Conditions: Encodable {
        let merchantId: Int
        let direction: String
    }
    struct Part: Encodable {
        let potId: Int
        let percent: Int
    }
    struct Actions: Encodable {
        let split: [Part]
    }
    let conditions: Conditions
    let actions: Actions
}
