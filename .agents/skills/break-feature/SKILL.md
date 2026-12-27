---
name: break-feature
description: Try to break a feature, current diff, or PR through adversarial testing. Use when asked to “try to break this”, stress-test a change, poke holes in a flow, or find reproducible regressions before shipping.
---

# Try to break a feature

**Use a cheap model for the tester, such as Haiku.** When delegation is
available and allowed, give one fresh agent the feature, the behavior users
expect, and the checkout containing the change. Leave it free to choose how to
break it. If you're the tester, run the probes yourself. If the requested model
is unavailable, report that gap and continue with local checks.

## Give the tester a concrete target

For “this”, use the current change and the conversation to identify the feature.
Read the diff and nearby tests to find the promises that matter most. A good
brief fits in a few lines.

> Try to break [feature] in [checkout]. Users should be able to [action] without
> [bad outcome]. Exercise the actual behavior with isolated test data. Return
> the shortest failing sequence, evidence, and what held up. Leave the code
> unchanged and flag any checks that need the primary agent.

## Look for a counterexample

1. Run the normal path once. Pick the most costly failure a user could see,
   such as lost work, a duplicate action, or an update applied to the wrong item.
2. Challenge the assumptions behind that path. Try inputs just below and above
   a limit, two items with the same name, or removing the last item. For timing
   bugs, cancel and retry, change selection, or reconnect with work in flight.
   Check both the old and new state after pending work settles.
3. Use the smallest test that can expose the failure. For stateful logic, try
   seeded sequences and check the expected behavior after each operation. For focus,
   gestures or layout, exercise the real client. For a service, interrupt a
   request at a controlled point and check the persisted result.
4. Replay failures from clean state. Remove irrelevant steps and record the
   seed or event ordering. Compare with the base revision before calling a
   failure a regression.

For example, send the first message in a Loopy draft, switch panes before the
server acknowledges the send, then drag the new thread back into the layout.
There should still be only one pane for that thread, and the other draft
should be intact.

Use disposable fixtures and clean up your own probes. Only the primary agent
starts dev servers. In Loopy, use free **Replay (dev)** for chat data unless
the feature requires a real provider. For native window behavior, see the
[Electron guide](references/electron.md).

## Return evidence

Lead with confirmed failures in order of impact. Give the setup, minimal steps,
expected and actual results, and a failing assertion, capture, or log. Label
code-reading suspicions separately. Say what passed and what you couldn't test,
even when nothing broke.

Reproduce a tester's findings before acting on them. Only change production
code when asked to fix the issue. In that case, demonstrate the failure first,
then rerun the same probe and the relevant regression tests after the fix.
