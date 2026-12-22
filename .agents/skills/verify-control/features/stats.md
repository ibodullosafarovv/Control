# Stats

## Sub-features
Session totals, day navigation and past year selection.

## How to get to it (user POV)
Choose Stats and scroll to Focus heatmap.

## Driving it with Playwright
Check Session Archive against the fixture count. Focus the final data-day button and press ArrowLeft. Focus should move back seven cells. Choose 2020 under Focus heatmap range and expect 366 days.

## Gotchas
The empty profile has no past year selector. The 100-session profile supplies 2020. Large runs skip opening Stats.
