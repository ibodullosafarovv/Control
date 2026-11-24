import SwiftUI
import AppKit
import ControlCore

// MARK: - Planner

private enum PlannerCalendarView: String, CaseIterable {
    case day = "Day"
    case week = "Week"
    case plan = "Plan"

    var tint: Color {
        switch self {
        case .day: return Color(hex: "#488ff5")
        case .week: return Color(hex: "#9a6df0")
        case .plan: return Color(hex: "#ea8438")
        }
    }
}

struct PlannerView: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme

    @State private var selectedDay = ControlJSON.localDayKey()
    @State private var editingBlock: ScheduleBlock?
    @State private var showEditor = false
    @State private var editorSeed: ScheduleBlock?
    @State private var showGoalEditor = false
    @State private var calendarView = PlannerCalendarView.day
    @State private var sidebarOpen = true
    @State private var miniMonth = Date()
    @State private var hiddenModes: Set<String> = []
    @State private var showPlanned = true
    @State private var showGoogle = true
    @State private var showRecorded = true
    @State private var hourHeight: CGFloat = 68

    private var dayBlocks: [ScheduleBlock] { store.blocks(on: selectedDay) }
    private var plan: DayPlan { store.data.plan(for: selectedDay) }

    private var weekDays: [String] {
        guard let base = ControlJSON.parseDay(selectedDay) else { return [selectedDay] }
        var calendar = Calendar.current
        calendar.firstWeekday = 2
        let weekday = calendar.component(.weekday, from: base)
        let offset = (weekday == 1 ? -6 : 2 - weekday)
        let monday = calendar.date(byAdding: .day, value: offset, to: base) ?? base
        return (0..<7).map { index in
            ControlJSON.localDayKey(calendar.date(byAdding: .day, value: index, to: monday) ?? monday)
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            HStack(spacing: 0) {
                if sidebarOpen { sidebar }
                calendarContent
            }
        }
        .background(theme.bgPrimary)
        .overlay {
            if showEditor, let block = editorSeed {
                GeometryReader { geometry in
                    ZStack {
                        Color.black.opacity(0.5).ignoresSafeArea().onTapGesture { showEditor = false }
                        BlockEditorSheet(block: block, isNew: editingBlock == nil) { showEditor = false }
                            .environmentObject(store).environment(\.theme, theme)
                            .clipShape(RoundedRectangle(cornerRadius: 20))
                            .frame(maxWidth: max(0, geometry.size.width - 32), maxHeight: max(0, geometry.size.height - 32))
                            .shadow(color: .black.opacity(0.25), radius: 24, y: 12)
                    }.frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
        }
        .overlay {
            if showGoalEditor {
                GeometryReader { geometry in
                    ZStack {
                        Color.black.opacity(0.5).ignoresSafeArea().onTapGesture { showGoalEditor = false }
                        PlanGoalsSheet(day: selectedDay) { showGoalEditor = false }
                            .environmentObject(store).environment(\.theme, theme)
                            .clipShape(RoundedRectangle(cornerRadius: 20))
                            .frame(maxWidth: max(0, geometry.size.width - 32), maxHeight: max(0, geometry.size.height - 32))
                            .shadow(color: .black.opacity(0.25), radius: 24, y: 12)
                    }.frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
        }
        .onAppear(perform: consumePlannerTask)
        .onChange(of: store.plannerTaskID) { _ in consumePlannerTask() }
    }

    private func consumePlannerTask() {
        guard let taskID = store.plannerTaskID, let task = store.data.task(id: taskID) else { return }
        store.plannerTaskID = nil
        let start = nextStartTime()
        editorSeed = ScheduleBlock(
            date: selectedDay,
            startTime: start,
            endTime: addMinutes(to: start, 30),
            kind: "task",
            modeId: task.modeId ?? store.data.defaultMode.id,
            modeName: store.data.mode(id: task.modeId)?.name ?? store.data.defaultMode.name,
            modeIcon: store.data.mode(id: task.modeId)?.icon ?? "brain",
            modeColor: store.data.mode(id: task.modeId)?.color ?? "#38bdf8",
            workDuration: task.workMinutes ?? 25,
            breakDuration: task.breakMinutes ?? 5,
            cycles: max(1, task.remainingCycles),
            status: "proposed",
            taskId: task.id,
            taskTitle: task.title
        )
        editingBlock = nil
        showEditor = true
    }

    private var header: some View {
        GeometryReader { geometry in
            HStack(spacing: 12) {
                Button { store.selectedTab = .tasks } label: { ReactIcon(name: "arrow-left", size: 16).padding(6) }
                    .buttonStyle(.plain).foregroundStyle(theme.textSecondary).plannerGlass(theme, radius: 12).help("Back to Tasks")
                Button { sidebarOpen.toggle() } label: { ReactIcon(name: "panel-left", size: 16).padding(6) }
                    .buttonStyle(.plain).foregroundStyle(sidebarOpen ? Color(hex: "#38bdf8") : theme.textSecondary)
                    .background(sidebarOpen ? Color(hex: "#0ea5e9").opacity(0.15) : theme.bgCard.opacity(0.75))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(sidebarOpen ? Color(hex: "#0ea5e9").opacity(0.3) : theme.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12)).help("Toggle Calendar Sidebar")
                HStack(spacing: 4) {
                    Button { goToday() } label: {
                        Text("Today").font(.system(size: 12, weight: .bold)).padding(.horizontal, 12).padding(.vertical, 6)
                            .foregroundStyle(isToday ? .white : theme.textPrimary)
                            .background(isToday ? Color(hex: "#ff3b30") : theme.bgCard.opacity(0.75))
                            .overlay(RoundedRectangle(cornerRadius: 12).stroke(isToday ? Color(hex: "#ff3b30") : theme.border, lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                    }.buttonStyle(.plain)
                    HStack(spacing: 2) {
                        Button { shiftDay(calendarView == .week ? -7 : -1) } label: { ReactIcon(name: "chevron-left", size: 14).padding(6) }
                        Button { shiftDay(calendarView == .week ? 7 : 1) } label: { ReactIcon(name: "chevron-right", size: 14).padding(6) }
                    }.buttonStyle(.plain).foregroundStyle(theme.textSecondary).padding(2).plannerGlass(theme, radius: 12)
                }.padding(.leading, 4)
                Button { goToday() } label: {
                    HStack(spacing: 10) {
                        VStack(spacing: 0) {
                            Text(dateText(selectedDay, "MMM").uppercased()).font(.system(size: 8, weight: .black)).foregroundStyle(.white)
                                .frame(maxWidth: .infinity).background(Color(hex: "#ff3b30"))
                            Text(dayNumber(selectedDay)).font(.system(size: 12, weight: .bold)).foregroundStyle(isToday ? Color(hex: "#ff3b30") : theme.textPrimary)
                                .frame(maxHeight: .infinity)
                        }.frame(width: 36, height: 36).plannerGlass(theme, radius: 12)
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text(dateText(selectedDay, "EEEE")).font(.system(size: 18, weight: .bold)).foregroundStyle(theme.textPrimary)
                            Text(dateText(selectedDay, "MMMM d, yyyy")).font(.system(size: 12, weight: .medium)).foregroundStyle(theme.textSecondary.opacity(0.65))
                        }
                    }
                }.buttonStyle(.plain).padding(.leading, 8)
                Spacer(minLength: 8)
                if geometry.size.width >= 768 {
                    ControlSegmentedPill(
                        options: PlannerCalendarView.allCases,
                        selection: $calendarView,
                        accessibilityTitle: "Planner view",
                        reducedMotion: store.data.settings.reducedMotion,
                        title: { $0.rawValue },
                        tint: { $0.tint },
                        showsSurface: false
                    ) { view in
                        Text(view.rawValue)
                            .padding(.horizontal, 6)
                    }
                    .fixedSize()
                }
                Spacer(minLength: 8)
                if geometry.size.width >= 1280 {
                    HStack(spacing: 6) {
                        ReactIcon(name: "clock", size: 14).foregroundStyle(Color(hex: "#38bdf8"))
                        Text(String(format: "%.1fh wall · %.1fh work · %d %@", Double(dayBlocks.reduce(0) { $0 + $1.wallMinutes }) / 60, Double(dayBlocks.filter(\.isTask).reduce(0) { $0 + $1.workDuration * max(1, $1.cycles) }) / 60, dayBlocks.count, dayBlocks.count == 1 ? "entry" : "entries"))
                    }.font(.system(size: 12, weight: .semibold, design: .monospaced)).foregroundStyle(theme.textSecondary)
                        .padding(.horizontal, 12).padding(.vertical, 6).plannerGlass(theme, radius: 30)
                }
                if store.data.settings.googleCalendar.connected {
                    Button { store.syncGoogle() } label: {
                        HStack(spacing: 6) { ReactIcon(name: "calendar-check", size: 14); Text("Synced") }
                            .font(.system(size: 12, weight: .semibold)).foregroundStyle(Color(hex: "#34d399"))
                            .padding(.horizontal, 12).padding(.vertical, 6)
                    }.buttonStyle(.plain).plannerGlass(theme, radius: 12).help("Sync Google Calendar")
                }
                if store.data.settings.obsidian?.enabled == true {
                    Button { store.syncObsidian() } label: {
                        HStack(spacing: 6) { ReactIcon(name: "folder-sync", size: 14); Text("Obsidian") }
                            .font(.system(size: 12, weight: .semibold)).foregroundStyle(Color(hex: "#c084fc"))
                            .padding(.horizontal, 12).padding(.vertical, 6)
                    }.buttonStyle(.plain).plannerGlass(theme, radius: 12).help("Sync Tasks to Obsidian Vault")
                }
            }.padding(.horizontal, 24).frame(maxWidth: .infinity, maxHeight: .infinity)
        }.frame(height: 58)
            .background(theme.isDark ? Color.white.opacity(0.035) : Color.white.opacity(0.75))
            .overlay(alignment: .bottom) { Rectangle().fill(theme.border).frame(height: 1) }
            .contextMenu {
                Button("Add block…") { openNew() }
                Button("Auto-plan") { autoPlan() }
                Button("Goals…") { showGoalEditor = true }
                Button(plan.isApproved ? "Unapprove plan" : "Approve plan") { store.togglePlanApproval(day: selectedDay) }
                Divider()
                Button("Import .ics…") { store.importICS() }
                Button("Export .ics…") { store.exportICS() }
            }
    }
    private var isToday: Bool { selectedDay == ControlJSON.localDayKey() }
    private func goToday() { selectedDay = ControlJSON.localDayKey(); miniMonth = Date() }

    private var sidebar: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                miniCalendar
                VStack(alignment: .leading, spacing: 8) {
                    HStack { HStack(spacing: 6) { ReactIcon(name: "flame", size: 14).foregroundStyle(Color(hex: "#f59e0b")); Text("Daily Control Goal") }; Spacer(); Text("\(goalPercent)%").font(.system(size: 11, weight: .bold, design: .monospaced)).foregroundStyle(Color(hex: "#38bdf8")) }
                        .font(.system(size: 12, weight: .bold))
                    GeometryReader { geo in
                        ZStack(alignment: .leading) {
                            Capsule().fill(Color.black.opacity(0.2))
                            Capsule().fill(LinearGradient(colors: [Color(hex: "#38bdf8"), Color(hex: "#10b981")], startPoint: .leading, endPoint: .trailing)).frame(width: geo.size.width * CGFloat(goalPercent) / 100)
                        }
                    }.frame(height: 8)
                    HStack { Text("\(hours(dayBlocks.reduce(0) { $0 + $1.wallMinutes }))h wall · \(hours(dayBlocks.filter(\.isTask).reduce(0) { $0 + $1.workDuration * max(1, $1.cycles) }))h work"); Spacer(); Text("\(hours(store.data.settings.dailyGoalMinutes))h target") }
                        .font(.system(size: 10, design: .monospaced)).foregroundStyle(theme.textSecondary.opacity(0.7))
                }.padding(14).plannerGlass(theme, radius: 16)
                VStack(alignment: .leading, spacing: 7) {
                    sidebarTitle("CONTROL CALENDARS")
                    ForEach(Array(modeGroups.enumerated()), id: \.offset) { _, group in
                        if !store.data.modeFolders.isEmpty && !group.modes.isEmpty {
                            sidebarTitle(group.label.uppercased()).padding(.top, 4)
                        }
                        ForEach(group.modes) { mode in
                            Button {
                                if hiddenModes.contains(mode.id) { hiddenModes.remove(mode.id) } else { hiddenModes.insert(mode.id) }
                            } label: {
                                HStack(spacing: 8) {
                                    checkBox(!hiddenModes.contains(mode.id), color: Color(hex: mode.color ?? "#38bdf8"))
                                    Text(mode.name).font(.system(size: 12, weight: .semibold)).lineLimit(1)
                                        .foregroundStyle(hiddenModes.contains(mode.id) ? theme.textMuted : theme.textPrimary)
                                    Spacer()
                                    Text("\(mode.blocklist.count + mode.blockedApps.count) blocked").font(.system(size: 10, design: .monospaced)).foregroundStyle(theme.textSecondary.opacity(0.6))
                                }.contentShape(Rectangle())
                            }.buttonStyle(.plain).padding(.horizontal, 10).padding(.vertical, 6)
                        }
                    }
                }
                VStack(alignment: .leading, spacing: 8) {
                    sidebarTitle("LAYERS")
                    layerToggle("Planned blocks", isOn: $showPlanned)
                    layerToggle("Google synced", isOn: $showGoogle)
                    layerToggle("Recorded sessions", isOn: $showRecorded)
                }
                VStack(alignment: .leading, spacing: 8) {
                    HStack { ReactIcon(name: "calendar-check", size: 14).foregroundStyle(Color(hex: "#38bdf8")); sidebarTitle("TASKS BACKLOG"); Spacer(); Text("\(backlog.count)").font(.system(size: 9, design: .monospaced)).foregroundStyle(theme.textMuted) }
                    if backlog.isEmpty {
                        Text("✦  All tasks scheduled!").font(.system(size: 11)).foregroundStyle(theme.textMuted).frame(maxWidth: .infinity).padding(.vertical, 16)
                    }
                    ForEach(backlog) { task in
                        HStack {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(task.title).font(.system(size: 11, weight: .semibold)).lineLimit(1)
                                Text("\(store.data.mode(id: task.modeId)?.name ?? store.data.defaultMode.name) · \((store.data.mode(id: task.modeId) ?? store.data.defaultMode).blocklist.count + (store.data.mode(id: task.modeId) ?? store.data.defaultMode).blockedApps.count) blocked").font(.system(size: 10, design: .monospaced)).foregroundStyle(Color(hex: (store.data.mode(id: task.modeId) ?? store.data.defaultMode).color ?? "#38bdf8").opacity(0.6))
                            }
                            Spacer()
                            Button { schedule(task) } label: { ReactIcon(name: "plus", size: 12).foregroundStyle(theme.accent).padding(6).background(theme.accent.opacity(0.12)).clipShape(RoundedRectangle(cornerRadius: 8)) }.buttonStyle(.plain)
                        }.padding(10).plannerGlass(theme, radius: 16)
                    }
                }
            }.padding(16)
        }
        .frame(width: 288)
        .background(theme.isDark ? Color(hex: "#0a0c12").opacity(0.45) : Color.white.opacity(0.55))
        .overlay(alignment: .trailing) { Rectangle().fill(theme.border).frame(width: 1) }
    }

    private var modeGroups: [(label: String, modes: [StudyMode])] {
        let sorted = store.data.modes.sorted { $0.order < $1.order }
        let folders = store.data.modeFolders.map { folder in (label: folder.name, modes: sorted.filter { $0.folderId == folder.id }) }
        let known = Set(store.data.modeFolders.map(\.id))
        let ungrouped = sorted.filter { $0.folderId == nil || !known.contains($0.folderId!) }
        return folders + [(label: "Ungrouped", modes: ungrouped)]
    }
    private var backlog: [TaskItem] {
        let scheduled = Set(dayBlocks.compactMap(\.taskId))
        return store.data.tasks.filter { !$0.completed && !scheduled.contains($0.id) }.sorted { $0.order < $1.order }
    }
    private var goalPercent: Int { min(100, Int((Double(dayBlocks.reduce(0) { $0 + $1.wallMinutes }) / Double(max(1, store.data.settings.dailyGoalMinutes)) * 100).rounded())) }
    private func hours(_ minutes: Int) -> String {
        let rounded = (Double(minutes) / 6).rounded() / 10
        return rounded == rounded.rounded() ? String(Int(rounded)) : String(format: "%.1f", rounded)
    }
    private func sidebarTitle(_ text: String) -> some View { Text(text).font(.system(size: 10, weight: .bold, design: .monospaced)).tracking(1).foregroundStyle(theme.textMuted) }
    private func checkBox(_ checked: Bool, color: Color) -> some View {
        Image(systemName: checked ? "checkmark" : "").font(.system(size: 8, weight: .bold)).foregroundStyle(.white)
            .frame(width: 14, height: 14).background(checked ? color : .clear).overlay(Circle().stroke(color, lineWidth: 1)).clipShape(Circle())
    }
    private func layerToggle(_ label: String, isOn: Binding<Bool>) -> some View {
        Button { isOn.wrappedValue.toggle() } label: { HStack { Text(label).font(.system(size: 12, weight: .semibold)); Spacer(); checkBox(isOn.wrappedValue, color: theme.accent) }.contentShape(Rectangle()) }
            .buttonStyle(.plain).foregroundStyle(isOn.wrappedValue ? theme.textPrimary : theme.textMuted).padding(.horizontal, 10).padding(.vertical, 6)
    }

    private var miniCalendar: some View {
        let calendar = Calendar.current
        let components = calendar.dateComponents([.year, .month], from: miniMonth)
        let first = calendar.date(from: components) ?? miniMonth
        let offset = calendar.component(.weekday, from: first) - 1
        let count = calendar.range(of: .day, in: .month, for: first)?.count ?? 30
        return VStack(spacing: 10) {
            HStack {
                Text(first, format: .dateTime.month(.wide).year()).font(.system(size: 12, weight: .bold))
                Spacer()
                Button { miniMonth = calendar.date(byAdding: .month, value: -1, to: first) ?? first } label: { ReactIcon(name: "chevron-left", size: 14).padding(4) }.buttonStyle(.plain)
                Button { miniMonth = calendar.date(byAdding: .month, value: 1, to: first) ?? first } label: { ReactIcon(name: "chevron-right", size: 14).padding(4) }.buttonStyle(.plain)
            }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 7), spacing: 5) {
                ForEach(Array(["S", "M", "T", "W", "T", "F", "S"].enumerated()), id: \.offset) { _, letter in Text(letter).font(.system(size: 9, weight: .bold, design: .monospaced)).foregroundStyle(theme.textMuted).frame(height: 18) }
                ForEach(0..<(offset + count), id: \.self) { index in
                    if index < offset { Color.clear.frame(height: 24) } else {
                        let day = calendar.date(byAdding: .day, value: index - offset, to: first) ?? first
                        let key = ControlJSON.localDayKey(day)
                        Button { selectedDay = key } label: {
                            Text("\(index - offset + 1)").font(.system(size: 11, weight: key == selectedDay ? .bold : .semibold))
                                .foregroundStyle(key == selectedDay || key == ControlJSON.localDayKey() ? .white : theme.textPrimary)
                                .frame(width: 24, height: 24)
                                .background(key == ControlJSON.localDayKey() ? Color.red : (key == selectedDay ? Color(hex: "#0ea5e9") : Color.clear)).clipShape(Circle())
                        }.buttonStyle(.plain)
                    }
                }
            }
        }.padding(14).plannerGlass(theme, radius: 16)
    }

    private var calendarContent: some View {
        Group {
            if calendarView == .plan { planContent }
            else {
                ScrollViewReader { proxy in
                    ScrollView([.vertical]) {
                        VStack(spacing: 0) {
                            if calendarView == .week { weekHeader }
                            allDayRow
                            timeline
                        }
                    }
                    .onAppear { scrollToCurrentTime(proxy) }
                    .onChange(of: calendarView) { _ in scrollToCurrentTime(proxy) }
                }
            }
        }.frame(maxWidth: .infinity, maxHeight: .infinity).background(theme.isDark ? Color(hex: "#06080e").opacity(0.65) : Color(hex: "#f8fafc").opacity(0.65))
    }
    private func scrollToCurrentTime(_ proxy: ScrollViewProxy) {
        let hour = Calendar.current.component(.hour, from: Date())
        let target = max(6, min(19, hour - 1))
        DispatchQueue.main.async { proxy.scrollTo("timeline-hour-\(target)", anchor: .top) }
    }
    private var weekHeader: some View {
        HStack(spacing: 0) {
            Color.clear.frame(width: 60, height: 52)
            ForEach(weekDays, id: \.self) { day in
                Button { selectedDay = day } label: {
                    VStack(spacing: 3) {
                        Text(weekdayLabel(day)).font(.system(size: 9, weight: .bold)).foregroundStyle(theme.textMuted)
                        Text(dayNumber(day)).font(.system(size: 14, weight: .bold)).foregroundStyle(day == ControlJSON.localDayKey() || day == selectedDay ? .white : theme.textPrimary).frame(width: 27, height: 27).background(day == ControlJSON.localDayKey() ? Color.red : (day == selectedDay ? Color(hex: "#0ea5e9") : .clear)).clipShape(Circle())
                    }.frame(maxWidth: .infinity)
                }.buttonStyle(.plain)
            }
        }.padding(.top, 8)
    }
    private var allDayRow: some View {
        let days = calendarView == .week ? weekDays : [selectedDay]
        return Group {
            if days.contains(where: { visibleBlocks($0).contains(where: { $0.allDay == true }) }) {
                HStack(alignment: .top, spacing: 0) {
                    Text("all-day").font(.system(size: 9, design: .monospaced)).foregroundStyle(theme.textMuted).frame(width: 60)
                    ForEach(days, id: \.self) { day in
                        VStack(spacing: 3) {
                            ForEach(visibleBlocks(day).filter { $0.allDay == true }) { block in
                                Button { openEdit(block) } label: {
                                    Text(blockTitle(block)).font(.system(size: 10, weight: .bold)).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading).padding(5).background(Color(hex: block.modeColor).opacity(0.25)).clipShape(RoundedRectangle(cornerRadius: 5))
                                }.buttonStyle(.plain)
                            }
                        }.frame(maxWidth: .infinity).padding(3)
                    }
                }.padding(.vertical, 5).overlay(alignment: .bottom) { Rectangle().fill(theme.border).frame(height: 1) }
            }
        }
    }
    private var timeline: some View {
        let days = calendarView == .week ? weekDays : [selectedDay]
        return GeometryReader { geo in
            let width = max(1, (geo.size.width - 80) / CGFloat(days.count))
            ZStack(alignment: .topLeading) {
                VStack(spacing: 0) {
                    ForEach(0..<17, id: \.self) { index in
                        Color.clear.frame(width: 1, height: hourHeight).id("timeline-hour-\(index + 6)")
                    }
                }.allowsHitTesting(false)
                ForEach(0..<17, id: \.self) { index in
                    HStack(alignment: .top, spacing: 0) {
                        Text(hourLabel(index + 6)).font(.system(size: 11, weight: .medium)).foregroundStyle(theme.textMuted).frame(width: 68, alignment: .trailing).offset(y: -8).padding(.trailing, 12)
                        HStack(spacing: 0) {
                            ForEach(days, id: \.self) { day in
                                Rectangle().fill(Color.clear).contentShape(Rectangle()).overlay(alignment: .top) { Rectangle().fill(theme.border.opacity(0.65)).frame(height: 1) }
                                    .overlay(alignment: .leading) { if days.count > 1 { Rectangle().fill(theme.border.opacity(0.45)).frame(width: 1) } }
                                    .overlay { HalfHourRule().stroke(theme.border.opacity(0.45), style: StrokeStyle(lineWidth: 1, dash: [3, 3])) }
                                    .contentShape(Rectangle())
                                    .onTapGesture { openAt(day: day, hour: index + 6) }
                                    .gesture(DragGesture(minimumDistance: 8).onEnded { value in
                                        let anchor = Double(index + 6) * 60
                                        let cursor = anchor + Double(value.translation.height / hourHeight) * 60
                                        let range = CalendarGrid.createRange(anchor: anchor, cursor: cursor)
                                        openCreate(day: day, start: range.start, end: range.end)
                                    })
                            }
                        }
                    }.frame(height: hourHeight).offset(y: CGFloat(index) * hourHeight)
                }
                ForEach(Array(days.enumerated()), id: \.element) { column, day in
                    let timed = visibleBlocks(day).filter { $0.allDay != true }
                    let layout = CalendarGrid.layout(timed.map(\.calendarGridBlock))
                    ForEach(timed) { block in
                        let start = max(360, Self.minutes(block.startTime))
                        let end = min(1380, Self.minutes(block.endTime))
                        if end > start {
                            let placement = layout[block.id] ?? .full
                            let horizon = CalendarGrid.nextSharedHorizon(
                                blockID: block.id,
                                blocks: timed.map(\.calendarGridBlock),
                                placements: layout
                            )
                            let naturalHeight = CGFloat(end - start) / 60 * hourHeight - 3
                            let cappedHeight = min(
                                naturalHeight,
                                CGFloat(max(0, min(1380, Int(horizon)) - start)) / 60 * hourHeight - 3
                            )
                            eventCard(block, compact: days.count > 1, columnWidth: width)
                                .frame(
                                    width: max(20, (width - 6) * CGFloat(placement.width)),
                                    height: max(24, cappedHeight),
                                    alignment: .topLeading
                                )
                                .offset(
                                    x: 83 + CGFloat(column) * width + (width - 6) * CGFloat(placement.left),
                                    y: CGFloat(start - 360) / 60 * hourHeight
                                )
                        }
                    }
                    if showRecorded {
                        ForEach(store.data.sessions.filter { ControlJSON.localDayKey($0.startTime) == day }) { session in
                            let cal = Calendar.current
                            let start = cal.component(.hour, from: session.startTime) * 60 + cal.component(.minute, from: session.startTime)
                            let end = min(1380, start + max(1, Int(session.endTime.timeIntervalSince(session.startTime) / 60)))
                            if end > 360 && start < 1380 {
                                Text("✓ " + session.modeName).font(.system(size: 9, weight: .semibold)).lineLimit(1).foregroundStyle(theme.textSecondary)
                                    .padding(4).frame(width: max(20, width - 6), height: max(8, CGFloat(end - max(360, start)) / 60 * hourHeight - 4), alignment: .topLeading)
                                    .background(Color.green.opacity(0.17)).clipShape(RoundedRectangle(cornerRadius: 6))
                                    .offset(x: 83 + CGFloat(column) * width, y: CGFloat(max(360, start) - 360) / 60 * hourHeight)
                            }
                        }
                    }
                    if day == ControlJSON.localDayKey() {
                        let now = Calendar.current.component(.hour, from: Date()) * 60 + Calendar.current.component(.minute, from: Date())
                        if now >= 360 && now < 1380 {
                            HStack(spacing: 0) {
                                Circle().fill(Color(hex: "#ff3b30")).frame(width: 10, height: 10)
                                Rectangle().fill(Color(hex: "#ff3b30")).frame(height: 1.5)
                            }.frame(width: width + 5).offset(x: 75 + CGFloat(column) * width, y: CGFloat(now - 360) / 60 * hourHeight - 5)
                        }
                    }
                }
            }
        }.frame(height: 17 * hourHeight).padding(.top, 12)
    }
    private func visibleBlocks(_ day: String) -> [ScheduleBlock] {
        store.blocks(on: day).filter { block in
            !hiddenModes.contains(block.modeId) && (block.googleCalendarEventId == nil ? showPlanned : showGoogle)
        }
    }
    private func eventCard(_ block: ScheduleBlock, compact: Bool, columnWidth: CGFloat) -> some View {
        let color = Color(hex: block.modeColor.isEmpty ? "#38bdf8" : block.modeColor)
        return VStack(alignment: .leading, spacing: 2) {
            Text(blockTitle(block)).font(.system(size: compact ? 10 : 11, weight: .bold)).lineLimit(1)
            Text("\(block.startTime) – \(block.endTime)").font(.system(size: 9, design: .monospaced)).lineLimit(1)
            if !compact { Text(block.modeName).font(.system(size: 9)).lineLimit(1) }
        }.foregroundStyle(theme.textPrimary).padding(6).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(color.opacity(0.24)).overlay(RoundedRectangle(cornerRadius: 7).stroke(color.opacity(0.6), lineWidth: 1)).clipShape(RoundedRectangle(cornerRadius: 7))
            .contentShape(Rectangle()).onTapGesture { openEdit(block) }
            .overlay(alignment: .top) { resizeHandle(block, isTop: true) }
            .overlay(alignment: .bottom) { resizeHandle(block, isTop: false) }
            .contextMenu {
                Button("Edit…") { openEdit(block) }
                if block.isTask {
                    if block.timerEnabled != false { Button("Start Focus") { store.startBlock(block) } }
                    Button("Duplicate") { duplicate(block) }
                }
                Button(block.status == "completed" ? "Mark incomplete" : "Mark complete") { store.toggleBlockComplete(block) }
                Button("Delete", role: .destructive) { store.deleteBlock(block) }
            }
            .gesture(DragGesture(minimumDistance: 8).onEnded { value in
                let change = CalendarGrid.snap(Double(value.translation.height / hourHeight) * 60)
                let origStart = CalendarGrid.minutes(block.startTime)
                let origEnd = CalendarGrid.minutes(block.endTime)
                let range = CalendarGrid.moveRange(origStart: origStart, origEnd: origEnd, deltaMinutes: change)
                // Keep the block inside the visible 06:00–23:00 window.
                let duration = range.end - range.start
                let start = min(1380 - duration, max(360, range.start))
                var targetDate = block.date
                if compact, let date = ControlJSON.parseDay(block.date), columnWidth > 0 {
                    let daysMoved = Int((value.translation.width / columnWidth).rounded())
                    if let target = Calendar.current.date(byAdding: .day, value: daysMoved, to: date) {
                        targetDate = ControlJSON.localDayKey(target)
                    }
                }
                let startTime = CalendarGrid.hhmm(start)
                let endTime = CalendarGrid.hhmm(start + duration)
                if NSEvent.modifierFlags.contains(.option) {
                    // Alt-drag copies at the drop location without Google linkage.
                    let copy = CalendarGrid.makeCopy(block: block, toDate: targetDate,
                                                     startTime: startTime, endTime: endTime,
                                                     id: ControlID.make("block"))
                    store.saveBlock(copy)
                    store.toast = "Copied block."
                } else {
                    var moved = block
                    moved.date = targetDate
                    moved.startTime = startTime
                    moved.endTime = endTime
                    store.saveBlock(moved, original: block)
                }
            })
    }

    /// Invisible grab strip on the top/bottom edge of an event card. Dragging it
    /// resizes that edge (minimum 15 minutes, snapped to the 15-minute grid).
    private func resizeHandle(_ block: ScheduleBlock, isTop: Bool) -> some View {
        Rectangle()
            .fill(Color.clear)
            .frame(height: 9)
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 2).onEnded { value in
                let delta = CalendarGrid.snap(Double(value.translation.height / hourHeight) * 60)
                var resized = block
                if isTop {
                    let newStart = CalendarGrid.resizeStart(
                        origEnd: CalendarGrid.minutes(block.endTime),
                        newStart: CalendarGrid.minutes(block.startTime) + delta
                    )
                    resized.startTime = CalendarGrid.hhmm(newStart)
                } else {
                    let newEnd = CalendarGrid.resizeEnd(
                        origStart: CalendarGrid.minutes(block.startTime),
                        newEnd: CalendarGrid.minutes(block.endTime) + delta
                    )
                    resized.endTime = CalendarGrid.hhmm(newEnd)
                }
                store.saveBlock(resized, original: block)
            })
    }
    private var planContent: some View {
        Group {
            if store.data.settings.obsidian?.vaultPath.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty != false {
                VStack(spacing: 16) {
                    Image(systemName: "book.closed").font(.system(size: 36)).foregroundStyle(Color.purple)
                    Text("Obsidian Vault Not Connected").font(.system(size: 18, weight: .bold)).foregroundStyle(theme.textPrimary)
                    Text("Day plans live as Markdown in your Obsidian vault. Connect one to use templates.").font(.system(size: 12, weight: .medium)).foregroundStyle(theme.textSecondary).multilineTextAlignment(.center)
                    Button("Open Settings") { store.showSettings = true }.buttonStyle(PrimaryButtonStyle())
                }.padding(32).frame(maxWidth: 450).background(theme.bgCard).clipShape(RoundedRectangle(cornerRadius: 24)).frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                PlannerMarkdownView(day: selectedDay, vault: store.data.settings.obsidian?.vaultPath ?? "")
            }
        }
    }
    private func openAt(day: String, hour: Int) {
        selectedDay = day
        openNew()
        editorSeed?.date = day
        editorSeed?.startTime = Self.hhmm(hour * 60)
        editorSeed?.endTime = Self.hhmm(hour * 60 + 30)
    }

    /// Drag-create: seed a new block from the dragged time range and open the
    /// editor. The range is already normalized/clamped by `CalendarGrid`.
    private func openCreate(day: String, start: Double, end: Double) {
        selectedDay = day
        let snappedStart = CalendarGrid.snap(start)
        let snappedEnd = max(snappedStart + CalendarGrid.minDuration, CalendarGrid.snap(end))
        editorSeed = ScheduleBlock(
            date: day,
            startTime: CalendarGrid.hhmm(snappedStart),
            endTime: CalendarGrid.hhmm(snappedEnd),
            kind: "task",
            modeId: store.data.defaultMode.id,
            modeName: store.data.defaultMode.name,
            modeIcon: store.data.defaultMode.icon ?? "brain",
            modeColor: store.data.defaultMode.color ?? "#38bdf8",
            workDuration: 25,
            breakDuration: 5,
            cycles: 1,
            status: "proposed"
        )
        editingBlock = nil
        showEditor = true
    }
    private func dateText(_ day: String, _ format: String) -> String {
        guard let date = ControlJSON.parseDay(day) else { return "" }
        let formatter = DateFormatter(); formatter.dateFormat = format; return formatter.string(from: date)
    }
    private func hourLabel(_ hour: Int) -> String { "\(hour % 12 == 0 ? 12 : hour % 12) \(hour < 12 ? "AM" : "PM")" }

    // MARK: - Actions

    private func openNew() {
        let start = nextStartTime()
        editorSeed = ScheduleBlock(
            date: selectedDay,
            startTime: start,
            endTime: addMinutes(to: start, 30),
            kind: "task",
            modeId: store.data.defaultMode.id,
            modeName: store.data.defaultMode.name,
            modeIcon: store.data.defaultMode.icon ?? "brain",
            modeColor: store.data.defaultMode.color ?? "#38bdf8",
            workDuration: 25,
            breakDuration: 5,
            cycles: 1,
            status: "proposed"
        )
        editingBlock = nil
        showEditor = true
    }

    private func openEdit(_ block: ScheduleBlock) {
        editingBlock = block
        editorSeed = block
        showEditor = true
    }

    private func schedule(_ task: TaskItem) {
        let start = nextStartTime()
        let mode = store.data.mode(id: task.modeId) ?? store.data.defaultMode
        let work = task.workMinutes ?? 25
        let cycles = max(1, task.remainingCycles)
        editorSeed = ScheduleBlock(
            date: selectedDay,
            startTime: start,
            endTime: addMinutes(to: start, work * cycles),
            kind: "task",
            modeId: mode.id,
            modeName: mode.name,
            modeIcon: mode.icon ?? "brain",
            modeColor: mode.color ?? "#38bdf8",
            workDuration: work,
            breakDuration: task.breakMinutes ?? 5,
            cycles: cycles,
            status: "proposed",
            taskId: task.id,
            taskTitle: task.title
        )
        editingBlock = nil
        showEditor = true
    }

    private func duplicate(_ block: ScheduleBlock) {
        var copy = block
        copy.id = ControlID.make("block")
        copy.startTime = addMinutes(to: block.endTime, 10)
        copy.endTime = addMinutes(to: copy.startTime, max(15, block.wallMinutes))
        copy.status = "proposed"
        copy.taskId = nil
        copy.taskTitle = block.taskTitle
        store.saveBlock(copy)
        store.toast = "Block duplicated."
    }

    private func autoPlan() {
        let tasks = store.data.tasks.filter { !$0.completed }.sorted { $0.order < $1.order }
        guard !tasks.isEmpty else {
            store.toast = "No open tasks to plan."
            return
        }
        guard store.confirm("Auto-plan \(Format.dayLabel(selectedDay))?",
                            "This adds \(tasks.count) focus block\(tasks.count == 1 ? "" : "s") from \(nextStartTime()), one per open task. Existing blocks are kept.") else { return }

        var cursor = nextStartTime()
        for task in tasks {
            let mode = store.data.mode(id: task.modeId) ?? store.data.defaultMode
            let work = task.workMinutes ?? 25
            let rest = task.breakMinutes ?? 5
            let cycles = max(1, task.remainingCycles)
            let duration = work * cycles + rest * max(0, cycles - 1)
            let block = ScheduleBlock(
                date: selectedDay,
                startTime: cursor,
                endTime: addMinutes(to: cursor, duration),
                kind: "task",
                modeId: mode.id,
                modeName: mode.name,
                modeIcon: mode.icon ?? "brain",
                modeColor: mode.color ?? "#38bdf8",
                workDuration: work,
                breakDuration: rest,
                cycles: cycles,
                status: "proposed",
                taskId: task.id,
                taskTitle: task.title
            )
            store.saveBlock(block)
            cursor = addMinutes(to: cursor, duration + 10)
        }
        store.toast = "Planned \(tasks.count) focus blocks."
    }

    private func shiftDay(_ delta: Int) {
        guard let date = ControlJSON.parseDay(selectedDay),
              let shifted = Calendar.current.date(byAdding: .day, value: delta, to: date) else { return }
        selectedDay = ControlJSON.localDayKey(shifted)
    }

    // MARK: - Formatting helpers

    private func blockTitle(_ block: ScheduleBlock) -> String {
        if let title = block.taskTitle, !title.isEmpty { return title }
        if let description = block.description, !description.isEmpty { return description }
        return block.modeName.isEmpty ? block.kind.capitalized : block.modeName
    }

    private func weekdayLabel(_ day: String) -> String {
        guard let date = ControlJSON.parseDay(day) else { return "" }
        let formatter = DateFormatter()
        formatter.dateFormat = "EEE"
        return formatter.string(from: date).uppercased()
    }

    private func dayNumber(_ day: String) -> String {
        guard let date = ControlJSON.parseDay(day) else { return "–" }
        let formatter = DateFormatter()
        formatter.dateFormat = "d"
        return formatter.string(from: date)
    }

    private func nextStartTime() -> String {
        let calendar = Calendar.current
        let now = Date()
        var minutes = calendar.component(.hour, from: now) * 60 + calendar.component(.minute, from: now)
        minutes = ((minutes + 14) / 15) * 15
        if minutes >= 23 * 60 + 30 { minutes = 9 * 60 }
        return Self.hhmm(minutes)
    }

    private func addMinutes(to time: String, _ minutes: Int) -> String {
        Self.hhmm(Self.minutes(time) + minutes)
    }

    static func minutes(_ time: String) -> Int {
        let parts = time.split(separator: ":").compactMap { Int($0) }
        guard parts.count >= 2 else { return 0 }
        return min(24 * 60, max(0, parts[0] * 60 + parts[1]))
    }

    static func hhmm(_ minutes: Int) -> String {
        let clamped = min(24 * 60, max(0, minutes))
        return String(format: "%02d:%02d", clamped / 60, clamped % 60)
    }
}

// MARK: - Block editor

private struct BlockEditorSheet: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme
    let dismiss: () -> Void

    let isNew: Bool
    let original: ScheduleBlock?

    @State private var draft: ScheduleBlock
    @State private var title: String
    @State private var modeID: String
    @State private var taskID: String

    init(block: ScheduleBlock, isNew: Bool, dismiss: @escaping () -> Void) {
        self.dismiss = dismiss
        self.isNew = isNew
        self.original = isNew ? nil : block
        _draft = State(initialValue: block)
        _title = State(initialValue: block.taskTitle ?? block.description ?? "")
        _modeID = State(initialValue: block.modeId)
        _taskID = State(initialValue: block.taskId ?? "")
    }

    private var mode: StudyMode? { store.data.mode(id: modeID) }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(isNew ? "New planner entry" : "Edit planner entry")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(theme.textPrimary)
                    Text(Format.dayLabel(draft.date))
                        .font(.system(size: 10, weight: .medium, design: .monospaced))
                        .foregroundStyle(theme.textMuted)
                }
                Spacer()
                Button {
                    dismiss()
                } label: {
                    Image(systemName: "xmark")
                }
                .buttonStyle(IconButtonStyle())
            }
            .padding(20)

            Divider().overlay(theme.border)

            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    kindPicker
                    field("Title") {
                        ThemedField(placeholder: "What is this block for?", text: $title)
                    }
                    field("Mode") {
                        Picker("", selection: $modeID) {
                            Text("No mode — free time").tag("")
                            ForEach(store.data.modes) { item in
                                Text(item.name).tag(item.id)
                            }
                        }
                        .labelsHidden()
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    HStack(spacing: 12) {
                        field("Date") {
                            DatePicker("", selection: dayBinding, displayedComponents: .date)
                                .labelsHidden()
                        }
                        field("Start") {
                            DatePicker("", selection: timeBinding(\.startTime), displayedComponents: .hourAndMinute)
                                .labelsHidden()
                        }
                        field("End") {
                            DatePicker("", selection: timeBinding(\.endTime), displayedComponents: .hourAndMinute)
                                .labelsHidden()
                        }
                    }

                    if draft.isTask {
                        HStack(spacing: 12) {
                            numberField("Work min", value: $draft.workDuration, range: 1...180)
                            numberField("Break min", value: $draft.breakDuration, range: 0...60)
                            numberField("Cycles", value: $draft.cycles, range: 1...12)
                        }
                        ToggleRow(title: "Timer enabled",
                                  detail: "Start a Control session automatically at the scheduled time.",
                                  isOn: Binding(get: { draft.timerEnabled != false },
                                                set: { draft.timerEnabled = $0 }))
                        ToggleRow(title: "Shield override",
                                  detail: "Use this mode's blocking policy when the block starts.",
                                  isOn: Binding(get: { draft.controlMode != false },
                                                set: { draft.controlMode = $0 }))
                        field("Linked task") {
                            Picker("", selection: $taskID) {
                                Text("No linked task").tag("")
                                ForEach(store.data.tasks.filter { !$0.completed }) { task in
                                    Text(task.title).tag(task.id)
                                }
                            }
                            .labelsHidden()
                        }
                    }

                    field("Location") {
                        ThemedField(placeholder: "Optional", text: Binding(
                            get: { draft.location ?? "" },
                            set: { draft.location = $0.isEmpty ? nil : $0 }
                        ))
                    }
                    field("Notes") {
                        ThemedTextEditor(text: Binding(
                            get: { draft.description ?? "" },
                            set: { draft.description = $0.isEmpty ? nil : $0 }
                        ), minHeight: 70)
                    }
                }
                .padding(20)
            }

            Divider().overlay(theme.border)

            HStack {
                if !isNew {
                    Button(role: .destructive) {
                        if store.confirm("Delete this block?", "It will be removed from the planner.") {
                            store.deleteBlock(draft)
                            dismiss()
                        }
                    } label: {
                        Label("Delete", systemImage: "trash")
                    }
                    .buttonStyle(QuietButtonStyle())
                }
                Spacer()
                Button("Cancel") { dismiss() }
                    .buttonStyle(QuietButtonStyle())
                Button(isNew ? "Add block" : "Save changes") {
                    save()
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(draft.isTask && title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(20)
        }
        .frame(maxWidth: 540, maxHeight: 620)
        .background(theme.isDark ? Color(hex: "#0e111a") : Color.white)
    }

    private var kindPicker: some View {
        HStack(spacing: 6) {
            ForEach([("task", "Task", "checkmark.circle"), ("event", "Event", "calendar"), ("reminder", "Reminder", "bell")], id: \.0) { kind, label, icon in
                let selected = draft.kind == kind
                Button {
                    draft.kind = kind
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: icon)
                            .font(.system(size: 10, weight: .semibold))
                        Text(label)
                            .font(.system(size: 11, weight: .semibold))
                    }
                    .foregroundStyle(selected ? theme.accentText : theme.textSecondary)
                    .padding(.horizontal, 11)
                    .padding(.vertical, 6)
                    .background(selected ? theme.accent : theme.bgSecondary.opacity(0.6))
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                .buttonStyle(.plain)
            }
            Spacer()
            Text(draft.isTask ? "Task queue entry" : (draft.isReminder ? "Notification only" : "Calendar only"))
                .font(.system(size: 9.5, weight: .medium, design: .monospaced))
                .foregroundStyle(theme.textMuted)
        }
    }

    private func field<Content: View>(_ label: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            FieldLabel(text: label)
            content()
        }
    }

    private func numberField(_ label: String, value: Binding<Int>, range: ClosedRange<Int>) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            FieldLabel(text: label)
            Stepper(value: value, in: range) {
                Text("\(value.wrappedValue)")
                    .font(.system(size: 12, weight: .bold, design: .monospaced))
                    .foregroundStyle(theme.textPrimary)
            }
            .controlSize(.small)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var dayBinding: Binding<Date> {
        Binding(
            get: { ControlJSON.parseDay(draft.date) ?? Date() },
            set: { draft.date = ControlJSON.localDayKey($0) }
        )
    }

    private func timeBinding(_ keyPath: WritableKeyPath<ScheduleBlock, String>) -> Binding<Date> {
        Binding(
            get: {
                ControlJSON.parseLocal(day: draft.date, time: draft[keyPath: keyPath]) ?? Date()
            },
            set: { date in
                let formatter = DateFormatter()
                formatter.dateFormat = "HH:mm"
                draft[keyPath: keyPath] = formatter.string(from: date)
            }
        )
    }

    private func save() {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        if draft.isTask {
            draft.taskTitle = trimmed.isEmpty ? nil : trimmed
        } else {
            draft.taskTitle = nil
            draft.description = draft.description ?? (trimmed.isEmpty ? nil : trimmed)
        }
        if let selected = mode {
            draft.modeId = selected.id
            draft.modeName = selected.name
            draft.modeIcon = selected.icon ?? "shield"
            draft.modeColor = selected.color ?? "#38bdf8"
        } else {
            draft.modeId = ""
            draft.modeName = ""
            draft.modeColor = "#64748b"
        }
        draft.taskId = taskID.isEmpty ? nil : taskID
        if draft.isTask, draft.taskId == nil, !taskID.isEmpty { draft.taskId = taskID }
        if !draft.isTask { draft.taskId = nil }
        if PlannerView.minutes(draft.endTime) <= PlannerView.minutes(draft.startTime) {
            draft.endTime = PlannerView.hhmm(PlannerView.minutes(draft.startTime) + max(15, draft.workDuration))
        }
        store.saveBlock(draft, original: original)
        dismiss()
    }
}

// MARK: - Plan goals

private struct PlanGoalsSheet: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme

    let day: String
    let dismiss: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Plan goals")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(theme.textPrimary)
                    Text(Format.dayLabel(day))
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(theme.textMuted)
                }
                Spacer()
                Button { dismiss() } label: { Image(systemName: "xmark") }
                    .buttonStyle(IconButtonStyle())
            }
            .padding(20)

            Divider().overlay(theme.border)

            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Target minutes per mode. Control uses these to shape the day and measure plan progress.")
                        .font(.system(size: 11))
                        .foregroundStyle(theme.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    ForEach(store.data.modes) { mode in
                        goalRow(mode)
                    }
                }
                .padding(20)
            }

            Divider().overlay(theme.border)
            HStack {
                Spacer()
                Button("Done") { dismiss() }
                    .buttonStyle(PrimaryButtonStyle())
            }
            .padding(20)
        }
        .frame(maxWidth: 440, maxHeight: 480)
        .background(theme.bgPrimary)
    }

    private func goalRow(_ mode: StudyMode) -> some View {
        let existing = store.data.plan(for: day).goals.first { $0.modeId == mode.id }?.targetMinutes ?? 0
        return HStack(spacing: 10) {
            Image(systemName: AppIcon.symbol(for: mode.icon))
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(Color(hex: mode.color ?? "#38bdf8"))
                .frame(width: 18)
            Text(mode.name)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(theme.textPrimary)
            Spacer()
            Stepper(value: Binding(
                get: { existing },
                set: { store.addPlanGoal(day: day, modeId: mode.id, minutes: $0) }
            ), in: 0...600, step: 15) {
                Text(existing == 0 ? "Off" : "\(existing)m")
                    .font(.system(size: 11, weight: .bold, design: .monospaced))
                    .foregroundStyle(existing == 0 ? theme.textMuted : theme.textPrimary)
                    .frame(width: 44, alignment: .trailing)
            }
            .controlSize(.small)
        }
        .padding(10)
        .background(theme.bgSecondary.opacity(0.55))
        .clipShape(RoundedRectangle(cornerRadius: 10))
    }
}

private extension View {
    func plannerGlass(_ theme: Theme, radius: CGFloat) -> some View {
        self.background(theme.isDark ? Color.white.opacity(0.035) : Color.white.opacity(0.75))
            .overlay(RoundedRectangle(cornerRadius: radius).stroke(theme.isDark ? Color.white.opacity(0.08) : Color.black.opacity(0.07), lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: radius))
            .shadow(color: .black.opacity(theme.isDark ? 0.18 : 0.06), radius: 10, y: 5)
    }
}

private struct HalfHourRule: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.minX, y: rect.midY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        return path
    }
}
