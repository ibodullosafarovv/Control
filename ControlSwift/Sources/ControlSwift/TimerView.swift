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
        if session.isWork { return "Focusing" }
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
                    VStack(spacing: 12) {
                        hero
                        if !sessionTasks.isEmpty || showQueue {
                            taskCard
                        } else {
                            Button("Add a task") { showQueue = true }
                                .buttonStyle(QuietButtonStyle())
                        }
                    }
                    .frame(maxWidth: 672)
                    controls
                    sessionOptions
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
                .font(.system(size: 112, weight: .medium).monospacedDigit())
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
            } else if !sessionTasks.isEmpty {
                HStack(spacing: 7) {
                    Image(systemName: "checkmark.circle")
                        .foregroundStyle(theme.success)
                    Text("All queue tasks done")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(theme.success)
                }
            }

            if showQueue, !store.data.modes.isEmpty {
                HStack(spacing: 8) {
                    Text("Session preset")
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

    private var sessionOptions: some View {
        VStack(spacing: 7) {
            HStack(spacing: 8) {
                Button("−5 min") { store.adjustActivePhase(by: -300) }
                    .accessibilityLabel("Remove 5 minutes from this phase")
                    .disabled(!store.canAdjustActiveDuration || store.remainingSeconds <= 300)
                Button("+5 min") { store.adjustActivePhase(by: 300) }
                    .accessibilityLabel("Add 5 minutes to this phase")
                    .disabled(!store.canAdjustActiveDuration || (session?.phaseDurationSeconds ?? 0) + 300 > 1440 * 60)
                Button { store.toggleActiveBlocking() } label: {
                    Label(store.blockingStatus.active ? "Blocking active" : store.activeBlockingRequested ? "Blocking inactive" : "Blocking off",
                          systemImage: store.blockingStatus.active ? "shield.fill" : "shield.slash")
                }
                .disabled(!store.canAdjustActiveBlocking)
                .help(store.blockingStatus.irreversible ? "SelfControl restrictions run until expiry" : "Toggle blocking for this session")
            }
            .buttonStyle(QuietButtonStyle())
            .controlSize(.small)

            if let session {
                FocusBlockingRulesView(mode: session.modeName, rules: ShieldPolicy.configured(for: session),
                                       isOn: store.blockingStatus.active,
                                       status: store.blockingStatus.error != nil ? "Needs attention" : store.blockingStatus.label)
                    .frame(maxWidth: 672)
            }

            if let error = store.blockingStatus.error {
                Text(error)
                    .font(.system(size: 12))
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


        }
        .padding(.top, 2)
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
                        store.selectedTab = .timer
                    } label: {
                        Label("Back to Focus", systemImage: "timer")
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
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @State private var modeToEdit: StudyMode?
    @State private var appeared = false
    @State private var durationDraft: String?
    @FocusState private var durationFocused: Bool

    private var reduceMotion: Bool { systemReduceMotion || store.data.settings.reducedMotion }
    private var motion: Animation? { reduceMotion ? nil : .easeOut(duration: 0.26) }

    private var durationText: String {
        durationDraft ?? String(format: "%02d", store.quickFocusMinutes)
    }

    private var enteredMinutes: Int? {
        guard let minutes = Int(durationText), (1...1440).contains(minutes) else { return nil }
        return minutes
    }

    private var blocking: Bool { store.quickFocusCanBlock && store.quickFocusBlocking }

    var body: some View {
        ZStack {
            launcher
                .disabled(modeToEdit != nil)
                .accessibilityHidden(modeToEdit != nil)
            if let modeToEdit {
                ModeEditorPopup(mode: modeToEdit, editsDefault: true) {
                    withAnimation(motion) { self.modeToEdit = nil }
                }
                .transition(reduceMotion ? .identity : .opacity.combined(with: .scale(scale: 0.985)))
            }
        }
        .onAppear { withAnimation(motion) { appeared = true } }
    }

    private var launcher: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: WorkspaceMetrics.sectionGap) {
                HStack {
                    Text("Focus")
                        .font(.system(size: 34, weight: .bold))
                        .foregroundStyle(theme.textPrimary)
                        .accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button { store.selectedTab = .modes } label: {
                        Label("Modes", systemImage: "slider.horizontal.3")
                    }
                    .buttonStyle(QuietButtonStyle())
                }

                GlassCard(padding: 28) {
                    VStack(spacing: 20) {
                        editableDuration
                        launcherActions
                    }
                    .frame(maxWidth: .infinity)
                    .background {
                        RadialGradient(colors: [theme.sectionAccent(for: .timer).opacity(theme.isDark ? 0.12 : 0.09), .clear],
                                       center: .top, startRadius: 12, endRadius: 260)
                            .padding(-28)
                            .allowsHitTesting(false)
                    }
                }
                .opacity(appeared || reduceMotion ? 1 : 0)
                .offset(y: appeared || reduceMotion ? 0 : 6)
                .modifier(FocusCardHover(reduceMotion: reduceMotion))

                FocusBlockingRulesView(mode: store.data.defaultMode.name,
                                       rules: ShieldPolicy.configured(for: store.data.defaultMode),
                                       isOn: blocking,
                                       onEdit: { withAnimation(motion) { modeToEdit = store.data.defaultMode } })
                    .opacity(appeared || reduceMotion ? 1 : 0)
                    .offset(y: appeared || reduceMotion ? 0 : 8)
                    .animation(motion?.delay(0.045), value: appeared)
                    .modifier(FocusCardHover(reduceMotion: reduceMotion))
            }
            .padding(32)
            .frame(maxWidth: 768)
            .frame(maxWidth: .infinity)
        }
    }

    private var editableDuration: some View {
        HStack(spacing: 0) {
            Text(durationText.isEmpty ? "00" : durationText)
                .hidden()
                .accessibilityHidden(true)
                .overlay {
                    TextField("", text: Binding(
                        get: { durationText },
                        set: { value in
                            if value.count <= 4, value.utf8.allSatisfy({ (48...57).contains($0) }) {
                                durationDraft = value
                            }
                        }
                    ))
                    .textFieldStyle(.plain)
                    .multilineTextAlignment(.trailing)
                    .foregroundStyle(durationDraft != nil && enteredMinutes == nil ? theme.danger : theme.textPrimary)
                    .focused($durationFocused)
                    .accessibilityLabel("Focus duration in minutes")
                    .help("Edit focus duration in minutes (1–1440)")
                    .onSubmit {
                        commitDuration()
                        durationFocused = false
                    }
                    .onExitCommand {
                        durationDraft = nil
                        durationFocused = false
                    }
                    .onChange(of: durationFocused) { focused in
                        if focused {
                            DispatchQueue.main.async {
                                guard durationFocused else { return }
                                (NSApp.keyWindow?.firstResponder as? NSTextView)?.selectAll(nil)
                            }
                        } else {
                            commitDuration()
                        }
                    }
                }
                .background {
                    if durationFocused {
                        RoundedRectangle(cornerRadius: 8)
                            .fill(theme.accent.opacity(0.07))
                            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(theme.accent.opacity(0.45)))
                            .padding(-3)
                    }
                }
            Text(":00").accessibilityHidden(true)
        }
        .font(.system(size: 88, weight: .medium).monospacedDigit())
        .tracking(-2)
        .foregroundStyle(theme.textPrimary)
    }

    private var launcherActions: some View {
        HStack(spacing: 8) {
            Color.clear
                .frame(width: 34, height: 1)
                .accessibilityHidden(true)

            Button {
                commitDuration()
                store.startQuickFocus()
            } label: {
                Label("Start Focus", systemImage: "play.fill")
                    .fixedSize()
            }
            .buttonStyle(PrimaryButtonStyle())
            .keyboardShortcut(durationFocused ? nil : .defaultAction)
            .disabled(store.writesBlocked)

            Button {
                store.data.settings.quickFocusBlocking = !store.quickFocusBlocking
            } label: {
                Image(systemName: blocking ? "shield" : "shield.slash")
            }
            .buttonStyle(QuietButtonStyle(emphasis: blocking ? theme.accent : nil))
            .frame(width: 34)
            .disabled(!store.quickFocusCanBlock)
            .accessibilityLabel("Blocking for quick focus")
            .accessibilityValue(blocking ? "On" : "Off")
            .help(store.quickFocusCanBlock ? (blocking ? "Blocking on" : "Blocking off") : "Blocking is disabled in Settings or in this mode")
        }
    }

    private func commitDuration() {
        if let minutes = enteredMinutes, minutes != store.quickFocusMinutes {
            store.data.settings.quickFocusMinutes = minutes
        }
        durationDraft = nil
    }
}

private struct FocusCardHover: ViewModifier {
    let reduceMotion: Bool
    @State private var hovering = false

    func body(content: Content) -> some View {
        content
            .offset(y: hovering && !reduceMotion ? -3 : 0)
            .animation(reduceMotion ? nil : .easeInOut(duration: 0.2), value: hovering)
            .contentShape(Rectangle())
            .onHover { hovering = $0 }
    }
}

private struct FocusBlockingRulesView: View {
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @EnvironmentObject private var store: ControlStore
    @State private var expandedGroups: Set<String> = []
    @State private var revealedRule: FocusRuleSelection?
    @State private var cardWidth: CGFloat = 0
    @Namespace private var cardSpace

    let mode: String
    let rules: ShieldPolicy
    let isOn: Bool
    var status: String? = nil
    var onEdit: (() -> Void)? = nil

    private let previewCount = 6

    private var showsBrowserRules: Bool { rules.appAllowlist && rules.safariAllowlist }

    var body: some View {
        SoftPanel {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .center, spacing: 10) {
                    Image(systemName: "shield")
                        .foregroundStyle(theme.sectionAccent(for: .timer))
                        .frame(width: 34, height: 34)
                        .background(theme.sectionAccent(for: .timer).opacity(0.10), in: RoundedRectangle(cornerRadius: 9))
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Blocking").fontWeight(.semibold).accessibilityAddTraits(.isHeader)
                        HStack(spacing: 6) {
                            Text(mode).foregroundStyle(theme.textSecondary)
                            statusBadge
                        }
                    }
                    Spacer(minLength: 8)
                    if let onEdit {
                        Button(action: onEdit) { Label("Edit", systemImage: "pencil") }
                            .buttonStyle(QuietButtonStyle())
                            .accessibilityLabel("Edit default mode")
                    }
                }
                if rules.domains.isEmpty, rules.apps.isEmpty, !rules.appAllowlist {
                    Text("No rules")
                        .foregroundStyle(theme.textSecondary)
                } else {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 235), spacing: 16, alignment: .topLeading)],
                              alignment: .leading, spacing: 12) {
                        if !rules.domains.isEmpty { group("Blocked websites", items: rules.domains, websites: true) }
                        if rules.appAllowlist {
                            group("Allowed apps", items: rules.allowedApps)
                            if showsBrowserRules { group("Allowed sites", items: rules.allowedDomains, websites: true) }
                        } else if !rules.apps.isEmpty {
                            group("Blocked apps", items: rules.apps)
                        }
                    }
                }
            }
            .font(.system(size: 13))
            .frame(maxWidth: .infinity, alignment: .leading)
            .foregroundStyle(theme.textPrimary)
            .coordinateSpace(name: cardSpace)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { cardWidth = $0 }
        }
    }

    private var statusBadge: some View {
        let color = isOn ? Color(hex: theme.isDark ? "#65d9ad" : "#087653") : theme.textSecondary
        return HStack(spacing: 4) {
            Circle().fill(color).frame(width: 5, height: 5).accessibilityHidden(true)
            Text(status ?? (isOn ? "ON" : "OFF")).font(.system(size: 10, weight: .bold))
        }
        .foregroundStyle(color)
        .padding(.horizontal, 6)
        .padding(.vertical, 2)
        .background(color.opacity(0.10), in: Capsule())
    }

    private func group(_ title: String, items: [String], websites: Bool = false) -> some View {
        // Combine the legacy and current X domains only in the preview.
        let bothXHosts = websites && items.contains("x.com") && items.contains("twitter.com")
        let featured = websites ? ["youtube.com", "x.com"].filter { items.contains($0) } : []
        let entries = featured + items.filter { !featured.contains($0) && !(bothXHosts && $0 == "twitter.com") }
        let expanded = expandedGroups.contains(title)
        let visible = expanded ? entries : Array(entries.prefix(previewCount))

        return VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.system(size: 12, weight: .semibold))
            if entries.isEmpty {
                Text("None").foregroundStyle(theme.textSecondary)
            } else {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 30, maximum: 30), spacing: 6, alignment: .leading)],
                          alignment: .leading, spacing: 6) {
                    ForEach(visible, id: \.self) { item in
                        let name = (item.components(separatedBy: "/").last ?? item)
                            .replacingOccurrences(of: #"\.app$"#, with: "", options: [.regularExpression, .caseInsensitive])
                        let labels = websites
                            ? (bothXHosts && item == "x.com" ? ["x.com", "twitter.com"] : [item]).map { "https://\($0)" }
                            : [name]
                        FocusRulePreview(rule: FocusRuleSelection(group: title, item: item), iconName: name.lowercased(),
                                         labels: labels, cardSpace: cardSpace, cardWidth: cardWidth,
                                         selection: $revealedRule)
                    }
                    if entries.count > previewCount {
                        Button {
                            let reduceMotion = systemReduceMotion || store.data.settings.reducedMotion
                            withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.18)) {
                                if expanded { expandedGroups.remove(title) } else { expandedGroups.insert(title) }
                            }
                        } label: {
                            ruleTile {
                                if expanded { Image(systemName: "chevron.up") }
                                else { Text("+\(entries.count - previewCount)") }
                            }.foregroundStyle(theme.textSecondary)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("\(expanded ? "Show fewer" : "Show all") \(title.lowercased())")
                    }
                }
            }
        }
        .zIndex(revealedRule?.group == title ? 1 : 0)
    }

    private func ruleTile<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        content()
            .font(.system(size: 10, weight: .bold))
            .frame(width: 30, height: 30)
            .background(theme.textSecondary.opacity(0.07), in: RoundedRectangle(cornerRadius: 8))
            .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(theme.border) }
            .contentShape(RoundedRectangle(cornerRadius: 8))
    }
}

private struct FocusRuleSelection: Equatable {
    let group: String
    let item: String
}

private struct FocusRulePreview: View {
    @Environment(\.theme) private var theme
    @FocusState private var focused: Bool
    @State private var anchor: CGRect = .zero

    let rule: FocusRuleSelection
    let iconName: String
    let labels: [String]
    let cardSpace: Namespace.ID
    let cardWidth: CGFloat
    @Binding var selection: FocusRuleSelection?

    private var expanded: Bool { selection == rule }

    var body: some View {
        let availableRight = cardWidth - anchor.minX
        let availableLeft = anchor.maxX
        let expandsLeft = availableRight < 260 && availableLeft > availableRight
        let textWidth = max(40, min(270, (expandsLeft ? availableLeft : availableRight) - 30))

        Color.clear.frame(width: 30, height: 30)
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(cardSpace)) } action: { anchor = $0 }
            .overlay(alignment: expandsLeft ? .bottomTrailing : .bottomLeading) {
                Button {
                    selection = expanded ? nil : rule
                } label: {
                    HStack(spacing: 0) {
                        if expanded && expandsLeft { details(width: textWidth, expandsLeft: true) }
                        icon.frame(width: 30, height: 30)
                        if expanded && !expandsLeft { details(width: textWidth, expandsLeft: false) }
                    }
                    .fixedSize()
                    .background {
                        RoundedRectangle(cornerRadius: 8)
                            .fill(theme.textSecondary.opacity(expanded ? 0.14 : 0.07))
                            .background {
                                if expanded { RoundedRectangle(cornerRadius: 8).fill(theme.bgCard) }
                            }
                    }
                    .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(theme.border).allowsHitTesting(false) }
                    .contentShape(RoundedRectangle(cornerRadius: 8))
                }
                .buttonStyle(.plain)
                .focused($focused)
                .accessibilityLabel(labels.joined(separator: ", "))
                .accessibilityValue(expanded ? "Expanded" : "Collapsed")
                .onHover { hovering in if !hovering { close() } }
                .onChange(of: focused) { if !$0 { close() } }
                .onExitCommand(perform: expanded ? close : nil)
            }
            .zIndex(expanded ? 1 : 0)
            .onDisappear { close() }
    }

    @ViewBuilder private var icon: some View {
        if let image = FocusBrandIcons.images[iconName] {
            Image(nsImage: image).resizable().scaledToFit().frame(width: 16, height: 16)
        } else {
            Text(iconName.prefix(2).uppercased()).font(.system(size: 10, weight: .bold))
        }
    }

    private func details(width: CGFloat, expandsLeft: Bool) -> some View {
        Text(labels.joined(separator: "\n"))
            .font(.system(size: 11, weight: .semibold))
            .padding(.vertical, 4)
            .padding(.leading, expandsLeft ? 8 : 2)
            .padding(.trailing, expandsLeft ? 2 : 8)
            .frame(maxWidth: width, alignment: .leading)
    }

    private func close() {
        if expanded { selection = nil }
    }
}

private enum FocusBrandIcons {
    private struct Brand: Decodable {
        let path: String
        let hex: String
    }

    static let images: [String: NSImage] = {
        guard let url = Bundle.module.url(forResource: "FocusBrands", withExtension: "json", subdirectory: "Resources/Icons"),
              let data = try? Data(contentsOf: url),
              let brands = try? JSONDecoder().decode([String: Brand].self, from: data) else { return [:] }
        return brands.compactMapValues { brand in
            let svg = ##"<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path fill="#\##(brand.hex)" d="\##(brand.path)"/></svg>"##
            let image = NSImage(data: Data(svg.utf8))
            image?.isTemplate = brand.hex == "000000"
            return image
        }
    }()
}
