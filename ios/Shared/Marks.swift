import SwiftUI

// The Banknote marks, with the same geometry as the web (frontend/src/ui/marks.tsx):
// engraved lines are spent, hatching is pending, blank paper is left, crimson past the
// budget mark is over, and the notch above is today.

private func clamp(_ v: Double, _ lo: Double = 0, _ hi: Double = 1) -> Double { min(max(v, lo), hi) }

// MARK: - The engraved bar

struct EngravedBar: View {
    let budget: Double
    /// Spent less money paid back in.
    let net: Double
    var pending: Double = 0
    /// Paid upfront (rent, a trip): left out of the pace, so the notch sits after it.
    var upfront: Double = 0
    /// How far through the month (0–1); nil draws no notch.
    var today: Double?
    var ink: Color
    var height: CGFloat = 11
    var label: String?
    /// Widgets are drawn once as a still, so they never see onAppear: draw them whole.
    var animated = true

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var reveal: CGFloat = 0

    private var top: CGFloat { today == nil ? 1 : 8 }
    private var spent: Double { max(0, net) }
    /// Spent as a share of the budget; a pot with no budget and some spending is all over.
    private var sp: Double { budget > 0 ? spent / budget : (spent > 0 ? 2 : 0) }
    private var pe: Double { budget > 0 ? (spent + pending) / budget : sp }

    var body: some View {
        GeometryReader { geo in
            let w = geo.size.width
            ZStack(alignment: .topLeading) {
                Canvas { ctx, _ in drawTrack(&ctx, w) }
                Canvas { ctx, _ in drawInk(&ctx, w) }
                    .mask(alignment: .leading) {
                        Rectangle().frame(width: max(0, w * (animated ? reveal : 1)))
                    }
                if today != nil {
                    Canvas { ctx, _ in drawToday(&ctx, w) }
                }
            }
        }
        .frame(height: top + height + 1)
        .onAppear {
            if reduceMotion {
                reveal = 1
            } else {
                withAnimation(BKMotion.bar) { reveal = 1 }
            }
        }
        .accessibilityElement()
        .accessibilityLabel(label ?? defaultLabel)
    }

    private var defaultLabel: String {
        var s = "\(Money(Decimal(spent)).formatted) spent of \(Money(Decimal(budget)).formattedWhole)"
        if pending > 0 { s += ", \(Money(Decimal(pending)).formatted) pending" }
        return s
    }

    private func x(_ f: Double, _ w: CGFloat) -> CGFloat {
        CGFloat(f / max(1, sp)) * w
    }

    private func drawTrack(_ ctx: inout GraphicsContext, _ w: CGFloat) {
        let rect = CGRect(x: 0.5, y: top + 0.5, width: max(0, x(1, w) - 1), height: height - 1)
        ctx.stroke(Path(roundedRect: rect, cornerRadius: 1.5), with: .color(BK.track), lineWidth: 1)
    }

    private func drawInk(_ ctx: inout GraphicsContext, _ w: CGFloat) {
        let h = height
        let s1 = x(min(sp, 1), w)
        if s1 > 0 {
            let rect = CGRect(x: 0, y: top, width: s1, height: h)
            ctx.drawLayer { layer in
                layer.clip(to: Path(roundedRect: rect, cornerRadius: 1.5))
                layer.fill(Path(rect), with: .color(ink.opacity(0.16)))
                for path in Self.waves(0, s1, top: top, h: h) {
                    layer.stroke(path, with: .color(ink), lineWidth: h > 16 ? 1.1 : 0.9)
                }
            }
        }
        if pe > sp && sp < 1 {
            let p1 = x(min(pe, 1), w)
            let rect = CGRect(x: s1, y: top, width: p1 - s1, height: h)
            ctx.drawLayer { layer in
                layer.clip(to: Path(rect))
                var hatch = Path()
                var hx = s1 - h
                while hx < p1 + h {
                    hatch.move(to: CGPoint(x: hx, y: top + h))
                    hatch.addLine(to: CGPoint(x: hx + h, y: top))
                    hx += 3.2
                }
                layer.stroke(hatch, with: .color(ink.opacity(0.75)), lineWidth: 0.9)
            }
            let edge = CGRect(x: s1, y: top + 0.5, width: max(0, p1 - s1 - 0.5), height: h - 1)
            ctx.stroke(Path(edge), with: .color(ink), style: StrokeStyle(lineWidth: 1, dash: [2.5, 2]))
        }
        if sp > 1 {
            let o0 = x(1, w)
            let o1 = max(x(sp, w), o0 + 5)
            let rect = CGRect(x: o0, y: top, width: o1 - o0, height: h)
            ctx.drawLayer { layer in
                layer.clip(to: Path(rect))
                layer.fill(Path(rect), with: .color(BK.over.opacity(0.2)))
                for path in Self.waves(o0, o1, top: top, h: h) {
                    layer.stroke(path, with: .color(BK.over), lineWidth: h > 16 ? 1.1 : 0.9)
                }
            }
            var mark = Path()
            mark.move(to: CGPoint(x: o0, y: top - 3))
            mark.addLine(to: CGPoint(x: o0, y: top + h + 3))
            ctx.stroke(mark, with: .color(BK.ink), lineWidth: 1.5)
        }
    }

    private func drawToday(_ ctx: inout GraphicsContext, _ w: CGFloat) {
        guard let today else { return }
        let up = budget > 0 ? min(upfront / budget, 1) : 0
        let tx = x(up + clamp(today) * (1 - up), w)
        var notch = Path()
        notch.move(to: CGPoint(x: tx - 4, y: 0))
        notch.addLine(to: CGPoint(x: tx + 4, y: 0))
        notch.addLine(to: CGPoint(x: tx, y: 6))
        notch.closeSubpath()
        ctx.fill(notch, with: .color(BK.ink))
        var line = Path()
        line.move(to: CGPoint(x: tx, y: 6))
        line.addLine(to: CGPoint(x: tx, y: top + height))
        ctx.stroke(line, with: .color(BK.ink.opacity(0.55)), lineWidth: 1)
    }

    /// Four sine paths a quarter-turn apart: the engraving.
    static func waves(_ x0: CGFloat, _ x1: CGFloat, top: CGFloat, h: CGFloat) -> [Path] {
        let per = max(7, h * 0.75)
        let amp = h / 2 - 1.2
        return (0..<4).map { k in
            var p = Path()
            var xx = x0
            var first = true
            while xx <= x1 + 0.5 {
                let y = top + h / 2 + amp * sin(xx / per * 2 * .pi + CGFloat(k) * .pi / 2)
                if first {
                    p.move(to: CGPoint(x: xx, y: y))
                    first = false
                } else {
                    p.addLine(to: CGPoint(x: xx, y: y))
                }
                xx += 1.5
            }
            return p
        }
    }
}

// MARK: - The month rosette

/// One wave of the guilloche ring, from f0 to f1 of the way round, starting at twelve.
private struct RosetteWave: Shape {
    var f0: Double
    var f1: Double
    var phase: Double
    var petals: Double = 30

    func path(in rect: CGRect) -> Path {
        let g = RingGeometry(rect)
        var p = Path()
        let n = max(2, Int(ceil((f1 - f0) * 420)))
        for i in 0...n {
            let f = f0 + (f1 - f0) * Double(i) / Double(n)
            let a = RingGeometry.angle(f)
            let point = g.point(g.mid + g.amp * CGFloat(sin(petals * a + phase)), a)
            if i == 0 { p.move(to: point) } else { p.addLine(to: point) }
        }
        return p
    }
}

/// An arc of the ring at radius `r`, drawn as a polyline so the direction is never in doubt.
private struct RingArc: Shape {
    /// Radius from the ring's outer edge (R) plus this offset; negative goes inside.
    var radius: (RingGeometry) -> CGFloat
    var f0: Double
    var f1: Double

    func path(in rect: CGRect) -> Path {
        let g = RingGeometry(rect)
        var p = Path()
        let n = max(2, Int(ceil((f1 - f0) * 240)))
        for i in 0...n {
            let f = f0 + (f1 - f0) * Double(i) / Double(n)
            let point = g.point(radius(g), RingGeometry.angle(f))
            if i == 0 { p.move(to: point) } else { p.addLine(to: point) }
        }
        return p
    }
}

private struct RingGeometry {
    let c: CGPoint
    let R: CGFloat
    let r0: CGFloat
    var mid: CGFloat { (R + r0) / 2 }
    var amp: CGFloat { (R - r0) / 2 - 0.6 }

    init(_ rect: CGRect) {
        let size = min(rect.width, rect.height)
        c = CGPoint(x: rect.midX, y: rect.midY)
        R = size / 2 - 5
        r0 = R * 0.66
    }

    static func angle(_ f: Double) -> Double { -.pi / 2 + f * 2 * .pi }

    func point(_ r: CGFloat, _ a: Double) -> CGPoint {
        CGPoint(x: c.x + r * CGFloat(cos(a)), y: c.y + r * CGFloat(sin(a)))
    }
}

/// The whole month's budget as one engraved ring. Draws itself clockwise from twelve
/// over 600 ms, once, and not at all with Reduce Motion.
struct MonthRosette<Center: View>: View {
    let budget: Double
    let net: Double
    var pending: Double = 0
    var upfront: Double = 0
    var today: Double?
    var ink: Color = BK.pot(0)
    var size: CGFloat = 224
    var label: String
    @ViewBuilder var center: () -> Center

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var drawn: CGFloat = 0

    private var used: Double { budget > 0 ? max(0, net) / budget : (net > 0 ? 2 : 0) }
    private var pend: Double { budget > 0 ? (max(0, net) + pending) / budget : used }
    private let phases: [Double] = [0, .pi / 2, .pi, .pi * 1.5]

    var body: some View {
        let sw: CGFloat = size > 150 ? 1 : 0.8
        let s1 = min(used, 1)
        ZStack {
            ForEach(phases, id: \.self) { ph in
                RosetteWave(f0: 0, f1: 1, phase: ph).stroke(BK.faintRing, lineWidth: sw)
            }
            if s1 > 0 {
                ForEach(phases, id: \.self) { ph in
                    RosetteWave(f0: 0, f1: s1, phase: ph)
                        .trim(from: 0, to: drawn)
                        .stroke(ink, lineWidth: sw * 1.35)
                }
            }
            if pend > used && used < 1 {
                let dash = StrokeStyle(lineWidth: 1.4, dash: [3, 2.5])
                RingArc(radius: { $0.R + 1.5 }, f0: used, f1: min(pend, 1)).stroke(ink, style: dash)
                RingArc(radius: { $0.r0 - 1.5 }, f0: used, f1: min(pend, 1)).stroke(ink, style: dash)
            }
            if used > 1 {
                RingArc(radius: { $0.R + 3.2 }, f0: 0, f1: min(used - 1, 1))
                    .trim(from: 0, to: drawn)
                    .stroke(BK.over, lineWidth: 3)
            }
            RingArc(radius: { $0.r0 - 4 }, f0: 0, f1: 1).stroke(BK.faintRing, lineWidth: 0.8)
            if let today {
                TodayTick(budget: budget, upfront: upfront, today: today)
            }
            center()
        }
        .frame(width: size, height: size)
        .padding(8)
        .onAppear {
            if reduceMotion {
                drawn = 1
            } else {
                withAnimation(BKMotion.rosette) { drawn = 1 }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
    }
}

private struct TodayTick: View {
    let budget: Double
    let upfront: Double
    let today: Double

    var body: some View {
        Canvas { ctx, size in
            let g = RingGeometry(CGRect(origin: .zero, size: size))
            let up = budget > 0 ? min(upfront / budget, 1) : 0
            let tf = up + clamp(today) * (1 - up)
            let a = RingGeometry.angle(tf)
            var line = Path()
            line.move(to: g.point(g.r0 - 3, a))
            line.addLine(to: g.point(g.R + 4.5, a))
            ctx.stroke(line, with: .color(BK.ink), lineWidth: 1.4)
            var notch = Path()
            notch.move(to: g.point(g.R + 5, a))
            notch.addLine(to: g.point(g.R + 11, RingGeometry.angle(tf - 0.012)))
            notch.addLine(to: g.point(g.R + 11, RingGeometry.angle(tf + 0.012)))
            notch.closeSubpath()
            ctx.fill(notch, with: .color(BK.ink))
        }
    }
}

// MARK: - The guilloche band and the mark

/// Engraved wave lines across a width: behind the lock screen and large titles.
struct GuillocheBand: Shape {
    var lines = 9

    func path(in rect: CGRect) -> Path {
        var p = Path()
        let h = rect.height
        for k in 0..<lines {
            var x: CGFloat = 0
            var first = true
            while x <= rect.width {
                let kk = CGFloat(k)
                let y = h * 0.5 + sin(x / 38 + kk * 0.7) * (h * 0.14 + kk * h * 0.017) + sin(x / 151 + kk) * h * 0.1
                let point = CGPoint(x: rect.minX + x, y: rect.minY + y)
                if first {
                    p.move(to: point)
                    first = false
                } else {
                    p.addLine(to: point)
                }
                x += 6
            }
        }
        return p
    }
}

/// The Pots mark: a small guilloche rosette of six loops.
struct PotsMark: Shape {
    func path(in rect: CGRect) -> Path {
        let s = min(rect.width, rect.height) / 30
        var p = Path()
        for k in 0..<6 {
            for i in 0...120 {
                let a = Double(i) / 120 * 2 * .pi
                let r = 10 + 3.2 * sin(8 * a + Double(k) * .pi / 3)
                let point = CGPoint(x: rect.minX + CGFloat(15 + r * cos(a)) * s, y: rect.minY + CGFloat(15 + r * sin(a)) * s)
                if i == 0 { p.move(to: point) } else { p.addLine(to: point) }
            }
        }
        return p
    }
}
