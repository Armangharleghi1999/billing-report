import Foundation
import Observation
import WidgetKit

@MainActor
@Observable
final class AppModel {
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
        let trimmed = serverURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: trimmed), url.scheme != nil, url.host != nil,
              !token.isEmpty
        else { return nil }
        return APIClient(baseURL: url, token: token)
    }

    var isConfigured: Bool { client != nil }

    func saveSettings(serverURL: String, token: String) {
        self.serverURL = serverURL.trimmingCharacters(in: .whitespacesAndNewlines)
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
        if review != nil, categories.isEmpty {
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

    func setBudgets(_ budgets: [Int: Decimal]) async throws {
        guard let client else { throw APIError(message: "Not connected") }
        apply(try await client.setBudgets(budgets))
    }

    func testConnection() async -> String {
        guard let client else { return "Add the server address and token first." }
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
            pots: response.pots.map {
                WidgetSnapshot.PotLine(name: $0.name, remaining: $0.remaining.value, budget: $0.budget.value, status: $0.status)
            }
        ).save()
        WidgetCenter.shared.reloadAllTimelines()
    }
}
