# Recordly native input compatibility test

This is the preliminary recording test. It opens a separate macOS window and does not launch or change Control. Record the window in Recordly, then check that the cursor, automatic zoom, click indicators, typing, and drag are captured correctly. The test shows a five-second countdown, types a phrase, clicks a button, drags the blue item to the outlined target, and holds the final frame. Close the window to finish.

From the repository root:

```sh
mkdir -p /tmp/control-demo-cache
CLANG_MODULE_CACHE_PATH=/tmp/control-demo-cache swiftc -module-cache-path /tmp/control-demo-cache src/demo/recordly-test.swift -o /tmp/control-recordly-test
/tmp/control-recordly-test
```

Grant Accessibility access in **System Settings → Privacy & Security → Accessibility** to the executable running the test (and, if prompted, Terminal or your terminal application). If necessary, add `/tmp/control-recordly-test` using the **+** button; in the file picker use Command-Shift-G to enter that path. Quit and rerun the test after granting access. Recordly may also require Screen & System Audio Recording permission. Run on the primary display and keep the test window unobstructed.

The full Control walkthrough and scene replay commands will follow after the recording test has been verified.
