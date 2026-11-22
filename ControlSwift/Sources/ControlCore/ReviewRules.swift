import Foundation

/// SM-2-lite spaced repetition, ported from the React service.
public enum ReviewRules {
    public static func grade(_ previous: TaskReviewState?, quality: Int, today: String = ControlJSON.localDayKey()) -> TaskReviewState {
        guard quality >= 3 else {
            return TaskReviewState(intervalDays: 1, dueDay: addDays(today, 1), reps: 0)
        }
        let reps = (previous?.reps ?? 0) + 1
        let interval: Int
        if reps == 1 {
            interval = 1
        } else if reps == 2 {
            interval = 3
        } else {
            interval = clamp(Int(((Double(previous?.intervalDays ?? 1)) * 2.2).rounded()))
        }
        return TaskReviewState(intervalDays: interval, dueDay: addDays(today, interval), reps: reps)
    }

    public static func due(_ tasks: [TaskItem], today: String = ControlJSON.localDayKey()) -> [TaskItem] {
        tasks.filter { !$0.completed && $0.review != nil && ($0.review?.dueDay ?? "") <= today }
            .sorted { lhs, rhs in
                let left = lhs.review?.dueDay ?? ""
                let right = rhs.review?.dueDay ?? ""
                if left != right { return left < right }
                return lhs.order < rhs.order
            }
    }

    public static func start(_ task: TaskItem, today: String = ControlJSON.localDayKey()) -> TaskItem {
        var copy = task
        copy.review = TaskReviewState(intervalDays: 1, dueDay: today, reps: 0)
        return copy
    }

    private static func clamp(_ value: Int) -> Int {
        min(365, max(1, value))
    }

    private static func addDays(_ day: String, _ days: Int) -> String {
        guard let date = ControlJSON.parseDay(day),
              let shifted = Calendar.current.date(byAdding: .day, value: days, to: date) else {
            return day
        }
        return ControlJSON.localDayKey(shifted)
    }
}
