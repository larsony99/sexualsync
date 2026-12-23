import { APP_NAME } from "./_auth.js";

// Generic display name in outbound mail so the lock-screen email preview
// doesn't out the product. The address body (set via RESEND_FROM at deploy)
// is configured through RESEND_FROM for this instance; what most clients
// surface first is the display name above.
const DEFAULT_FROM = "Уведомления <onboarding@resend.dev>";
const DEFAULT_REPLY_TO = "";

// Single shared subject for every transactional email. Same rationale as the
// push notification scrub in _notification_policy.js — anyone glancing at
// the inbox preview should not learn anything about the product, the
// partner, or the kind of event that triggered the message.
const GENERIC_SUBJECT = "You have a new notification";

// Transactional mail uses the instance language, independently of browser locale.
// English unless EMAIL_LOCALE=ru.
function emailLocale(env) {
  return String(env?.EMAIL_LOCALE || "en").trim().toLowerCase().split(/[-_]/)[0] === "ru" ? "ru" : "en";
}

function emailTranslator(env) {
  return (en, ru) => emailLocale(env) === "en" ? en : ru;
}

function getResendApiKey(env) {
  return (env?.RESEND_API_KEY || "").trim();
}

function getFromAddress(env) {
  return (env?.RESEND_FROM || "").trim() || (emailLocale(env) === "en" ? "Notifications <onboarding@resend.dev>" : DEFAULT_FROM);
}

function getReplyTo(env) {
  return (env?.RESEND_REPLY_TO || "").trim() || DEFAULT_REPLY_TO;
}

export function isEmailEnabled(env) {
  return Boolean(getResendApiKey(env));
}

function ensureArray(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function bodyLineHtml(line) {
  if (line && typeof line === "object" && line.kind === "code") {
    const code = String(line.value || "").trim();
    const grouped = code.replace(/^(\d{3})(\d{3})$/, "$1 $2");
    const label = String(line.label || "One-time code").trim();
    return `
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:22px 0 20px;border-collapse:separate;border-spacing:0;">
            <tr>
              <td style="padding:20px 18px;border-radius:16px;background:#170b10;border:1px solid rgba(232,155,166,0.34);box-shadow:0 18px 48px rgba(0,0,0,0.24), inset 0 1px 0 rgba(255,255,255,0.05);text-align:center;">
                <p style="margin:0 0 10px;font-size:11px;letter-spacing:0.22em;text-transform:uppercase;color:#d9a441;">${escapeHtml(label)}</p>
                <p style="margin:0;font-family:'SFMono-Regular','Roboto Mono','Courier New',monospace;font-size:34px;line-height:1.15;font-weight:800;letter-spacing:0.12em;color:#f8ece8;">${escapeHtml(grouped)}</p>
              </td>
            </tr>
          </table>`;
  }

  if (line && typeof line === "object" && line.kind === "small") {
    return `<p style="margin:0 0 12px;font-size:13px;line-height:1.55;color:#a9948f;">${escapeHtml(line.value)}</p>`;
  }

  const value = line && typeof line === "object" ? line.value : line;
  return `<p style="margin:0 0 12px;">${escapeHtml(value)}</p>`;
}

function bodyLineText(line) {
  if (line && typeof line === "object" && line.kind === "code") {
    return `${line.label || "One-time code"}: ${line.value || ""}`;
  }
  const value = line && typeof line === "object" ? line.value : line;
  return String(value || "");
}

function wrapHtml(title, intro, bodyLines, ctaLabel, ctaUrl, footer, locale) {
  const safeIntro = escapeHtml(intro);
  const safeTitle = escapeHtml(title);
  const safeFooter = escapeHtml(footer || `Sent privately by ${APP_NAME}.`);
  const bodyHtml = bodyLines.map(bodyLineHtml).join("");
  const cta = ctaLabel && ctaUrl
    ? `<p style="margin:24px 0;"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:12px 22px;border-radius:8px;background:#e89ba6;color:#170b10;font-weight:800;text-decoration:none;">${escapeHtml(ctaLabel)}</a></p>`
    : "";

  return `<!doctype html>
<html lang="${locale}">
  <body style="margin:0;padding:32px 16px;background:#170b10;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#f2e0d8;line-height:1.55;">
    <table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center" style="width:100%;max-width:560px;margin:0 auto;background:#25141a;border-radius:12px;border:1px solid rgba(242,224,216,0.16);overflow:hidden;">
      <tr>
        <td style="padding:28px 28px 8px;">
          <p style="margin:0 0 4px;font-size:12px;letter-spacing:0.18em;text-transform:uppercase;color:#e89ba6;">${escapeHtml(APP_NAME)}</p>
          <h1 style="margin:0 0 14px;font-size:22px;line-height:1.25;color:#f2e0d8;">${safeTitle}</h1>
          <p style="margin:0 0 20px;color:#cdb8b2;">${safeIntro}</p>
          ${bodyHtml}
          ${cta}
        </td>
      </tr>
      <tr>
        <td style="padding:18px 28px 28px;border-top:1px solid rgba(242,224,216,0.12);font-size:12px;color:#9f8c87;">
          ${safeFooter}
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function wrapText(title, intro, bodyLines, ctaLabel, ctaUrl, footer) {
  const cta = ctaLabel && ctaUrl ? `\n\n${ctaLabel}: ${ctaUrl}` : "";
  const footerText = footer || `Sent privately by ${APP_NAME}.`;
  return `${title}\n\n${intro}\n\n${bodyLines.map(bodyLineText).join("\n\n")}${cta}\n\n--\n${footerText}`;
}

async function sendEmail(env, { to, subject, title, intro, body = [], ctaLabel = "", ctaUrl = "", footer = "" }) {
  const recipients = ensureArray(to).filter(Boolean);
  if (!recipients.length) return { ok: false, skipped: true, reason: "no-recipients" };
  if (!isEmailEnabled(env)) return { ok: false, skipped: true, reason: "no-api-key" };

  const payload = {
    from: getFromAddress(env),
    to: recipients,
    subject: subject === GENERIC_SUBJECT ? emailTranslator(env)(GENERIC_SUBJECT, "У вас новое уведомление") : subject,
    html: wrapHtml(title, intro, body, ctaLabel, ctaUrl, footer, emailLocale(env)),
    text: wrapText(title, intro, body, ctaLabel, ctaUrl, footer)
  };

  const replyTo = getReplyTo(env);
  if (replyTo) payload.reply_to = replyTo;

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${getResendApiKey(env)}`
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      return { ok: false, status: response.status, error: text.slice(0, 280) };
    }

    const data = await response.json().catch(() => ({}));
    return { ok: true, id: data.id || "" };
  } catch (error) {
    return { ok: false, error: error?.message || "send-failed" };
  }
}

export async function sendRequestEmail(env, { to, fromName, toName, reviewUrl, workspaceDisplayName }) {
  const t = emailTranslator(env);
  return sendEmail(env, {
    to,
    subject: GENERIC_SUBJECT,
    title: t("A private ask is waiting", "Вас ждёт личное предложение"),
    intro: t(`${fromName || "Your partner"} put an ask in ${workspaceDisplayName || APP_NAME}.`, `${fromName || "Ваш партнёр"} добавил(а) предложение в ${workspaceDisplayName || APP_NAME}.`),
    body: [
      t("Open the private review link below. You'll sign in first; the details stay inside the room.", "Откройте личную ссылку ниже. Сначала нужно войти; подробности останутся внутри комнаты."),
      t(`Hi ${toName || ""}, answer each part clearly: Yes, Maybe, Let's chat, No, or Counter when a better version comes to mind.`, `${toName || "Здравствуйте"}, ответьте на каждую часть: «Да», «Возможно», «Обсудим», «Нет» или предложите свой вариант.`)
    ],
    ctaLabel: t("Answer the ask", "Ответить на предложение"),
    ctaUrl: reviewUrl,
    footer: t(`Sent privately to ${to} by ${APP_NAME}. No content is included in the subject line.`, `Личное письмо для ${to} от ${APP_NAME}. В теме письма нет подробностей.`)
  });
}

export async function sendRequestReminderEmail(env, { to, fromName, toName, reviewUrl, workspaceDisplayName }) {
  const t = emailTranslator(env);
  return sendEmail(env, {
    to,
    subject: GENERIC_SUBJECT,
    title: t("Your partner is thinking about you", "Ваш партнёр думает о вас"),
    intro: t(`${fromName || "Your partner"} sent a little nudge about their ask in ${workspaceDisplayName || APP_NAME}.`, `${fromName || "Ваш партнёр"} напоминает о своём предложении в ${workspaceDisplayName || APP_NAME}.`),
    body: [
      t("Open the private review link below whenever it suits you. There's no rush.", "Откройте личную ссылку ниже, когда вам будет удобно. Спешить не нужно."),
      t(`Hi ${toName || ""}, any answer is a good one: yes, maybe, a counter, or a pass with no reason needed.`, `${toName || "Здравствуйте"}, любой ответ подходит: «Да», «Возможно», свой вариант или отказ без объяснения причин.`)
    ],
    ctaLabel: t("Answer the ask", "Ответить на предложение"),
    ctaUrl: reviewUrl,
    footer: t(`Sent privately to ${to} by ${APP_NAME}. No request details are included in this email.`, `Личное письмо для ${to} от ${APP_NAME}. Подробности предложения в письмо не включены.`)
  });
}

export async function sendReviewEmail(env, { to, fromName, toName, dashboardUrl, workspaceDisplayName, hasYes }) {
  const t = emailTranslator(env);
  return sendEmail(env, {
    to,
    subject: GENERIC_SUBJECT,
    title: hasYes ? t("They answered. Something landed.", "Ответ получен. Есть совпадение.") : t("They answered your ask.", "На ваше предложение ответили."),
    intro: t(`${fromName || "Your partner"} sent their answer in ${workspaceDisplayName || APP_NAME}.`, `${fromName || "Ваш партнёр"} отправил(а) ответ в ${workspaceDisplayName || APP_NAME}.`),
    body: [
      hasYes
        ? t("Open Sexboard to see what is on.", "Откройте доску желаний, чтобы посмотреть договорённости.")
        : t("Open Sexboard to see the response and any counters.", "Откройте доску желаний, чтобы посмотреть ответ и встречные предложения."),
      t(`Hi ${toName || ""}, the private details are waiting inside.`, `${toName || "Здравствуйте"}, личные подробности ждут вас внутри.`)
    ],
    ctaLabel: t("Open Sexboard", "Открыть доску желаний"),
    ctaUrl: dashboardUrl,
    footer: t(`Sent privately to ${to} by ${APP_NAME}.`, `Личное письмо для ${to} от ${APP_NAME}.`)
  });
}

export async function sendCounterAcceptedEmail(env, { to, fromName, toName, dashboardUrl, workspaceDisplayName }) {
  const t = emailTranslator(env);
  return sendEmail(env, {
    to,
    subject: GENERIC_SUBJECT,
    title: t("Your counter was accepted", "Ваш встречный вариант принят"),
    intro: t(`${fromName || "Your partner"} accepted your counter in ${workspaceDisplayName || APP_NAME}.`, `${fromName || "Ваш партнёр"} принял(а) ваш встречный вариант в ${workspaceDisplayName || APP_NAME}.`),
    body: [
      t("Open Sexboard to see what landed.", "Откройте доску желаний, чтобы посмотреть договорённости."),
      t(`Hi ${toName || ""}, this is now an agreed ask.`, `${toName || "Здравствуйте"}, теперь это согласованное предложение.`)
    ],
    ctaLabel: t("Open Sexboard", "Открыть доску желаний"),
    ctaUrl: dashboardUrl,
    footer: t(`Sent privately to ${to} by ${APP_NAME}. No request details are included in this email.`, `Личное письмо для ${to} от ${APP_NAME}. Подробности предложения в письмо не включены.`)
  });
}

export async function sendInviteEmail(env, { to, fromName, inviteUrl, workspaceDisplayName }) {
  const t = emailTranslator(env);
  return sendEmail(env, {
    to,
    subject: GENERIC_SUBJECT,
    title: t(`${fromName || "Someone"} wants a private room with you`, `${fromName || "Кто-то"} приглашает вас в личную комнату`),
    intro: t(`${fromName || "Someone"} invited you into ${workspaceDisplayName || APP_NAME}.`, `${fromName || "Кто-то"} приглашает вас в ${workspaceDisplayName || APP_NAME}.`),
    body: [
      t("It is private to the two of you. Only invited members can see the inside.", "Эта комната только для вас двоих. Доступ есть лишь у приглашённых участников."),
      t("Open the invite below to sign in and decide.", "Откройте приглашение ниже, чтобы войти и принять решение.")
    ],
    ctaLabel: t("Open invite", "Открыть приглашение"),
    ctaUrl: inviteUrl,
    footer: t(`Sent to ${to} by ${APP_NAME}. If you weren't expecting this, you can ignore it.`, `Письмо для ${to} от ${APP_NAME}. Если вы не ждали приглашения, просто проигнорируйте его.`)
  });
}

export async function sendSignInCodeEmail(env, { to, code }) {
  const t = emailTranslator(env);
  return sendEmail(env, {
    to,
    subject: GENERIC_SUBJECT,
    title: t("Your private sign-in code", "Ваш личный код входа"),
    intro: t("Use the code below to finish signing in to your room.", "Введите код ниже, чтобы завершить вход в свою комнату."),
    body: [
      { kind: "code", label: t("One-time sign-in code", "Одноразовый код входа"), value: code },
      t("This code expires shortly and can only be used once.", "Срок действия кода ограничен. Его можно использовать только один раз."),
      { kind: "small", value: t("If you did not ask for this, you can ignore this email.", "Если вы не запрашивали код, просто проигнорируйте это письмо.") }
    ],
    ctaLabel: "",
    ctaUrl: "",
    footer: t(`Sent privately to ${to} by ${APP_NAME}.`, `Личное письмо для ${to} от ${APP_NAME}.`)
  });
}

export async function sendBetaRequestEmail(env, { to, requesterEmail }) {
  const t = emailTranslator(env);
  return sendEmail(env, {
    to,
    subject: t("New Sexualsync beta request", "Новая заявка на бета-доступ к Sexualsync"),
    title: t("New beta interest", "Новая заявка на бета-доступ"),
    intro: t("Someone asked to hear when Sexualsync opens beta access.", "Кто-то хочет узнать, когда откроется бета-доступ к Sexualsync."),
    body: [
      t(`Email: ${requesterEmail}`, `Электронная почта: ${requesterEmail}`),
      t("This was submitted from the public preview page.", "Заявка отправлена с публичной страницы предварительного просмотра.")
    ],
    ctaLabel: "",
    ctaUrl: "",
    footer: t("Internal beta interest notification.", "Внутреннее уведомление о заявке на бета-доступ.")
  });
}

export async function sendBoundaryChangeEmail(env, { to, fromName, dashboardUrl, workspaceDisplayName }) {
  const t = emailTranslator(env);
  return sendEmail(env, {
    to,
    subject: GENERIC_SUBJECT,
    title: t("Shared limits changed", "Общие границы изменились"),
    intro: t(`${fromName || "Your partner"} updated limits in ${workspaceDisplayName || APP_NAME}.`, `${fromName || "Ваш партнёр"} обновил(а) границы в ${workspaceDisplayName || APP_NAME}.`),
    body: [
      t("Open the room when you have a minute to see what changed.", "Когда будет время, откройте комнату и посмотрите, что изменилось."),
      t("No details are included in this email by design.", "Для сохранения приватности подробности в письмо не включены.")
    ],
    ctaLabel: t("Open the room", "Открыть комнату"),
    ctaUrl: dashboardUrl,
    footer: t(`Sent privately to ${to} by ${APP_NAME}.`, `Личное письмо для ${to} от ${APP_NAME}.`)
  });
}

export async function sendDeletionScheduledEmail(env, { to, fromName, workspaceDisplayName, completeAt, dashboardUrl }) {
  const t = emailTranslator(env);
  return sendEmail(env, {
    to,
    subject: GENERIC_SUBJECT,
    title: t("This room is scheduled to close", "Запланировано удаление комнаты"),
    intro: t(`${fromName || "A member"} scheduled deletion of ${workspaceDisplayName || "your room"}.`, `${fromName || "Участник"} запланировал(а) удаление комнаты ${workspaceDisplayName || "для вас двоих"}.`),
    body: [
      t(`The room and all of its data will be permanently deleted on ${completeAt}.`, `Комната и все её данные будут безвозвратно удалены ${completeAt}.`),
      t("If this was a mistake, open the room before that date and cancel the deletion.", "Если это ошибка, откройте комнату до указанной даты и отмените удаление.")
    ],
    ctaLabel: t("Open the room", "Открыть комнату"),
    ctaUrl: dashboardUrl,
    footer: t(`Sent privately to ${to} by ${APP_NAME}.`, `Личное письмо для ${to} от ${APP_NAME}.`)
  });
}
