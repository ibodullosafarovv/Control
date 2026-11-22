import SwiftUI
import ControlCore

// MARK: - History & stats

struct HistoryView: View {
    var onBack: (() -> Void)? = nil
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme

    @State private var goalDraft = ""
    @FocusState private var goalFocused: Bool
    @State private var heatmapMonth = Date()
    @State private var selectedHeatmapDay: Date?

    private var sessions: [ControlSession] {
        store.data.sessions.sorted { $0.startTime > $1.startTime }
    }

    private var validSessions: [ControlSession] {
        sessions.filter { $0.countTowardStats && $0.actualWorkMinutes > 0 }
    }

    private var digest: WeeklyDigest { store.weeklyDigest }

    private var weekMinutes: Int {
        Progress.heatmap(sessions: validSessions, days: 7).reduce(0) { $0 + $1.minutes }
    }

    private var todayMinutes: Int { store.todayMinutes }

    private var insights: [(title: String, body: String, color: Color)] {
        var result: [(String, String, Color)] = []
        if store.streak >= 3 {
            result.append(("Consistency is compounding",
                           "You have focused \(store.streak) days in a row. Streaks are built by showing up on ordinary days, not perfect ones.",
                           theme.success))
        }
        if let best = digest.bestDay, best.minutes > 0 {
            result.append(("Your strongest day",
                           "\(best.name) carried \(Format.hoursMinutes(best.minutes)) of control this week. Notice what made that day possible.",
                           theme.accent))
        }
        if let top = digest.topMode, top.minutes > 0 {
            result.append(("Where your attention went",
                           "\(top.name) took \(Format.hoursMinutes(top.minutes)) this week. If another mode matters, give it a protected block too.",
                           theme.textSecondary))
        }
        if let delta = digest.deltaPct, delta <= -40 {
            result.append(("Volume took a dip",
                           "This week is \(abs(delta))% below last week. It is normal to ebb — protect tomorrow with one small session.",
                           theme.warning))
        }
        if let longest = validSessions.prefix(30).max(by: { ($0.wallMinutes ?? 0) < ($1.wallMinutes ?? 0) }),
           (longest.wallMinutes ?? 0) > 180 {
            result.append(("Watch for overexertion",
                           "One session ran \(Format.hoursMinutes(longest.wallMinutes ?? 0)) without a real break. Short rests protect long-term consistency.",
                           theme.warning))
        }
        let completed = sessions.prefix(20).reduce(0) { $0 + ($1.tasksCompleted ?? 0) }
        let total = sessions.prefix(20).reduce(0) { $0 + ($1.tasksTotal ?? 0) }
        if total > 0 {
            let pct = Int((Double(completed) / Double(total)) * 100)
            result.append(("Task follow-through",
                           "You completed \(pct)% of queued tasks across your last 20 sessions (\(completed)/\(total)).",
                           pct >= 60 ? theme.success : theme.textSecondary))
        }
        return result
    }

    private var recentDistractions: [DistractionEvent] {
        let cutoff = Date().addingTimeInterval(-7 * 24 * 3600).timeIntervalSince1970 * 1000
        return store.data.distractions.filter { $0.t > cutoff }
    }

    private var offenders: [(name: String, count: Int, lastT: Double, modeName: String?)] {
        var groups: [String: (Int, Double, String?)] = [:]
        for event in recentDistractions {
            let existing = groups[event.name] ?? (0, 0, nil)
            groups[event.name] = (existing.0 + 1, max(existing.1, event.t), event.modeName ?? existing.2)
        }
        return groups.map { ($0.key, $0.value.0, $0.value.1, $0.value.2) }
            .sorted { $0.count > $1.count }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header
                heatmapCard
                metricGrid
                if !validSessions.isEmpty {
                    digestCard
                }
                if !insights.isEmpty {
                    insightsCard
                }
                appActivityCard
                distractionCard
                archiveCard
            }
            .padding(.horizontal, 32)
            .padding(.vertical, 32)
            .frame(maxWidth: 1024, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 24) {
            HStack(spacing: 12) {
                Button { onBack?() } label: {
                    ReactIcon(name: "arrow-left", size: 16)
                        .font(.system(size: 16))
                        .foregroundStyle(theme.textSecondary)
                        .frame(width: 34, height: 34)
                        .background(theme.bgCard)
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(theme.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                }.buttonStyle(.plain)
                Text("History & Stats").font(.system(size: 24, weight: .bold)).foregroundStyle(theme.textPrimary)
                Spacer()
                if !sessions.isEmpty {
                    Button {
                        if store.confirm("Clear all session history records?", "") { store.clearSessions() }
                    } label: { Label("Clear History", systemImage: "trash") }
                    .buttonStyle(.plain).font(.system(size: 12, weight: .semibold)).foregroundStyle(theme.textMuted)
                }
            }
            .padding(.bottom, 24)
            .overlay(alignment: .bottom) { Rectangle().fill(theme.border).frame(height: 1) }
            HStack(spacing: 8) {
                Text("Daily focus goal")
                TextField("", text: $goalDraft)
                    .textFieldStyle(.plain)
                    .foregroundStyle(theme.textPrimary)
                    .frame(width: 64)
                    .padding(.horizontal, 8).padding(.vertical, 4)
                    .background(theme.bgCard)
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(theme.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                    .focused($goalFocused)
                    .onSubmit { applyGoal(); goalFocused = false }
                    .onChange(of: goalFocused) { if !$0 { applyGoal() } }
                Text("minutes")
            }
            .font(.system(size: 12)).foregroundStyle(theme.textSecondary)
            .onAppear { goalDraft = "\(store.data.settings.dailyGoalMinutes)" }
            .onChange(of: store.data.settings.dailyGoalMinutes) { goalDraft = "\($0)" }
        }
    }

    private var heatmapCard: some View {
        let calendar = Calendar.current
        let monthStart = calendar.date(from: calendar.dateComponents([.year, .month], from: heatmapMonth)) ?? heatmapMonth
        let weekday = calendar.component(.weekday, from: monthStart)
        let gridStart = calendar.date(byAdding: .day, value: 1 - weekday, to: monthStart) ?? monthStart
        let days = (0..<42).compactMap { calendar.date(byAdding: .day, value: $0, to: gridStart) }
        let monthDays = days.filter { calendar.isDate($0, equalTo: monthStart, toGranularity: .month) }
        let total = monthDays.reduce(0) { $0 + heatmapMinutes($1) }
        let active = monthDays.filter { heatmapMinutes($0) > 0 }.count
        let today = calendar.startOfDay(for: Date())
        let isCurrentMonth = calendar.isDate(monthStart, equalTo: today, toGranularity: .month)
        let detail = selectedHeatmapDay ?? (isCurrentMonth ? today : nil)
        return VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Focus heatmap").font(.system(size: 18, weight: .semibold)).foregroundStyle(theme.textPrimary)
                    Text("\(active) active days · \(total < 60 ? "\(total) min" : String(format: "%.1f hours", Double(total) / 60)) this month")
                        .font(.system(size: 14)).foregroundStyle(theme.textSecondary)
                }
                Spacer()
                HStack(spacing: 4) {
                    Button { changeHeatmapMonth(-1) } label: { Image(systemName: "chevron.left").frame(width: 28, height: 28) }
                    Text(monthStart.formatted(.dateTime.month(.wide).year())).font(.system(size: 14, weight: .semibold)).frame(minWidth: 128)
                    Button { changeHeatmapMonth(1) } label: { Image(systemName: "chevron.right").frame(width: 28, height: 28) }.disabled(isCurrentMonth)
                }.buttonStyle(.plain).foregroundStyle(theme.textSecondary).padding(4)
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(theme.border, lineWidth: 1))
            }
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 5) {
                    ForEach(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], id: \.self) { label in
                        Text(label).font(.system(size: 10)).foregroundStyle(theme.textSecondary).frame(width: 30)
                    }
                }
                LazyVGrid(columns: Array(repeating: GridItem(.fixed(30), spacing: 5), count: 7), spacing: 5) {
                    ForEach(days, id: \.self) { date in
                        let outside = !calendar.isDate(date, equalTo: monthStart, toGranularity: .month)
                        let future = date > today
                        let selected = detail.map { calendar.isDate($0, inSameDayAs: date) } ?? false
                        Button { selectedHeatmapDay = date } label: {
                            Text("\(calendar.component(.day, from: date))")
                                .font(.system(size: 10)).foregroundStyle(outside ? theme.textMuted.opacity(0.18) : theme.textSecondary)
                                .frame(width: 30, height: 30)
                                .background(outside || future ? Color.clear : heatmapFill(heatmapMinutes(date)))
                                .clipShape(RoundedRectangle(cornerRadius: 5))
                                .overlay(RoundedRectangle(cornerRadius: 5).stroke(selected ? theme.textPrimary : Color.clear, lineWidth: 2))
                        }.buttonStyle(.plain).disabled(outside || future)
                            .help("\(date.formatted(date: .abbreviated, time: .omitted)): \(heatmapMinutes(date)) focus minutes")
                    }
                }.frame(width: 240)
            }
            HStack {
                if let detail {
                    Text("\(detail.formatted(.iso8601.year().month().day().dateSeparator(.dash))) · \(heatmapMinutes(detail)) focus minutes")
                } else { Text("Choose a day to inspect it.") }
                Spacer()
                Text("Less")
                ForEach(0..<5) { level in RoundedRectangle(cornerRadius: 2).fill(heatmapLevel(level)).frame(width: 12, height: 12) }
                Text("Goal (\(store.data.settings.dailyGoalMinutes)m)")
            }.font(.system(size: 12)).foregroundStyle(theme.textSecondary)
        }
        .padding(24).frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.bgCard.opacity(theme.isDark ? 0.68 : 0.92))
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(theme.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 18))
        .cardHoverLift()
    }

    private func changeHeatmapMonth(_ offset: Int) {
        heatmapMonth = Calendar.current.date(byAdding: .month, value: offset, to: heatmapMonth) ?? heatmapMonth
        selectedHeatmapDay = nil
    }
    private func heatmapMinutes(_ date: Date) -> Int {
        sessions.filter { $0.countTowardStats && ["completed", "cancelled"].contains($0.status) && Calendar.current.isDate($0.startTime, inSameDayAs: date) }
            .reduce(0) { $0 + $1.actualWorkMinutes }
    }
    private func heatmapFill(_ minutes: Int) -> Color {
        let goal = max(1, store.data.settings.dailyGoalMinutes)
        let level = minutes <= 0 ? 0 : min(4, max(1, Int(ceil(Double(minutes) / Double(goal) * 4))))
        return heatmapLevel(level)
    }
    private func heatmapLevel(_ level: Int) -> Color {
        level == 0 ? theme.bgSecondary : theme.accent.opacity(Double(20 + level * 20) / 100)
    }

    private var metricGrid: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 190), spacing: 10)], spacing: 10) {
            metricCard("Today's control", Format.hoursMinutes(todayMinutes),
                       detail: todayMinutes >= store.data.settings.dailyGoalMinutes ? "Daily goal met" : "\(max(0, store.data.settings.dailyGoalMinutes - todayMinutes))m to daily goal",
                       color: theme.accent, progress: store.goalProgress)
            metricCard("Past 7 days", Format.hoursMinutes(weekMinutes),
                       detail: "\(digest.activeDays) active days", color: theme.success, progress: nil)
            metricCard("Total deep work", Format.hoursMinutes(store.totalMinutes),
                       detail: "\(validSessions.count) total sessions", color: Color(hex: "#a855f7"), progress: nil)
            metricCard("Day streak", "\(store.streak) \(store.streak == 1 ? "day" : "days")",
                       detail: "\(store.data.settings.dailyGoalMinutes)m/day goal", color: theme.warning, progress: nil)
        }
    }

    private func metricCard(_ label: String, _ value: String, detail: String, color: Color, progress: Double?) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(label.uppercased())
                .font(.system(size: 8.5, weight: .bold, design: .monospaced))
                .tracking(0.7)
                .foregroundStyle(theme.textSecondary)
            Text(value)
                .font(.system(size: 25, weight: .bold, design: .monospaced))
                .foregroundStyle(color)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            if let progress {
                GeometryReader { geometry in
                    ZStack(alignment: .leading) {
                        Capsule().fill(theme.bgSecondary)
                        Capsule().fill(color).frame(width: max(2, geometry.size.width * progress))
                    }
                }
                .frame(height: 4)
            }
            Text(detail)
                .font(.system(size: 9.5, weight: .medium))
                .foregroundStyle(theme.textMuted)
                .lineLimit(1)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.bgCard.opacity(theme.isDark ? 0.68 : 0.92))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(theme.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .cardHoverLift()
    }

    private var digestCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                SectionHeader("This week", subtitle: "\(digest.sessionsCount) sessions · \(digest.activeDays)/7 days")
                Spacer()
                if let delta = digest.deltaPct {
                    Text("\(delta >= 0 ? "+" : "")\(delta)% vs last week")
                        .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                        .foregroundStyle(delta >= 0 ? theme.success : theme.warning)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background((delta >= 0 ? theme.success : theme.warning).opacity(0.12))
                        .clipShape(Capsule())
                }
            }

            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(Format.hoursMinutes(digest.weekMinutes))
                    .font(.system(size: 32, weight: .bold, design: .monospaced))
                    .foregroundStyle(Color(hex: "#a855f7"))
                Text("vs \(Format.hoursMinutes(digest.prevWeekMinutes)) last week")
                    .font(.system(size: 10, weight: .medium, design: .monospaced))
                    .foregroundStyle(theme.textMuted)
            }

            LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), spacing: 8)], spacing: 8) {
                digestStat("Tasks done", "\(digest.tasksCompleted)")
                digestStat("Daily average", Format.hoursMinutes(digest.dailyAvg))
                digestStat("Best day", digest.bestDay.map { "\($0.name) · \(Format.hoursMinutes($0.minutes))" } ?? "—")
                digestStat("Top mode", digest.topMode.map { "\($0.name) · \(Format.hoursMinutes($0.minutes))" } ?? "—")
            }
        }
        .padding(16)
        .background(theme.bgCard.opacity(theme.isDark ? 0.68 : 0.92))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(theme.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .cardHoverLift()
    }

    private func digestStat(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label.uppercased())
                .font(.system(size: 8, weight: .bold, design: .monospaced))
                .foregroundStyle(theme.textMuted)
            Text(value)
                .font(.system(size: 11.5, weight: .bold))
                .foregroundStyle(theme.textPrimary)
                .lineLimit(1)
        }
        .padding(9)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.bgSecondary.opacity(0.55))
        .clipShape(RoundedRectangle(cornerRadius: 9))
    }

    private var insightsCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionHeader("Control insights", subtitle: "Patterns worth noticing")
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 280), spacing: 8)], spacing: 8) {
                ForEach(Array(insights.enumerated()), id: \.offset) { _, insight in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(insight.title)
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(insight.color)
                        Text(insight.body)
                            .font(.system(size: 10.5))
                            .foregroundStyle(theme.textSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(theme.bgSecondary.opacity(0.5))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
            }
        }
        .padding(16)
        .background(theme.bgCard.opacity(theme.isDark ? 0.68 : 0.92))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(theme.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .cardHoverLift()
    }

    private var appActivityCard: some View {
        let usage = appUsageToday
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                SectionHeader("App activity", subtitle: "Automatic time tracking")
                Spacer()
                Text("\(usage.reduce(0) { $0 + $1.minutes })m today")
                    .font(.system(size: 9.5, weight: .medium, design: .monospaced))
                    .foregroundStyle(theme.textMuted)
            }
            if usage.isEmpty {
                Text("No samples yet today. Keep Control running and switch apps normally.")
                    .font(.system(size: 10.5, design: .monospaced))
                    .foregroundStyle(theme.textMuted)
            } else {
                ForEach(Array(usage.prefix(6).enumerated()), id: \.offset) { _, item in
                    HStack(spacing: 8) {
                        Circle()
                            .fill(appColor(item.app))
                            .frame(width: 6, height: 6)
                        Text(item.app)
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(theme.textPrimary)
                            .lineLimit(1)
                            .frame(width: 150, alignment: .leading)
                        GeometryReader { geometry in
                            ZStack(alignment: .leading) {
                                Capsule().fill(theme.bgSecondary)
                                Capsule()
                                    .fill(appColor(item.app))
                                    .frame(width: max(2, geometry.size.width * min(1, Double(item.minutes) / Double(max(1, usage.first?.minutes ?? 1)))))
                            }
                        }
                        .frame(height: 4)
                        Text("\(item.minutes)m")
                            .font(.system(size: 9.5, weight: .medium, design: .monospaced))
                            .foregroundStyle(theme.textSecondary)
                            .frame(width: 36, alignment: .trailing)
                    }
                }
            }
        }
        .padding(16)
        .background(theme.bgCard.opacity(theme.isDark ? 0.68 : 0.92))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(theme.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .cardHoverLift()
    }

    private var distractionCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionHeader("Distraction autopsy", subtitle: "Past 7 days")
            if offenders.isEmpty {
                Text("Nothing caught trying to break through the Shield this week. Website blocks work at the DNS level, so only reopened apps can be observed here.")
                    .font(.system(size: 10.5))
                    .foregroundStyle(theme.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                Text("The Shield terminated \(recentDistractions.count) app\(recentDistractions.count == 1 ? "" : "s") mid-control this week.")
                    .font(.system(size: 10.5))
                    .foregroundStyle(theme.textSecondary)
                ForEach(Array(offenders.prefix(8).enumerated()), id: \.offset) { _, offender in
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 1) {
                            Text("\(offender.name) ×\(offender.count)")
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(theme.textPrimary)
                            Text("last caught \(relative(offender.lastT))\(offender.modeName.map { " during \($0)" } ?? "")")
                                .font(.system(size: 9.5, design: .monospaced))
                                .foregroundStyle(theme.textMuted)
                        }
                        Spacer()
                        Menu {
                            ForEach(store.data.modes) { mode in
                                Button("Block in \(mode.name)") {
                                    block(offender.name, in: mode)
                                }
                            }
                        } label: {
                            Text("Block…")
                                .font(.system(size: 9.5, weight: .semibold))
                        }
                        .menuStyle(.borderlessButton)
                        .fixedSize()
                    }
                    .padding(9)
                    .background(theme.bgSecondary.opacity(0.5))
                    .clipShape(RoundedRectangle(cornerRadius: 9))
                }
            }
        }
        .padding(16)
        .background(theme.bgCard.opacity(theme.isDark ? 0.68 : 0.92))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(theme.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .cardHoverLift()
    }

    private var archiveCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionHeader("Session archive", subtitle: "\(sessions.count) records")
            if sessions.isEmpty {
                EmptyState(symbol: "chart.bar.xaxis", title: "No sessions yet",
                           detail: "Finish a Control block and it will appear here.",
                           actionTitle: nil, action: nil)
            } else {
                ForEach(sessions) { session in
                    sessionRow(session)
                }
            }
        }
        .padding(16)
        .background(theme.bgCard.opacity(theme.isDark ? 0.68 : 0.92))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(theme.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .cardHoverLift()
    }

    private func sessionRow(_ session: ControlSession) -> some View {
        let cancelled = session.status == "cancelled"
        return HStack(spacing: 10) {
            ZStack {
                RoundedRectangle(cornerRadius: 8)
                    .fill(theme.accent.opacity(0.1))
                    .frame(width: 28, height: 28)
                Image(systemName: AppIcon.symbol(for: session.modeIcon))
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(theme.accent)
            }
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 5) {
                    Text(session.modeName)
                        .font(.system(size: 11.5, weight: .bold))
                        .foregroundStyle(theme.textPrimary)
                    if cancelled {
                        TagChip(text: "CANCELLED", color: theme.warning)
                    }
                }
                Text("\(Format.dateTime(session.startTime)) · \(session.completedCycles)/\(session.plannedCycles) cycles")
                    .font(.system(size: 9, weight: .medium, design: .monospaced))
                    .foregroundStyle(theme.textMuted)
            }
            Spacer()
            if let total = session.tasksTotal, total > 0 {
                Text("\(session.tasksCompleted ?? 0)/\(total) tasks")
                    .font(.system(size: 9, weight: .medium, design: .monospaced))
                    .foregroundStyle(theme.textMuted)
            }
            Text(Format.hoursMinutes(session.actualWorkMinutes))
                .font(.system(size: 12, weight: .bold, design: .monospaced))
                .foregroundStyle(session.countTowardStats ? theme.accent : theme.textMuted)
                .frame(width: 52, alignment: .trailing)

            Menu {
                Button("Delete session", role: .destructive) {
                    store.deleteSession(session.id)
                }
            } label: {
                Image(systemName: "ellipsis")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(theme.textMuted)
                    .frame(width: 22, height: 22)
            }
            .menuStyle(.borderlessButton)
            .fixedSize()
        }
        .padding(9)
        .background(theme.bgSecondary.opacity(0.42))
        .clipShape(RoundedRectangle(cornerRadius: 10))
    }

    // MARK: - Helpers

    private func applyGoal() {
        if let value = Int(goalDraft) {
            store.setDailyGoal(value)
            goalDraft = "\(store.data.settings.dailyGoalMinutes)"
        } else {
            goalDraft = "\(store.data.settings.dailyGoalMinutes)"
        }
    }

    private func heatColor(minutes: Int) -> Color {
        let goal = max(1, store.data.settings.dailyGoalMinutes)
        let ratio = Double(minutes) / Double(goal)
        if minutes <= 0 { return theme.bgSecondary }
        if ratio < 0.25 { return theme.accent.opacity(0.25) }
        if ratio < 0.5 { return theme.accent.opacity(0.45) }
        if ratio < 1 { return theme.accent.opacity(0.7) }
        return theme.accent
    }

    private func heatColor(level: Int) -> Color {
        switch level {
        case 0: return theme.bgSecondary
        case 1: return theme.accent.opacity(0.35)
        case 2: return theme.accent.opacity(0.6)
        default: return theme.accent
        }
    }

    private func relative(_ timestamp: Double) -> String {
        let date = Date(timeIntervalSince1970: timestamp / 1000)
        return Format.relative(date)
    }

    private func block(_ app: String, in mode: StudyMode) {
        guard !mode.blockedApps.contains(app) else {
            store.toast = "\(app) is already blocked in \(mode.name)."
            return
        }
        var updated = mode
        updated.blockedApps.append(app)
        store.updateMode(updated)
        store.toast = "\(app) blocked in \(mode.name)."
    }

    private func appColor(_ app: String) -> Color {
        let palette = ["#38bdf8", "#34d399", "#fbbf24", "#a855f7", "#f43f5e", "#22d3ee", "#84cc16", "#fb7185"]
        let index = abs(app.hashValue) % palette.count
        return Color(hex: palette[index])
    }

    private var appUsageToday: [(app: String, minutes: Int)] {
        let calendar = Calendar.current
        let startOfDay = calendar.startOfDay(for: Date())
        let samples = store.data.activitySamples
            .filter { $0.t / 1000 >= startOfDay.timeIntervalSince1970 }
            .sorted { $0.t < $1.t }
        guard samples.count > 1 else { return [] }
        var totals: [String: Double] = [:]
        for index in 1..<samples.count {
            let previous = samples[index - 1]
            let current = samples[index]
            let delta = max(0, min(120, (current.t - previous.t) / 1000))
            totals[previous.app, default: 0] += delta
        }
        return totals.map { ($0.key, max(1, Int($0.value / 60))) }
            .sorted { $0.1 > $1.1 }
    }
}
