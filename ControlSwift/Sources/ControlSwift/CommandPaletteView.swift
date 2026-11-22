import SwiftUI
import AppKit
import ControlCore

struct CommandPaletteView: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.dismiss) private var dismiss

    var onClose: (() -> Void)? = nil

    private func close() {
        if let onClose { onClose() } else { dismiss() }
    }

    @State private var query = ""
    @State private var selected = 0
    @State private var monitor: Any?
    @FocusState private var focused: Bool

    private var theme: Theme { store.theme }

    private struct PaletteItem: Identifiable {
        let id: String
        let category: String
        let title: String
        let subtitle: String?
        let icon: String
        let color: Color
        let badge: String?
        let action: () -> Void
    }

    private var items: [PaletteItem] {
        var result: [PaletteItem] = []

        for tab in AppTab.allCases {
            result.append(PaletteItem(
                id: "nav-\(tab.rawValue)",
                category: "Navigation",
                title: tab == .history ? "Stats" : tab.title,
                subtitle: nil,
                icon: navIcon(tab),
                color: navColor(tab),
                badge: "⌘\(AppTab.allCases.firstIndex(of: tab).map { $0 + 1 } ?? 1)"
            ) {
                store.selectedTab = tab
                close()
            })
        }

        result.append(PaletteItem(
            id: "nav-settings",
            category: "Navigation",
            title: "Settings",
            subtitle: nil,
            icon: "settings",
            color: theme.textSecondary,
            badge: "⌘,"
        ) {
            close()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { store.showSettings = true }
        })

        if let notesIndex = result.firstIndex(where: { $0.id == "nav-notes" }),
           let settingsIndex = result.firstIndex(where: { $0.id == "nav-settings" }) {
            result.swapAt(notesIndex, settingsIndex)
        }

        for mode in store.data.modes {
            let open = store.data.tasks.filter { !$0.completed }.sorted { $0.order < $1.order }
            result.append(PaletteItem(
                id: "mode-\(mode.id)",
                category: "Modes",
                title: "Start \(mode.name)",
                subtitle: "\(mode.blocklist.count) sites · \(mode.blockedApps.count) apps blocked",
                icon: "play",
                color: Color(hex: "#10b981"),
                badge: "Launch"
            ) {
                close()
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                    _ = store.startSession(mode: mode, taskIDs: open.first.map { [$0.id] } ?? [])
                }
            })
        }

        for item in Themes.all {
            result.append(PaletteItem(
                id: "theme-\(item.id)",
                category: "Appearance",
                title: "Use \(item.name) Appearance",
                subtitle: nil,
                icon: item.isDark ? "moon" : "sun",
                color: item.isDark ? Color(hex: "#38bdf8") : Color(hex: "#f59e0b"),
                badge: store.data.settings.theme == item.id ? "Active" : "Appearance"
            ) {
                store.setTheme(item.id)
                close()
            })
        }

        for task in store.data.tasks.filter({ !$0.completed }).sorted(by: { $0.order < $1.order }) {
            let mode = store.data.modes.first ?? store.data.defaultMode
            result.append(PaletteItem(
                id: "task-\(task.id)",
                category: "Tasks",
                title: "Start: \(task.title)",
                subtitle: nil,
                icon: "CheckSquare",
                color: Color(hex: "#0ea5e9"),
                badge: "Task"
            ) {
                close()
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                    _ = store.startSession(mode: mode, taskIDs: [task.id])
                }
            })
        }

        return result
    }

    private func navColor(_ tab: AppTab) -> Color {
        switch tab {
        case .tasks: return Color(hex: "#0ea5e9")
        case .timer: return Color(hex: "#10b981")
        case .planner: return Color(hex: "#8b5cf6")
        case .modes: return Color(hex: "#ec4899")
        case .history: return Color(hex: "#06b6d4")
        case .notes: return Color(hex: "#f59e0b")
        }
    }

    private func navIcon(_ tab: AppTab) -> String {
        switch tab {
        case .tasks: return "CheckSquare"
        case .timer: return "timer"
        case .planner: return "calendar"
        case .modes: return "Sliders"
        case .history: return "BarChart3"
        case .notes: return "sticky-note"
        }
    }

    private var filtered: [PaletteItem] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !trimmed.isEmpty else { return items }
        return items.filter {
            $0.title.lowercased().contains(trimmed)
                || $0.category.lowercased().contains(trimmed)
                || ($0.subtitle ?? "").lowercased().contains(trimmed)
        }
    }

    private var quickCreateTitle: String? {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        guard !filtered.contains(where: { $0.title.lowercased() == trimmed.lowercased() }) else { return nil }
        return trimmed
    }

    private var rowCount: Int { filtered.count + (quickCreateTitle == nil ? 0 : 1) }

    var body: some View {
        VStack(spacing: 0) {
            searchBar
            Divider().overlay(theme.border)
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 4) {
                        if let title = quickCreateTitle {
                            quickCreateRow(title)
                                .id("__create__")
                        }
                        ForEach(Array(filtered.enumerated()), id: \.element.id) { index, item in
                            row(item, index: index + (quickCreateTitle == nil ? 0 : 1))
                                .id(item.id)
                        }
                        if filtered.isEmpty && quickCreateTitle == nil {
                            Text("No matching commands. Type a task name to create one.")
                                .font(.system(size: 11.5, design: .monospaced))
                                .foregroundStyle(theme.textMuted)
                                .padding(.vertical, 40)
                        }
                    }
                    .padding(12)
                }
                .onChange(of: selected) { value in
                    if value == 0, quickCreateTitle != nil {
                        withAnimation(.easeInOut(duration: 0.12)) { proxy.scrollTo("__create__", anchor: .top) }
                    } else {
                        let index = value - (quickCreateTitle == nil ? 0 : 1)
                        if filtered.indices.contains(index) {
                            withAnimation(.easeInOut(duration: 0.12)) { proxy.scrollTo(filtered[index].id, anchor: .center) }
                        }
                    }
                }
            }
            Divider().overlay(theme.border)
            footer
        }
        .frame(maxWidth: 672, maxHeight: 600)
        .background(theme.isDark ? Color(hex: "#0e101a") : Color.white)
        .overlay(RoundedRectangle(cornerRadius: 24).stroke(theme.isDark ? Color.white.opacity(0.16) : Color.black.opacity(0.12)))
        .clipShape(RoundedRectangle(cornerRadius: 24))
        .shadow(color: .black.opacity(0.25), radius: 25, y: 12)
        .environment(\.theme, theme)
        .preferredColorScheme(theme.isDark ? .dark : .light)
        .onAppear {
            selected = quickCreateTitle == nil ? 0 : 0
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { focused = true }
            monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
                switch event.keyCode {
                case 125:
                    move(1)
                    return nil
                case 126:
                    move(-1)
                    return nil
                case 53:
                    close()
                    return nil
                default:
                    return event
                }
            }
        }
        .onDisappear {
            if let monitor { NSEvent.removeMonitor(monitor) }
            monitor = nil
        }
        .onChange(of: query) { _ in selected = 0 }
    }

    private var searchBar: some View {
        HStack(spacing: 10) {
            ReactIcon(name: "search", size: 16)
                .foregroundStyle(theme.accent)
            TextField("Search commands, tasks, or themes…", text: $query)
                .textFieldStyle(.plain)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(theme.textPrimary)
                .focused($focused)
                .onSubmit(activate)
            Text("ESC")
                .font(.system(size: 9, weight: .bold, design: .monospaced))
                .foregroundStyle(theme.textMuted)
                .padding(.horizontal, 6)
                .padding(.vertical, 3)
                .background(theme.bgSecondary.opacity(0.8))
                .clipShape(RoundedRectangle(cornerRadius: 5))
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 16)
    }

    private var footer: some View {
        HStack(spacing: 12) {
            Text("↑↓ Navigate")
            Text("·")
            Text("↵ Select")
            Text("·")
            Text("ESC Close")
            Spacer()
            Text("Control Spotlight")
        }
        .font(.system(size: 9.5, design: .monospaced))
        .foregroundStyle(theme.textMuted)
        .padding(.horizontal, 18)
        .padding(.vertical, 9)
    }

    private func quickCreateRow(_ title: String) -> some View {
        let isSelected = selected == 0
        return Button {
            createAndStart(title)
        } label: {
            HStack(spacing: 11) {
                ReactIcon(name: "plus", size: 16)
                    .foregroundStyle(theme.accentText)
                    .frame(width: 32, height: 32)
                    .background(theme.accent)
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Create & Control: \"\(title)\"")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(theme.textPrimary)
                        .lineLimit(1)
                    Text("Add a task and start now")
                        .font(.system(size: 12))
                        .foregroundStyle(theme.textSecondary)
                }
                Spacer()
                Text("↵ Enter")
                    .font(.system(size: 9, weight: .bold, design: .monospaced))
                    .foregroundStyle(theme.accent)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 3)
                    .background(theme.accent.opacity(0.12))
                    .clipShape(Capsule())
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(isSelected ? theme.accent.opacity(0.12) : Color.clear)
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(isSelected ? theme.accent.opacity(0.45) : Color.clear, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering in if hovering { selected = 0 } }
    }

    private func row(_ item: PaletteItem, index: Int) -> some View {
        let isSelected = selected == index
        return Button {
            item.action()
        } label: {
            HStack(spacing: 11) {
                ReactIcon(name: item.icon, size: 16)
                    .foregroundStyle(item.color)
                    .frame(width: 32, height: 32)
                    .background(theme.bgSecondary.opacity(0.7))
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))

                VStack(alignment: .leading, spacing: 2) {
                    Text(item.title)
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(theme.textPrimary)
                        .lineLimit(1)
                    if let subtitle = item.subtitle {
                        Text(subtitle)
                            .font(.system(size: 12))
                            .foregroundStyle(theme.textSecondary)
                            .lineLimit(1)
                    }
                }

                Spacer(minLength: 6)

                if let badge = item.badge {
                    Text(badge)
                        .font(.system(size: 9, weight: .semibold, design: .monospaced))
                        .foregroundStyle(theme.textMuted)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .background(theme.bgSecondary.opacity(0.7))
                        .clipShape(Capsule())
                }
                if isSelected {
                    ReactIcon(name: "arrow-right", size: 12)
                        .foregroundStyle(theme.accent)
                }
            }
            .padding(12)
            .background(isSelected ? (theme.isDark ? Color.white.opacity(0.15) : Color.black.opacity(0.08)) : Color.clear)
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(isSelected ? theme.border : Color.clear, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering in if hovering { selected = index } }
    }

    private func move(_ delta: Int) {
        guard rowCount > 0 else { return }
        selected = (selected + delta + rowCount) % rowCount
    }

    private func activate() {
        if selected == 0, let title = quickCreateTitle {
            createAndStart(title)
            return
        }
        let index = selected - (quickCreateTitle == nil ? 0 : 1)
        guard filtered.indices.contains(index) else {
            if let title = quickCreateTitle { createAndStart(title) }
            return
        }
        filtered[index].action()
    }

    private func createAndStart(_ title: String) {
        let task = store.addTask(title)
        close()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
            _ = store.startSession(mode: store.data.modes.first ?? store.data.defaultMode, taskIDs: [task.id])
        }
    }
}
