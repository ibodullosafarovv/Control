# Future features

- Explore side-by-side workspaces with up to three views. Consider an Add pane menu and a Command-drag gesture from the main navigation to snap a view to either side, with clear placement previews and pane controls. Keep active focus sessions running when their pane is hidden or closed, and support narrow windows and keyboard access.
- Bring back the **Plan** feature in the Planner.
- Revisit two-way sync for scheduled times on native Google Tasks if users ask for it.
- Add optional Control accounts with Google sign-in through Supabase Auth. Assign persistent account IDs in D1 through a Cloudflare Worker. Keep sign-in separate from Google Calendar and Tasks. Store refreshable sessions in OS-backed secure storage and support sign-out, session revocation, and account deletion. Leave room for Apple and email sign-in.
- Add opt-in device registration and real-time sync for active focus sessions and blocking state across a user's devices. Keep tasks, notes, and other workspace data local, and preserve offline focus and blocking.
