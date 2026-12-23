"use client";

import { useEffect, useId, useRef, useState } from "react";
import { translate as tr } from "@/lib/locale-string";
import { useLocale } from "@/lib/locale";
import { announce } from "@/lib/announce";
import { ApiFailureError, sendCutePush } from "@/lib/api";
import { useOnlineStatus } from "@/lib/network-status";

const MAX_TITLE_LEN = 60;
const MAX_BODY_LEN = 200;

const CUTE_PRESETS = [
  "Thinking of you ✨",
  "Miss you 💛",
  "Big hug 🤍",
  "You're my favorite 🌙",
  "Hope your day is going well ☕️",
] as const;

type FeedbackState =
  | { kind: "idle" }
  | { kind: "sent"; text: string }
  | { kind: "warn"; text: string }
  | { kind: "error"; text: string };

function CutePushIcon() {
  return (
    <span className="cute-push-mark" aria-hidden="true">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
        <path
          d="M12 20.2c-.3 0-.6-.1-.85-.32C7.4 16.68 4.2 13.76 4.2 9.75c0-2.74 2.13-4.85 4.8-4.85 1.56 0 2.98.76 3.85 1.94.87-1.18 2.29-1.94 3.85-1.94 2.67 0 4.8 2.11 4.8 4.85 0 4.01-3.2 6.93-6.95 10.13-.25.22-.55.32-.85.32Z"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
          fill="currentColor"
          fillOpacity="0.16"
        />
      </svg>
    </span>
  );
}

export function CutePushCard({
  workspaceId,
  partnerName,
  senderName,
}: {
  workspaceId: string;
  partnerName: string;
  senderName: string;
}) {
  useLocale();
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackState>({ kind: "idle" });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const clearFeedbackTimer = useRef<number | undefined>(undefined);

  const ids = useId();
  const titleId = `${ids}-title`;
  const hintId = `${ids}-hint`;
  const panelId = `${ids}-panel`;
  const customTitleId = `${ids}-custom-title`;
  const messageId = `${ids}-message`;

  const partner = partnerName || tr("your partner");
  const senderFirst = (senderName || "").trim().split(/\s+/)[0] || "";
  const defaultTitle = senderFirst || "💌";
  const previewTitle = title.trim() || defaultTitle;
  const trimmedBody = body.trim();
  const bodyLen = Array.from(body).length;
  const canSend = Boolean(trimmedBody) && !busy && online;

  useEffect(() => {
    if (open) {
      window.requestAnimationFrame(() => bodyRef.current?.focus());
    }
  }, [open]);

  useEffect(() => () => window.clearTimeout(clearFeedbackTimer.current), []);

  function applyPreset(presetKey: string) {
    const localized = tr(presetKey);
    setBody(localized);
    if (feedback.kind !== "idle") setFeedback({ kind: "idle" });
    bodyRef.current?.focus();
  }

  async function handleSubmit() {
    if (!canSend) return;
    setBusy(true);
    setFeedback({ kind: "idle" });
    window.clearTimeout(clearFeedbackTimer.current);
    try {
      const res = await sendCutePush({
        workspaceId,
        title: title.trim() || undefined,
        body: trimmedBody,
      });
      if (res.sent) {
        const msg = tr("Sent to {p0}'s device.", { p0: partner });
        setBody("");
        setFeedback({ kind: "sent", text: msg });
        announce(msg);
        clearFeedbackTimer.current = window.setTimeout(() => {
          setFeedback((prev) => (prev.kind === "sent" ? { kind: "idle" } : prev));
        }, 5000);
      } else if (res.reason === "no-partner-devices") {
        const msg = tr("{p0} hasn't enabled push notifications on a device yet.", { p0: partner });
        setFeedback({ kind: "warn", text: msg });
        announce(msg);
      } else if (res.reason === "disabled") {
        const msg = tr("{p0} hasn't turned on cute lock-screen notes. They can do that in notification settings.", { p0: partner });
        setFeedback({ kind: "warn", text: msg });
        announce(msg);
      } else {
        const msg = tr("Couldn't send the push. Try again.");
        setFeedback({ kind: "error", text: msg });
        announce(msg);
      }
    } catch (error) {
      const msg = error instanceof ApiFailureError && error.status === 429
        ? tr("You've sent a lot of pushes recently. Try again in a bit.")
        : tr("Couldn't send the push. Try again.");
      setFeedback({ kind: "error", text: msg });
      announce(msg);
    } finally {
      setBusy(false);
    }
  }

  const collapsedHint = !online
    ? tr("You're offline. This needs a connection.")
    : feedback.kind === "sent"
    ? feedback.text
    : tr("Shows right on {p0}'s lock screen — no need to open the app.", { p0: partner });

  return (
    <section
      className="cute-push"
      data-open={open ? "true" : undefined}
      aria-labelledby={titleId}
      data-testid="cute-push-card"
    >
      <button
        ref={triggerRef}
        type="button"
        className="cute-push-trigger pressable"
        aria-expanded={open}
        aria-controls={panelId}
        aria-labelledby={titleId}
        aria-describedby={hintId}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) setOpen(false);
        }}
      >
        <CutePushIcon />
        <span className="cute-push-copy">
          <span id={titleId} className="cute-push-title">{tr("Send a cute push")}</span>
          <span id={hintId} className="cute-push-hint">{collapsedHint}</span>
        </span>
        <span className="cute-push-chevron" aria-hidden="true" />
      </button>

      <div
        id={panelId}
        className="cute-push-panel"
        hidden={!open}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setOpen(false);
            triggerRef.current?.focus();
          }
        }}
      >
        <div className="cute-push-badge-row">
          <span className="cute-push-public-badge">{tr("Visible on lock screen")}</span>
          <span className="cute-push-badge-note">{tr("Keep it sweet & public")}</span>
        </div>

        <div className="cute-push-presets" role="group" aria-label={tr("Quick ideas")}>
          {CUTE_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className="cute-push-preset pressable"
              disabled={busy || !online}
              onClick={() => applyPreset(preset)}
            >
              {tr(preset)}
            </button>
          ))}
        </div>

        <div className="cute-push-field">
          <label htmlFor={customTitleId} className="cute-push-label">
            <span>{tr("Title (optional)")}</span>
          </label>
          <input
            id={customTitleId}
            type="text"
            className="cute-push-input"
            maxLength={MAX_TITLE_LEN}
            value={title}
            disabled={busy || !online}
            placeholder={defaultTitle}
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>

        <div className="cute-push-field">
          <div className="cute-push-label-row">
            <label htmlFor={messageId} className="cute-push-label">
              <span>{tr("Message")}</span>
            </label>
            <span className="cute-push-count" aria-live="off">
              {bodyLen}/{MAX_BODY_LEN}
            </span>
          </div>
          <textarea
            ref={bodyRef}
            id={messageId}
            className="cute-push-textarea"
            rows={2}
            maxLength={MAX_BODY_LEN}
            value={body}
            disabled={busy || !online}
            placeholder={tr("Write something sweet for {p0}...", { p0: partner })}
            onChange={(event) => {
              setBody(event.target.value);
              if (feedback.kind !== "idle") setFeedback({ kind: "idle" });
            }}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                event.preventDefault();
                void handleSubmit();
              }
            }}
          />
        </div>

        {trimmedBody ? (
          <div className="cute-push-preview" aria-label={tr("Lock-screen preview")}>
            <span className="cute-push-preview-eyebrow">{tr("Lock-screen preview")}</span>
            <div className="cute-push-preview-banner">
              <span className="cute-push-preview-app-icon" aria-hidden="true">💌</span>
              <div className="cute-push-preview-text">
                <strong className="cute-push-preview-title">{previewTitle}</strong>
                <p className="cute-push-preview-body">{trimmedBody}</p>
              </div>
            </div>
          </div>
        ) : null}

        {feedback.kind !== "idle" ? (
          <p
            className={`cute-push-feedback is-${feedback.kind}`}
            role={feedback.kind === "error" ? "alert" : "status"}
          >
            {feedback.text}
          </p>
        ) : null}

        <div className="cute-push-actions">
          <button
            type="button"
            className="btn-primary cute-push-send pressable"
            disabled={!canSend}
            aria-busy={busy || undefined}
            onClick={() => void handleSubmit()}
          >
            {busy ? tr("Sending…") : tr("Send push")}
          </button>
        </div>
      </div>
    </section>
  );
}
