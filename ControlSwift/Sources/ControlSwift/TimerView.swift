import SwiftUI
import AppKit
import ControlCore

// MARK: - Timer tab

struct TimerView: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme

    var body: some View {
        Group {
            if let summary = store.completedSession, store.activeSession == nil {
                SessionSummaryView(session: summary)
            } else if store.activeSession != nil {
                ActiveSessionPanel()
            } else {
                TimerLauncherView()
            }
        }
    }
}

// MARK: - Active session

private struct ActiveSessionPanel: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme

    @State private var showQueue = false
    @State private var showBacklog = false
    @State private var quickTask = ""
    @State private var leaveBlocked = false
    @State private var leaveBlockedWork: DispatchWorkItem?
    @State private var keyMonitor: Any?

    private var session: ActiveSessionState? { store.activeSession }

    private var phaseColor: Color {
        guard let session else { return theme.accent }
        if session.isChill { return theme.danger }
        if session.isWork { return theme.accent }
        return theme.success
    }

    private var phaseEyebrow: String {
        guard let session else { return "Idle" }
        if session.isPaused { return "Paused" }
        if session.isWork { return "Control period" }
        if session.isChill { return "Chill mode" }
        return "Rest break"
    }

    private var progress: Double {
        guard let session, session.phaseDurationSeconds > 0 else { return 0 }
        return min(1, max(0, Double(session.phaseDurationSeconds - store.remainingSeconds) / Double(session.phaseDurationSeconds)))
    }

    private var sessionTasks: [TaskItem] {
        guard let session else { return [] }
        return session.taskIds.compactMap { store.data.task(id: $0) }
    }

    private var remainingTasks: [TaskItem] {
        guard let session else { return [] }
        return sessionTasks.filter { !$0.completed && !session.completedTaskIds.contains($0.id) }
    }

    private var completedTasks: [TaskItem] {
        guard let session else { return [] }
        return sessionTasks.filter { $0.completed || session.completedTaskIds.contains($0.id) }
    }

    private var currentTask: TaskItem? {
        guard let session else { return nil }
        if let id = session.activeTaskId, let task = remainingTasks.first(where: { $0.id == id }) { return task }
        return remainingTasks.first
    }

    private var backlog: [TaskItem] {
        guard let session else { return [] }
        return store.data.tasks.filter {
            !$0.completed && !session.taskIds.contains($0.id) && !session.completedTaskIds.contains($0.id)
        }.sorted { $0.order < $1.order }
    }

    private var cycleInFlight: Bool {
        guard let session else { return false }
        return !session.isChillMode && session.isWork
    }

    var body: some View {
        GeometryReader { geometry in
            ScrollView {
                VStack(spacing: 22) {
                    topBar
                    VStack(spacing: 20) { hero; taskCard }
                        .frame(maxWidth: 672)
                    shieldRow
                    controls
                    shortcutHints
                }
                .padding(.horizontal, 28)
                .padding(.vertical, 22)
                .frame(maxWidth: 1024)
                .frame(maxWidth: .infinity, minHeight: geometry.size.height, alignment: .top)
            }
        }
        .onAppear {
            keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
                if NSApp.keyWindow?.firstResponder is NSTextView { return event }
                guard event.modifierFlags.intersection(.deviceIndependentFlagsMask).isEmpty else { return event }
                switch event.charactersIgnoringModifiers?.lowercased() {
                case " ": store.togglePause()
                case "n": if session?.isChillMode != true { store.skipPhase() }
                case "f": attemptFinish()
                case "m": store.sessionAudioMuted.toggle()
                default:
                    if event.keyCode == 53 { attemptLeave() } else { return event }
                }
                return nil
            }
        }
        .onDisappear {
            if let keyMonitor { NSEvent.removeMonitor(keyMonitor) }
            keyMonitor = nil
            store.sessionAudioMuted = false
        }
    }

    private var topBar: some View {
        HStack(spacing: 10) {
            Button {
                attemptLeave()
            } label: {
                Label("Exit", systemImage: "arrow.left")
            }
            .buttonStyle(QuietButtonStyle())
            .help(cycleInFlight ? "Finish the current cycle before leaving." : "Leave the session")

            if leaveBlocked {
                Text("Finish the current cycle first — Cycle \(currentCycleLabel) is still running")
                    .font(.system(size: 10.5, weight: .bold))
                    .foregroundStyle(theme.danger)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(theme.danger.opacity(0.12))
                    .clipShape(Capsule())
                    .transition(.opacity)
            }

            Spacer()

            HStack(spacing: 8) {
                Circle()
                    .fill(session?.isPaused == true ? theme.warning : phaseColor)
                    .frame(width: 6, height: 6)
                Text(session?.modeName ?? "")
                    .font(.system(size: 10.5, weight: .bold, design: .monospaced))
                    .tracking(1)
                    .foregroundStyle(theme.textPrimary)
                if let session, !session.isChillMode {
                    Text("\(store.sessionCycleLabel)")
                        .font(.system(size: 10, weight: .semibold, design: .monospaced))
                        .foregroundStyle(theme.textMuted)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .background(theme.bgSecondary.opacity(0.7))
            .overlay(Capsule().stroke(theme.border, lineWidth: 1))
            .clipShape(Capsule())

            Spacer()

            Button {
                toggleFullscreen()
            } label: {
                Image(systemName: "arrow.up.left.and.arrow.down.right")
            }
            .buttonStyle(IconButtonStyle())
            .help("Toggle full screen")
        }
    }

    private var hero: some View {
        VStack(spacing: 14) {
            HStack(spacing: 7) {
                Circle()
                    .fill(session?.isPaused == true ? theme.textMuted : phaseColor)
                    .frame(width: 5, height: 5)
                Text(phaseEyebrow.uppercased())
                    .font(.system(size: 10, weight: .bold, design: .monospaced))
                    .tracking(1.4)
                    .foregroundStyle(session?.isPaused == true ? theme.textSecondary : phaseColor)
            }

            VStack(spacing: 16) {
            Text(Format.clock(store.remainingSeconds))
                .font(.system(size: 112, weight: .bold, design: .rounded).monospacedDigit())
                .foregroundStyle(session?.isPaused == true ? theme.textSecondary : theme.textPrimary)
                .contentTransition(.numericText())
                .animation(.easeOut(duration: 0.12), value: store.remainingSeconds)
                .padding(.vertical, 4)

            GeometryReader { geometry in
                ZStack(alignment: .leading) {
                    Capsule().fill(theme.bgSecondary)
                    Capsule()
                        .fill(phaseColor)
                        .frame(width: max(4, geometry.size.width * progress))
                        .animation(.linear(duration: 0.35), value: progress)
                }
            }
            .frame(width: 340, height: 5)

            Button { store.sessionAudioMuted.toggle() } label: {
                ReactIcon(name: store.sessionAudioMuted ? "volume-x" : "volume-2", size: 16)
                    .foregroundStyle(theme.textSecondary)
                    .padding(8).background(theme.bgCard).clipShape(Circle())
            }
            .buttonStyle(.plain).help(store.sessionAudioMuted ? "Unmute cues [M]" : "Mute cues [M]")
            }
            .padding(.vertical, 20).frame(maxWidth: .infinity)
            .background(theme.accent.opacity(0.06))
            .background(theme.bgCard)
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(theme.border))
            .clipShape(RoundedRectangle(cornerRadius: 16))
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 6)
    }

    private var taskCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                HStack(spacing: 6) {
                    Image(systemName: "sparkles")
                        .font(.system(size: 10, weight: .semibold))
                    Text(session?.isChillMode == true ? "CURRENT TASK" : "CYCLE \(currentCycleLabel) OF \(overallTotalLabel)")
                        .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                        .tracking(1)
                }
                .foregroundStyle(theme.accent)

                Spacer()

                Text("\(remainingTasks.count) remaining")
                    .font(.system(size: 10, weight: .medium, design: .monospaced))
                    .foregroundStyle(theme.textMuted)
            }

            if let task = currentTask {
                HStack(alignment: .center, spacing: 14) {
                    Text(task.title)
                        .font(.system(size: 19, weight: .bold))
                        .foregroundStyle(theme.textPrimary)
                        .lineLimit(2)

                    Spacer(minLength: 8)

                    Button {
                        store.completeCurrentTask()
                    } label: {
                        Label("Mark Done", systemImage: "checkmark")
                            .font(.system(size: 12, weight: .bold))
                            .foregroundStyle(Color(hex: "#059669"))
                            .padding(.horizontal, 16).padding(.vertical, 8)
                            .background(Color(hex: "#10b981").opacity(0.2))
                            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color(hex: "#10b981").opacity(0.4)))
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                    }
                    .buttonStyle(.plain)
                }

                if let progress = task.targetProgress {
                    HStack(spacing: 8) {
                        Text(progress)
                            .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                            .foregroundStyle(theme.textSecondary)
                        Button("Log progress") {
                            logProgress(for: task)
                        }
                        .buttonStyle(.plain)
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(theme.accent)
                    }
                }
            } else {
                HStack(spacing: 7) {
                    Image(systemName: "checkmark.circle")
                        .foregroundStyle(theme.success)
                    Text("All queue tasks done")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(theme.success)
                }
            }

            if !store.data.modes.isEmpty {
                HStack(spacing: 8) {
                    Text("Next cycles")
                        .font(.system(size: 10, weight: .medium, design: .monospaced))
                        .foregroundStyle(theme.textMuted)
                    Picker("", selection: Binding(
                        get: { session?.modeId ?? store.data.defaultMode.id },
                        set: { id in
                            if let mode = store.data.mode(id: id) { store.switchMode(mode) }
                        }
                    )) {
                        ForEach(store.data.modes) { mode in
                            Text(mode.name).tag(mode.id)
                        }
                    }
                    .labelsHidden()
                    .frame(width: 160)
                    .controlSize(.small)
                }
            }

            Divider().overlay(theme.border)

            HStack {
                Text("\(completedTasks.count) of \(sessionTasks.count) completed")
                    .font(.system(size: 10.5, weight: .medium))
                    .foregroundStyle(theme.textSecondary)
                Spacer()
                Button(showQueue ? "Hide queue" : "Queue") {
                    withAnimation(.easeInOut(duration: 0.18)) { showQueue.toggle() }
                }
                .buttonStyle(.plain)
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundStyle(theme.accent)
            }

            if showQueue {
                queueSection
            }
        }
        .padding(20)
        .background(theme.bgCard.opacity(theme.isDark ? 0.72 : 0.94))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(theme.border, lineWidth: 1))
        .overlay(alignment: .leading) { Rectangle().fill(theme.accent).frame(width: 3).padding(.vertical, 8) }
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .cardHoverLift()
    }

    private var queueSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            if sessionTasks.isEmpty {
                Text("No tasks attached. Add one below.")
                    .font(.system(size: 11))
                    .foregroundStyle(theme.textMuted)
            }
            ForEach(sessionTasks) { task in
                let done = task.completed || (session?.completedTaskIds.contains(task.id) ?? false)
                let active = task.id == currentTask?.id
                HStack(spacing: 8) {
                    Text(cycleTag(for: task))
                        .font(.system(size: 9, weight: .semibold, design: .monospaced))
                        .foregroundStyle(theme.textMuted)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 2)
                        .background(theme.bgSecondary)
                        .clipShape(RoundedRectangle(cornerRadius: 4))
                    Text(task.title)
                        .font(.system(size: 11.5, weight: active ? .bold : .medium))
                        .strikethrough(done)
                        .foregroundStyle(done ? theme.textMuted : (active ? theme.accent : theme.textPrimary))
                        .lineLimit(1)
                    Spacer()
                    if done {
                        Image(systemName: "checkmark")
                            .font(.system(size: 9, weight: .bold))
                            .foregroundStyle(theme.success)
                    } else if active {
                        Text("ACTIVE")
                            .font(.system(size: 8.5, weight: .bold, design: .monospaced))
                            .foregroundStyle(theme.accent)
                    }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .background(active ? theme.accent.opacity(0.1) : theme.bgSecondary.opacity(0.5))
                .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                .contentShape(Rectangle())
                .onTapGesture {
                    guard !done, var updated = store.activeSession else { return }
                    updated.activeTaskId = task.id
                    store.data.activeSession = updated
                }
            }

            HStack(spacing: 8) {
                TextField("Add an extra task to this session…", text: $quickTask)
                    .textFieldStyle(.plain)
                    .font(.system(size: 11.5))
                    .foregroundStyle(theme.textPrimary)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .background(theme.bgSecondary.opacity(0.65))
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(theme.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                    .onSubmit(addQuickTask)
                Button("Add", action: addQuickTask)
                    .buttonStyle(QuietButtonStyle())
                    .disabled(quickTask.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }

            if !backlog.isEmpty {
                if showBacklog {
                    VStack(alignment: .leading, spacing: 5) {
                        HStack {
                            Text("SELECT BACKLOG TASK")
                                .font(.system(size: 8.5, weight: .bold, design: .monospaced))
                                .foregroundStyle(theme.textMuted)
                            Spacer()
                            Button("Cancel") { showBacklog = false }
                                .buttonStyle(.plain)
                                .font(.system(size: 10))
                                .foregroundStyle(theme.textMuted)
                        }
                        ScrollView {
                            VStack(alignment: .leading, spacing: 3) {
                                ForEach(backlog) { task in
                                    Button("+ \(task.title)") {
                                        store.enqueue(task)
                                        showBacklog = false
                                    }
                                    .buttonStyle(.plain)
                                    .font(.system(size: 11))
                                    .foregroundStyle(theme.textPrimary)
                                    .lineLimit(1)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(.vertical, 3)
                                }
                            }
                        }
                        .frame(maxHeight: 120)
                    }
                    .padding(10)
                    .background(theme.bgSecondary.opacity(0.6))
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                } else {
                    Button("+ Add from backlog (\(backlog.count) available)") {
                        showBacklog = true
                    }
                    .buttonStyle(.plain)
                    .font(.system(size: 10, weight: .medium, design: .monospaced))
                    .foregroundStyle(theme.accent)
                }
            }
        }
    }

    private var shieldRow: some View {
        VStack(spacing: 7) {
            if store.blockingStatus.active {
                HStack(spacing: 6) {
                    Image(systemName: "shield.lefthalf.filled")
                    Text("Shield on · \(session?.blocklist.count ?? 0) sites")
                }
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundStyle(theme.success)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(theme.success.opacity(0.12))
                .clipShape(Capsule())
            } else if session?.isChillMode == true {
                HStack(spacing: 6) {
                    Image(systemName: "cup.and.saucer")
                    Text("Shield off · chill mode")
                }
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundStyle(theme.danger)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(theme.danger.opacity(0.12))
                .clipShape(Capsule())
            } else if session?.isBreak == true {
                HStack(spacing: 6) {
                    Image(systemName: "cup.and.saucer")
                    Text(session?.allowBreakWebsites == false ? "Shield on during break" : "Shield paused during break")
                }
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundStyle(theme.textSecondary)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(theme.bgSecondary.opacity(0.6))
                .clipShape(Capsule())
            }

            if store.blockingStatus.active, let session, !session.blockedApps.isEmpty {
                HStack(spacing: 6) {
                    Image(systemName: "app.badge")
                    Text("App lock · \(session.blockedApps.count) apps")
                }
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(theme.danger)
                .padding(.horizontal, 12)
                .padding(.vertical, 5)
                .background(theme.danger.opacity(0.1))
                .clipShape(Capsule())
            }

            if let error = store.blockingStatus.error {
                Text(error)
                    .font(.system(size: 9.5))
                    .foregroundStyle(theme.warning)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 460)
            }
        }
    }

    private var controls: some View {
        VStack(spacing: 10) {
            HStack(spacing: 10) {
                Button {
                    store.togglePause()
                } label: {
                    Label(session?.isPaused == true ? "Resume" : "Pause",
                          systemImage: session?.isPaused == true ? "play.fill" : "pause.fill")
                        .frame(minWidth: 104)
                }
                .buttonStyle(PrimaryButtonStyle())

                if session?.isChillMode != true {
                    Button {
                        store.skipPhase()
                    } label: {
                        Image(systemName: "forward.end")
                    }
                    .buttonStyle(IconButtonStyle())
                    .help("Skip phase")
                }

                Button {
                    attemptFinish()
                } label: {
                    Label("Finish", systemImage: "checkmark.circle")
                }
                .buttonStyle(QuietButtonStyle())
                .help(cycleInFlight ? "Finish the current cycle first." : "Finish the session early")
            }

            HStack(spacing: 10) {
                Text("[Space] Pause")
                Text("·")
                Text("[N] Next")
                Text("·")
                Text("[F] Finish")
                Text("·")
                Text("[Esc] Exit")
            }
            .font(.system(size: 9.5, weight: .medium, design: .monospaced))
            .foregroundStyle(theme.textMuted)
        }
        .padding(.top, 2)
    }

    private var shortcutHints: some View {
        EmptyView()
    }

    private var currentCycleLabel: String {
        guard let session else { return "1" }
        if let task = currentTask,
           let total = task.cycles, total > 0 {
            let offset = session.taskCycleOffsets?[task.id] ?? 0
            return "\(min(total, offset + session.currentCycle))"
        }
        return "\(session.currentCycle)"
    }

    private var overallTotalLabel: String {
        guard let session else { return "1" }
        if let task = currentTask, let total = task.cycles, total > 0 { return "\(total)" }
        return "\(session.totalCycles)"
    }

    private func cycleTag(for task: TaskItem) -> String {
        guard let session else { return "Queue" }
        guard let index = session.taskIds.firstIndex(of: task.id), index < session.totalCycles else { return "Queue" }
        return "C\(index + 1)"
    }

    private func addQuickTask() {
        let title = quickTask.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { return }
        let task = store.addTask(title, modeId: store.activeSession?.modeId)
        store.enqueue(task)
        quickTask = ""
    }

    private func logProgress(for task: TaskItem) {
        let alert = NSAlert()
        alert.messageText = "Log progress"
        alert.informativeText = "How many \(task.targetCountLabel ?? "items") have you finished? (0–\(task.targetCount ?? 0))"
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 220, height: 24))
        field.stringValue = "\(task.doneCount ?? 0)"
        alert.accessoryView = field
        alert.addButton(withTitle: "Save")
        alert.addButton(withTitle: "Cancel")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        let value = max(0, min(task.targetCount ?? Int.max, Int(field.stringValue) ?? 0))
        var updated = task
        updated.doneCount = value
        store.updateTask(updated)
    }

    private func attemptLeave() {
        if cycleInFlight {
            withAnimation { leaveBlocked = true }
            leaveBlockedWork?.cancel()
            let work = DispatchWorkItem { withAnimation { leaveBlocked = false } }
            leaveBlockedWork = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 3.2, execute: work)
            return
        }
        store.showLeaveLock = true
    }

    private func attemptFinish() {
        if cycleInFlight {
            attemptLeave()
            return
        }
        _ = store.stopSession(cancelled: false, force: true)
    }

    private func toggleFullscreen() {
        NSApp.keyWindow?.toggleFullScreen(nil)
    }
}

// MARK: - Session completion

private struct SessionSummaryView: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme

    let session: ControlSession

    private var totalTasks: Int { session.tasksTotal ?? 0 }
    private var completedTasks: Int { session.tasksCompleted ?? 0 }
    private var remainingTasks: Int { max(0, totalTasks - completedTasks) }

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                ZStack {
                    RoundedRectangle(cornerRadius: 24)
                        .fill(theme.bgCard)
                        .frame(width: 64, height: 64)
                    RoundedRectangle(cornerRadius: 24)
                        .stroke(theme.success.opacity(0.35), lineWidth: 1)
                        .frame(width: 64, height: 64)
                    Image(systemName: "checkmark.circle")
                        .font(.system(size: 28, weight: .bold))
                        .foregroundStyle(theme.success)
                }
                .padding(.top, 12)

                VStack(spacing: 5) {
                    Text("SESSION COMPLETE")
                        .font(.system(size: 36, weight: .bold))
                        .foregroundStyle(theme.textPrimary)
                    Text(session.modeName.uppercased())
                        .font(.system(size: 10, weight: .bold, design: .monospaced))
                        .tracking(1.6)
                        .foregroundStyle(theme.textSecondary)
                }

                VStack(spacing: 0) {
                    summaryRow("Control time", "\(session.actualWorkMinutes) min", color: theme.accent)
                    if totalTasks > 0 {
                        Divider().overlay(theme.border)
                        summaryRow("Task completion", "\(completedTasks) / \(totalTasks)", color: theme.success)
                        Divider().overlay(theme.border)
                        summaryRow("Remaining in queue", "\(remainingTasks)", color: theme.textPrimary)
                    }
                    if let titles = session.completedTaskTitles, !titles.isEmpty {
                        Divider().overlay(theme.border)
                        VStack(alignment: .leading, spacing: 6) {
                            Text("COMPLETED")
                                .font(.system(size: 8.5, weight: .bold, design: .monospaced))
                                .tracking(1)
                                .foregroundStyle(theme.textMuted)
                            ForEach(Array(titles.enumerated()), id: \.offset) { _, title in
                                HStack(spacing: 7) {
                                    Image(systemName: "checkmark.circle.fill")
                                        .font(.system(size: 10))
                                        .foregroundStyle(theme.success)
                                    Text(title)
                                        .font(.system(size: 11.5, weight: .medium))
                                        .foregroundStyle(theme.textPrimary)
                                        .lineLimit(1)
                                }
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.vertical, 12)
                    }
                }
                .padding(24)
                .background(theme.bgCard.opacity(theme.isDark ? 0.72 : 0.94))
                .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(theme.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                .frame(maxWidth: 440)

                HStack(spacing: 8) {
                    Button {
                        store.completedSession = nil
                        store.selectedTab = .tasks
                    } label: {
                        Label("Return Home [Enter]", systemImage: "sparkles")
                    }
                    .buttonStyle(PrimaryButtonStyle())
                    .keyboardShortcut(.defaultAction)

                    Button {
                        store.completedSession = nil
                        store.selectedTab = .tasks
                    } label: {
                        Label("Tasks", systemImage: "checklist")
                    }
                    .buttonStyle(QuietButtonStyle())

                    Button {
                        store.completedSession = nil
                        store.selectedTab = .history
                    } label: {
                        Label("History", systemImage: "chart.bar.xaxis")
                    }
                    .buttonStyle(QuietButtonStyle())
                }

            }
            .padding(.horizontal, 28)
            .padding(.vertical, 30)
            .frame(maxWidth: .infinity)
        }
    }

    private func summaryRow(_ label: String, _ value: String, color: Color) -> some View {
        HStack {
            Text(label.uppercased())
                .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                .tracking(0.6)
                .foregroundStyle(theme.textSecondary)
            Spacer()
            Text(value)
                .font(.system(size: 13, weight: .bold, design: .monospaced))
                .foregroundStyle(color)
        }
        .padding(.vertical, 12)
    }
}

// MARK: - Idle launcher

private struct TimerLauncherView: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(spacing: 16) {
            Circle()
                .fill(Color(hex: "#0ea5e9"))
                .frame(width: 12, height: 12)
                .shadow(color: Color(hex: "#38bdf8").opacity(0.8), radius: 12)
            Text("No active session")
                .font(.system(size: 20, weight: .bold))
                .foregroundStyle(theme.textPrimary)
            Text("Pick a task or choose a mode to start.")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(theme.textSecondary)
            Button { store.selectedTab = .tasks } label: {
                Text("Open Tasks")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(theme.accentText)
                    .frame(maxWidth: .infinity)
                    .padding(.horizontal, 24)
                    .padding(.vertical, 12)
                    .background(theme.accent)
                    .clipShape(RoundedRectangle(cornerRadius: 16))
            }
            .buttonStyle(.plain)
        }
        .padding(24)
        .frame(width: 242)
        .background(theme.bgCard)
        .overlay(RoundedRectangle(cornerRadius: 24).stroke(theme.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 24))
        .shadow(color: .black.opacity(theme.isDark ? 0.25 : 0.08), radius: 20, y: 8)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding(32)
    }
}
