const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://levylegal.ai'
const CONTACT_EMAIL = process.env.LEVY_EMAIL_REPLY_TO || 'mukelakatungu@levylegal.ai'
const GITHUB_URL = 'https://github.com/Mukela12'
const GITHUB_LOGO_URL = 'https://github.githubassets.com/images/modules/logos_page/GitHub-Mark.png'
// The founder's GitHub profile photo, for the button under the firm emails' signature.
const GITHUB_AVATAR_URL = 'https://avatars.githubusercontent.com/u/65640620?v=4&s=80'
// PNG, not the site's SVG: Gmail strips SVG images, and most of the list is on
// Gmail, so the SVG rendered as a broken box with alt text.
const LEVY_LOGO_URL = `${SITE_URL.replace(/\/$/, '')}/levy-logo-email.png`

type EmailTemplate = {
  subject: string
  html: string
  text: string
}

type Cta = {
  href: string
  label: string
}

type AnnouncementOptions = {
  preview?: boolean
}

type WelcomeOptions = {
  fullName?: string | null
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function buildHtml({
  eyebrow,
  title,
  intro,
  bodyHtml,
  primaryCta,
  footerNote,
}: {
  eyebrow: string
  title: string
  intro: string
  bodyHtml: string
  primaryCta: Cta
  footerNote: string
}) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(title)}</title>
  </head>
  <body style="margin:0;padding:0;background:#f3f1eb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#163225;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(intro)}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f3f1eb;margin:0;padding:24px 0;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:680px;background:#ffffff;border:1px solid #ddd8cb;border-radius:28px;overflow:hidden;box-shadow:0 20px 50px rgba(17,24,39,0.08);">
            <tr>
              <td style="height:6px;background:linear-gradient(90deg,#0a7a3d 0%,#12633a 70%,#d87924 100%);font-size:0;line-height:0;">&nbsp;</td>
            </tr>
            <tr>
              <td style="background:linear-gradient(180deg,#23262b 0%,#2d3137 100%);padding:36px 40px 28px;color:#ffffff;border-bottom:1px solid #3b4048;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                  <tr>
                    <td style="vertical-align:top;">
                      <table role="presentation" cellspacing="0" cellpadding="0">
                        <tr>
                          <td style="width:78px;height:78px;border-radius:22px;background:#1b1e23;border:1px solid #3b4048;text-align:center;vertical-align:middle;box-shadow:0 8px 24px rgba(0,0,0,0.24);">
                            <img src="${LEVY_LOGO_URL}" width="50" height="50" alt="Levy logo" style="display:block;width:50px;height:50px;margin:14px auto;" />
                          </td>
                        </tr>
                      </table>
                      <div style="font-size:12px;letter-spacing:0.16em;text-transform:uppercase;color:#a7e0ba;font-weight:700;margin-top:18px;">${escapeHtml(eyebrow)}</div>
                      <h1 style="margin:12px 0 10px;font-size:34px;line-height:1.12;font-weight:800;color:#4cc26f;">${escapeHtml(title)}</h1>
                      <p style="margin:0;font-size:16px;line-height:1.75;color:#d2d7d4;max-width:540px;">${escapeHtml(intro)}</p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <tr>
              <td style="padding:34px 40px 20px;">
                ${bodyHtml}
              </td>
            </tr>

            <tr>
              <td style="padding:6px 40px 10px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                  <tr>
                    <td style="padding-bottom:12px;">
                      <a href="${primaryCta.href}" style="display:block;background:#0a7a3d;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;padding:15px 22px;border-radius:16px;text-align:center;">${escapeHtml(primaryCta.label)}</a>
                    </td>
                  </tr>
                  <tr>
                    <td>
                      <a href="${GITHUB_URL}" style="display:block;background:#ffffff;color:#111827;text-decoration:none;font-size:15px;font-weight:700;padding:14px 18px;border-radius:16px;border:1px solid #dcdcdc;">
                        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                          <tr>
                            <td style="width:28px;vertical-align:middle;">
                              <img src="${GITHUB_LOGO_URL}" width="20" height="20" alt="GitHub" style="display:block;width:20px;height:20px;border:0;" />
                            </td>
                            <td style="vertical-align:middle;color:#111827;">View Mukela12 on GitHub</td>
                          </tr>
                        </table>
                      </a>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <tr>
              <td style="padding:28px 40px 40px;">
                <div style="height:1px;background:#e7e1d6;margin-bottom:24px;"></div>
                <p style="margin:0 0 8px;font-size:15px;line-height:1.8;color:#244233;">Thanks again for being part of Levy.</p>
                <p style="margin:0;font-size:15px;line-height:1.8;color:#244233;">Mukela Katungu<br /><span style="color:#6b7c73;">Founder, Levy</span></p>
              </td>
            </tr>
          </table>

          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:680px;">
            <tr>
              <td style="padding:18px 20px 0;text-align:center;font-size:12px;line-height:1.7;color:#708476;">
                ${footerNote}<br />
                Contact: <a href="mailto:${CONTACT_EMAIL}" style="color:#0a7a3d;text-decoration:none;">${CONTACT_EMAIL}</a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`
}

export function renderWelcomeEmail({ fullName }: WelcomeOptions = {}): EmailTemplate {
  const greeting = fullName?.trim() ? `Hi ${escapeHtml(fullName.trim())},` : 'Hi,'
  const bodyHtml = `
    <p style="margin:0 0 18px;font-size:16px;line-height:1.8;color:#244233;">${greeting}</p>
    <p style="margin:0 0 18px;font-size:16px;line-height:1.8;color:#244233;">Welcome to Levy. You now have access to a legal research and drafting workspace built around Zambian legal workflows.</p>
    <p style="margin:0 0 24px;font-size:16px;line-height:1.8;color:#244233;">Levy is still evolving quickly, so expect regular improvements in legal coverage, reliability, document tooling, and interface quality as we move from test mode into a stronger production product.</p>

    <div style="background:#f7faf7;border:1px solid #dbe8dd;border-radius:20px;padding:22px 22px 6px;">
      <div style="font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#0d6b37;margin-bottom:14px;">What you can use Levy for</div>
      <div style="font-size:15px;line-height:1.8;color:#224132;">
        <p style="margin:0 0 12px;"><strong>Ask legal questions:</strong> get answers grounded in Zambian legal materials.</p>
        <p style="margin:0 0 12px;"><strong>Work with source documents:</strong> upload, inspect, and use legal materials directly in chat.</p>
        <p style="margin:0 0 12px;"><strong>Draft faster:</strong> use Levy as a legal productivity assistant for research and drafting support.</p>
      </div>
    </div>

    <div style="background:#fffaf4;border:1px solid #f1dcc2;border-radius:20px;padding:22px;margin-top:14px;">
      <div style="font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#b7651d;margin-bottom:12px;">Stay in touch</div>
      <p style="margin:0 0 14px;font-size:15px;line-height:1.8;color:#4b3622;">If you have feedback, questions, or issues, contact me directly at <a href="mailto:${CONTACT_EMAIL}" style="color:#b7651d;text-decoration:none;font-weight:700;">${CONTACT_EMAIL}</a>.</p>
      <p style="margin:0;font-size:15px;line-height:1.8;color:#4b3622;">I’m also sharing my GitHub below if you’d like to see more of my work.</p>
    </div>
  `

  return {
    subject: 'Welcome to Levy',
    html: buildHtml({
      eyebrow: 'Levy Legal AI',
      title: 'Welcome to Levy',
      intro: 'Thank you for joining Levy. You’re now part of the early group shaping a legal AI product built for Zambia.',
      bodyHtml,
      primaryCta: { href: SITE_URL, label: 'Open Levy' },
      footerNote: 'You’re receiving this because you created a Levy account.',
    }),
    text:
      `Welcome to Levy.\n\n` +
      `You now have access to a legal research and drafting workspace built around Zambian legal workflows.\n\n` +
      `If you have feedback, questions, or issues, contact me directly at ${CONTACT_EMAIL}.\n` +
      `GitHub: ${GITHUB_URL}\n` +
      `Site: ${SITE_URL}`,
  }
}

/**
 * Second broadcast to the tester list (the first was 9 July 2026).
 *
 * Two notes on judgement calls in the copy:
 *
 * 1. The investor paragraph is forward facing on purpose. Several people on
 *    this list are running live legal matters, including a hearing in the
 *    Industrial Relations Division. To them, "we have funding problems" reads
 *    as "this might disappear before my case is done", and the quiet response
 *    is to stop using it rather than to make an introduction. Saying Levy is
 *    being taken from a test project to a properly run business is equally
 *    true and opens the same door.
 *
 * 2. There is an unsubscribe link. The first send had none, which was
 *    survivable once; a second broadcast without one starts costing
 *    deliverability. It is a mailto so it needs no new route, and it is a
 *    valid List-Unsubscribe target if that header is added later.
 */
export function renderProductUpdateEmail({ preview = false }: AnnouncementOptions = {}): EmailTemplate {
  const subject = preview
    ? 'Preview | Levy now keeps your case together'
    : 'Levy now keeps your whole case in one place'

  const unsubscribeHref = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Unsubscribe from Levy updates')}`

  const bodyHtml = `
    <p style="margin:0 0 18px;font-size:16px;line-height:1.8;color:#244233;">Hi,</p>
    <p style="margin:0 0 18px;font-size:16px;line-height:1.8;color:#244233;">It has been about a month since my last update. In that time I have been reading how Levy actually gets used, and building the things people kept needing and not finding.</p>
    <p style="margin:0 0 24px;font-size:16px;line-height:1.8;color:#244233;">Here is what changed.</p>

    <div style="background:#f7faf7;border:1px solid #dbe8dd;border-radius:20px;padding:22px 22px 6px;">
      <div style="font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#0d6b37;margin-bottom:14px;">What is new</div>
      <div style="font-size:15px;line-height:1.8;color:#224132;">
        <p style="margin:0 0 12px;"><strong>Case files.</strong> If you are running an actual case, Levy can now hold it together in one place: the parties, the court, your cause number, key dates and every draft. It remembers across sessions, so you stop re-explaining your situation every time you come back. Levy will offer to open one when it sees you are working a real matter.</p>
        <p style="margin:0 0 12px;"><strong>Ask for a document, get a document.</strong> Levy now writes the draft on the first ask and marks anything it does not know with a clear placeholder, instead of interviewing you first and making you ask three times.</p>
        <p style="margin:0 0 12px;"><strong>Every draft is copyable.</strong> Documents come back as clean text you can select and paste straight into Word, as well as a downloadable file. No more fighting a PDF to reuse your own words.</p>
        <p style="margin:0 0 12px;"><strong>Terminal benefits, done properly.</strong> The entitlements calculator now takes the actual dates from a contract and works out the service period itself, so it is no longer doing arithmetic in its head. It works from either side, whether you are checking what you are owed or working out what a package must contain.</p>
        <p style="margin:0 0 12px;"><strong>Fines and fees in kwacha.</strong> Zambian law writes penalties in penalty units and government charges in fee units. Levy now converts them, so you get a number you can act on.</p>
        <p style="margin:0 0 12px;"><strong>More of the law, and what is not law yet.</strong> More Acts, more judgments, plus pending Bills. Levy now says plainly when something is still a Bill and not yet in force.</p>
        <p style="margin:0 0 12px;"><strong>Tell Levy when it is wrong.</strong> There is a thumbs up and down on every answer now, with a box to say what went wrong. I read all of it, and it decides what I build next.</p>
        <p style="margin:0 0 12px;"><strong>Fewer lost answers.</strong> Long answers were being cut off and sometimes dropped entirely. That is fixed, and Levy now falls back to a second provider if the first is unavailable, so it keeps answering when it previously would have failed.</p>
        <p style="margin:0 0 12px;"><strong>Share it without a login.</strong> Anyone can now try Levy with a few free questions before making an account, so you can send it to someone who needs it.</p>
      </div>
    </div>

    <div style="background:#f4f7fb;border:1px solid #d5e0ee;border-radius:20px;padding:22px;margin-top:14px;">
      <div style="font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#1f4f86;margin-bottom:12px;">Where Levy goes next</div>
      <p style="margin:0 0 14px;font-size:15px;line-height:1.8;color:#22364d;">Levy has been built and paid for by one person, as a test of whether Zambian law could be made genuinely accessible. It is now doing real work for real cases, and it deserves to be run as a proper business rather than a side project: a stronger legal library, faster answers, and someone able to work on it full time.</p>
      <p style="margin:0 0 14px;font-size:15px;line-height:1.8;color:#22364d;">So I am opening conversations with investors and partners who want to help take it there. If that sounds like you, or you know someone it might be, I would genuinely like to hear from you.</p>
      <p style="margin:0;font-size:15px;line-height:1.8;color:#22364d;">Reply to this email and it comes straight to me.</p>
    </div>

    <div style="background:#fffaf4;border:1px solid #f1dcc2;border-radius:20px;padding:22px;margin-top:14px;">
      <div style="font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#b7651d;margin-bottom:12px;">Tell me what is broken</div>
      <p style="margin:0 0 14px;font-size:15px;line-height:1.8;color:#4b3622;">If Levy gives you a wrong answer, misses a source you expected, or gets the law wrong, I want to know. Use the thumbs down in the app, or write to me at <a href="mailto:${CONTACT_EMAIL}" style="color:#b7651d;text-decoration:none;font-weight:700;">${CONTACT_EMAIL}</a>.</p>
      <p style="margin:0;font-size:15px;line-height:1.8;color:#4b3622;">Levy gives legal information, not legal advice. For anything serious, please still see a qualified lawyer.</p>
    </div>
  `

  return {
    subject,
    html: buildHtml({
      eyebrow: preview ? 'Levy Preview Send' : 'Levy Legal AI',
      title: 'Your Case, In One Place',
      intro:
        'Case files, documents you can actually reuse, terminal benefits from real dates, and a way to tell Levy when it is wrong.',
      bodyHtml,
      primaryCta: { href: SITE_URL, label: 'Open Levy at levylegal.ai' },
      footerNote:
        (preview
          ? 'Preview email sent from Levy&rsquo;s product update template.'
          : 'You are receiving this because you created a Levy account during its early phase.') +
        ` &middot; <a href="${unsubscribeHref}" style="color:#708476;text-decoration:underline;">Unsubscribe</a>`,
    }),
    text:
      `Levy now keeps your whole case in one place.\n\n` +
      `WHAT IS NEW\n` +
      `- Case files: the parties, court, cause number, key dates and every draft, remembered across sessions.\n` +
      `- Ask for a document and get one on the first ask, with clear placeholders for anything missing.\n` +
      `- Every draft is copyable as clean text, not just a PDF.\n` +
      `- Terminal benefits calculated from the actual contract dates, for either side of an exit.\n` +
      `- Penalty units and fee units converted into kwacha.\n` +
      `- More Acts and judgments, plus pending Bills, clearly marked as not yet law.\n` +
      `- Thumbs up and down on every answer, with a box to say what went wrong.\n` +
      `- Fewer lost answers, and a second provider as backup so Levy keeps answering.\n` +
      `- Anyone can try Levy with a few free questions before making an account.\n\n` +
      `WHERE LEVY GOES NEXT\n` +
      `Levy has been built and paid for by one person. It is now doing real work for real cases and deserves to be run as a proper business. I am opening conversations with investors and partners who want to help take it there. If that is you, or you know someone it might be, reply to this email.\n\n` +
      `Tell me what is broken: ${CONTACT_EMAIL}\n` +
      `Levy gives legal information, not legal advice.\n` +
      `Open Levy: ${SITE_URL}\n` +
      `GitHub: ${GITHUB_URL}\n` +
      `Unsubscribe: reply to this email with "unsubscribe".`,
  }
}

/**
 * Third broadcast (the second was 10 August 2026).
 *
 * The "What verified does not mean" card is there on purpose. The badge only
 * proves an authority exists in the library, not that Levy described it
 * correctly, and a user caught exactly that gap in the week before this send.
 * Lawyers will read "verified" as stronger than it is unless we say so first.
 */
export function renderCitationUpdateEmail({ preview = false }: AnnouncementOptions = {}): EmailTemplate {
  const subject = preview
    ? 'Preview | Levy now checks the cases it cites'
    : 'Levy now checks the cases it cites'

  const unsubscribeHref = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Unsubscribe from Levy updates')}`

  const bodyHtml = `
    <p style="margin:0 0 18px;font-size:16px;line-height:1.8;color:#244233;">Hi,</p>
    <p style="margin:0 0 18px;font-size:16px;line-height:1.8;color:#244233;">It has been a month since my last update. The question lawyers keep asking me is a fair one: how do I know Levy isn&#39;t making up the cases it cites? Most of this month&#39;s work is an answer to that.</p>
    <p style="margin:0 0 24px;font-size:16px;line-height:1.8;color:#244233;">Here is what changed.</p>

    <div style="background:#f7faf7;border:1px solid #dbe8dd;border-radius:20px;padding:22px 22px 6px;">
      <div style="font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#0d6b37;margin-bottom:14px;">What is new</div>
      <div style="font-size:15px;line-height:1.8;color:#224132;">
        <p style="margin:0 0 12px;"><strong>Every citation is checked.</strong> Under each answer, Levy now lists the cases and Acts it cited and checks each one against its library. The ones it finds are marked verified and open with a tap. Anything it can&#39;t find is marked as not in the library, so you know to check it yourself before relying on it.</p>
        <p style="margin:0 0 12px;"><strong>Over 1,100 judgments.</strong> The case law library has grown from 146 judgments to 1,137, from the Supreme Court, Court of Appeal, Constitutional Court and High Court, all from the Judiciary&#39;s own published archive. Each one is labelled by court from the judgment&#39;s own text, so a High Court decision is never passed off as a Supreme Court one.</p>
        <p style="margin:0 0 12px;"><strong>Court fees and rules.</strong> The Judiciary&#39;s court fee schedules and several sets of court rules are now in the library, so a question about filing fees is answered from the schedule itself.</p>
        <p style="margin:0 0 12px;"><strong>Every source opens.</strong> Tap a cited source and you get the document. Where Levy doesn&#39;t hold the PDF, it shows you the full text with a link to the original on the official site, instead of an error.</p>
        <p style="margin:0 0 12px;"><strong>Downloads fixed.</strong> A bug was stopping some drafted documents from downloading. That is fixed.</p>
        <p style="margin:0 0 12px;"><strong>Fewer half answers.</strong> If your connection drops while Levy is answering, it now picks up the finished answer once it is saved, instead of leaving you with half of one.</p>
        <p style="margin:0 0 12px;"><strong>Straight to the point.</strong> Levy now starts with the answer, not with &ldquo;Great question&rdquo; or a description of what it is about to search.</p>
      </div>
    </div>

    <div style="background:#f4f7fb;border:1px solid #d5e0ee;border-radius:20px;padding:22px;margin-top:14px;">
      <div style="font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#1f4f86;margin-bottom:12px;">What verified does not mean</div>
      <p style="margin:0 0 14px;font-size:15px;line-height:1.8;color:#22364d;">A verified mark means the case or Act is real, it is in the library, and you can open it. It does not mean Levy described it correctly.</p>
      <p style="margin:0;font-size:15px;line-height:1.8;color:#22364d;">Last week one of you caught Levy describing a court rule wrongly before it had actually read it. It corrected itself when challenged, and stopping that from happening in the first place is what I am working on next. Until then, open the source before you rely on it.</p>
    </div>

    <div style="background:#f7faf7;border:1px solid #dbe8dd;border-radius:20px;padding:22px;margin-top:14px;">
      <div style="font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#0d6b37;margin-bottom:12px;">Revising for ZIALE?</div>
      <p style="margin:0;font-size:15px;line-height:1.8;color:#224132;">Several of you are using Levy to prepare for ZIALE, and it works well for that. Paste in a problem question or a Trial Advocacy scenario and ask it to critique your answer, or ask for revision notes on a procedure with the rules and cases behind each step.</p>
    </div>

    <div style="background:#fffaf4;border:1px solid #f1dcc2;border-radius:20px;padding:22px;margin-top:14px;">
      <div style="font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#b7651d;margin-bottom:12px;">Tell me what is broken</div>
      <p style="margin:0 0 14px;font-size:15px;line-height:1.8;color:#4b3622;">If Levy gets something wrong, use the thumbs down under the answer, or reply to this email. It comes straight to me and I read every one.</p>
      <p style="margin:0 0 14px;font-size:15px;line-height:1.8;color:#4b3622;">And if Levy has been useful to you, the best thing you can do is send it to one colleague or classmate who would use it. Signing up at <a href="${SITE_URL}" style="color:#b7651d;text-decoration:none;font-weight:700;">levylegal.ai</a> is free.</p>
      <p style="margin:0;font-size:15px;line-height:1.8;color:#4b3622;">Levy gives legal information, not legal advice.</p>
    </div>
  `

  return {
    subject,
    html: buildHtml({
      eyebrow: preview ? 'Levy Preview Send' : 'Levy Legal AI',
      title: 'Every Citation, Checked',
      intro:
        'Levy now marks which of its citations it has verified, the case law library has grown to over 1,100 judgments, and every source opens.',
      bodyHtml,
      primaryCta: { href: SITE_URL, label: 'Open Levy at levylegal.ai' },
      footerNote:
        (preview
          ? 'Preview email sent from Levy&rsquo;s citation update template.'
          : 'You are receiving this because you created a Levy account.') +
        ` &middot; <a href="${unsubscribeHref}" style="color:#708476;text-decoration:underline;">Unsubscribe</a>`,
    }),
    text:
      `Levy now checks the cases it cites.\n\n` +
      `It has been a month since my last update. The question lawyers keep asking me is a fair one: how do I know Levy isn't making up the cases it cites? Most of this month's work is an answer to that.\n\n` +
      `WHAT IS NEW\n` +
      `- Every citation is checked: under each answer Levy lists the cases and Acts it cited, marks the ones in its library as verified, and flags the rest so you check them yourself.\n` +
      `- Over 1,100 judgments: up from 146 to 1,137, from the Supreme Court, Court of Appeal, Constitutional Court and High Court, each labelled by court from its own text.\n` +
      `- Court fee schedules and several sets of court rules are now in the library.\n` +
      `- Every source opens: where Levy doesn't hold the PDF, it shows the full text and links to the original.\n` +
      `- Downloads of drafted documents are fixed.\n` +
      `- If your connection drops mid-answer, Levy picks up the finished answer once it is saved.\n` +
      `- Levy now starts with the answer, without the preamble.\n\n` +
      `WHAT VERIFIED DOES NOT MEAN\n` +
      `A verified mark means the authority is real and in the library. It does not mean Levy described it correctly. Last week one of you caught Levy describing a court rule wrongly before it had read it. Stopping that is what I am working on next. Until then, open the source before you rely on it.\n\n` +
      `REVISING FOR ZIALE?\n` +
      `Paste in a problem question or a Trial Advocacy scenario and ask Levy to critique your answer, or ask for revision notes on a procedure with the rules and cases behind each step.\n\n` +
      `If Levy gets something wrong, use the thumbs down or reply to this email. If it has been useful, send it to one colleague or classmate who would use it. Signing up is free.\n\n` +
      `Levy gives legal information, not legal advice.\n` +
      `Open Levy: ${SITE_URL}\n` +
      `Unsubscribe: reply to this email with "unsubscribe".`,
  }
}

/** October 2026 update, using the same shared layout as earlier broadcasts. */
export function renderOctoberUpdateEmail({ preview = false }: AnnouncementOptions = {}): EmailTemplate {
  const title = "Levy's October update: payslip checks and stronger sources"
  const subject = preview ? `Preview | ${title}` : title
  const unsubscribeHref = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Unsubscribe from Levy updates')}`
  const updates = [
    ['Check pay and payslips.', 'Levy now has a payroll calculator for overtime, statutory deductions and pay calculations. It can compare payslip figures with the applicable rules and flag missing or underpaid items.'],
    ['Warnings about outdated law.', 'Sources and citations now flag repealed provisions and laws whose commencement has not been verified, helping you see when an older text needs further checking.'],
    ['Stronger checks on legal sources.', 'Levy checks supported quotations against texts in its library and shows available information about how later judgments treat cited cases. Where there is not enough evidence, a result remains unverified.'],
    ['Easier downloads on phones.', 'Document download links and sharing have improved. Answers cut short by the response limit can resume, and Levy tells you when an attachment has not been read.'],
    ['More official legislation.', 'We added 22 Acts and amendments from Parliament and improved text extraction across 105 existing documents, including important employment and company law texts.'],
  ]
  const intro = 'Your feedback has shaped better pay calculations, clearer source checks and easier document downloads.'
  const caution = 'These checks help you inspect an answer. They do not prove every legal conclusion is correct. Open the original authority and check its relevance before relying on it in a filing or legal decision.'
  const feedback = 'If Levy gets something wrong, use the thumbs down under the answer or reply to this email. Tell me what confused you, failed to download or did not seem right. Your reply comes straight to me.'
  const bodyHtml = `
    <p style="margin:0 0 18px;font-size:16px;line-height:1.8;color:#244233;">Hi,</p>
    <p style="margin:0 0 24px;font-size:16px;line-height:1.8;color:#244233;">Since September's update, I have been working on the problems you raised while using Levy for research, drafting and pay calculations. Here is what changed.</p>
    <div style="background:#f7faf7;border:1px solid #dbe8dd;border-radius:20px;padding:22px 22px 6px;">
      <div style="font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#0d6b37;margin-bottom:14px;">What is new</div>
      <div style="font-size:15px;line-height:1.8;color:#224132;">${updates.map(([heading, copy]) => `<p style="margin:0 0 12px;"><strong>${escapeHtml(heading)}</strong> ${escapeHtml(copy)}</p>`).join('')}</div>
    </div>
    <div style="background:#f4f7fb;border:1px solid #d5e0ee;border-radius:20px;padding:22px;margin-top:14px;">
      <div style="font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#1f4f86;margin-bottom:12px;">Keep checking the source</div>
      <p style="margin:0;font-size:15px;line-height:1.8;color:#22364d;">${escapeHtml(caution)}</p>
    </div>
    <div style="background:#fffaf4;border:1px solid #f1dcc2;border-radius:20px;padding:22px;margin-top:14px;">
      <div style="font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#b7651d;margin-bottom:12px;">Tell me what needs work</div>
      <p style="margin:0 0 14px;font-size:15px;line-height:1.8;color:#4b3622;">${escapeHtml(feedback)}</p>
      <p style="margin:0 0 14px;font-size:15px;line-height:1.8;color:#4b3622;">If Levy has been useful, share it with one colleague or classmate who would use it.</p>
      <p style="margin:0;font-size:15px;line-height:1.8;color:#4b3622;">Levy gives legal information, not legal advice.</p>
    </div>`
  return {
    subject,
    html: buildHtml({
      eyebrow: preview ? 'Levy Preview Send' : 'Levy Legal AI',
      title: 'October at Levy', intro, bodyHtml,
      primaryCta: { href: SITE_URL, label: 'Open Levy at levylegal.ai' },
      footerNote: (preview ? 'Preview of Levy&rsquo;s October update.' : 'You are receiving this because you created a Levy account.') +
        ` &middot; <a href="${unsubscribeHref}" style="color:#708476;text-decoration:underline;">Unsubscribe</a>`,
    }),
    text: `${title}\n\nHi,\n\n${intro}\n\nWHAT IS NEW\n` +
      updates.map(([heading, copy]) => `- ${heading} ${copy}`).join('\n') +
      `\n\nKEEP CHECKING THE SOURCE\n${caution}\n\n${feedback}\n\nIf Levy has been useful, share it with one colleague or classmate.\n\nLevy gives legal information, not legal advice.\n\nMukela Katungu\nFounder, Levy\n\nOpen Levy: ${SITE_URL}\nUnsubscribe: reply to this email with "unsubscribe".`,
  }
}

/**
 * November 2026 update (the fifth broadcast; the fourth went out 8 October).
 *
 * The email is only a list. The owner found the earlier drafts hard to read
 * and pointed at Railway's weekly changelog email, which is a subject naming
 * what shipped, a few lines, and one button; the explaining is done on a page.
 * So the lines here are the section titles of /updates/november-2026
 * (src/lib/updates.ts), one button opens that page, and nothing is described
 * twice. A test checks that every line is a section that exists.
 *
 * What decides the tab in Gmail (tested in the owner's own mailbox on
 * 18 November 2026, five previews from the same sender within 20 minutes):
 * the subject and the opening, not the look. Three previews under the subject
 * "Documents set like court papers, ZambiaLII case checks, final pay" with the
 * opening "Here is what changed since October:" went to Promotions, whether
 * they carried 18 links, 3 links and a button, or no picture and no button at
 * all. Two under the subject and opening below went to Updates, designed and
 * plain alike, as October's update had. So an update is named as Levy's update
 * for the month and opens in the first person. The two were changed together;
 * which of them did it is not known. One mailbox is a small test.
 *
 * Sent 18 November 2026 to 45 accounts, none failed. The send record calls
 * this edition 'november-2026-personal', its name while it was being tested.
 */
const UPDATES_URL = 'https://www.levylegal.ai/updates'
// The green mark, as a PNG: Gmail strips SVG.
const LEVY_MARK_URL = 'https://www.levylegal.ai/levy-eagle-email.png'

type UpdateEmail = {
  /** The slug of the article at /updates/<slug>. */
  slug: string
  /** "November 2026" */
  month: string
  /** "Levy's <Month> update: <the main change>". A bare list of features went to Promotions. */
  subject: string
  /** One line above the list, in the first person. */
  opening: string
  /** What changed: a short name and the id of its section on the page. */
  items: Array<[label: string, anchor: string]>
  /** Short paragraphs under the button, for news that is not a feature. `link` adds one text link at the end. */
  notes?: Array<{ text: string; link?: [label: string, href: string] }>
}

function renderUpdateEmail(update: UpdateEmail, preview: boolean): EmailTemplate {
  const page = `${UPDATES_URL}/${update.slug}`
  const subject = preview ? `Preview | ${update.subject}` : update.subject
  const unsubscribeHref = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Unsubscribe from Levy updates')}`
  const privacyHref = 'https://www.levylegal.ai/privacy'
  const feedback = 'Questions, or something not working? Reply to this email. It comes straight to me.'
  const serif = "Georgia,'Times New Roman',serif"
  const sans = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"

  const rows = update.items
    .map(
      ([label]) =>
        `<tr><td style="padding:13px 0 13px 2px;border-top:1px solid #e3e9e0;font-family:${sans};font-size:16px;line-height:1.4;color:#253b31;">${escapeHtml(label)}</td></tr>`,
    )
    .join('')
  const notes = update.notes ?? []
  const notesHtml = notes.length
    ? `<tr><td style="padding:24px 32px 0;">${notes
        .map(
          (n, i) =>
            `<p style="margin:${i ? 14 : 0}px 0 0;font-family:${sans};font-size:15px;line-height:1.6;color:#253b31;">${escapeHtml(n.text)}${
              n.link ? ` <a href="${n.link[1]}" style="color:#275a42;text-decoration:underline;">${escapeHtml(n.link[0])}</a>` : ''
            }</p>`,
        )
        .join('')}</td></tr>`
    : ''
  const notesText = notes.map((n) => `${n.text}${n.link ? ` ${n.link[0]}: ${n.link[1]}` : ''}\n\n`).join('')
  const received = preview ? 'Preview of a Levy update.' : 'You are receiving this because you created a Levy account.'
  const text =
    `What is new in Levy\n\n${update.opening}\n\n` +
    update.items.map(([label]) => `- ${label}`).join('\n') +
    `\n\nRead the full update: ${page}\n\n${notesText}${feedback}\n\nMukela Katungu, founder of Levy\n\n` +
    `Levy gives legal information, not legal advice.\nPrivacy policy: ${privacyHref}\nUnsubscribe: reply to this email with "unsubscribe".`

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="light" />
    <title>${escapeHtml(update.subject)}</title>
  </head>
  <body style="margin:0;padding:0;background:#f7f9f5;color:#253b31;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">What changed in Levy in ${escapeHtml(update.month)}, and how to use it.</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f7f9f5;">
      <tr>
        <td align="center" style="padding:28px 16px 36px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #dce3d9;border-radius:14px;">
            <tr>
              <td style="padding:26px 32px 0;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                  <tr>
                    <td style="vertical-align:middle;">
                      <img src="${LEVY_MARK_URL}" width="30" height="30" alt="" style="display:inline-block;vertical-align:middle;border:0;width:30px;height:30px;" />
                      <span style="display:inline-block;vertical-align:middle;padding-left:8px;font-family:${serif};font-size:24px;line-height:1;color:#253b31;">Levy</span>
                    </td>
                    <td style="vertical-align:middle;text-align:right;font-family:${sans};font-size:12px;font-weight:700;letter-spacing:0.09em;text-transform:uppercase;color:#8a611a;">${escapeHtml(preview ? 'Preview' : update.month)}</td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:30px 32px 0;">
                <h1 style="margin:0;font-family:${serif};font-weight:400;font-size:32px;line-height:1.15;color:#253b31;">What is new in Levy</h1>
                <p style="margin:14px 0 0;font-family:${sans};font-size:16px;line-height:1.6;color:#253b31;">${escapeHtml(update.opening)}</p>
              </td>
            </tr>
            <tr>
              <td style="padding:20px 32px 0;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-bottom:1px solid #e3e9e0;">${rows}</table>
              </td>
            </tr>
            <tr>
              <td style="padding:28px 32px 0;">
                <a href="${page}" style="display:block;background:#275a42;color:#ffffff;text-decoration:none;font-family:${sans};font-size:16px;font-weight:700;line-height:1.2;padding:16px 22px;border-radius:10px;text-align:center;">Read the full update</a>
              </td>
            </tr>
            ${notesHtml}
            <tr>
              <td style="padding:26px 32px 30px;">
                <p style="margin:0;font-family:${sans};font-size:15px;line-height:1.6;color:#253b31;">${escapeHtml(feedback)}</p>
                <p style="margin:14px 0 0;font-family:${sans};font-size:15px;line-height:1.6;color:#5d6c62;">Mukela Katungu, founder of Levy</p>
              </td>
            </tr>
          </table>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;">
            <tr>
              <td style="padding:18px 16px 0;text-align:center;font-family:${sans};font-size:12px;line-height:1.7;color:#5d6c62;">
                Levy gives legal information, not legal advice.<br />
                ${received}
                &middot; <a href="${unsubscribeHref}" style="color:#5d6c62;text-decoration:underline;">Unsubscribe</a>
                &middot; <a href="${privacyHref}" style="color:#5d6c62;text-decoration:underline;">Privacy policy</a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`

  return { subject, html, text }
}

const NOVEMBER_2026: UpdateEmail = {
  slug: 'november-2026',
  month: 'November 2026',
  subject: "Levy's November update: documents set like court papers",
  opening: 'Hi, a short update from me on what changed in Levy since October:',
  items: [
    ['Documents set like Zambian court papers', 'court-documents'],
    ['Drafts that tell you what is missing', 'missing-details'],
    ['Citations traced to what Levy read', 'citations'],
    ['Cases checked against ZambiaLII', 'zambialii'],
    ['Final pay and gratuity', 'final-pay'],
    ['Photograph a document', 'photos'],
    ['500 more judgments, and the Gazette', 'library'],
  ],
}

export function renderNovemberUpdateEmail({ preview = false }: AnnouncementOptions = {}): EmailTemplate {
  return renderUpdateEmail(NOVEMBER_2026, preview)
}

/*
 * The monthly letter (December 2026 onwards). Mukela found the short list too
 * plain on a phone: he asked for something people read to the end, that looks
 * official, shows how Levy has changed month by month, and tells new people
 * who builds it. So this is one column with no card inside a card: the month's
 * main news with its figures, each change with a sentence, the record since
 * May, and a note from the founder. The subject and the first-person opening
 * keep the form that reached Gmail's Updates tab in November.
 */
const FOUNDER_PHOTO_URL = 'https://avatars.githubusercontent.com/u/65640620?v=4&s=160'

type UpdateLetter = {
  slug: string
  month: string
  /** Which monthly email this is, counting from July 2026. */
  issue: number
  subject: string
  opening: string
  lead: {
    title: string
    text: string
    /** Name and score, best first. The first bar is green. */
    scores: Array<[name: string, score: number]>
    outOf: number
    caption: string
    why: string
    link: [label: string, href: string]
  }
  itemsTitle: string
  items: Array<[title: string, line: string]>
  recordTitle: string
  record: Array<[month: string, line: string]>
  founder: string[]
  thanks: string
}

function renderUpdateLetter(u: UpdateLetter, preview: boolean): EmailTemplate {
  const page = `${UPDATES_URL}/${u.slug}`
  const subject = preview ? `Preview | ${u.subject}` : u.subject
  const unsubscribeHref = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Unsubscribe from Levy updates')}`
  const privacyHref = 'https://www.levylegal.ai/privacy'
  const serif = "Georgia,'Times New Roman',serif"
  const sans = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
  const ink = '#1f3329'
  const soft = '#4f6157'
  const green = '#275a42'
  const gold = '#8a611a'
  const rule = '#dce3d9'
  const received = preview ? 'Preview of a Levy update.' : 'You are receiving this because you created a Levy account.'
  const pad = 'padding-left:32px;padding-right:32px;'
  const h2 = (t: string) =>
    `<h2 style="margin:0;padding-top:26px;border-top:1px solid ${rule};font-family:${serif};font-weight:400;font-size:22px;line-height:1.25;color:${ink};">${escapeHtml(t)}</h2>`

  const scores = u.lead.scores
    .map(([name, score], i) => {
      const width = Math.round((score / u.lead.outOf) * 100)
      return `<tr>
                    <td width="76" style="padding:7px 0;font-family:${sans};font-size:15px;line-height:1.3;font-weight:${i ? 400 : 700};color:${ink};">${escapeHtml(name)}</td>
                    <td style="padding:7px 0;">
                      <table role="presentation" width="${width}%" cellspacing="0" cellpadding="0"><tr><td height="12" style="height:12px;background:${i ? '#a9b5ac' : green};font-size:0;line-height:0;">&nbsp;</td></tr></table>
                    </td>
                    <td width="46" align="right" style="padding:7px 0;font-family:${serif};font-size:22px;line-height:1;color:${ink};">${score}</td>
                  </tr>`
    })
    .join('')

  const items = u.items
    .map(
      ([title, line], i) =>
        `<tr><td style="padding:${i ? 14 : 0}px 0 0;font-family:${sans};font-size:16px;line-height:1.5;color:${soft};"><strong style="font-weight:700;color:${ink};">${escapeHtml(title)}.</strong> ${escapeHtml(line)}</td></tr>`,
    )
    .join('')

  const record = u.record
    .map(
      ([month, line], i) =>
        `<tr>
                    <td width="104" valign="top" style="padding:${i ? 11 : 0}px 0 0;font-family:${sans};font-size:12px;line-height:24px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${gold};">${escapeHtml(month)}</td>
                    <td valign="top" style="padding:${i ? 11 : 0}px 0 0;font-family:${sans};font-size:16px;line-height:24px;color:${ink};">${escapeHtml(line)}</td>
                  </tr>`,
    )
    .join('')

  const founder = u.founder
    .map(
      (para, i) =>
        `<p style="margin:${i ? 12 : 0}px 0 0;font-family:${sans};font-size:16px;line-height:1.6;color:${ink};">${escapeHtml(para)}</p>`,
    )
    .join('')

  const text =
    `Levy, ${u.month}\n\n${u.opening}\n\n` +
    `${u.lead.title.toUpperCase()}\n${u.lead.text}\n` +
    u.lead.scores.map(([name, score]) => `  ${name}: ${score} of ${u.lead.outOf}`).join('\n') +
    `\n${u.lead.caption}\n\n${u.lead.why}\n${u.lead.link[0]}: ${u.lead.link[1]}\n\n` +
    `${u.itemsTitle.toUpperCase()}\n` +
    u.items.map(([title, line]) => `- ${title}. ${line}`).join('\n') +
    `\n\nRead the full update: ${page}\n\n` +
    `${u.recordTitle.toUpperCase()}\n` +
    u.record.map(([month, line]) => `${month}: ${line}`).join('\n') +
    `\nEvery update: ${UPDATES_URL}\n\n` +
    `WHO BUILDS LEVY\n${u.founder.join('\n\n')}\n\n${u.thanks}\n\nMukela Katungu\nFounder of Levy, Lusaka\n\n` +
    `Levy gives legal information, not legal advice.\nPrivacy policy: ${privacyHref}\nUnsubscribe: reply to this email with "unsubscribe".`

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="light" />
    <title>${escapeHtml(u.subject)}</title>
    <style>
      @media only screen and (max-width: 620px) {
        .lx-outer { padding: 0 !important; }
        .lx-page { border-left: 0 !important; border-right: 0 !important; }
        .lx-pad { padding-left: 22px !important; padding-right: 22px !important; }
        .lx-h1 { font-size: 28px !important; }
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background:#f7f9f5;color:${ink};">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(u.lead.text)}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f7f9f5;">
      <tr>
        <td class="lx-outer" align="center" style="padding:24px 12px 0;">
          <table class="lx-page" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border:1px solid ${rule};border-top:4px solid ${green};">
            <tr>
              <td class="lx-pad" style="${pad}padding-top:22px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-bottom:1px solid ${rule};">
                  <tr>
                    <td style="vertical-align:middle;padding-bottom:18px;">
                      <img src="${LEVY_MARK_URL}" width="32" height="32" alt="" style="display:inline-block;vertical-align:middle;border:0;width:32px;height:32px;" />
                      <span style="display:inline-block;vertical-align:middle;padding-left:8px;font-family:${serif};font-size:25px;line-height:1;color:${ink};">Levy</span>
                    </td>
                    <td style="vertical-align:middle;padding-bottom:18px;text-align:right;font-family:${sans};font-size:12px;line-height:1.5;color:${soft};">
                      <span style="font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${gold};">${escapeHtml(preview ? 'Preview' : u.month)}</span><br />Update No. ${u.issue}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td class="lx-pad" style="${pad}padding-top:24px;">
                <p style="margin:0;font-family:${sans};font-size:16px;line-height:1.6;color:${soft};">${escapeHtml(u.opening)}</p>
                <h1 class="lx-h1" style="margin:18px 0 0;font-family:${serif};font-weight:400;font-size:32px;line-height:1.18;color:${ink};">${escapeHtml(u.lead.title)}</h1>
                <p style="margin:14px 0 0;font-family:${sans};font-size:17px;line-height:1.6;color:${ink};">${escapeHtml(u.lead.text)}</p>
              </td>
            </tr>
            <tr>
              <td class="lx-pad" style="${pad}padding-top:18px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${scores}</table>
                <p style="margin:10px 0 0;font-family:${sans};font-size:13px;line-height:1.55;color:${soft};">${escapeHtml(u.lead.caption)}</p>
                <p style="margin:16px 0 0;font-family:${sans};font-size:16px;line-height:1.6;color:${ink};">${escapeHtml(u.lead.why)}</p>
                <p style="margin:12px 0 0;font-family:${sans};font-size:16px;line-height:1.6;"><a href="${u.lead.link[1]}" style="color:${green};font-weight:700;text-decoration:underline;">${escapeHtml(u.lead.link[0])}</a></p>
              </td>
            </tr>
            <tr>
              <td class="lx-pad" style="${pad}padding-top:28px;">
                ${h2(u.itemsTitle)}
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:16px;">${items}</table>
              </td>
            </tr>
            <tr>
              <td class="lx-pad" style="${pad}padding-top:24px;">
                <a href="${page}" style="display:block;background:${green};color:#ffffff;text-decoration:none;font-family:${sans};font-size:16px;font-weight:700;line-height:1.2;padding:16px 22px;border-radius:6px;text-align:center;">Read the full update</a>
              </td>
            </tr>
            <tr>
              <td class="lx-pad" style="${pad}padding-top:30px;">
                ${h2(u.recordTitle)}
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:16px;">${record}</table>
                <p style="margin:16px 0 0;font-family:${sans};font-size:15px;line-height:1.6;color:${soft};">Every update is kept at <a href="${UPDATES_URL}" style="color:${green};text-decoration:underline;">levylegal.ai/updates</a>.</p>
              </td>
            </tr>
            <tr>
              <td class="lx-pad" style="${pad}padding-top:30px;padding-bottom:32px;">
                ${h2('Who builds Levy')}
                <table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:16px;">
                  <tr>
                    <td width="56" valign="middle"><img src="${FOUNDER_PHOTO_URL}" width="56" height="56" alt="Mukela Katungu" style="display:block;width:56px;height:56px;border:0;border-radius:28px;" /></td>
                    <td valign="middle" style="padding-left:14px;font-family:${sans};font-size:16px;line-height:1.4;color:${ink};"><strong style="font-weight:700;">Mukela Katungu</strong><br /><span style="font-size:14px;color:${soft};">Founder of Levy, Lusaka</span></td>
                  </tr>
                </table>
                <div style="margin-top:16px;">${founder}</div>
                <p style="margin:12px 0 0;font-family:${sans};font-size:16px;line-height:1.6;color:${ink};">${escapeHtml(u.thanks)}</p>
              </td>
            </tr>
          </table>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;">
            <tr>
              <td style="padding:18px 22px 32px;text-align:center;font-family:${sans};font-size:12px;line-height:1.7;color:#5d6c62;">
                Levy gives legal information, not legal advice.<br />
                ${received}
                &middot; <a href="${unsubscribeHref}" style="color:#5d6c62;text-decoration:underline;">Unsubscribe</a>
                &middot; <a href="${privacyHref}" style="color:#5d6c62;text-decoration:underline;">Privacy policy</a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`

  return { subject, html, text }
}

const DECEMBER_2026: UpdateLetter = {
  slug: 'december-2026',
  month: 'December 2026',
  issue: 6,
  subject: "Levy's December update: tested against ChatGPT and Claude",
  opening: 'Hi, an update from me on what changed in Levy since November.',
  lead: {
    title: 'We tested Levy against ChatGPT and Claude',
    text: 'We asked Levy, ChatGPT and Claude the same 119 questions on Zambian law. Levy answered 101 correctly, ChatGPT 74 and Claude 55.',
    scores: [
      ['Levy', 101],
      ['ChatGPT', 74],
      ['Claude', 55],
    ],
    outOf: 119,
    caption:
      'Correct answers out of 119. The graders could not see which system wrote an answer. I ran the test and the graders were AI models, so read the answers yourself.',
    why: 'Levy runs on the same model as Claude. The difference is that Levy reads the Acts and judgments in its own library before it answers, and checks what is still in force.',
    link: ['See every question and answer', 'https://www.levylegal.ai/benchmark'],
  },
  itemsTitle: 'New in December',
  items: [
    ['Check the authorities in your own draft', 'Paste or upload a draft. Levy lists every case and Act it cites and tells you if an Act is repealed.'],
    ['Citations that open at the section', 'Tap a citation and the Act opens at the section cited, not at page one.'],
    ['Tracked changes on your own Word draft', 'Upload a Word file and get it back with tracked changes and comments.'],
    ['Compare documents side by side', 'Ask the same questions of up to 20 judgments or Acts and download the table.'],
    ['Deadlines, court rules and writ papers', 'Levy counts court deadlines, reads you any Order of the High Court Rules and drafts the papers a writ needs.'],
    ['More law in the library', 'It now holds 2,988 documents, among them 1,016 Acts and 1,677 judgments.'],
  ],
  recordTitle: 'Month by month since May',
  record: [
    ['May', 'The first people signed up.'],
    ['July', 'Guides to government procedures, and the first judgments in the library.'],
    ['August', 'Case files, and documents drafted on the first ask.'],
    ['September', 'Every citation checked. More than 1,100 judgments.'],
    ['October', 'Payslip checks, and warnings when a law is outdated.'],
    ['November', 'Documents set like Zambian court papers.'],
    ['December', 'Tested against ChatGPT and Claude. Your own drafts checked.'],
  ],
  founder: [
    'I am a software engineer, and I started Levy in April 2026. General chatbots are not designed for law, and I wanted one for Zambian law that people can trust.',
    'I build Levy on my own and I am not a lawyer, so what you tell me decides what I build next. Reply to this email if something is wrong or missing. It comes straight to me.',
  ],
  thanks: 'Levy has grown from 42 accounts to 62 since my last update. Thank you for using it and for telling other people.',
}

export function renderDecemberUpdateEmail({ preview = false }: AnnouncementOptions = {}): EmailTemplate {
  return renderUpdateLetter(DECEMBER_2026, preview)
}

export function renderTesterAnnouncementEmail({ preview = false }: AnnouncementOptions = {}): EmailTemplate {
  const subject = preview
    ? 'Preview | Levy just got better'
    : 'Levy just got better: more reliable chats, better answers, and a new home'

  const bodyHtml = `
    <p style="margin:0 0 18px;font-size:16px;line-height:1.8;color:#244233;">Hi,</p>
    <p style="margin:0 0 18px;font-size:16px;line-height:1.8;color:#244233;">If you’ve used Levy so far, you’ve been part of the early group helping test it. This is my first proper update to you, and I wanted to say thank you for using it while it’s still growing.</p>
    <p style="margin:0 0 24px;font-size:16px;line-height:1.8;color:#244233;">This week’s work was all about making Levy more dependable, easier to use, and more useful for real legal work and legal study.</p>

    <div style="background:#f7faf7;border:1px solid #dbe8dd;border-radius:20px;padding:22px 22px 6px;">
      <div style="font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#0d6b37;margin-bottom:14px;">What’s new for you</div>
      <div style="font-size:15px;line-height:1.8;color:#224132;">
        <p style="margin:0 0 12px;"><strong>Your chats are less likely to disappear:</strong> Levy now does a better job of finishing and saving answers even when your connection is unstable or you leave the app while it is still thinking.</p>
        <p style="margin:0 0 12px;"><strong>Fewer technical failures:</strong> I fixed a major model issue that had caused no-reply failures, and Levy now handles provider problems more gracefully instead of showing raw technical errors.</p>
        <p style="margin:0 0 12px;"><strong>Better legal coverage:</strong> I expanded and cleaned up parts of the legal library so Levy can find more useful material, including improvements to intellectual property law coverage and broader Act visibility.</p>
        <p style="margin:0 0 12px;"><strong>Better support for authorities and case law:</strong> Levy can now surface relevant court judgments in a clearer way, so it is easier to spot useful precedent when a question needs authority.</p>
        <p style="margin:0 0 12px;"><strong>Smoother mobile experience:</strong> I fixed interface issues that made parts of Levy feel jumpy or awkward on phones, since most of you are using it on mobile.</p>
        <p style="margin:0 0 12px;"><strong>New official home:</strong> Levy is now moving under <a href="${SITE_URL}" style="color:#0a7a3d;text-decoration:none;font-weight:700;">levylegal.ai</a>.</p>
      </div>
    </div>

    <div style="background:#fffaf4;border:1px solid #f1dcc2;border-radius:20px;padding:22px;margin-top:14px;">
      <div style="font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#b7651d;margin-bottom:12px;">Stay in touch</div>
      <p style="margin:0 0 14px;font-size:15px;line-height:1.8;color:#4b3622;">If Levy gives you a bad answer, loses context, misses a source you expected, or you simply have an idea for how it should improve, contact me directly at <a href="mailto:${CONTACT_EMAIL}" style="color:#b7651d;text-decoration:none;font-weight:700;">${CONTACT_EMAIL}</a>.</p>
      <p style="margin:0;font-size:15px;line-height:1.8;color:#4b3622;">Your feedback is directly shaping what gets built next.</p>
    </div>
  `

  return {
    subject,
    html: buildHtml({
      eyebrow: preview ? 'Levy Preview Send' : 'Levy Legal AI',
      title: 'Levy Just Got Better',
      intro:
        'Thank you for testing Levy in its early phase. Here is a simple update on what changed this week and what it means for you.',
      bodyHtml,
      primaryCta: { href: SITE_URL, label: 'Open Levy at levylegal.ai' },
      footerNote: preview
        ? 'Preview email sent from Levy’s announcement template.'
        : 'You’re receiving this because you interacted with Levy during its early test phase.',
    }),
    text:
      `Levy just got better.\n\n` +
      `This week I made Levy more reliable, fixed major no-reply failures, improved legal coverage, improved case-law support, made the mobile experience smoother, and moved Levy under ${SITE_URL}.\n\n` +
      `If Levy gives you a bad answer, loses context, or misses something you expected, contact me at ${CONTACT_EMAIL}.\n` +
      `GitHub: ${GITHUB_URL}`,
  }
}

// ── Firm outreach: an invitation to a demo ───────────────────────────────────
//
// A first email to a law firm, so it reads as a letter from a person, not a
// newsletter: a light card, about 120 words, one true line about the firm, one
// ask (reply with a time). Cold emails of 50 to 125 words get the most replies,
// and heavy, image-led layouts land in Gmail's Promotions tab. Plain-text
// alternative included; one tracked link to Levy. The footer carries what the
// ECT Act 2021 s.64(2) and the Data Protection Act s.61(5) require, and s.65(1)
// allows one unsolicited email per person, so there is no follow-up.

export type FirmPractice = 'litigation' | 'employment' | 'corporate' | 'general'

/** Who is writing. The ECT Act 2021 s.64(2)(a) wants the sender's identity,
 * place of business and phone on every marketing email, so the send route
 * refuses to run without them; previews show placeholders. */
export type OutreachSender = {
  business?: string | null
  address?: string | null
  phone?: string | null
  /** Small mark shown beside the business line. */
  logoUrl?: string | null
}

/** The business behind Levy, as on its ZRA registration and letterhead.
 * LEVY_BUSINESS_* env vars override it. */
export const LEVY_OPERATOR: Required<OutreachSender> = {
  business: 'Fluxium Tech Business, TPIN 2003851084',
  address: 'Kulima Tower, 11th Floor, Room 1107, Lusaka',
  phone: '+260 771 699 187',
  logoUrl: `${SITE_URL.replace(/\/$/, '')}/fluxium-mark.png`,
}

export type FirmOutreachOptions = {
  firm: string
  contactName?: string | null
  practice?: FirmPractice
  /** One true sentence about this firm, checked before sending. */
  hook?: string | null
  /** Where the address was found and when (ECT Act s.64(2)(c)). */
  source?: string | null
  sourceDate?: string | null
  sender?: OutreachSender
  variant?: 'a' | 'b'
  /** Which wording: the demo invitation, or one of the four requests for a lawyer's view. */
  draft?: OutreachDraft
  preview?: boolean
}

export const FIRM_OUTREACH_CAMPAIGN = 'firms-oct26'

export type OutreachDraft = 'demo' | 'feedback' | 'short' | 'story' | 'formal'

// The founder asks for a lawyer's honest view instead of offering a demo: a
// software engineer, not a lawyer, who says so. Each draft keeps the same
// card, footer and link; only the words change. Facts recounted 14 Oct 2026
// (40 sign-ups, 856 questions); recount before each send.
type DraftCopy = {
  subject: (firm: string) => string
  preheader: string
  body: (firm: string) => string[]
  ask: (firm: string) => string
  /** A last paragraph after the ask. */
  closing?: (firm: string) => string
}

const LIBRARY_LINE = `It answers from ${'${LIBRARY}'}, with a link to every source, and flags sections that are repealed or not yet in force.`

const OUTREACH_DRAFTS: Record<Exclude<OutreachDraft, 'demo'>, DraftCopy> = {
  feedback: {
    subject: (firm) => `A question for ${firm} from a Lusaka software engineer`,
    preheader: "I built a small AI research tool for Zambian law and would value a lawyer's honest view.",
    body: () => [
      "I'm Mukela Katungu, a software engineer based in Lusaka. Earlier this year I started a small legal AI project called Levy, and it has gained some traction: 40 people have signed up and it has answered more than 850 questions about Zambian law.",
      LIBRARY_LINE,
    ],
    ask: (firm) => `As I'm not a lawyer, I'm not sure how well suited it is to the work a firm like yours does. Would someone at ${firm} be willing to try it and tell me honestly where it falls short? Even a one-line reply would help.`,
  },
  short: {
    subject: (firm) => `Is this useful to lawyers at ${firm}?`,
    preheader: "A free AI research tool for Zambian law, built by an engineer who needs a lawyer's verdict.",
    body: () => [
      "I'm Mukela Katungu, a software engineer in Lusaka. I built Levy, a free AI research tool for Zambian law that answers from the Acts and Zambian judgments and links every source.",
      "It has picked up more users than I expected, but I'm an engineer, not a lawyer, so I can't judge whether it is good enough for practice.",
    ],
    ask: () => 'Could you try it on a question you already know the answer to, and tell me what it got wrong? That is the most useful feedback I could get right now.',
  },
  story: {
    subject: (firm) => `Why I built a Zambian legal AI tool, and a question for ${firm}`,
    preheader: 'General chatbots are not designed for law. I built one for Zambian law that people can check.',
    body: () => [
      "I'm Mukela Katungu, a software engineer based in Lusaka. I started Levy as a small project because general AI chatbots aren't designed for law, and I wanted something for Zambian law that people could trust and check.",
      `${LIBRARY_LINE} Since it launched, people across Zambia have asked it more than 850 questions.`,
    ],
    ask: (firm) => `What I can't tell, as an engineer, is whether it meets the standard a law firm needs. If anyone at ${firm} has a few minutes to try it, I'd be grateful for an honest verdict.`,
  },
  formal: {
    subject: (firm) => `Seeking ${firm.endsWith('s') ? `${firm}'` : `${firm}'s`} view on a Zambian legal research tool`,
    preheader: 'A software engineer in Lusaka asks for a law firm\'s view on Levy, a research tool for Zambian law.',
    body: () => [
      // Who uses it and for what, from the chats on 16 Oct 2026, instead of
      // counts. No user is described individually.
      'I built Levy, an AI assistant for Zambian law. Since May it has been helping lawyers draft applications and check authorities, HR officers work out overtime, leave and redundancy pay, and law students prepare for exams.',
      'I have not launched it officially, because I honestly do not know yet whether it is ready. As a software engineer in Lusaka with no connections in the legal profession, I am writing to firms directly to find out.',
      // The user's point: the value is the harness, not the model.
      'What matters most is not the AI model but the harness around it. It chooses what to read from ${LIBRARY}, checks every citation and flags repealed provisions, so every answer rests on sources a lawyer can check. The model only does the reasoning.',
    ],
    // Adoption and feedback together: firms that use it are the ones who improve it.
    ask: () => 'It is free, and anyone at your firm can sign up. Every correction from a lawyer improves it for everyone, so I would value your honest view of where it falls short.',
    closing: () => 'Once I am confident in the harness, I plan an enterprise version that firms can run with their own Claude, OpenAI or other AI provider. If that would interest you, please let me know.',
  },
}

// The subject names the firm and the work it does; short enough for a phone.
const PRACTICE_SUBJECTS: Record<FirmPractice, (firm: string) => string> = {
  employment: (firm) => `Employment Code final-pay checks for ${firm}`,
  litigation: (firm) => `Is that authority still good law? A check for ${firm}`,
  corporate: (firm) => `Is that section still in force? A research tool for ${firm}`,
  general: (firm) => `Is that Act still in force? A research tool for ${firm}`,
}

// What Levy holds, said once in the body. Update after each judgment harvest.
export const LIBRARY_SIZE = 'the Acts, statutory instruments and more than 1,600 Zambian judgments'

// Only employment work gets an extra line: the calculator is the one thing
// the general paragraph does not already say.
const PRACTICE_LINES: Record<FirmPractice, string> = {
  employment: 'For employment matters it also works out final pay, gratuity and leave under the Employment Code, with the section behind each figure.',
  litigation: '',
  corporate: '',
  general: '',
}

export function renderFirmOutreachEmail({
  firm,
  contactName,
  practice = 'general',
  hook,
  source,
  sourceDate,
  variant = 'a',
  draft = 'demo',
  preview = false,
}: FirmOutreachOptions): EmailTemplate {
  const firmName = firm.trim()
  const copy = draft === 'demo' ? null : OUTREACH_DRAFTS[draft]
  const fill = (t: string) => t.replace('${LIBRARY}', LIBRARY_SIZE)
  const subjectCore = copy ? copy.subject(firmName) : variant === 'b'
    ? `${firmName}: Zambian law answers with every source linked`
    : PRACTICE_SUBJECTS[practice](firmName)
  const subject = preview ? `Preview | ${subjectCore}` : subjectCore
  const greeting = contactName?.trim() ? `Dear ${contactName.trim()},` : `Dear ${firmName} team,`
  const siteHref = `${SITE_URL}/?utm_source=email&utm_medium=outreach&utm_campaign=${FIRM_OUTREACH_CAMPAIGN}&utm_content=${draft}`
  const replyHref = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`Levy demo for ${firmName}`)}&body=${encodeURIComponent('Hi Mukela,\n\nWe would like a demo. Times that suit us:\n1.\n2.\n\nAt our office / online (delete one).\n')}`
  const stopHref = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('STOP')}`
  const where = source?.trim() ? `${source.trim()}${sourceDate?.trim() ? ` on ${sourceDate.trim()}` : ''}` : '[source and date]'
  const hookLine = hook?.trim() || ''
  const paragraphs = copy ? copy.body(firmName).map(fill) : [
    `I am Mukela Katungu, a software engineer in Lusaka. I built Levy, a research and drafting assistant for Zambian law, and I would like to offer ${firmName} a free 14-day pilot.`,
    `Ask Levy a legal question and it answers from ${LIBRARY_SIZE}, with a link to every source. It flags sections that are repealed or not yet in force, shows when a later court departed from a case, and drafts skeleton arguments and agreements in Zambian form, ready for Word. ${PRACTICE_LINES[practice]}`.trim(),
  ]
  const ask = copy ? copy.ask(firmName) : 'Could I show you how it handles a question from your own practice, in 20 minutes at your office or online? If it is not for you, reply "no" and I will not write again.'
  const closing = copy?.closing ? copy.closing(firmName) : ''
  // Where the address came from and the opt-out (ECT Act s.64(2)(b) and (c)).
  const why = `Why you received this: I found this address on ${where}. This is the only email I will send unless you reply. To opt out, reply STOP.`
  const preheader = copy ? copy.preheader : 'A free 14-day pilot: Zambian law answers with every source linked, and repealed or uncommenced sections flagged.'
  const p = 'margin:0 0 16px;font-size:16px;line-height:1.65;color:#1f2d26;'
  const small = 'margin:0 0 8px;font-size:12px;line-height:1.6;color:#7f8a83;'
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="light dark" />
    <meta name="supported-color-schemes" content="light dark" />
    <title>${escapeHtml(subjectCore)}</title>
  </head>
  <body style="margin:0;padding:0;background:#f5f4ef;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1f2d26;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f5f4ef;padding:28px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border:1px solid #e3e0d6;border-radius:16px;">
            <tr>
              <td style="padding:26px 32px 4px;">
                <table role="presentation" cellspacing="0" cellpadding="0">
                  <tr>
                    <td style="vertical-align:middle;"><img src="${LEVY_LOGO_URL}" width="26" height="26" alt="Levy" style="display:block;width:26px;height:26px;border:0;" /></td>
                    <td style="vertical-align:middle;padding-left:10px;font-size:15px;font-weight:700;color:#0a7a3d;letter-spacing:0.02em;">Levy</td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:18px 32px 4px;">
                <p style="${p}">${escapeHtml(greeting)}</p>
                ${paragraphs.map((t) => `<p style="${p}">${escapeHtml(t)}</p>`).join('\n                ')}
                ${hookLine ? `<p style="${p}">${escapeHtml(hookLine)}</p>` : ''}
                <p style="${p}">${escapeHtml(ask)}</p>
                ${closing ? `<p style="${p}">${escapeHtml(closing)}</p>` : ''}
              </td>
            </tr>
            <tr>
              <td style="padding:0 32px 4px;">
                <table role="presentation" cellspacing="0" cellpadding="0">
                  <tr>
                    <td style="border-radius:10px;background:#0a7a3d;">
                      ${copy
                        ? `<a href="${siteHref}" style="display:inline-block;padding:12px 20px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px;">Try Levy free</a>`
                        : `<a href="${replyHref}" style="display:inline-block;padding:12px 20px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px;">Reply with a time</a>`}
                    </td>
                    <td style="padding-left:14px;font-size:14px;color:#4d5c54;">${copy
                      ? 'or simply reply to this email'
                      : `or <a href="${siteHref}" style="color:#0a7a3d;text-decoration:underline;">try Levy now</a>`}</td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:22px 32px 26px;">
                <p style="margin:0;font-size:15px;line-height:1.6;color:#1f2d26;">Kind regards,<br /><strong>Mukela Katungu</strong><br />Founder, Levy</p>
                <table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:12px;">
                  <tr>
                    <td style="border:1px solid #dcdcdc;border-radius:999px;background:#ffffff;">
                      <a href="${GITHUB_URL}" style="display:block;padding:5px 16px 5px 5px;color:#111827;text-decoration:none;font-size:14px;font-weight:700;">
                        <table role="presentation" cellspacing="0" cellpadding="0">
                          <tr>
                            <td style="vertical-align:middle;"><img src="${GITHUB_AVATAR_URL}" width="28" height="28" alt="" style="display:block;width:28px;height:28px;border:0;border-radius:50%;" /></td>
                            <td style="vertical-align:middle;padding-left:9px;color:#111827;">GitHub account</td>
                          </tr>
                        </table>
                      </a>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;">
            <tr>
              <td style="padding:14px 18px 0;text-align:left;">
                ${preview ? `<p style="${small}"><strong>Preview.</strong></p>` : ''}
                <p style="${small}">${escapeHtml(why).replace('reply STOP', `<a href="${stopHref}" style="color:#7f8a83;text-decoration:underline;">reply STOP</a>`)}</p>
                <p style="${small}">Levy gives legal information, not legal advice.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`
  const text = [
    greeting,
    ...paragraphs.flatMap((t) => ['', t]),
    ...(hookLine ? ['', hookLine] : []),
    '',
    ask,
    ...(closing ? ['', closing] : []),
    '',
    copy ? `Try Levy free: ${siteHref} (or simply reply to this email)` : `Or try Levy now: ${siteHref}`,
    '',
    'Kind regards,',
    'Mukela Katungu',
    'Founder, Levy',
    `GitHub account: ${GITHUB_URL}`,
    '',
    '---',
    why,
    'Levy gives legal information, not legal advice.',
  ].join('\n')
  return { subject, html, text }
}
