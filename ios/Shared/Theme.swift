import SwiftUI
import UIKit

/// Banknote, on iPhone. The same tokens as the web (frontend/src/styles/tokens.css):
/// light paper by day, ink-dark by night, following the system appearance.
enum BK {
    /// A colour with a light and a dark value, resolved by the system appearance.
    private static func dynamic(_ light: UInt32, _ dark: UInt32, alpha: CGFloat = 1) -> Color {
        Color(UIColor { traits in
            let hex = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(
                red: CGFloat((hex >> 16) & 0xFF) / 255,
                green: CGFloat((hex >> 8) & 0xFF) / 255,
                blue: CGFloat(hex & 0xFF) / 255,
                alpha: alpha)
        })
    }

    // Paper and ink
    static let paper = dynamic(0xF4EEE0, 0x0D0B14)
    static let paperCell = dynamic(0xFBF7EE, 0x17141F)
    static let ink = dynamic(0x221D2E, 0xECE8F7)
    static let ink2 = dynamic(0x4D4659, 0xB6AFCB)
    static let ink3 = dynamic(0x645D6E, 0x958EAD)
    static let hair = dynamic(0xD6CCB6, 0x2B2640)
    static let hair2 = dynamic(0xE4DCC9, 0x1C1929)
    static let selected = dynamic(0xECE2CC, 0x1A1628)
    /// Faint guilloche rings and the empty bar's outline.
    static let faintRing = dynamic(0x221D2E, 0xECE8F7, alpha: 0.16)
    static let track = dynamic(0x221D2E, 0xECE8F7, alpha: 0.4)

    // Meaning: over is only too much spent; in is only money arriving
    static let over = dynamic(0xB0123B, 0xFF5582)
    static let moneyIn = dynamic(0x13735C, 0x52F5B0)
    /// Intaglio: primary buttons and switches.
    static let act = dynamic(0x2E2744, 0xB991FF)
    static let actInk = dynamic(0xF4EEE0, 0x0D0B14)
    /// Links, focus, the app's tint.
    static let link = dynamic(0x3B2F86, 0xC3A6FF)

    // The web sidebar's violet: the lock screen and the app icon
    static let side = Color(red: 0x2E / 255, green: 0x27 / 255, blue: 0x44 / 255)
    static let sideInk = Color(red: 0xEF / 255, green: 0xE8 / 255, blue: 0xD8 / 255)
    static let side2 = Color(red: 0xBD / 255, green: 0xB3 / 255, blue: 0xD6 / 255)

    /// The five pot inks, in pot order. Pots after the fifth reuse them with a dashed key.
    private static let inks: [Color] = [
        dynamic(0x5B3D8A, 0xB991FF),
        dynamic(0x1F6680, 0x5EC9FF),
        dynamic(0xA4501C, 0xFFA24D),
        dynamic(0x7A6A12, 0xDCF25C),
        dynamic(0x4F5A6E, 0xC9CFE4),
    ]

    /// The ink of the pot at this place in the order; -1 (no pot) is the faint ink.
    static func pot(_ index: Int) -> Color {
        index < 0 ? ink3 : inks[index % inks.count]
    }

    /// Pots after the fifth reuse the inks; their key is dashed so they still tell apart.
    static func repeats(_ index: Int) -> Bool { index >= inks.count }
}

extension Font {
    /// New York through the serif design, so everything follows Dynamic Type.
    static let bkLargeTitle = Font.system(.largeTitle, design: .serif).weight(.semibold)
    static let bkPotName = Font.system(.title3, design: .serif).weight(.medium)
    static let bkFigure = Font.system(.title2, design: .serif).weight(.semibold).monospacedDigit()
    static let bkFigureSmall = Font.system(.title3, design: .serif).weight(.semibold).monospacedDigit()
    static let bkCaption = Font.caption.weight(.semibold)
}

/// Motion: bars 320 ms, the rosette 600 ms, nothing with Reduce Motion.
/// Charts spring: they draw in with a little overshoot the first time they're seen,
/// and settle into new figures when the months or the pot change.
enum BKMotion {
    static let bar = Animation.easeOut(duration: 0.32)
    static let rosette = Animation.easeOut(duration: 0.6)
    /// A chart's first draw: about 700 ms, a small bounce past the mark.
    static let chartIn = Animation.spring(response: 0.7, dampingFraction: 0.68)
    /// New figures: lines and bars move to their new places.
    static let chartChange = Animation.spring(response: 0.5, dampingFraction: 0.76)
    /// Chips, segments and folds answering a tap.
    static let press = Animation.spring(response: 0.3, dampingFraction: 0.6)
}

/// The pot key: a small filled circle in the pot's ink; dashed past the fifth pot,
/// and an empty dashed ring for no pot.
struct PotKey: View {
    let index: Int
    var size: CGFloat = 10

    var body: some View {
        Group {
            if index < 0 {
                Circle().strokeBorder(BK.ink3, style: StrokeStyle(lineWidth: 1, dash: [2, 2]))
            } else if BK.repeats(index) {
                Circle()
                    .fill(BK.pot(index).opacity(0.35))
                    .overlay(Circle().strokeBorder(BK.pot(index), style: StrokeStyle(lineWidth: 1.2, dash: [2, 1.5])))
            } else {
                Circle()
                    .fill(BK.pot(index))
                    .overlay(Circle().strokeBorder(BK.paper.opacity(0.6), lineWidth: 1).padding(1.5))
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// Over budget, ahead of the month, or on pace: the same words as the web.
struct StatusPill: View {
    let status: String

    private var text: String {
        switch status {
        case "over": return "Over budget"
        case "ahead": return "Ahead of the month"
        default: return "On pace"
        }
    }

    var body: some View {
        Text(text)
            .font(.caption.weight(status == "ok" ? .regular : .semibold))
            .foregroundStyle(status == "over" ? BK.over : BK.ink)
            .padding(.horizontal, 9)
            .padding(.vertical, 3)
            .overlay(
                Capsule().strokeBorder(status == "over" ? BK.over : BK.ink3, lineWidth: status == "ok" ? 1 : 1.5))
    }
}

/// Lists on paper: hide the system grouped background and use the paper colours.
struct PaperList: ViewModifier {
    func body(content: Content) -> some View {
        content
            .scrollContentBackground(.hidden)
            .background(BK.paper)
    }
}

extension View {
    func paperList() -> some View { modifier(PaperList()) }
    func paperRow() -> some View { listRowBackground(BK.paperCell) }
}
