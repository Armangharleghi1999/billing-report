import Foundation
import Observation
import SwiftUI
import UIKit

// UNTESTED: written on Windows without Xcode (iPhone Dashboard).
// The web Dashboard (frontend/src/pages/Dashboard.tsx) on the phone: the same
// figures from /api/app/dashboard, worked out the same way.

// MARK: - What the server sends

struct MonthlySpend: Decodable, Hashable {
    let month: String  // "2026-11"
    let category: String
    let total: Money
}

struct InOut: Decodable, Hashable {
    let month: String
    let income: Money
    let expenses: Money
    let moneyFromFriends: Money
    let savings: Money

    /// Money in is income only: money from people already comes off `expenses`
    /// (net spending), as on the web.
    var moneyIn: Double { income.double }
    var out: Double { expenses.double }
    var saved: Double { moneyIn - out }
}

struct MerchantTotal: Decodable, Hashable, Identifiable {
    let merchant: String
    let total: Money
    let count: Int
    var id: String { merchant }
}

struct DayRange: Decodable, Hashable {
    let start: String  // "2026-02-01"
    let end: String
}

struct DashboardResponse: Decodable {
    let monthly: [MonthlySpend]
    let inOut: [InOut]
    let merchants: [MerchantTotal]
    let statementsRange: DayRange?
}

struct DrillRow: Decodable, Hashable {
    let month: String
    let description: String
    let total: Money
}

struct FlowMerchant: Decodable, Hashable {
    let name: String
    let total: Money
}

struct FlowCategory: Decodable, Hashable {
    let name: String
    let total: Money
    let merchants: [FlowMerchant]
}

struct SpendingFlowData: Decodable, Hashable {
    let income: Money
    let categories: [FlowCategory]
    let unspent: Money
}

/// A payment in a cell of Categories by month.
struct Payment: Decodable, Identifiable, Hashable {
    let id: Int
    let date: String
    let description: String
    let merchant: String?
    let merchantName: String?
    let amount: Money
    let category: String?
    let isCredit: Bool
}

struct CategoryChange: Encodable {
    let id: Int
    let category: String
}

struct MerchantNote: Codable, Hashable {
    let merchant: String
    let note: String
}

// Money.double lives in Views/PotsView.swift.

// MARK: - Endpoints

extension APIClient {
    private func dates(_ start: String, _ end: String) -> [URLQueryItem] {
        var q: [URLQueryItem] = []
        if !start.isEmpty { q.append(URLQueryItem(name: "start_date", value: start)) }
        if !end.isEmpty { q.append(URLQueryItem(name: "end_date", value: end)) }
        return q
    }

    func dashboard(start: String, end: String) async throws -> DashboardResponse {
        try await get("api/app/dashboard", query: dates(start, end))
    }

    /// Spending by month and category; with friends, money back from friends is
    /// its own "Money From Friends" category (Categories by month).
    func monthlySpend(start: String, end: String, withFriends: Bool) async throws -> [MonthlySpend] {
        try await get(
            "api/app/dashboard/monthly",
            query: dates(start, end) + [URLQueryItem(name: "include_money_from_friends", value: withFriends ? "true" : "false")])
    }

    func drilldown(category: String, start: String, end: String) async throws -> [DrillRow] {
        try await get("api/app/dashboard/drilldown", query: [URLQueryItem(name: "category", value: category)] + dates(start, end))
    }

    func spendingFlow(start: String, end: String) async throws -> SpendingFlowData {
        try await get("api/app/dashboard/flow", query: dates(start, end))
    }

    /// Up to 50 of a category's payments in these days, biggest first.
    func payments(category: String, start: String, end: String) async throws -> [Payment] {
        try await get("api/app/dashboard/payments", query: [URLQueryItem(name: "category", value: category)] + dates(start, end))
    }

    /// Each payment's category, for that payment only.
    func setCategories(_ changes: [CategoryChange]) async throws {
        let _: [Payment] = try await send("PATCH", "api/app/dashboard/payments", body: changes)
    }

    func recategorise() async throws {
        _ = try await perform(try makeRequest("POST", "api/app/dashboard/recategorise"))
    }

    /// Notes by merchant. Read with a plain decoder: the snake-case strategy would
    /// rewrite merchant names that have an underscore in them.
    func merchantNotes() async throws -> [String: String] {
        let data = try await perform(try makeRequest("GET", "api/app/merchant-notes"))
        return try JSONDecoder().decode([String: String].self, from: data)
    }

    func saveMerchantNotes(_ notes: [MerchantNote]) async throws {
        let payload = try JSONEncoder().encode(notes)
        _ = try await perform(try makeRequest("POST", "api/app/merchant-notes", body: payload))
    }
}

// MARK: - Months

enum DashMonth {
    private static let short = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    private static let long = ["January", "February", "March", "April", "May", "June", "July",
                               "August", "September", "October", "November", "December"]

    private static func index(_ ym: String) -> Int? {
        guard ym.count >= 7, let m = Int(ym.dropFirst(5).prefix(2)), (1...12).contains(m) else { return nil }
        return m - 1
    }

    /// "2026-11" → "Nov"
    static func short(_ ym: String) -> String { index(ym).map { short[$0] } ?? ym }
    /// "2026-11" → "November 2026"
    static func long(_ ym: String) -> String { index(ym).map { "\(long[$0]) \(ym.prefix(4))" } ?? ym }
    /// "2026-11" → "November"
    static func name(_ ym: String) -> String { index(ym).map { long[$0] } ?? ym }

    static func key(_ date: Date, _ calendar: Calendar = .current) -> String {
        let c = calendar.dateComponents([.year, .month], from: date)
        return String(format: "%04d-%02d", c.year ?? 0, c.month ?? 0)
    }

    static func iso(_ date: Date, _ calendar: Calendar = .current) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    static func date(_ iso: String) -> Date? {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f.date(from: iso)
    }

    /// First and last day of a month: "2026-11" → ("2026-11-01", "2026-11-30").
    static func days(_ ym: String) -> (start: String, end: String) {
        let cal = Calendar(identifier: .gregorian)
        guard let first = date("\(ym)-01"),
              let range = cal.range(of: .day, in: .month, for: first) else { return ("\(ym)-01", "\(ym)-28") }
        return ("\(ym)-01", "\(ym)-\(String(format: "%02d", range.count))")
    }

    /// First day of the last 3 months of the range (its end month and the two
    /// before), not before the range starts. No end means up to today.
    static func lastThreeStart(start: String, end: String, now: Date = .now) -> String {
        let cal = Calendar.current
        let endDate = end.isEmpty ? now : (date(end) ?? now)
        let back = cal.date(byAdding: .month, value: -2, to: endDate) ?? endDate
        let first = "\(key(back, cal))-01"
        return !start.isEmpty && start > first ? start : first
    }
}

// MARK: - The months shown

enum DashPreset: String, CaseIterable, Identifiable {
    case statements, last12, thisYear, lastYear, all, custom
    var id: String { rawValue }

    var label: String {
        switch self {
        case .statements: return "Months both cards cover"
        case .last12: return "Last 12 months"
        case .thisYear: return "This year"
        case .lastYear: return "Last year"
        case .all: return "All time"
        case .custom: return "Choose dates…"
        }
    }

    /// The web's presetRange; "" means open-ended.
    func range(now: Date = .now) -> (start: String, end: String) {
        let cal = Calendar.current
        let year = cal.component(.year, from: now)
        switch self {
        case .last12:
            let back = cal.date(byAdding: .month, value: -11, to: now) ?? now
            return ("\(DashMonth.key(back, cal))-01", "")
        case .thisYear: return ("\(year)-01-01", "")
        case .lastYear: return ("\(year - 1)-01-01", "\(year - 1)-12-31")
        default: return ("", "")
        }
    }
}

// MARK: - Pots month by month

/// One pot's spending each month, with the categories that fed it.
struct PotSeries: Identifiable, Hashable {
    let potID: Int?
    let name: String
    /// Place in the pot order, for its ink; -1 is spending with no pot.
    let index: Int
    var vals: [Double]
    let budget: Double?
    var categories: [String]
    var id: String { name }
    var ink: Color { BK.pot(index) }
    var repeats: Bool { BK.repeats(index) }
}

/// The figures every card reads, worked out once per load.
struct DashFigures {
    let months: [String]
    let series: [PotSeries]
    /// Each month's spending across all pots.
    let totals: [Double]
    /// The pots' budgets together; nil without pots.
    let budgetTotal: Double?
    /// The pot that moves most month to month: a steady rent line says little.
    let biggest: Int
    /// In, out and saved count whole months only: this month's salary may not be in yet.
    let inOut: [InOut]
    let inOutMonths: [String]
    let merchants: [MerchantTotal]
    let monthly: [MonthlySpend]

    static let empty = DashFigures(months: [], series: [], totals: [], budgetTotal: nil, biggest: 0,
                                   inOut: [], inOutMonths: [], merchants: [], monthly: [])

    init(months: [String], series: [PotSeries], totals: [Double], budgetTotal: Double?, biggest: Int,
         inOut: [InOut], inOutMonths: [String], merchants: [MerchantTotal], monthly: [MonthlySpend]) {
        self.months = months
        self.series = series
        self.totals = totals
        self.budgetTotal = budgetTotal
        self.biggest = biggest
        self.inOut = inOut
        self.inOutMonths = inOutMonths
        self.merchants = merchants
        self.monthly = monthly
    }

    init(_ data: DashboardResponse, pots: [Pot]?, categories: [LabelCategory], now: Date = .now) {
        let months = Array(Set(data.monthly.map(\.month) + data.inOut.map(\.month))).sorted()
        let series = Self.potSeries(rows: data.monthly, months: months, categories: categories, pots: pots)
        let thisMonth = DashMonth.key(now)
        let whole = data.inOut.filter { $0.month < thisMonth }
        let shown = whole.isEmpty ? data.inOut : whole
        func spread(_ v: [Double]) -> Double {
            guard !v.isEmpty else { return 0 }
            let mean = v.reduce(0, +) / Double(v.count)
            return (v.map { ($0 - mean) * ($0 - mean) }.reduce(0, +) / Double(v.count)).squareRoot()
        }
        var biggest = 0
        for (i, p) in series.enumerated() where spread(p.vals) > spread(series[biggest].vals) { biggest = i }
        self.init(
            months: months,
            series: series,
            totals: months.indices.map { i in series.reduce(0) { $0 + $1.vals[i] } },
            budgetTotal: pots.map { $0.reduce(0) { $0 + $1.budget.double } },
            biggest: biggest,
            inOut: shown,
            inOutMonths: months.filter { m in shown.contains { $0.month == m } },
            merchants: data.merchants,
            monthly: data.monthly)
    }

    /// Monthly spending by category, gathered into pots in their order. Spending with no
    /// pot counts in the default pot, as it does on Pots; without pots it gets its own band.
    static func potSeries(rows: [MonthlySpend], months: [String], categories: [LabelCategory], pots: [Pot]?) -> [PotSeries] {
        let list = pots ?? []
        let at = Dictionary(uniqueKeysWithValues: months.enumerated().map { ($1, $0) })
        var potOfCat: [String: Int] = [:]
        for c in categories { if let p = c.potId { potOfCat[c.name] = p } }
        let fallback = list.first { $0.isDefault == true }?.id
        var out = list.enumerated().map { i, p in
            PotSeries(potID: p.id, name: p.name, index: i, vals: months.map { _ in 0 }, budget: p.budget.double, categories: [])
        }
        let byID = Dictionary(uniqueKeysWithValues: out.enumerated().map { ($1.potID ?? -1, $0) })
        var none: PotSeries?
        for r in rows {
            guard let i = at[r.month] else { continue }
            let wanted = potOfCat[r.category] ?? fallback ?? -1
            let slot = byID[wanted] ?? fallback.flatMap { byID[$0] }
            if let slot {
                out[slot].vals[i] += r.total.double
                if !out[slot].categories.contains(r.category) { out[slot].categories.append(r.category) }
            } else {
                if none == nil {
                    none = PotSeries(potID: nil, name: "No pot", index: -1, vals: months.map { _ in 0 }, budget: nil, categories: [])
                }
                none!.vals[i] += r.total.double
                if !none!.categories.contains(r.category) { none!.categories.append(r.category) }
            }
        }
        return none.map { out + [$0] } ?? out
    }
}

// MARK: - What the box at the top shows

/// The pot and category chosen in the box at the top of the Dashboard. Nil is
/// everything: the app opens on every pot, and a chosen chip tapped again lets go.
struct DashFocus: Equatable {
    var pot: String?
    var category: String?

    var isEverything: Bool { pot == nil && category == nil }
}

extension DashFigures {
    /// Every category with spending, in pot order.
    var allCategories: [String] {
        series.flatMap(\.categories).reduce(into: [String]()) { list, c in
            if !list.contains(c) { list.append(c) }
        }
    }

    /// The pot a category's spending counts in.
    func seriesIndex(ofCategory category: String) -> Int? {
        series.firstIndex { $0.categories.contains(category) }
    }

    /// The pot in focus: the one chosen, or the chosen category's pot.
    func focusPot(_ f: DashFocus) -> Int? {
        if let name = f.pot, let i = series.firstIndex(where: { $0.name == name }) { return i }
        return f.category.flatMap { seriesIndex(ofCategory: $0) }
    }

    /// The categories the box offers: the chosen pot's, or every one.
    func focusCategories(_ f: DashFocus) -> [String] {
        if let name = f.pot, let p = series.first(where: { $0.name == name }) { return p.categories }
        return allCategories
    }

    /// The choice, less anything these figures no longer have (after new months load).
    func fit(_ f: DashFocus) -> DashFocus {
        var out = f
        if let p = f.pot, !series.contains(where: { $0.name == p }) { out.pot = nil }
        if let c = f.category, !focusCategories(out).contains(c) { out.category = nil }
        return out
    }

    /// One category's net spending each month.
    func categoryVals(_ category: String) -> [Double] {
        let at = Dictionary(uniqueKeysWithValues: months.enumerated().map { ($1, $0) })
        var v = months.map { _ in 0.0 }
        for r in monthly where r.category == category {
            if let i = at[r.month] { v[i] += r.total.double }
        }
        return v
    }

    /// What the line chart draws: the category, the pot, or every pot together.
    func focusVals(_ f: DashFocus) -> [Double] {
        if let c = f.category { return categoryVals(c) }
        if let i = focusPot(f) { return series[i].vals }
        return totals
    }

    /// The budget to hold it against; a category has none of its own.
    func focusBudget(_ f: DashFocus) -> Double? {
        if f.category != nil { return nil }
        if let i = focusPot(f) { return series[i].budget }
        return budgetTotal
    }

    func focusTitle(_ f: DashFocus) -> String {
        f.category ?? focusPot(f).map { series[$0].name } ?? "All pots"
    }
}

// MARK: - The Dashboard's state

/// Which graphs the Dashboard shows; the same list as the web's Settings, kept on this phone.
enum DashGraph: String, CaseIterable, Identifiable {
    case monthlySpend = "monthly_spend"
    case potDrilldown = "pot_drilldown"
    case incomeVsExpenses = "income_vs_expenses"
    case spendingByCategory = "spending_by_category"
    case topMerchants = "top_merchants"
    case unspentMoney = "unspent_money"
    case spendingFlow = "spending_flow"
    case categoryMonthTable = "category_month_table"

    var id: String { rawValue }
    var storageKey: String { "dashboardGraph.\(rawValue)" }

    var label: String {
        switch self {
        case .monthlySpend: return "Each month"
        case .potDrilldown: return "Pot drilldown"
        case .incomeVsExpenses: return "In and out"
        case .spendingByCategory: return "Where the money went"
        case .topMerchants: return "Top merchants"
        case .unspentMoney: return "Saved each month"
        case .spendingFlow: return "Spending flow"
        case .categoryMonthTable: return "Categories by month"
        }
    }

    /// Every graph shows until it's switched off in Settings.
    var isShown: Bool { UserDefaults.standard.object(forKey: storageKey) as? Bool ?? true }
}

@MainActor
@Observable
final class DashboardStore {
    var preset: DashPreset = .last12
    var startDate: String
    var endDate = ""
    var customStart = Calendar.current.date(byAdding: .month, value: -11, to: .now) ?? .now
    var customEnd = Date.now
    var statementsRange: DayRange?
    var figures: DashFigures?
    /// Categories by month: the last 3 months of the range, money from friends included.
    var table: [MonthlySpend] = []
    /// Every category, for choosing a payment's category and finding a category's pot.
    var categories: [LabelCategory] = []
    var isLoading = false
    var errorMessage: String?
    /// "Recategorised…" after Recategorise.
    var note: String?
    var recategorising = false
    /// Cards that have drawn in once; they don't draw in again when scrolled back to.
    var drawn: Set<String> = []
    /// Bumped on every load so views can follow it with an animation.
    var version = 0
    /// Set on the first load: the web starts on the months both cards cover.
    private var choseStart = false

    init() {
        startDate = DashPreset.last12.range().start
    }

    var rangeLabel: String {
        guard let months = figures?.months, let first = months.first, let last = months.last else {
            return figures == nil ? "" : "No payments yet"
        }
        if months.count == 1 { return DashMonth.long(first) }
        let firstYear = first.prefix(4) != last.prefix(4) ? " \(first.prefix(4))" : ""
        return "\(DashMonth.short(first))\(firstYear) – \(DashMonth.long(last))"
    }

    var tableStart: String { DashMonth.lastThreeStart(start: startDate, end: endDate) }

    func choose(_ p: DashPreset) {
        choseStart = true
        preset = p
        if p == .custom {
            startDate = DashMonth.iso(customStart)
            endDate = DashMonth.iso(customEnd)
            return
        }
        if p == .statements, let r = statementsRange {
            startDate = r.start
            endDate = r.end
        } else {
            let r = p.range()
            startDate = r.start
            endDate = r.end
        }
    }

    func setCustom(start: Date, end: Date) {
        customStart = start
        customEnd = end
        startDate = DashMonth.iso(start)
        endDate = DashMonth.iso(end)
    }

    static var motion: Animation? {
        UIAccessibility.isReduceMotionEnabled ? nil : BKMotion.chartChange
    }

    func load(_ client: APIClient?, pots: [Pot]?, categories: [LabelCategory]) async {
        guard let client else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            var data = try await client.dashboard(start: startDate, end: endDate)
            statementsRange = data.statementsRange
            if !choseStart {
                choseStart = true
                if let r = data.statementsRange {
                    preset = .statements
                    startDate = r.start
                    endDate = r.end
                    data = try await client.dashboard(start: startDate, end: endDate)
                }
            }
            let cats = categories.isEmpty ? ((try? await client.categories()) ?? []) : categories
            let table = (try? await client.monthlySpend(start: tableStart, end: endDate, withFriends: true)) ?? []
            let figures = DashFigures(data, pots: pots, categories: cats)
            self.categories = cats
            withAnimation(Self.motion) {
                self.figures = figures
                self.table = table
                self.version += 1
            }
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    /// Only the table, after its payments change.
    func reloadTable(_ client: APIClient?) async {
        guard let client else { return }
        if let rows = try? await client.monthlySpend(start: tableStart, end: endDate, withFriends: true) {
            withAnimation(Self.motion) { table = rows }
        }
    }

    func recategorise(_ client: APIClient?, pots: [Pot]?, categories: [LabelCategory]) async {
        guard let client else { return }
        recategorising = true
        note = nil
        defer { recategorising = false }
        do {
            try await client.recategorise()
            // Rules v2 labels everything again and reports no count.
            note = "Labelled every payment again."
            await load(client, pots: pots, categories: categories)
        } catch {
            note = "Couldn't recategorise: \(error.localizedDescription)"
        }
    }
}

// MARK: - Shared helpers

/// Shorter, steadier names for statement descriptions: "TESCO STORES 2041" → "Tesco Stores".
func shortMerchantName(_ desc: String) -> String {
    let head = desc.split(omittingEmptySubsequences: false, whereSeparator: { $0.isNumber || $0 == "*" || $0 == "#" })
        .first.map(String.init) ?? ""
    let cleaned = head.unicodeScalars.map { s -> Character in
        CharacterSet.letters.contains(s) || s == " " || ".&'-".unicodeScalars.contains(s) ? Character(s) : " "
    }
    let cut = String(cleaned).trimmingCharacters(in: .whitespaces)
    let words = (cut.isEmpty ? desc : cut).split(separator: " ").prefix(3).joined(separator: " ")
    return words.lowercased().split(separator: " ").map { $0.prefix(1).uppercased() + $0.dropFirst() }.joined(separator: " ")
}

/// "£1,235"
func gbpWhole(_ v: Double) -> String {
    Money(Decimal(v)).formattedWhole
}
