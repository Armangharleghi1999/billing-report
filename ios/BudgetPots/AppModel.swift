import Foundation
import Observation
import WidgetKit

/// The tab bar: Pots, Dashboard, To review and Settings.
enum AppTab: Hashable {
    case pots, dashboard, review, settings
}

@MainActor
@Observable
final class AppModel {
    var tab: AppTab = .pots
    var serverURL: String
    var token: String
    var pots: PotsResponse?
    var toSort: [Item] = []
    /// Rules v2 To review; nil until loaded, or if the server is older.
    var review: ReviewResponse?
    var categories: [LabelCategory] = []
    var isLoading = false
    var errorMessage: String?
    var statusMessage: String?

    init() {
        serverURL = UserDefaults.standard.string(forKey: "serverURL") ?? ""
        token = Keychain.load("deviceToken") ?? ""
    }

    var client: APIClient? {
        guard let url = Self.serverAddress(serverURL), !token.isEmpty else { return nil }
        return APIClient(baseURL: url, token: token)
    }

    /// The server address as a URL. Safari adds https:// for you, so an
    /// address typed without it ("my-pc.tailnet.ts.net") gets it here too.
    /// Nil if there is no address or it has no host.
    static func serverAddress(_ text: String) -> URL? {
        var address = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !address.isEmpty else { return nil }
        if !address.contains("://") { address = "https://" + address }
        while address.hasSuffix("/") { address.removeLast() }
        guard let url = URL(string: address),
              let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = url.host, !host.isEmpty
        else { return nil }
        return url
    }

    var isConfigured: Bool { client != nil }

    func saveSettings(serverURL: String, token: String) {
        let typed = serverURL.trimmingCharacters(in: .whitespacesAndNewlines)
        self.serverURL = Self.serverAddress(typed)?.absoluteString ?? typed
        self.token = token.trimmingCharacters(in: .whitespacesAndNewlines)
        UserDefaults.standard.set(self.serverURL, forKey: "serverURL")
        Keychain.save(self.token, for: "deviceToken")
    }

    /// Fast: what the server already has.
    func load() async {
        guard let client else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            apply(try await client.pots())
            toSort = try await client.toSort()
            await loadReview(client)
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    /// Slower: asks the server to pull from the bank first.
    func refresh() async {
        guard let client else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            let result = try await client.refresh()
            apply(result.pots)
            statusMessage = result.message
            toSort = try await client.toSort()
            await loadReview(client)
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    /// To review and the categories to choose from. An older server without
    /// these routes leaves `review` nil, and the app shows To sort instead.
    private func loadReview(_ client: APIClient) async {
        review = try? await client.review()
        if review != nil {
            categories = (try? await client.categories()) ?? []
        }
    }

    /// What the To review button shows.
    var toReviewCount: Int { review?.count ?? toSort.count }

    func confirmGroup(_ group: ReviewGroup, categoryID: Int) async throws {
        guard let client else { throw APIError(message: "Not connected") }
        _ = try await client.confirmGroup(merchantID: group.merchantId, categoryID: categoryID)
        await load()
    }

    func confirmPayment(_ item: ReviewItem) async throws {
        guard let client else { throw APIError(message: "Not connected") }
        _ = try await client.confirmPayment(item)
        await load()
    }

    /// Returns true when the server suggests asking about this merchant every time.
    func label(_ item: ReviewItem, categoryID: Int, scope: LabelScope) async throws -> Bool {
        guard let client else { throw APIError(message: "Not connected") }
        let result = try await client.label(item, categoryID: categoryID, scope: scope)
        await load()
        return result.suggestAlwaysReview ?? false
    }

    func alwaysReview(merchantID: Int) async throws {
        guard let client else { throw APIError(message: "Not connected") }
        _ = try await client.alwaysReview(merchantID: merchantID)
        await load()
    }

    func categoryName(_ id: Int?) -> String? {
        guard let id else { return nil }
        return categories.first { $0.id == id }?.name
    }

    func items(for pot: Pot) async throws -> [Item] {
        guard let client else { throw APIError(message: "Not connected") }
        return try await client.items(potID: pot.id, month: pots?.month)
    }

    func move(_ item: Item, to potID: Int?, saveRule: Bool, matchAmount: Bool) async throws {
        guard let client else { throw APIError(message: "Not connected") }
        _ = try await client.setPot(for: item, potID: potID, saveRule: saveRule, matchAmount: matchAmount)
        await load()
    }

    func split(_ item: Item, parts: [Split]) async throws {
        guard let client else { throw APIError(message: "Not connected") }
        _ = try await client.setSplits(for: item, parts: parts)
        await load()
    }

    func clearSplit(_ item: Item) async throws {
        guard let client else { throw APIError(message: "Not connected") }
        try await client.clearSplits(for: item)
        await load()
    }

    func deleteTap(_ item: Item) async throws {
        guard let client else { throw APIError(message: "Not connected") }
        try await client.deleteTap(item)
        await load()
    }

    /// Drag to reorder: show the new order at once, then save it for every device.
    /// If the server refuses, the saved order comes back.
    func reorderPots(_ ids: [Int]) async {
        guard let client, let current = pots else { return }
        pots = current.withOrder(ids)
        do {
            apply(try await client.setPotOrder(ids))
            errorMessage = nil
        } catch {
            pots = current
            errorMessage = "Couldn't save the new order: \(error.localizedDescription)"
        }
    }

    /// Always split a merchant's spending across pots this way.
    func saveSplitRule(merchantID: Int, parts: [(potID: Int, percent: Int)]) async throws {
        guard let client else { throw APIError(message: "Not connected") }
        try await client.saveSplitRule(merchantID: merchantID, parts: parts)
    }

    /// Confirm every merchant group that has a suggestion. Stops at the first failure.
    func confirmAllGroups() async throws {
        guard let client, let review else { throw APIError(message: "Not connected") }
        for group in review.groups {
            guard let cid = group.suggestedCategoryId else { continue }
            _ = try await client.confirmGroup(merchantID: group.merchantId, categoryID: cid)
        }
        await load()
    }

    /// A pot's place in the order, for its ink (-1 when it isn't one of the pots).
    func potIndex(_ id: Int?) -> Int {
        guard let id, let i = pots?.pots.firstIndex(where: { $0.id == id }) else { return -1 }
        return i
    }

    /// The pot a category's money goes to: its own, or the default pot.
    func potID(forCategory id: Int?) -> Int? {
        guard let id, let cat = categories.first(where: { $0.id == id }) else { return nil }
        return cat.potId ?? pots?.pots.first { $0.isDefault == true }?.id
    }

    func setBudgets(_ budgets: [Int: Decimal]) async throws {
        guard let client else { throw APIError(message: "Not connected") }
        apply(try await client.setBudgets(budgets))
    }

    func testConnection() async -> String {
        if serverURL.isEmpty && token.isEmpty { return "Add the server address and token first." }
        if serverURL.isEmpty { return "Add the server address first." }
        if Self.serverAddress(serverURL) == nil {
            return "That server address doesn't look right. Try https://your-pc.tailnet.ts.net"
        }
        guard let client else { return "Paste the device token first." }
        do {
            try await client.health()
            _ = try await client.pots()
            return "Connected"
        } catch {
            return error.localizedDescription
        }
    }

    func potName(_ id: Int?) -> String? {
        guard let id else { return nil }
        return pots?.pots.first { $0.id == id }?.name
    }

    private func apply(_ response: PotsResponse) {
        pots = response
        WidgetSnapshot(
            updatedAt: .now,
            month: response.month,
            totalRemaining: response.totalRemaining.value,
            totalBudget: response.totalBudget.value,
            monthFraction: response.monthFraction,
            pots: response.pots.enumerated().map { i, pot in
                WidgetSnapshot.PotLine(
                    name: pot.name, remaining: pot.remaining.value, budget: pot.budget.value,
                    status: pot.status, ink: i, pending: pot.pending.value)
            },
            dayOfMonth: response.dayOfMonth,
            totalPending: response.totalPending,
            upfront: response.pots.reduce(Decimal(0)) { $0 + ($1.upfront?.value ?? 0) }
        ).save()
        WidgetCenter.shared.reloadAllTimelines()
    }
}
