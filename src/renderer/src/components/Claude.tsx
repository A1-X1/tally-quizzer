import { MakeQuizForm } from "./MakeQuiz";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AttemptResult,
  ClaudeStatus,
  ImportPreview,
  MaterialRow,
  McpPermissions,
  QuizDraftRow,
} from "../../../shared/types";
import { api, errorMessage } from "../api";
import { fmtRelative, plural } from "../lib/format";
import { ClaudeLogo } from "./Brand";
import { Icon } from "./Icon";
import { trackClaude } from "../lib/claudeActivity";
import { ClaudeElapsed } from "./ClaudeProgress";
import { ClaudeTaskSettings } from "./ClaudeTaskSettings";
import { QuestionPreview } from "./QuestionView";
import { QuizAssetsProvider } from "./RichText";
import { Dialog, ErrorNote, Toggle, useToast } from "./ui";

/** Claude connection status, optionally re-checked every few seconds (while waiting for a connection). */
export function useClaudeStatus(poll = false): {
  status: ClaudeStatus | null;
  error: string | null;
  reload: () => void;
  set: (s: ClaudeStatus) => void;
} {
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    api("claude:status")
      .then((s) => {
        setStatus(s);
        setError(null);
      })
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);
  useEffect(() => {
    reload();
    if (!poll) return;
    const t = setInterval(reload, 2500);
    return () => clearInterval(t);
  }, [reload, poll]);
  return { status, error, reload, set: setStatus };
}

/** fmtRelative for use mid-sentence: "today", "yesterday", "3 days ago", "4 Dec". */
const inSentence = (iso: string): string => {
  const r = fmtRelative(iso)
  return r === 'Today' || r === 'Yesterday' ? r.toLowerCase() : r
}

export const isConnected = (s: ClaudeStatus | null): boolean =>
  !!s && (s.desktopInstalled || s.lastSeen !== null);

export function ClaudeButton({
  children,
  onClick,
  disabled,
  testId,
  small = false,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  testId?: string;
  small?: boolean;
}) {
  return (
    <button
      type="button"
      className={small ? "btn btn-brand btn-sm" : "btn btn-brand"}
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
    >
      <ClaudeLogo size={18} />
      {children}
    </button>
  );
}

function CopyCommand({
  text,
  label = "Copy command",
}: {
  text: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy-command">
      <code className="copy-command-text" data-testid="claude-code-command">
        {text}
      </code>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={async () => {
          await api("help:copy", { text });
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
      >
        <Icon name={copied ? "check" : "copy"} size={14} />{" "}
        {copied ? "Copied" : label}
      </button>
    </div>
  );
}

const EXAMPLES = [
  "Which topics am I weakest on?",
  "Make a quiz from my newest lecture slides.",
  "Quiz me on my weakest topic, one question at a time.",
  "Go through the questions I got wrong in my last quiz.",
];

type Step = "choose" | "desktop" | "code" | "done";

/** The three-step flow: choose Claude Desktop or Claude Code, add Tally, wait for Claude to connect. */
export function ConnectClaudeDialog({
  open,
  onClose,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [step, setStep] = useState<Step>("choose");
  const [client, setClient] = useState<"desktop" | "code">("desktop");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { status, reload } = useClaudeStatus(
    open && (step === "desktop" || step === "code"),
  );
  const baseline = useRef<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep("choose");
    setError(null);
    reload();
  }, [open, reload]);
  useEffect(() => {
    if (status && step === "choose")
      setClient(status.desktopFound ? "desktop" : "code");
  }, [status, step]);
  useEffect(() => {
    if (
      (step === "desktop" || step === "code") &&
      status?.lastSeen &&
      status.lastSeen !== baseline.current
    ) {
      setStep("done");
      onChanged?.();
    }
  }, [status, step, onChanged]);

  const go = async (): Promise<void> => {
    baseline.current = status?.lastSeen ?? null;
    setError(null);
    if (client === "code") {
      setStep("code");
      return;
    }
    setBusy(true);
    try {
      await api("claude:installDesktop");
      onChanged?.();
      setStep("desktop");
      await api("claude:openDesktop").catch(() => undefined);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const stepNo = step === "choose" ? 1 : step === "done" ? 3 : 2;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={
        step === "done"
          ? "Claude is connected"
          : step === "choose"
            ? "Connect Tally to Claude"
            : step === "desktop"
              ? "Restart Claude Desktop"
              : "Add Tally to Claude Code"
      }
      footer={
        step === "choose" ? (
          <>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <ClaudeButton
              onClick={() => void go()}
              disabled={busy || !status?.available}
              testId="claude-connect-go"
            >
              {busy ? "Connecting…" : "Connect to Claude"}
            </ClaudeButton>
          </>
        ) : step === "done" ? (
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setStep("choose")}
            >
              Back
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
            >
              Close, I'll finish later
            </button>
          </>
        )
      }
    >
      <p className="muted small">Step {stepNo} of 3</p>
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      {step === "choose" ? (
        <fieldset className="claude-choices">
          <legend className="field-label">Where do you use Claude?</legend>
          <label className={client === "desktop" ? "choice is-on" : "choice"}>
            <input
              type="radio"
              name="claude-client"
              checked={client === "desktop"}
              onChange={() => setClient("desktop")}
              disabled={!status?.desktopFound}
            />
            <span>
              <strong>Claude Desktop</strong>
              <span
                className={
                  status?.desktopFound ? "small good-text" : "small muted"
                }
              >
                {status === null
                  ? "Checking…"
                  : status.desktopFound
                    ? "Found on this computer"
                    : "Not found. Install it from claude.ai/download and open it once."}
              </span>
            </span>
          </label>
          <label className={client === "code" ? "choice is-on" : "choice"}>
            <input
              type="radio"
              name="claude-client"
              checked={client === "code"}
              onChange={() => setClient("code")}
            />
            <span>
              <strong>Claude Code</strong>
              <span className="small muted">
                You'll get a command to run once in a terminal.
              </span>
            </span>
          </label>
          {status && !status.available ? (
            <ErrorNote>
              This copy of Tally was not built with the Claude connection. Build
              it with npm run build first.
            </ErrorNote>
          ) : null}
        </fieldset>
      ) : null}
      {step === "desktop" ? (
        <div className="claude-wait">
          <p>Tally has been added to Claude Desktop. To load it:</p>
          <ol className="claude-steps">
            <li>
              Quit Claude Desktop completely (from its menu, not just the
              window), then open it again.
            </li>
            <li>
              Start a new chat and ask something about your quizzes. Tally
              notices when Claude first connects.
            </li>
          </ol>
          <WaitingNote />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() =>
              void api("claude:openDesktop").catch((e: unknown) =>
                setError(errorMessage(e)),
              )
            }
          >
            <ClaudeLogo size={16} /> Open Claude again
          </button>
        </div>
      ) : null}
      {step === "code" && status ? (
        <div className="claude-wait">
          <p>Run this once in a terminal. It adds Tally for every project.</p>
          <CopyCommand text={status.codeCommand} />
          <p className="small muted">
            Then start Claude Code and ask something about your quizzes, for
            example “What should I revise?”.
          </p>
          <WaitingNote />
        </div>
      ) : null}
      {step === "done" ? (
        <div>
          <p>Open a new chat in Claude and try one of these.</p>
          <ul className="claude-examples">
            {EXAMPLES.slice(0, 3).map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </Dialog>
  );
}

function WaitingNote() {
  return (
    <div className="claude-waiting" role="status">
      <span className="spinner" aria-hidden="true" /> Waiting for Claude to
      connect
    </div>
  );
}

const PERMISSIONS: {
  key: keyof McpPermissions;
  label: string;
  description: string;
}[] = [
  {
    key: "progress",
    label: "Read your attempts and scores",
    description:
      "Lets Claude find weak topics and the questions you keep missing.",
  },
  {
    key: "materials",
    label: "Read study materials",
    description:
      "Claude can read the text of the files in your modules, to write quizzes from them.",
  },
  {
    key: "createQuiz",
    label: "Create quizzes and modules",
    description:
      "Quizzes from Claude arrive as drafts in the module, for you to review before they can be taken.",
  },
  {
    key: "addMaterial",
    label: "Add study materials",
    description:
      "Claude can save notes it writes, or files from a chat or project, into a module.",
  },
  {
    key: "markAnswers",
    label: "Mark written answers",
    description:
      "Claude can mark written answers that are waiting for marks, against the mark scheme. Answers you've already marked are never changed. Pressing Mark with Claude turns this on.",
  },
  {
    key: "studyHelp",
    label: "Make study packs, explain mistakes and answer questions",
    description:
      "Lets Claude read the questions you got wrong and the material you ask about, and save what it writes. Pressing one of Tally’s Claude buttons for these turns this on.",
  },
];

/** The Settings section: status, connect, Claude Code command, and what Claude may do. */
export function ClaudeSettings() {
  const { status, error, reload, set } = useClaudeStatus();
  const [connecting, setConnecting] = useState(false);
  const toast = useToast();
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!status) return null;
  const connected = isConnected(status);
  const setPermission = async (
    key: keyof McpPermissions,
    on: boolean,
  ): Promise<void> => {
    try {
      set(await api("claude:setPermissions", { [key]: on }));
    } catch (e) {
      toast(errorMessage(e), "bad");
    }
  };
  return (
    <div className="claude-settings" data-testid="claude-settings">
      <div className="claude-status-row">
        <span
          className={connected ? "status-pill is-good" : "status-pill"}
          data-testid="claude-status"
        >
          <span className="status-dot" aria-hidden="true" />
          {status.lastSeen
            ? `Claude last used Tally: ${inSentence(status.lastSeen)}`
            : status.desktopInstalled
              ? "Added to Claude Desktop, not used yet"
              : "Not connected"}
        </span>
      </div>
      <div className="row-wrap">
        <ClaudeButton
          onClick={() => setConnecting(true)}
          testId="claude-connect"
        >
          {connected ? "Connect again" : "Connect to Claude"}
        </ClaudeButton>
        {status.desktopInstalled ? (
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={async () => {
              try {
                set(await api("claude:removeDesktop"));
                toast(
                  "Removed from Claude Desktop. Restart Claude to finish.",
                  "good",
                );
              } catch (e) {
                toast(errorMessage(e), "bad");
              }
            }}
          >
            Remove from Claude Desktop
          </button>
        ) : null}
      </div>

      <h3 className="settings-sub">What Claude is allowed to do</h3>
      <p className="small muted">
        These are permissions only. To choose quizzes for a study pack, open a
        module and press Make a study pack. Claude can always see your modules
        and quizzes. Changes apply to Claude's next request.
      </p>
      <div className="toggle-list">
        {PERMISSIONS.map((p) => (
          <Toggle
            key={p.key}
            checked={status.permissions[p.key]}
            onChange={(on) => void setPermission(p.key, on)}
            label={p.label}
            description={p.description}
          />
        ))}
      </div>

      <ClaudeTaskSettings />

      <details className="claude-code-details">
        <summary>Using Claude Code</summary>
        <p className="small muted">
          Run this once in a terminal to add Tally to Claude Code.
        </p>
        <CopyCommand text={status.codeCommand} />
      </details>

      <h3 className="settings-sub">Things to ask Claude</h3>
      <ul className="claude-examples">
        {EXAMPLES.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
      <ConnectClaudeDialog
        open={connecting}
        onClose={() => setConnecting(false)}
        onChanged={reload}
      />
    </div>
  );
}

/** The "Make it with Claude" panel on the New quiz page. */
export function MakeWithClaude({
  moduleId,
  moduleName,
}: {
  moduleId: number;
  moduleName: string;
}) {
  const { status, error, reload, set } = useClaudeStatus();
  const [connecting, setConnecting] = useState(false);
  const [materials, setMaterials] = useState<MaterialRow[] | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [count, setCount] = useState(15);
  const [format, setFormat] = useState<"choice" | "mixed" | "written">("mixed");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api("materials:list", { moduleId })
      .then((list) => {
        setMaterials(list);
        setPicked(list.filter((m) => m.usedBy === 0).map((m) => m.id));
      })
      .catch(() => setMaterials([]));
  }, [moduleId]);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!status) return null;
  // With Claude Code the quiz is written from here, with nothing to paste.
  if (status.codeInstalled) {
    return (
      <div className="claude-panel" data-testid="make-with-claude">
        <MakeQuizForm moduleId={moduleId} />
      </div>
    );
  }
  // Rendered in both states so it stays open when connecting flips the panel to connected.
  const dialog = (
    <ConnectClaudeDialog
      open={connecting}
      onClose={() => setConnecting(false)}
      onChanged={reload}
    />
  );

  if (!isConnected(status)) {
    return (
      <>
        <div className="claude-panel" data-testid="make-with-claude">
          <div className="claude-panel-intro">
            <span className="brand-tile" aria-hidden="true">
              <ClaudeLogo size={24} />
            </span>
            <p>
              Tally isn't connected to Claude on this computer yet. It takes one
              click and you only do it once. Free and paid Claude plans both
              work.
            </p>
          </div>
          <ClaudeButton
            onClick={() => setConnecting(true)}
            testId="claude-connect"
          >
            Connect to Claude
          </ClaudeButton>
        </div>
        {dialog}
      </>
    );
  }

  const chosen = (materials ?? []).filter((m) => picked.includes(m.id));
  const kind =
    format === "choice"
      ? "multiple-choice"
      : format === "written"
        ? "written-answer"
        : "mixed";
  const prompt =
    `Use Tally to make a ${count}-question ${kind} quiz for ${moduleName}` +
    (chosen.length
      ? ` from ${chosen.map((m) => `“${m.label}”`).join(", ")}`
      : "") +
    (format === "mixed"
      ? `. Include about ${Math.max(1, Math.round(count / 4))} written questions with mark schemes.`
      : ".") +
    " Save it to Tally when it’s ready.";

  return (
    <>
      <div className="claude-panel" data-testid="make-with-claude">
        {!status.permissions.createQuiz ||
        (chosen.length > 0 && !status.permissions.materials) ? (
          <div className="claude-permission-note">
            <Toggle
              checked={false}
              onChange={async () =>
                set(
                  await api("claude:setPermissions", {
                    createQuiz: true,
                    ...(chosen.length ? { materials: true } : {}),
                  }),
                )
              }
              label="Let Claude save quizzes to Tally"
              description="Needed for this. Quizzes arrive as drafts you review first. You can change it in Settings."
            />
          </div>
        ) : null}
        {materials && materials.length > 0 ? (
          <fieldset className="claude-materials">
            <legend className="field-label">Use these materials</legend>
            {materials.map((m) => (
              <label key={m.id} className="check-row">
                <input
                  type="checkbox"
                  checked={picked.includes(m.id)}
                  onChange={(e) =>
                    setPicked((p) =>
                      e.target.checked
                        ? [...p, m.id]
                        : p.filter((x) => x !== m.id),
                    )
                  }
                />
                <span>{m.label}</span>
                {m.usedBy === 0 ? (
                  <span className="tag tag-live">New</span>
                ) : null}
              </label>
            ))}
          </fieldset>
        ) : (
          <p className="small muted">
            This module has no study materials. Claude can write from what you
            give it in the chat, or from a Claude project's files.
          </p>
        )}
        <div className="row-wrap">
          <label className="inline-field">
            <span>Questions</span>
            <select
              className="input input-sm"
              value={count}
              onChange={(e) => setCount(Number(e.target.value))}
            >
              {[5, 10, 15, 20, 30].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-field">
            <span>Format</span>
            <select
              className="input input-sm"
              value={format}
              onChange={(e) => setFormat(e.target.value as typeof format)}
            >
              <option value="choice">Multiple choice</option>
              <option value="mixed">Mixed</option>
              <option value="written">Written</option>
            </select>
          </label>
        </div>
        <div className="claude-prompt" data-testid="claude-prompt">
          {prompt}
        </div>
        <div className="row-wrap">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={async () => {
              await api("help:copy", { text: prompt });
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            <Icon name={copied ? "check" : "copy"} size={15} />{" "}
            {copied ? "Copied" : "Copy prompt"}
          </button>
          {status.desktopInstalled ? (
            <ClaudeButton
              onClick={() =>
                void api("claude:openDesktop").catch(() => undefined)
              }
            >
              Open Claude
            </ClaudeButton>
          ) : null}
        </div>
        <p className="small muted">
          The quiz appears in {moduleName} as a draft for you to check.
        </p>
      </div>
      {dialog}
    </>
  );
}

/** Sent when a draft has just been saved, so that a module page on show can list it. */
export const DRAFT_SAVED = "tally:draft-saved";

/** Drafts from Claude waiting in a module, with review. Re-checks when the window regains focus. */
export function DraftsBanner({
  moduleId,
  onAdded,
}: {
  moduleId: number;
  onAdded: () => void;
}) {
  const [drafts, setDrafts] = useState<QuizDraftRow[]>([]);
  const [reviewing, setReviewing] = useState<number | null>(null);
  const load = useCallback(() => {
    api("drafts:list", { moduleId })
      .then(setDrafts)
      .catch(() => setDrafts([]));
  }, [moduleId]);
  useEffect(() => {
    load();
    window.addEventListener("focus", load);
    window.addEventListener(DRAFT_SAVED, load);
    return () => {
      window.removeEventListener("focus", load);
      window.removeEventListener(DRAFT_SAVED, load);
    };
  }, [load]);
  if (drafts.length === 0) return null;
  return (
    <div className="drafts" data-testid="drafts">
      {drafts.map((d) => (
        <section
          key={d.id}
          className="draft-banner"
          aria-labelledby={`draft-${d.id}`}
        >
          <ClaudeLogo size={22} />
          <div className="draft-text">
            <h2 id={`draft-${d.id}`} className="draft-title">
              {d.source} made a draft quiz: {d.title}
            </h2>
            <p className="small muted">
              {plural(d.questionCount, "question")}
              {d.writtenCount ? `, ${d.writtenCount} written` : ""}
              {d.imageCount ? `, ${plural(d.imageCount, "picture")}` : ""}
              {d.materials.length ? `, from ${d.materials.join(", ")}` : ""}.
              Added {inSentence(d.createdAt)}.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setReviewing(d.id)}
            data-testid="draft-review"
          >
            Review and add
          </button>
        </section>
      ))}
      <DraftReviewDialog
        id={reviewing}
        onClose={() => setReviewing(null)}
        onDone={(added) => {
          setReviewing(null);
          load();
          if (added) onAdded();
        }}
      />
    </div>
  );
}

function DraftReviewDialog({
  id,
  onClose,
  onDone,
}: {
  id: number | null;
  onClose: () => void;
  onDone: (added: boolean) => void;
}) {
  const [data, setData] = useState<{
    draft: QuizDraftRow;
    preview: ImportPreview;
  } | null>(null);
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => {
    setData(null);
    setError(null);
    if (id === null) return;
    api("drafts:preview", { id })
      .then((d) => {
        setData(d);
        setTitle(d.draft.title);
      })
      .catch((e: unknown) => setError(errorMessage(e)));
  }, [id]);

  const act = async (
    fn: () => Promise<unknown>,
    message: string,
    added: boolean,
  ): Promise<void> => {
    setBusy(true);
    try {
      await fn();
      toast(message, "good");
      onDone(added);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const d = data?.draft;
  const p = data?.preview;
  return (
    <Dialog
      open={id !== null}
      onClose={onClose}
      wide
      title="Review the draft from Claude"
      footer={
        <>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy || id === null}
            onClick={() =>
              id !== null &&
              void act(
                () => api("drafts:discard", { id }),
                "Draft discarded.",
                false,
              )
            }
          >
            Discard
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !p?.ok || !title.trim()}
            data-testid="draft-add"
            onClick={() =>
              id !== null &&
              void act(
                () => api("drafts:approve", { id, title: title.trim() }),
                "Quiz added.",
                true,
              )
            }
          >
            Add to module
          </button>
        </>
      }
    >
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      {d && p ? (
        <div className="draft-review">
          <label className="field">
            <span className="field-label">Title</span>
            <input
              className="input"
              value={title}
              maxLength={200}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <p className="small muted">
            {plural(p.questionCount, "question")}:{" "}
            {[
              `${p.singleCount} choose one`,
              `${p.multiCount} select all`,
              p.shortCount ? `${p.shortCount} short answer` : "",
              p.matchCount ? `${p.matchCount} match` : "",
              `${p.writtenCount} written`,
            ]
              .filter(Boolean)
              .join(", ")}
            .{d.imageCount ? ` ${plural(d.imageCount, "picture")} drawn by ${d.source}.` : ""}
            {p.topics.length ? ` Topics: ${p.topics.join(", ")}.` : ""}
            {d.note ? ` Claude's note: ${d.note}` : ""}
          </p>
          {!p.ok ? (
            <ErrorNote>
              This draft no longer passes Tally's checks, so it can't be added.
              Discard it and ask Claude again.
            </ErrorNote>
          ) : null}
          <h3 className="settings-sub">A few of the questions</h3>
          <div className="draft-sample">
            <QuizAssetsProvider assets={p.assets}>
              {p.sample.map((q) => (
                <QuestionPreview key={q.row} q={q} />
              ))}
            </QuizAssetsProvider>
          </div>
        </div>
      ) : null}
    </Dialog>
  );
}

type MarkState = "idle" | "code" | "desktop";

/**
 * Mark with Claude, from the Results page. With Claude Code installed, Claude marks in the
 * background. Otherwise Claude Desktop does it from a prompt. Either way the marks appear
 * here as Claude saves them.
 */
export function MarkWithClaude({
  attemptId,
  pending,
  onResult,
}: {
  attemptId: number;
  /** Written answers still waiting for marks. */
  pending: number;
  onResult: (r: AttemptResult) => void;
}) {
  const [state, setState] = useState<MarkState>("idle");
  const [dialog, setDialog] = useState<"desktop" | "connect" | null>(null);
  const [copied, setCopied] = useState(false);
  const toast = useToast();
  const [prompt, setPrompt] = useState("");
  const started = useRef(pending);

  // While Claude works, show each mark as it's saved.
  useEffect(() => {
    if (state === "idle") return;
    let stop = false;
    const deadline = Date.now() + 20 * 60_000;
    const t = setInterval(async () => {
      try {
        const r = await api("attempts:result", { id: attemptId });
        if (stop) return;
        onResult(r);
        if (state === "desktop" && r.needsMarking === 0) {
          setState("idle");
          setDialog(null);
          const n = started.current;
          toast(`Claude marked ${n} written ${n === 1 ? "answer" : "answers"}.`, "good");
        }
      } catch {
        /* try again next tick */
      }
      if (Date.now() > deadline) setState("idle");
    }, 1500);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [state, attemptId, onResult, toast]);

  const copy = async (text = prompt): Promise<void> => {
    await api("help:copy", { text });
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const start = async (): Promise<void> => {
    started.current = pending;
    let status: ClaudeStatus;
    try {
      status = await api("claude:status");
    } catch (e) {
      toast(errorMessage(e), "bad");
      return;
    }
    if (status.codeInstalled) {
      setState("code");
      try {
        const r = await trackClaude("Marking", () => api("claude:markWithCode", { attemptId }), errorMessage);
        onResult(r.result);
        toast(
          r.remaining > 0
            ? `Claude marked ${r.marked} of ${r.marked + r.remaining}. Mark the rest yourself, or try again.`
            : `Claude marked ${r.marked} written ${r.marked === 1 ? "answer" : "answers"}.`,
          r.remaining > 0 ? undefined : "good",
        );
      } catch (e) {
        const msg = errorMessage(e);
        if (!/stopped/i.test(msg)) toast(msg, "bad");
        onResult(await api("attempts:result", { id: attemptId }));
      } finally {
        setState("idle");
      }
      return;
    }
    if (status.desktopInstalled) {
      await api("claude:allowMarking");
      const p = (await api("claude:markPrompt", { attemptId })).prompt;
      setPrompt(p);
      await copy(p).catch(() => undefined);
      setDialog("desktop");
      setState("desktop");
      return;
    }
    setDialog("connect");
  };

  if (state === "code") {
    return (
      <div className="claude-marking" role="status" data-testid="claude-marking">
        <span className="spinner" aria-hidden="true" />
        <span>Claude is marking your answers…</span>
        <ClaudeElapsed />
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void api("claude:cancelMark")}>
          Stop
        </button>
      </div>
    );
  }

  return (
    <>
      {state === "desktop" ? (
        <div className="claude-marking" role="status" data-testid="claude-marking">
          <span className="spinner" aria-hidden="true" />
          <span>Waiting for Claude. Marks appear here as Claude saves them.</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDialog("desktop")}>
            Show prompt
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setState("idle");
              setDialog(null);
            }}
          >
            Stop waiting
          </button>
        </div>
      ) : (
        <ClaudeButton onClick={() => void start()} testId="mark-with-claude" small>
          Mark with Claude
        </ClaudeButton>
      )}
      <Dialog
        open={dialog === "desktop"}
        onClose={() => setDialog(null)}
        title="Mark in Claude Desktop"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => void copy()}>
              <Icon name={copied ? "check" : "copy"} size={15} /> {copied ? "Copied" : "Copy prompt"}
            </button>
            <ClaudeButton onClick={() => void api("claude:openDesktop").catch(() => undefined)}>Open Claude</ClaudeButton>
          </>
        }
      >
        <p>The prompt is copied. Paste it into a new chat in Claude Desktop and send it. Claude marks each answer against the mark scheme, and the marks appear in Tally as it saves them.</p>
        <div className="claude-prompt" data-testid="claude-mark-prompt">
          {prompt}
        </div>
        <p className="small muted">To mark with one click and no pasting, install Claude Code and sign in. Tally then asks it to mark in the background.</p>
      </Dialog>
      <ConnectClaudeDialog open={dialog === "connect"} onClose={() => setDialog(null)} />
    </>
  );
}

/**
 * A button that has Claude do a task and save the result in Tally. With Claude Code installed it
 * runs in the background; otherwise Claude Desktop does it from a prompt, and `check` is polled
 * until the result appears. With neither, it explains how to connect.
 */
export function ClaudeTask({
  label,
  busyLabel,
  progressLabel,
  dialogTitle,
  dialogText,
  prompt,
  run,
  check,
  onDone,
  onStop,
  disabled,
  small = false,
  testId,
  startOn,
  allow = () => api("claude:allowStudyHelp"),
}: {
  label: string;
  /** Shown while Claude Code works: "Claude is making your study pack…". */
  busyLabel: string;
  /** A few words for the sidebar: "Making your study pack". */
  progressLabel: string;
  dialogTitle: string;
  /** What pasting the prompt will do, for the Claude Desktop dialog. */
  dialogText: string;
  prompt: () => Promise<string>;
  /** Do it with Claude Code. Resolves when it's saved. */
  run: () => Promise<void>;
  /** Whether the result has appeared since the task started (Claude Desktop). */
  check: () => Promise<boolean>;
  onDone: () => void;
  /** Tally stopped waiting for Claude Desktop: the student chose to, or half an hour passed. */
  onStop?: () => void;
  disabled?: boolean;
  small?: boolean;
  testId?: string;
  /** Start from elsewhere (a dialog's own button): the task starts each time this grows, and has no button of its own. */
  startOn?: number;
  /** Turns on what Claude Desktop needs. Pressing the button is the go-ahead. */
  allow?: () => Promise<unknown>;
}) {
  const [state, setState] = useState<MarkState>("idle");
  const [dialog, setDialog] = useState<"desktop" | "connect" | null>(null);
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const toast = useToast();
  const latest = useRef({ check, onDone, onStop });
  latest.current = { check, onDone, onStop };
  // Set from the press until Claude is at work, so that a double press starts one task.
  const starting = useRef(false);

  const stopWaiting = (): void => {
    setState("idle");
    setDialog(null);
    latest.current.onStop?.();
  };

  useEffect(() => {
    if (state !== "desktop") return;
    let stop = false;
    const deadline = Date.now() + 30 * 60_000;
    const t = setInterval(async () => {
      if (Date.now() > deadline) return stopWaiting();
      const done = await latest.current.check().catch(() => false);
      if (stop || !done) return;
      stop = true;
      setState("idle");
      setDialog(null);
      latest.current.onDone();
    }, 2000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [state]);

  const copy = async (value: string): Promise<void> => {
    await api("help:copy", { text: value });
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const start = async (): Promise<void> => {
    if (starting.current) return;
    starting.current = true;
    try {
      const status = await api("claude:status");
      if (status.codeInstalled) {
        setState("code");
        await trackClaude(progressLabel, run, errorMessage);
        setState("idle");
        latest.current.onDone();
        return;
      }
      if (!status.desktopInstalled) return setDialog("connect");
      await allow();
      const p = await prompt();
      setText(p);
      await copy(p).catch(() => undefined);
      setDialog("desktop");
      setState("desktop");
    } catch (e) {
      setState("idle");
      const msg = errorMessage(e);
      if (!/was stopped/i.test(msg)) toast(msg, "bad");
    } finally {
      starting.current = false;
    }
  };

  const started = useRef(startOn ?? 0);
  useEffect(() => {
    if (startOn === undefined || startOn <= started.current) return;
    started.current = startOn;
    if (state === "idle") void start();
  });

  return (
    <>
      {state === "idle" ? startOn !== undefined ? null : (
        <ClaudeButton onClick={() => void start()} testId={testId} small={small} disabled={disabled}>
          {label}
        </ClaudeButton>
      ) : (
        <div className="claude-marking" role="status" data-testid={testId ? `${testId}-busy` : undefined}>
          <span className="spinner" aria-hidden="true" />
          <span>{state === "code" ? busyLabel : "Waiting for Claude. The result appears here when Claude saves it."}</span>
          {state === "code" ? <ClaudeElapsed /> : null}
          {state === "desktop" ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDialog("desktop")}>
              Show prompt
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => (state === "code" ? void api("claude:cancelMark") : stopWaiting())}
          >
            {state === "code" ? "Stop" : "Stop waiting"}
          </button>
        </div>
      )}
      <Dialog
        open={dialog === "desktop"}
        onClose={() => setDialog(null)}
        title={dialogTitle}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => void copy(text)}>
              <Icon name={copied ? "check" : "copy"} size={15} /> {copied ? "Copied" : "Copy prompt"}
            </button>
            <ClaudeButton onClick={() => void api("claude:openDesktop").catch(() => undefined)}>Open Claude</ClaudeButton>
          </>
        }
      >
        <p>{dialogText}</p>
        <div className="claude-prompt">{text}</div>
        <p className="small muted">To do this with one click and no pasting, install Claude Code and sign in.</p>
      </Dialog>
      <ConnectClaudeDialog open={dialog === "connect"} onClose={() => setDialog(null)} />
    </>
  );
}
