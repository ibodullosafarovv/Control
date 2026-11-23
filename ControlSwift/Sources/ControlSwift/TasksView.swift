import SwiftUI
import AppKit
import UniformTypeIdentifiers
import ControlCore

struct TasksView: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @FocusState private var composerFocused: Bool

    @State private var newTitle = ""
    @State private var showNewTask = false
    @State private var editingTask: TaskItem?
    @State private var showCompleted = false
    @State private var showReviews = false
    @State private var hoveredTaskID: String?
    @State private var draggedTaskID: String?

    private var activeModeID: String {
        if let id = store.launcherModeID, store.data.mode(id: id) != nil { return id }
        return store.data.modes.first?.id ?? store.data.defaultMode.id
    }

    private var uncompleted: [TaskItem] {
        store.data.tasks.filter { !$0.completed }.sorted { $0.order < $1.order }
    }

    private var completed: [TaskItem] {
        store.data.tasks.filter(\.completed).sorted { ($0.completedAt ?? .distantPast) > ($1.completedAt ?? .distantPast) }
    }

    private var reviewsDue: [TaskItem] {
        ReviewRules.due(store.data.tasks)
    }

    private var dateLabel: String {
        let formatter = DateFormatter()
        formatter.dateFormat = "EEEE, MMM d"
        return formatter.string(from: Date())
    }

    var body: some View {
        GeometryReader { geometry in
        ZStack {
        ScrollView {
            VStack(alignment: .leading, spacing: WorkspaceMetrics.panelGap) {
                header(viewportWidth: geometry.size.width)
                if geometry.size.width >= WorkspaceMetrics.twoColumnWidth {
                    HStack(alignment: .top, spacing: WorkspaceMetrics.panelGap) {
                        taskQueue
                        NotesOverviewPanel().frame(width: WorkspaceMetrics.notesColumnWidth)
                    }
                } else {
                    taskQueue
                    NotesOverviewPanel()
                }
            }
            .padding(.horizontal, 32)
            .padding(.vertical, 32)
            .frame(maxWidth: 1152, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        if showNewTask {
            Color.black.opacity(0.001).ignoresSafeArea().onTapGesture { showNewTask = false }
            ScrollView {
                NewTaskSheet(title: $newTitle, modeID: activeModeID, onClose: { showNewTask = false })
            }
            .frame(maxWidth: 576, maxHeight: max(200, geometry.size.height - 32))
            .background(theme.isDark ? Color(hex: "#0f111c") : Color.white)
            .clipShape(RoundedRectangle(cornerRadius: 24))
            .overlay(RoundedRectangle(cornerRadius: 24).stroke(theme.border))
            .shadow(color: .black.opacity(0.25), radius: 25, y: 12)
        }
        if let task = editingTask {
            Color.black.opacity(0.001).ignoresSafeArea().onTapGesture { editingTask = nil }
            TaskEditorSheet(task: task, onClose: { editingTask = nil })
                .clipShape(RoundedRectangle(cornerRadius: 24))
                .overlay(RoundedRectangle(cornerRadius: 24).stroke(theme.border))
                .shadow(color: .black.opacity(0.25), radius: 25, y: 12)
        }
        }
        }
    }

    private var taskQueue: some View {
        VStack(alignment: .leading, spacing: WorkspaceMetrics.sectionGap) {
            quickAdd
            if !reviewsDue.isEmpty { reviewsSection }
            tasksSection
            if !completed.isEmpty { completedSection }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func header(viewportWidth: CGFloat) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .bottom, spacing: WorkspaceMetrics.sectionGap) {
                greeting(viewportWidth: viewportWidth)
                Spacer(minLength: 0)
                headerActions
            }
            VStack(alignment: .leading, spacing: WorkspaceMetrics.sectionGap) {
                greeting(viewportWidth: viewportWidth)
                headerActions
            }
        }
        .padding(WorkspaceMetrics.panelGap)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background {
            theme.navigationAccent(for: .tasks).opacity(0.22).background(theme.bgCard)
        }
        .overlay {
            RoundedRectangle(cornerRadius: WorkspaceMetrics.panelRadius)
                .strokeBorder(theme.border)
                .allowsHitTesting(false)
        }
        .clipShape(RoundedRectangle(cornerRadius: WorkspaceMetrics.panelRadius))
    }

    private func greeting(viewportWidth: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: WorkspaceMetrics.smallGap) {
            Text(dateLabel.uppercased())
                .font(.system(size: 11, weight: .bold))
                .tracking(1.1)
                .foregroundStyle(theme.sectionAccent(for: .tasks))
            Text("\(store.greeting.prefix(1).uppercased())\(store.greeting.dropFirst().lowercased()), \(store.displayName).")
                .font(.system(size: min(40, max(28, viewportWidth * 0.031)), weight: .bold))
                .tracking(-0.8)
                .foregroundStyle(theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            Text("\(store.todayMinutes) of \(store.data.settings.dailyGoalMinutes) min focused today")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(theme.textSecondary)
        }
    }

    private var headerActions: some View {
        HStack(spacing: WorkspaceMetrics.smallGap) {
            Button {
                store.plannerTaskID = nil
                store.selectedTab = .planner
            } label: {
                HStack(spacing: 5) { ReactIcon(name: "calendar", size: 15); Text("Plan my day") }
            }
            .buttonStyle(QuietButtonStyle())

            if store.data.settings.obsidian?.enabled == true {
                Button { store.syncObsidian() } label: {
                    HStack(spacing: 5) { ReactIcon(name: "folder-sync", size: 15); Text("Sync Obsidian") }
                }
                .buttonStyle(QuietButtonStyle())
            }
        }
        .fixedSize()
    }

    private var quickAdd: some View {
        HStack(spacing: WorkspaceMetrics.smallGap) {
            ZStack(alignment: .leading) {
                if newTitle.isEmpty {
                    Text("Add a task…")
                        .foregroundStyle(theme.textSecondary)
                        .accessibilityHidden(true)
                        .allowsHitTesting(false)
                }
                TextField("", text: $newTitle)
                    .textFieldStyle(.plain)
                    .foregroundStyle(theme.textPrimary)
                    .focused($composerFocused)
                    .accessibilityLabel("New task")
                    .onSubmit(openNewTask)
            }
            .font(.system(size: 14, weight: .medium))
            .frame(minHeight: WorkspaceMetrics.controlHeight)

            Menu {
                Picker("Default mode for new tasks", selection: Binding(
                    get: { activeModeID },
                    set: { store.launcherModeID = $0 }
                )) {
                    ForEach(store.data.modes) { mode in Text(mode.name).tag(mode.id) }
                }
            } label: {
                Text(store.data.mode(id: activeModeID)?.name ?? "Default mode")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(theme.textSecondary)
                    .lineLimit(1)
                    .padding(.horizontal, WorkspaceMetrics.smallGap)
                    .frame(maxWidth: 128, minHeight: WorkspaceMetrics.controlHeight)
            }
            .menuStyle(.borderlessButton)
            .fixedSize(horizontal: true, vertical: false)
            .accessibilityLabel("Default mode for new tasks")
            .accessibilityValue(store.data.mode(id: activeModeID)?.name ?? "")
            .help("Choose the default mode for new tasks")

            Button(action: openNewTask) {
                Label("Add Task", systemImage: "plus")
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(newTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        .padding(.leading, WorkspaceMetrics.rowGap)
        .padding([.trailing, .vertical], WorkspaceMetrics.smallGap)
        .background(theme.bgCard, in: RoundedRectangle(cornerRadius: WorkspaceMetrics.rowRadius))
        .overlay {
            RoundedRectangle(cornerRadius: WorkspaceMetrics.rowRadius)
                .strokeBorder(composerFocused ? theme.accent : theme.border)
                .allowsHitTesting(false)
        }
    }

    private var reviewsSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            Button {
                withAnimation(systemReduceMotion || store.data.settings.reducedMotion ? nil : .easeInOut(duration: 0.18)) { showReviews.toggle() }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "arrow.triangle.2.circlepath")
                        .foregroundStyle(Color(hex: "#a855f7"))
                    Text("REVIEWS DUE (\(reviewsDue.count))")
                        .font(.system(size: 10, weight: .bold, design: .monospaced))
                        .tracking(1)
                        .foregroundStyle(theme.textSecondary)
                    Spacer()
                    Text("grade honestly — intervals adapt")
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(theme.textMuted)
                    Image(systemName: showReviews ? "chevron.up" : "chevron.down")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(theme.textMuted)
                }
            }
            .buttonStyle(.plain)

            if showReviews {
                VStack(spacing: 8) {
                    ForEach(reviewsDue) { task in
                        reviewRow(task)
                    }
                }
            }
        }
    }

    private func reviewRow(_ task: TaskItem) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 8) {
                Image(systemName: "arrow.triangle.2.circlepath")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Color(hex: "#a855f7"))
                Text(task.title)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(theme.textPrimary)
                    .lineLimit(1)
                Spacer()
                let overdue = (task.review?.dueDay ?? "") < ControlJSON.localDayKey()
                Text("\(overdue ? "overdue" : "due today") · ×\(task.review?.reps ?? 0)")
                    .font(.system(size: 9.5, weight: overdue ? .bold : .medium, design: .monospaced))
                    .foregroundStyle(overdue ? theme.warning : theme.textMuted)
                Button {
                    _ = store.startSession(mode: store.data.defaultMode, taskIDs: [task.id], silent: true)
                } label: {
                    Label("Review", systemImage: "play.fill")
                        .font(.system(size: 10, weight: .semibold))
                }
                .buttonStyle(QuietButtonStyle())
            }

            HStack(spacing: 6) {
                gradeButton(task, label: "Again", quality: 1)
                gradeButton(task, label: "Hard", quality: 3)
                gradeButton(task, label: "Good", quality: 4)
                gradeButton(task, label: "Easy", quality: 5)
            }
        }
        .padding(12)
        .background(theme.bgCard.opacity(0.7))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(theme.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    private func gradeButton(_ task: TaskItem, label: String, quality: Int) -> some View {
        Button {
            store.gradeReview(task.id, quality: quality)
        } label: {
            Text(label)
                .font(.system(size: 10.5, weight: .bold))
                .foregroundStyle(theme.textSecondary)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 6)
                .background(theme.bgSecondary.opacity(0.65))
                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(theme.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    private var tasksSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: WorkspaceMetrics.smallGap) {
                Text("Tasks")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(theme.textPrimary)
                Text("\(uncompleted.count)")
                    .font(.system(size: 12, weight: .semibold).monospacedDigit())
                    .foregroundStyle(theme.textSecondary)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(theme.bgCard, in: Capsule())
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)

            if uncompleted.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text("No tasks queued")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(theme.textPrimary)
                    Text("Add a task above to start planning your work.")
                        .font(.system(size: 13))
                        .foregroundStyle(theme.textSecondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(WorkspaceMetrics.panelGap)
                .overlay {
                    RoundedRectangle(cornerRadius: WorkspaceMetrics.rowRadius)
                        .strokeBorder(theme.border, style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
                }
            } else {
                VStack(spacing: 8) {
                    ForEach(Array(uncompleted.enumerated()), id: \.element.id) { index, task in
                        taskRow(task, index: index)
                    }
                }
            }
        }
    }

    private func taskRow(_ task: TaskItem, index: Int) -> some View {
        HStack(spacing: 12) {
            ReactIcon(name: "grip-vertical", size: 16)
                .foregroundStyle(theme.textMuted)
                .opacity(hoveredTaskID == task.id ? 1 : 0.75)
                .accessibilityHidden(true)
            Button {
                store.toggleTask(task.id)
            } label: {
                Circle()
                    .stroke(theme.textSecondary, lineWidth: 1.2)
                    .frame(width: 18, height: 18)
                    .overlay(
                        Image(systemName: "checkmark")
                            .font(.system(size: 8, weight: .bold))
                            .foregroundStyle(theme.textPrimary)
                            .opacity(hoveredTaskID == task.id ? 1 : 0)
                    )
                    .frame(width: 28, height: WorkspaceMetrics.controlHeight)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Complete \(task.title)")
            .help("Mark done")

            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Text(task.title)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(theme.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)
                        .onTapGesture(count: 2) { editingTask = task }
                    if task.isReviewDue {
                        Text("Review due")
                            .font(.system(size: 9, weight: .bold, design: .monospaced))
                            .foregroundStyle(Color(hex: "#a855f7"))
                    }
                }


            }

            Spacer(minLength: 8)

            Button { start(task) } label: {
                Label("Start", systemImage: "play.fill")
            }
            .buttonStyle(QuietButtonStyle(emphasis: theme.textPrimary))
            .accessibilityLabel("Start focus on \(task.title)")
            .disabled(store.activeSession != nil)

            if task.source != "calendar" {
                Button {
                    store.plannerTaskID = task.id
                    store.selectedTab = .planner
                } label: {
                    HStack(spacing: 5) { ReactIcon(name: "calendar", size: 14); Text("Schedule") }
                }
                .buttonStyle(QuietButtonStyle())
            }

            Menu {
                Button("Edit task…") { editingTask = task }
                Button("Schedule in Planner") {
                    store.plannerTaskID = task.id
                    store.selectedTab = .planner
                }
                if task.review == nil {
                    Button("Make a review task") { store.startReview(task.id) }
                } else {
                    Button("Stop reviews") { store.clearReview(task.id) }
                }
                if let target = task.targetCount, target > 0 {
                    Divider()
                    Button("Log one \(task.targetCountLabel ?? "item")") { store.incrementTaskTarget(task.id) }
                }
                Divider()
                Button("Move up") { move(task, offset: -1) }
                    .disabled(index == 0)
                Button("Move down") { move(task, offset: 1) }
                    .disabled(index >= uncompleted.count - 1)
                Divider()
                Button("Delete task", role: .destructive) { store.deleteTask(task.id) }
            } label: {
                Image(systemName: "ellipsis")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(theme.textMuted)
                    .frame(width: WorkspaceMetrics.controlHeight, height: WorkspaceMetrics.controlHeight)
                    .contentShape(Rectangle())
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize()
            .accessibilityLabel("More options for \(task.title)")
        }
        .padding(.horizontal, WorkspaceMetrics.rowGap)
        .padding(.vertical, WorkspaceMetrics.smallGap)
        .background(
            theme.bgCard.opacity(theme.isDark ? 0.7 : 0.9),
            in: RoundedRectangle(cornerRadius: WorkspaceMetrics.rowRadius)
        )
        .overlay {
            RoundedRectangle(cornerRadius: WorkspaceMetrics.rowRadius)
                .strokeBorder(theme.border)
                .allowsHitTesting(false)
        }
        .cardHoverLift(
            restingShadowOpacity: theme.isDark ? 0.16 : 0.03,
            restingShadowRadius: 10,
            restingShadowY: 4,
            reducedMotion: store.data.settings.reducedMotion
        ) {
            if $0 {
                hoveredTaskID = task.id
            } else if hoveredTaskID == task.id {
                hoveredTaskID = nil
            }
        }
        .onDrag {
            draggedTaskID = task.id
            return NSItemProvider(object: task.id as NSString)
        }
        .onDrop(of: [UTType.text], isTargeted: nil) { _ in
            guard let draggedTaskID, draggedTaskID != task.id else { return false }
            var list = uncompleted
            guard let from = list.firstIndex(where: { $0.id == draggedTaskID }),
                  let to = list.firstIndex(where: { $0.id == task.id }) else { return false }
            let moved = list.remove(at: from)
            list.insert(moved, at: to)
            store.reorderTasks(list + completed)
            self.draggedTaskID = nil
            return true
        }
    }

    private var completedSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Button {
                withAnimation(systemReduceMotion || store.data.settings.reducedMotion ? nil : .easeInOut(duration: 0.18)) { showCompleted.toggle() }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: showCompleted ? "chevron.down" : "chevron.right")
                    Text("COMPLETED (\(completed.count))")
                        .tracking(1.2)
                }
                .font(.system(size: 12, weight: .semibold, design: .monospaced))
                .foregroundStyle(theme.success)
            }.buttonStyle(.plain)
            if showCompleted {
                Button { store.clearCompletedTasks() } label: {
                    Label("Clear completed", systemImage: "trash")
                }.buttonStyle(QuietButtonStyle())
                VStack(spacing: 6) {
                    ForEach(completed) { task in
                        HStack(spacing: 12) {
                            Button { store.toggleTask(task.id) } label: {
                                Image(systemName: "checkmark.circle").foregroundStyle(theme.success)
                            }.buttonStyle(.plain)
                            Text(task.title).font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(theme.textMuted).strikethrough().lineLimit(1)
                            Spacer()
                            Button { store.deleteTask(task.id) } label: {
                                Image(systemName: "trash").foregroundStyle(theme.textMuted)
                            }.buttonStyle(.plain)
                        }
                        .padding(12).background(theme.bgCard.opacity(0.55))
                        .overlay(RoundedRectangle(cornerRadius: 16).stroke(theme.border))
                        .clipShape(RoundedRectangle(cornerRadius: 16)).opacity(0.6)
                    }
                }
            }
        }.padding(.top, 8)
    }

    private func openNewTask() {
        guard !newTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        showNewTask = true
    }

    private func start(_ task: TaskItem) {
        let mode = store.data.mode(id: task.modeId) ?? store.data.mode(id: activeModeID) ?? store.data.defaultMode
        _ = store.startSession(mode: mode, taskIDs: [task.id])
    }

    private func move(_ task: TaskItem, offset: Int) {
        var list = uncompleted
        guard let index = list.firstIndex(where: { $0.id == task.id }) else { return }
        let target = index + offset
        guard list.indices.contains(target) else { return }
        list.swapAt(index, target)
        store.reorderTasks(list + completed)
    }
}

// MARK: - New task

private struct NewTaskSheet: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme
    let onClose: () -> Void

    @Binding private var title: String
    @State private var modeID: String
    @State private var cycles = 1
    @State private var workMinutes = 25
    @State private var breakMinutes = 5
    @State private var targetCount = 0
    @State private var targetLabel = "questions"
    @State private var keyMonitor: Any?

    init(title: Binding<String>, modeID: String, onClose: @escaping () -> Void) {
        _title = title
        _modeID = State(initialValue: modeID)
        self.onClose = onClose
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 8) {
                        Circle().fill(Color(hex: "#0ea5e9")).frame(width: 10, height: 10)
                        Text("SELECT CONTROL MODE")
                            .font(.system(size: 12, weight: .bold, design: .monospaced))
                            .tracking(0.8).foregroundStyle(Color(hex: "#0ea5e9"))
                    }
                    Text("Choose How to Accomplish This Task")
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(theme.textPrimary)
                }
                Spacer()
                Button { onClose() } label: { ReactIcon(name: "x", size: 16) }
                    .buttonStyle(.plain).foregroundStyle(theme.textSecondary).keyboardShortcut(.escape, modifiers: [])
            }
            HStack(spacing: 10) {
                Image(systemName: "sparkles").foregroundStyle(Color(hex: "#0ea5e9"))
                Text(title).font(.system(size: 14, weight: .semibold)).lineLimit(1)
                Spacer()
            }
            .padding(.horizontal, 16).padding(.vertical, 12)
            .background(theme.bgCard).overlay(RoundedRectangle(cornerRadius: 16).stroke(theme.border))
            .clipShape(RoundedRectangle(cornerRadius: 16))

            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("AVAILABLE MODES")
                    Spacer()
                    Text("Press keys [1 - \(min(9, store.data.modes.count))] or arrows")
                }
                .font(.system(size: 11, design: .monospaced)).foregroundStyle(theme.textSecondary)
                ScrollView {
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 10) {
                        ForEach(Array(store.data.modes.enumerated()), id: \.element.id) { index, mode in
                            Button { modeID = mode.id } label: {
                                VStack(alignment: .leading, spacing: 7) {
                                    HStack(spacing: 8) {
                                        Image(systemName: AppIcon.symbol(for: mode.icon))
                                            .foregroundStyle(Color(hex: mode.color ?? "#38bdf8"))
                                        Text(mode.name).font(.system(size: 12, weight: .bold)).lineLimit(1)
                                        Spacer()
                                        if index < 9 { Text("\(index + 1)").font(.system(size: 10, design: .monospaced)).foregroundStyle(theme.textSecondary) }
                                        Image(systemName: modeID == mode.id ? "checkmark.circle.fill" : "circle")
                                            .foregroundStyle(modeID == mode.id ? Color(hex: "#0ea5e9") : theme.textMuted)
                                    }
                                    Text("Ungrouped · \(mode.blocklist.count + mode.blockedApps.count) blocked")
                                        .font(.system(size: 11, design: .monospaced)).foregroundStyle(theme.textSecondary)
                                }
                                .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                                .background(modeID == mode.id ? Color(hex: "#0ea5e9").opacity(0.12) : theme.bgCard)
                                .overlay(RoundedRectangle(cornerRadius: 16).stroke(modeID == mode.id ? Color(hex: "#0ea5e9") : theme.border))
                                .clipShape(RoundedRectangle(cornerRadius: 16))
                            }.buttonStyle(.plain)
                        }
                    }
                }.frame(maxHeight: 300)
            }
            HStack(alignment: .top, spacing: 12) {
                timingControl("Focus (min)", hint: "Minutes per control block.", value: $workMinutes, range: 1...180)
                timingControl("Break (min)", hint: "Minutes between blocks.", value: $breakMinutes, range: 0...60)
                timingControl("Cycles", hint: "How many blocks run.", value: $cycles, range: 1...12)
            }
            Divider().overlay(theme.border)
            HStack {
                Text("Press Enter to start immediately")
                    .font(.system(size: 11, design: .monospaced)).foregroundStyle(theme.textSecondary)
                Spacer()
                Button { add(start: false) } label: { Label("Add to Queue", systemImage: "plus") }
                    .buttonStyle(QuietButtonStyle())
                Button { add(start: true) } label: { Label("Start Control Now", systemImage: "play.fill") }
                    .buttonStyle(PrimaryButtonStyle()).keyboardShortcut(.defaultAction)
            }
        }
        .padding(28).frame(maxWidth: 576)
        .background(theme.isDark ? Color(hex: "#0f111c") : Color.white)
        .foregroundStyle(theme.textPrimary)
        .onAppear {
            keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
                let modes = store.data.modes
                guard !modes.isEmpty else { return event }
                if let character = event.charactersIgnoringModifiers, let number = Int(character), (1...9).contains(number), number <= modes.count {
                    modeID = modes[number - 1].id
                    return nil
                }
                if [123, 124, 125, 126].contains(event.keyCode) {
                    let index = modes.firstIndex(where: { $0.id == modeID }) ?? 0
                    let delta = [124, 125].contains(event.keyCode) ? 1 : -1
                    modeID = modes[(index + delta + modes.count) % modes.count].id
                    return nil
                }
                return event
            }
        }
        .onDisappear {
            if let keyMonitor { NSEvent.removeMonitor(keyMonitor) }
            keyMonitor = nil
        }
    }

    private func timingControl(_ label: String, hint: String, value: Binding<Int>, range: ClosedRange<Int>) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.system(size: 12, weight: .bold))
            Text(hint).font(.system(size: 11)).foregroundStyle(theme.textSecondary).lineLimit(1)
            HStack {
                Button("−") { value.wrappedValue = max(range.lowerBound, value.wrappedValue - 1) }
                    .buttonStyle(QuietButtonStyle())
                Spacer()
                Text("\(value.wrappedValue)").font(.system(size: 14, weight: .bold, design: .monospaced))
                Spacer()
                Button("+") { value.wrappedValue = min(range.upperBound, value.wrappedValue + 1) }
                    .buttonStyle(QuietButtonStyle())
            }
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.bgCard).overlay(RoundedRectangle(cornerRadius: 16).stroke(theme.border))
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }

    private func add(start: Bool) {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let task = store.addTask(trimmed,
                                 modeId: modeID,
                                 cycles: cycles,
                                 workMinutes: workMinutes,
                                 breakMinutes: breakMinutes,
                                 targetCount: targetCount > 0 ? targetCount : nil,
                                 targetLabel: targetCount > 0 ? targetLabel : nil)
        title = ""
        onClose()
        if start, let mode = store.data.mode(id: modeID) {
            _ = store.startSession(mode: mode, taskIDs: [task.id], silent: true)
        }
    }
}

// MARK: - Edit task

private struct TaskEditorSheet: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme
    let onClose: () -> Void

    let task: TaskItem
    @State private var title: String
    @State private var estimate: String
    @State private var target: String
    @State private var targetLabel: String
    @State private var modeID: String
    @State private var cycles: Int
    @State private var workMinutes: Int
    @State private var breakMinutes: Int

    init(task: TaskItem, onClose: @escaping () -> Void) {
        self.task = task
        self.onClose = onClose
        _title = State(initialValue: task.title)
        _estimate = State(initialValue: task.estimateMinutes.map(String.init) ?? "")
        _target = State(initialValue: task.targetCount.map(String.init) ?? "")
        _targetLabel = State(initialValue: task.targetCountLabel ?? "questions")
        _modeID = State(initialValue: task.modeId ?? "")
        _cycles = State(initialValue: task.cycles ?? 1)
        _workMinutes = State(initialValue: task.workMinutes ?? 25)
        _breakMinutes = State(initialValue: task.breakMinutes ?? 5)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            SectionHeader("Edit task", subtitle: task.title)

            VStack(alignment: .leading, spacing: 6) {
                FieldLabel(text: "Title")
                ThemedField(placeholder: "Task title", text: $title, font: .system(size: 15, weight: .semibold))
            }

            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 6) {
                    FieldLabel(text: "Estimate (minutes)")
                    ThemedField(placeholder: "e.g. 90", text: $estimate)
                }
                VStack(alignment: .leading, spacing: 6) {
                    FieldLabel(text: "Item target")
                    ThemedField(placeholder: "e.g. 50", text: $target)
                }
                VStack(alignment: .leading, spacing: 6) {
                    FieldLabel(text: "Target label")
                    ThemedField(placeholder: "questions", text: $targetLabel)
                }
            }

            VStack(alignment: .leading, spacing: 6) {
                FieldLabel(text: "Mode")
                Picker("", selection: $modeID) {
                    Text("No mode").tag("")
                    ForEach(store.data.modes) { mode in
                        Text(mode.name).tag(mode.id)
                    }
                }
                .labelsHidden()
                .pickerStyle(.menu)
                .frame(maxWidth: .infinity, alignment: .leading)
            }

            HStack(alignment: .top, spacing: 16) {
                VStack(alignment: .leading, spacing: 6) {
                    FieldLabel(text: "Cycles")
                    Stepper(value: $cycles, in: 1...12) {
                        Text("\(cycles)").font(.system(size: 12, weight: .semibold, design: .monospaced))
                    }
                    .controlSize(.small)
                }
                VStack(alignment: .leading, spacing: 6) {
                    FieldLabel(text: "Work minutes")
                    Stepper(value: $workMinutes, in: 1...240) {
                        Text("\(workMinutes)m").font(.system(size: 12, weight: .semibold, design: .monospaced))
                    }
                    .controlSize(.small)
                }
                VStack(alignment: .leading, spacing: 6) {
                    FieldLabel(text: "Break minutes")
                    Stepper(value: $breakMinutes, in: 0...120) {
                        Text("\(breakMinutes)m").font(.system(size: 12, weight: .semibold, design: .monospaced))
                    }
                    .controlSize(.small)
                }
            }

            if let controlled = task.controlMinutes, controlled > 0 {
                SoftPanel {
                    HStack {
                        Image(systemName: "timer").foregroundStyle(theme.success)
                        Text("\(controlled) minutes of control attributed so far")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(theme.textSecondary)
                        Spacer()
                    }
                }
            }

            Spacer(minLength: 0)

            HStack {
                Button("Cancel") { onClose() }
                    .buttonStyle(QuietButtonStyle())
                Spacer()
                Button("Save") { save() }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(24)
        .frame(width: 540, height: 500)
        .background(theme.bgPrimary)
        .foregroundStyle(theme.textPrimary)
    }

    private func save() {
        var updated = task
        updated.title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let parsedEstimate = Int(estimate)
        updated.estimateMinutes = parsedEstimate.map { min(1440, max(1, $0)) }
        let parsedTarget = Int(target)
        if let parsedTarget, parsedTarget > 0 {
            updated.targetCount = min(10000, parsedTarget)
            updated.targetCountLabel = targetLabel.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "items" : targetLabel
        } else {
            updated.targetCount = nil
            updated.targetCountLabel = nil
        }
        updated.modeId = modeID.isEmpty ? nil : modeID
        updated.cycles = cycles
        updated.workMinutes = workMinutes
        updated.breakMinutes = breakMinutes
        store.updateTask(updated)
        onClose()
    }
}
