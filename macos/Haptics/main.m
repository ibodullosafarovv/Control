#import <AppKit/AppKit.h>
#import <dispatch/dispatch.h>
#import <unistd.h>

int main(void) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
        dispatch_source_t input = dispatch_source_create(DISPATCH_SOURCE_TYPE_READ, STDIN_FILENO, 0, dispatch_get_main_queue());
        dispatch_source_set_event_handler(input, ^{
            char buffer[128];
            ssize_t count = read(STDIN_FILENO, buffer, sizeof(buffer));
            if (count <= 0) { exit(0); }
            [[NSHapticFeedbackManager defaultPerformer] performFeedbackPattern:NSHapticFeedbackPatternAlignment performanceTime:NSHapticFeedbackPerformanceTimeNow];
        });
        dispatch_resume(input);
        dispatch_main();
    }
}
