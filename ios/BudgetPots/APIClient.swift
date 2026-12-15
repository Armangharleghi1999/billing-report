import Foundation

struct APIError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

/// Talks to the backend's phone API (/api/app/...).
struct APIClient {
    let baseURL: URL
    let token: String

    private static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return decoder
    }()

    private static let encoder: JSONEncoder = {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        return encoder
    }()

    private func makeRequest(
        _ method: String, _ path: String, query: [URLQueryItem] = [], body: Data? = nil
    ) throws -> URLRequest {
        guard var components = URLComponents(
            url: baseURL.appendingPathComponent(path), resolvingAgainstBaseURL: false)
        else { throw APIError(message: "Bad server address") }
        if !query.isEmpty { components.queryItems = query }
        guard let url = components.url else { throw APIError(message: "Bad server address") }
        var request = URLRequest(url: url, timeoutInterval: 30)
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return request
    }

    private func perform(_ request: URLRequest) async throws -> Data {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: request)
        } catch {
            throw APIError(
                message: "Can't reach your server. Is Tailscale on? (\(error.localizedDescription))")
        }
        guard let http = response as? HTTPURLResponse else {
            throw APIError(message: "No response from server")
        }
        guard (200..<300).contains(http.statusCode) else {
            if http.statusCode == 401 {
                throw APIError(message: "The server rejected the device token. Check Settings.")
            }
            struct Detail: Decodable { let detail: String? }
            let detail = (try? JSONDecoder().decode(Detail.self, from: data))?.detail
            throw APIError(message: detail ?? "Server error \(http.statusCode)")
        }
        return data
    }

    private func get<T: Decodable>(_ path: String, query: [URLQueryItem] = []) async throws -> T {
        let data = try await perform(try makeRequest("GET", path, query: query))
        return try Self.decoder.decode(T.self, from: data)
    }

    private func send<T: Decodable, B: Encodable>(_ method: String, _ path: String, body: B)
        async throws -> T
    {
        let payload = try Self.encoder.encode(body)
        let data = try await perform(try makeRequest(method, path, body: payload))
        return try Self.decoder.decode(T.self, from: data)
    }

    // MARK: - Endpoints

    func pots(month: String? = nil) async throws -> PotsResponse {
        try await get("api/app/pots", query: month.map { [URLQueryItem(name: "month", value: $0)] } ?? [])
    }

    func refresh() async throws -> RefreshResponse {
        let data = try await perform(try makeRequest("POST", "api/app/refresh"))
        return try Self.decoder.decode(RefreshResponse.self, from: data)
    }

    func items(potID: Int, month: String? = nil) async throws -> [Item] {
        try await get(
            "api/app/pots/\(potID)/items",
            query: month.map { [URLQueryItem(name: "month", value: $0)] } ?? [])
    }

    func toSort() async throws -> [Item] {
        try await get("api/app/to-sort")
    }

    func setPot(for item: Item, potID: Int?, saveRule: Bool, matchAmount: Bool) async throws -> Item {
        let path = item.isTap ? "api/app/taps/\(item.id)/pot" : "api/app/transactions/\(item.id)/pot"
        return try await send(
            "PUT", path, body: SetPotBody(potId: potID, saveRule: saveRule, matchAmount: matchAmount))
    }

    func setSplits(for item: Item, parts: [Split]) async throws -> Item {
        try await send("PUT", "api/app/transactions/\(item.id)/splits", body: SplitsBody(splits: parts))
    }

    func clearSplits(for item: Item) async throws {
        _ = try await perform(try makeRequest("DELETE", "api/app/transactions/\(item.id)/splits"))
    }

    func deleteTap(_ item: Item) async throws {
        _ = try await perform(try makeRequest("DELETE", "api/app/taps/\(item.id)"))
    }

    func setBudgets(_ budgets: [Int: Decimal]) async throws -> PotsResponse {
        let entries = budgets.sorted { $0.key < $1.key }
            .map { BudgetsBody.Entry(potId: $0.key, monthlyBudget: Money($0.value)) }
        return try await send("PUT", "api/app/pots", body: BudgetsBody(budgets: entries))
    }

    /// Drag to reorder: the order pots are shown in, everywhere.
    func setPotOrder(_ ids: [Int]) async throws -> PotsResponse {
        try await send("PUT", "api/app/pot-order", body: PotOrderBody(potIds: ids))
    }

    // MARK: To review (rules v2)

    func review() async throws -> ReviewResponse {
        try await get("api/app/review")
    }

    func categories() async throws -> [LabelCategory] {
        try await get("api/app/categories")
    }

    func confirmGroup(merchantID: Int, categoryID: Int) async throws -> LabelResult {
        try await send(
            "POST", "api/app/review/confirm",
            body: ConfirmGroupBody(merchantId: merchantID, categoryId: categoryID))
    }

    func confirmPayment(_ item: ReviewItem) async throws -> LabelResult {
        let data = try await perform(try makeRequest("POST", "api/app/payments/\(item.id)/confirm"))
        return try Self.decoder.decode(LabelResult.self, from: data)
    }

    func label(_ item: ReviewItem, categoryID: Int, scope: LabelScope) async throws -> LabelResult {
        try await send(
            "POST", "api/app/payments/\(item.id)/label",
            body: LabelBody(categoryId: categoryID, scope: scope))
    }

    func alwaysReview(merchantID: Int) async throws -> LabelResult {
        let data = try await perform(
            try makeRequest("POST", "api/app/merchants/\(merchantID)/always-review"))
        return try Self.decoder.decode(LabelResult.self, from: data)
    }

    /// Always split a merchant this way (POST /api/app/rules).
    func saveSplitRule(merchantID: Int, parts: [(potID: Int, percent: Int)]) async throws {
        let body = SplitRuleBody(
            conditions: .init(merchantId: merchantID, direction: "out"),
            actions: .init(split: parts.map { .init(potId: $0.potID, percent: $0.percent) }))
        let payload = try Self.encoder.encode(body)
        _ = try await perform(try makeRequest("POST", "api/app/rules", body: payload))
    }

    func health() async throws {
        _ = try await perform(try makeRequest("GET", "api/health"))
    }
}
