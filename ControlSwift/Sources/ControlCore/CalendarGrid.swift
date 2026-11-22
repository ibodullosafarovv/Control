import Foundation

/// Pure calendar-grid math for drag & drop (move / resize / create / copy), a
/// native port of `src/services/calendarGrid.ts`.
///
/// Times are minutes since midnight; `HH:mm` only at the edges. No UI, no
/// persistence — the planner translates pointer coordinates into minutes and
/// commits results through the existing block-save path. Everything here is
/// deterministic and unit-tested.
public enum CalendarGrid {
    public static let snapMinutes: Double = 15
    public static let minDuration: Double = 15
    public static let thresholdPx: Double = 5
    /// Pixels per hour — must match `PlannerView.hourHeight`.
    public static let pxPerHour: Double = 68
    /// Minimum effective duration (minutes) used for zero-length events during
    /// layout so a point event can never be covered by another event.
    public static let pointEpsilonMinutes: Double = 1

    // MARK: - Time math

    public static func snap(_ minutes: Double, snap: Double = snapMinutes) -> Double {
        (minutes / snap).rounded() * snap
    }

    /// Lenient `HH:mm` parse used by pointer/move math. Non-numeric parts fall
    /// back to zero, mirroring the React `(h || 0) * 60 + (m || 0)`.
    public static func minutes(_ hhmm: String) -> Double {
        let parts = hhmm.split(separator: ":", omittingEmptySubsequences: false)
        let h = parts.count > 0 ? Double(parts[0]) ?? 0 : 0
        let m = parts.count > 1 ? Double(parts[1]) ?? 0 : 0
        return h * 60 + m
    }

    /// Strict parse used by layout validity checks: returns `nil` when either
    /// side of `HH:mm` is not numeric (JS `NaN`).
    static func strictMinutes(_ hhmm: String) -> (start: Double, end: Double)? {
        let parts = hhmm.split(separator: ":", omittingEmptySubsequences: false)
        guard parts.count == 2,
              let h = Double(parts[0]),
              let m = Double(parts[1]) else { return nil }
        return (h * 60 + m, m)
    }

    /// Minutes → `HH:mm`, clamped to `00:00…23:59`. Exact midnight (24:00) has
    /// no representable `HH:mm`, so it surfaces as `23:59`; callers can detect
    /// the clamp with ``wasClampedToMidnight(_:)``.
    public static func hhmm(_ minutes: Double) -> String {
        let clamped = max(0, min(24 * 60, minutes.rounded()))
        let h = Int(clamped / 60)
        let m = Int(clamped.truncatingRemainder(dividingBy: 60))
        if h >= 24 { return "23:59" }
        return String(format: "%02d:%02d", h, m)
    }

    /// True when minutes hit the 24:00 clamp (caller should warn, not stay silent).
    public static func wasClampedToMidnight(_ minutes: Double) -> Bool {
        minutes.rounded() >= 24 * 60
    }

    // MARK: - Timeline coordinates

    /// Y offset inside the grid body → minutes since midnight.
    public static func minutesSinceMidnight(clientY: Double, gridTop: Double,
                                             gridStartHour: Double = 6,
                                             pxPerHour: Double = pxPerHour) -> Double {
        gridStartHour * 60 + ((clientY - gridTop) / pxPerHour) * 60
    }

    /// Minutes since midnight → Y offset inside the grid body.
    public static func yForMinutes(_ minutes: Double, gridStartHour: Double = 6,
                                   pxPerHour: Double = pxPerHour) -> Double {
        ((minutes - gridStartHour * 60) / 60) * pxPerHour
    }

    // MARK: - Move / resize / create

    /// Move a block, preserving its duration. The start is clamped so the whole
    /// event stays inside 00:00–24:00.
    public static func moveRange(origStart: Double, origEnd: Double,
                                 deltaMinutes: Double) -> (start: Double, end: Double) {
        let duration = max(minDuration, origEnd - origStart)
        let start = max(0, min(24 * 60 - duration, origStart + deltaMinutes))
        return (start, start + duration)
    }

    /// Resize a block's end, keeping at least ``minDuration`` and ≤ 24:00.
    public static func resizeEnd(origStart: Double, newEnd: Double) -> Double {
        max(origStart + minDuration, min(24 * 60, newEnd))
    }

    /// Resize a block's start (top handle), keeping ≥ 00:00 and a minimum duration.
    public static func resizeStart(origEnd: Double, newStart: Double) -> Double {
        min(origEnd - minDuration, max(0, newStart))
    }

    /// Normalize a create-drag into `[start, end)` with a minimum duration.
    public static func createRange(anchor: Double, cursor: Double) -> (start: Double, end: Double) {
        let start = max(0, min(anchor, cursor))
        let end = max(start + minDuration, max(anchor, cursor))
        return (min(start, 24 * 60 - minDuration), min(end, 24 * 60))
    }

    /// Half-open overlap test: touching events (`aEnd == bStart`) do not overlap.
    public static func rangesOverlap(_ aStart: Double, _ aEnd: Double,
                                     _ bStart: Double, _ bEnd: Double) -> Bool {
        aStart < bEnd && bStart < aEnd
    }

    // MARK: - Overlap layout

    public struct OverlapPlacement: Equatable {
        /// Left edge as a fraction (0…1) of the day column.
        public var left: Double
        /// Width as a fraction (0…1) of the day column.
        public var width: Double
        /// Zero-based leftmost column (lane) within the cluster.
        public var lane: Int
        /// Number of columns the event occupies (≥ 1).
        public var span: Int
        /// Total columns in the event's overlap cluster (≥ 1).
        public var lanes: Int

        public init(left: Double, width: Double, lane: Int, span: Int, lanes: Int) {
            self.left = left
            self.width = width
            self.lane = lane
            self.span = span
            self.lanes = lanes
        }

        public static let full = OverlapPlacement(left: 0, width: 1, lane: 0, span: 1, lanes: 1)
    }

    public struct TimeBlock: Equatable {
        public var id: String
        public var startTime: String
        public var endTime: String
        public init(id: String, startTime: String, endTime: String) {
            self.id = id
            self.startTime = startTime
            self.endTime = endTime
        }
    }

    /// Lay out same-day events Apple/Google-Calendar-style using the classic
    /// "maximum width" interval layout:
    ///
    /// 1. Events that overlap (directly or transitively) form one cluster.
    /// 2. Within a cluster, events are packed greedily into columns (interval
    ///    partitioning) — the leftmost column where they don't collide.
    /// 3. The cluster's column count sets the base width (`1 / lanes`).
    /// 4. Each event then expands right across every following column that
    ///    stays clear for its whole duration, taking the widest span possible.
    ///
    /// Touching events never collide (half-open intervals), and zero-length
    /// events get a one-minute effective duration so they are never covered.
    /// Pure and deterministic (ties broken by id).
    public static func layout(_ blocks: [TimeBlock]) -> [String: OverlapPlacement] {
        struct Item {
            let id: String
            let start: Double
            let end: Double
            let valid: Bool
        }

        var out: [String: OverlapPlacement] = [:]
        let parsed: [Item] = blocks.map { b in
            guard let s = strictMinutes(b.startTime), let e = strictMinutes(b.endTime) else {
                return Item(id: b.id, start: 0, end: 0, valid: false)
            }
            let start = s.start
            let rawEnd = e.start
            var end = rawEnd
            // Overnight events (end < start) occupy the rest of the visible day
            // so they cluster with the evening instead of blanketing it;
            // zero-length events become a minimal interval.
            if rawEnd < start { end = 24 * 60 }
            else if rawEnd == start { end = start + pointEpsilonMinutes }
            return Item(id: b.id, start: start, end: end, valid: true)
        }

        for p in parsed where !p.valid {
            out[p.id] = .full
        }

        let timed = parsed
            .filter { $0.valid }
            .sorted { a, b in
                if a.start != b.start { return a.start < b.start }
                if a.end != b.end { return a.end > b.end }
                return a.id < b.id
            }

        func collides(_ a: Item, _ b: Item) -> Bool {
            a.start < b.end && b.start < a.end
        }

        // Sweep into transitive overlap clusters.
        var clusters: [[Item]] = []
        var current: [Item] = []
        var clusterEnd = -Double.infinity
        for event in timed {
            if !current.isEmpty && event.start >= clusterEnd {
                clusters.append(current)
                current = []
                clusterEnd = -.infinity
            }
            current.append(event)
            clusterEnd = max(clusterEnd, event.end)
        }
        if !current.isEmpty { clusters.append(current) }

        for cluster in clusters {
            // Greedy interval partitioning: leftmost collision-free column wins.
            var columns: [[Item]] = []
            for event in cluster {
                if let index = columns.firstIndex(where: { column in
                    column.allSatisfy { !collides($0, event) }
                }) {
                    columns[index].append(event)
                } else {
                    columns.append([event])
                }
            }

            let lanes = max(1, columns.count)
            for (index, column) in columns.enumerated() {
                for event in column {
                    // Grow rightwards while every following column stays clear.
                    var span = 1
                    var next = index + 1
                    while next < columns.count {
                        if columns[next].contains(where: { collides($0, event) }) { break }
                        span += 1
                        next += 1
                    }
                    out[event.id] = OverlapPlacement(
                        left: Double(index) / Double(lanes),
                        width: Double(span) / Double(lanes),
                        lane: index, span: span, lanes: lanes
                    )
                }
            }
        }

        return out
    }

    /// Earliest start (minutes since midnight) of any other event that shares
    /// horizontal space with `blockID` and begins later. That caps how tall a
    /// card may be drawn so the minimum-height floor never inflates a short
    /// event into the next one. Returns 24:00 when nothing constrains it.
    public static func nextSharedHorizon(blockID: String, blocks: [TimeBlock],
                                         placements: [String: OverlapPlacement]) -> Double {
        guard let place = placements[blockID],
              let selfBlock = blocks.first(where: { $0.id == blockID }) else { return 24 * 60 }
        let start = minutes(selfBlock.startTime)
        var limit = 24 * 60.0
        for other in blocks where other.id != blockID {
            guard let op = placements[other.id] else { continue }
            let otherStart = minutes(other.startTime)
            if otherStart <= start { continue }
            let xOverlap = place.left < op.left + op.width - 1e-6
                && op.left < place.left + place.width - 1e-6
            if xOverlap && otherStart < limit { limit = otherStart }
        }
        return limit
    }

    // MARK: - Committing moves

    public struct BlockMove: Equatable {
        /// Date the block must be removed from (equals target for same-day moves).
        public var fromDate: String
        public var toDate: String
        public var blockID: String
        public var startTime: String
        public var endTime: String
    }

    /// Describe a move without touching state — the caller persists it.
    public static func describeMove(block: ScheduleBlock, toDate: String,
                                    newStartMinutes: Double) -> BlockMove {
        let origStart = minutes(block.startTime)
        let duration = max(minDuration, minutes(block.endTime) - origStart)
        let moved = moveRange(origStart: origStart, origEnd: origStart + duration,
                              deltaMinutes: newStartMinutes - origStart)
        return BlockMove(fromDate: block.date, toDate: toDate, blockID: block.id,
                         startTime: hhmm(moved.start), endTime: hhmm(moved.end))
    }

    /// Apply a committed move to a block-list snapshot, returning a new list for
    /// a single date (same-day case). The input is not mutated.
    public static func applyMove(to list: [ScheduleBlock], blockID: String,
                                 startTime: String, endTime: String) -> [ScheduleBlock] {
        list.map { block in
            guard block.id == blockID else { return block }
            var updated = block
            updated.startTime = startTime
            updated.endTime = endTime
            return updated
        }
    }

    /// Build a duplicate of a block at a new time (Alt-drag copy). A new id and
    /// no Google linkage; template prefs travel with the copy.
    public static func makeCopy(block: ScheduleBlock, toDate: String,
                                startTime: String, endTime: String,
                                id: String) -> ScheduleBlock {
        var copy = block
        copy.id = id
        copy.date = toDate
        copy.startTime = startTime
        copy.endTime = endTime
        copy.status = "approved"
        copy.source = "control"

        // Strip identity/timestamps and every Google sync field.
        copy.googleCalendarEventId = nil
        copy.googleCalendarSyncedAt = nil
        copy.googleEventETag = nil
        copy.googleCalendarId = nil
        copy.googleRecurringEventId = nil
        copy.googleStart = nil
        copy.googleEnd = nil
        copy.googleStatus = nil
        copy.googleRaw = nil
        copy.createdAt = nil
        copy.updatedAt = nil
        return copy
    }
}

public extension ScheduleBlock {
    var calendarGridBlock: CalendarGrid.TimeBlock {
        CalendarGrid.TimeBlock(id: id, startTime: startTime, endTime: endTime)
    }
}
