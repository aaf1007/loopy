import { ArrowLeft, MessageSquare, Search } from "lucide-react";
import { useRef, useState } from "react";
import { Markdown } from "./markdown";
import { mount } from "./mount";
import "./fixture.css";
import "./live.css";

const samples = [
  {
    title: "Prevent duplicate checkout events",
    time: "12m",
    prompt: "Checkout fires twice when I retry a payment. Can you fix it?",
    reply:
      "**Fixed the duplicate checkout event.** The retry handler registered a second listener. I moved the subscription outside the retry loop.\n\n### Verification\n\n- Retry sends one event\n- Cancellation sends none\n\n```bash\npnpm test checkout\n```",
  },
  {
    title: "Improve empty search results",
    time: "1h",
    prompt: "What happens when there are no matches?",
    reply:
      "The results list is empty. We could show the search term and offer a way to clear the filters.",
  },
  {
    title: "Review the account settings layout on narrow screens",
    time: "3h",
    prompt: "Does the account page fit on a phone?",
    reply: "The email address wraps, but the action buttons still overflow at 320 pixels.",
  },
];

function Fixture() {
  const [selected, select] = useState<(typeof samples)[number]>();
  const restoreFocus = useRef<(typeof samples)[number] | null>(null);
  const [query, search] = useState("");
  const matches = samples.filter((thread) =>
    thread.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <>
      {selected ? (
        <section className="conversation">
          <div className="title">
            <button
              aria-label="Back to threads"
              onClick={() => {
                restoreFocus.current = selected;
                select(undefined);
              }}
              ref={(button) => {
                button?.focus();
              }}
            >
              <ArrowLeft size={16} aria-hidden />
            </button>
            <h1>{selected.title}</h1>
          </div>
          <p className="prompt">{selected.prompt}</p>
          <strong>Codex</strong>
          <Markdown text={selected.reply} />
        </section>
      ) : (
        <section>
          <label>
            <Search size={15} aria-hidden />
            <input
              type="search"
              aria-label="Search threads"
              placeholder="Search threads"
              value={query}
              onChange={(event) => search(event.target.value)}
            />
          </label>
          <h1 className="group">Today</h1>
          {matches.map((thread) => (
            <button
              key={thread.title}
              ref={(button) => {
                if (button && restoreFocus.current === thread) {
                  button.focus();
                  restoreFocus.current = null;
                }
              }}
              onClick={() => select(thread)}
            >
              <MessageSquare size={14} aria-hidden />
              <span>{thread.title}</span>
              <small>{thread.time}</small>
            </button>
          ))}
          {!matches.length && <p>No matching threads</p>}
        </section>
      )}
      <footer>Sample threads · Read-only</footer>
    </>
  );
}

mount(Fixture);
