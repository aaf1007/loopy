# Work

**Work** shows a project's threads and subagents, grouped by what each needs from you:
**Needs you**, **Working**, **Failed**, **Ready to merge**, **Ready for review**, and **Done**.
It includes copies of the project on your other connected machines.

## Open Work

- Right-click a project in the sidebar and choose **Open Work**, or hover the project and click
  the board icon.
- Choose **Open Work** in the command palette, or press `mod+alt+w` on web and desktop when the
  terminal is not focused. From a thread, Work opens on that thread's project. Customize
  `work.open` in **Settings → Keybindings**.
- On mobile, pick a project in the thread list's project filter, then choose **Open Work** from
  the same menu.

On web and desktop, switch projects with the picker at the top, and choose **List** or **Board**.

## How threads are grouped

- **Needs you**: the agent asked a question or for an approval, a guest is waiting, a plan is
  ready to accept, a usage limit stopped it, or its pull request has requested changes or
  conflicts. A subagent's questions go to the thread that started it, so they show as Working.
- **Working**: the agent is running, or waiting on another thread or background work.
- **Failed**: the last run failed, or the pull request's checks are failing. A failure stays
  here after you look at it, until a new run starts or you settle the thread.
- **Ready to merge**: an open pull request with nothing blocking it. A repository without
  required reviews or checks counts as nothing blocking.
- **Ready for review**: any other open pull request, such as a draft, one waiting on review,
  or one with checks still running.
- **Done**: settled threads, merged or closed pull requests, and finished threads without one.
  Work shows the most recent ones first; choose **Show more** to see more of them. Older
  settled threads aren't on Work; find them in the **Settled** section of the thread list.

Pull request status comes from the last sync, which can be a few minutes old.

## Act on a thread

Click a thread to open it, or its pull request number to open the pull request. **Merge**
shows the merge controls with the current checks before anything merges; it is on web and
desktop only. **Settle** moves a thread to Done, and **Un-settle** brings it back. On mobile,
swipe a thread to settle or un-settle it.
