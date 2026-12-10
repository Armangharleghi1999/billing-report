import Foundation

/// A money amount. The server sends Decimals as JSON strings ("12.50").
struct Money: Codable, Hashable, Comparable {
    let value: Decimal

    init(_ value: Decimal) {
        self.value = value
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let text = try? container.decode(String.self),
           let parsed = Decimal(string: text, locale: Locale(identifier: "en_US_POSIX")) {
            value = parsed
        } else if let number = try? container.decode(Double.self) {
            value = Decimal(number)
        } else {
            throw DecodingError.dataCorruptedError(
                in: container, debugDescription: "Expected an amount")
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(NSDecimalNumber(decimal: value).stringValue)
    }

    static func < (lhs: Money, rhs: Money) -> Bool { lhs.value < rhs.value }

    static let zero = Money(0)

    var isNegative: Bool { value < 0 }

    /// "£1,234.56"
    var formatted: String {
        value.formatted(.currency(code: "GBP"))
    }

    /// "£1,235" for tight spaces like widgets.
    var formattedWhole: String {
        value.formatted(.currency(code: "GBP").precision(.fractionLength(0)))
    }
}
