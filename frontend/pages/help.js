import PageLayout, { CONTACT_EMAIL, STATUS_PAGE_URL } from "../components/ui/PageLayout";
import PageTitle from "../components/ui/PageTitle";
import Alert from "../components/ui/Alert";

// Help and FAQ. Public: linked from the footer, the Contact page and the sign-in page ("Can't sign in?").
// Every answer describes what the code does today. When the code changes, change the answer too; the file that
// backs each answer is named next to it, and the pull request that added this page lists them all.
export const QUESTIONS = [
  { id: "not-a-doctor", question: "Is Nabad a doctor? Does it give a diagnosis?" },
  { id: "emergency", question: "What should I do in an emergency?" },
  { id: "how-urgency-works", question: "How does Nabad decide how urgent my symptoms are?" },
  { id: "who-can-see", question: "Who can see my information?" },
  { id: "what-goes-to-ai", question: "What is sent to the AI service, and what is never sent?" },
  { id: "daily-limit", question: "Why is there a daily limit on symptom checks, and what happens when I reach it?" },
  { id: "cant-sign-in", question: "Why can't I sign in? Why is my account locked?" },
  { id: "two-factor", question: "How do I turn on two-factor sign-in?" },
  { id: "delete-account", question: "How do I delete my account and my data?" },
  { id: "english-only", question: "Why is Nabad only in English?" },
  { id: "contact", question: "How do I report a problem or contact the team? Is there a status page?" },
];

function Question({ id, children }) {
  const { question } = QUESTIONS.find((entry) => entry.id === id);
  return (
    <section aria-labelledby={id} className="help-answer">
      <h2 id={id}>{question}</h2>
      {children}
    </section>
  );
}

export default function HelpPage() {
  return (
    <PageLayout title="Help and FAQ" variant="prose">
      <PageTitle lead="Answers to the questions people ask most, in plain language.">Help and FAQ</PageTitle>

      <Alert tone="danger" title="In an emergency, call 140 now." className="page-alert">
        <p>Don&apos;t wait for Nabad. Call 140 (Lebanese Red Cross) or go to the nearest emergency department.</p>
      </Alert>

      <nav aria-labelledby="help-questions-heading" className="help-index">
        <h2 id="help-questions-heading">Questions on this page</h2>
        <ul>
          {QUESTIONS.map(({ id, question }) => (
            <li key={id}><a href={`#${id}`}>{question}</a></li>
          ))}
        </ul>
      </nav>

      {/* Footer disclaimer (components/ui/PageLayout.js), Terms of Use (pages/terms.js), the model's rules (backend/src/triage/ai/prompt.js). */}
      <Question id="not-a-doctor">
        <p>
          No. Nabad gives guidance, not a diagnosis. It helps you understand how urgently you may need care and
          where to go, but it doesn&apos;t diagnose illness, prescribe treatment or replace a doctor. The AI it uses is told
          never to diagnose and never to name a medicine or a dose, and anything it writes that breaks those rules is removed.
        </p>
      </Question>

      {/* backend/src/triage/urgency.js (the emergency action), components/EmergencyAlert.js, PageLayout's footer. */}
      <Question id="emergency">
        <p>
          Call <a href="tel:140">140</a> (Lebanese Red Cross) or go to the nearest emergency department straight away.
          Don&apos;t wait for a result from Nabad. When a symptom check finds an emergency, Nabad shows the 140 button
          and, if you saved one, your emergency contact.
        </p>
      </Question>

      {/* backend/src/triage/ai/aiTriage.js, backend/src/triage/ai/guardrails.js (applySafetyFloor), backend/src/triage/followUps.js. */}
      <Question id="how-urgency-works">
        <p>Nabad&apos;s own safety rules always go first.</p>
        <ol>
          <li>
            The rules read your description and look for warning signs. They set the lowest level your result can have:
            emergency, urgent, soon or routine.
          </li>
          <li>If the rules find an emergency, you get the result straight away. Nabad doesn&apos;t wait for the AI.</li>
          <li>
            Otherwise the AI also looks at your description. It can make the result more urgent, but never less urgent
            than the rules. Your answers to follow-up questions, and what you saved in My health, can also only raise it.
          </li>
          <li>If the AI is slow or unavailable, the rules give the result on their own, so you always get an answer.</li>
        </ol>
      </Question>

      {/* backend/src/middleware/profileAccess.js (owner only), backend/src/careCircle.js, backend/src/routes/visitPrepShares.js,
          backend/src/routes/usage.js. */}
      <Question id="who-can-see">
        <ul>
          <li>Your health information is only shown to you, after you sign in to your account.</li>
          <li>Linked profiles, such as a family member you look after, can only be opened by the account that owns them.</li>
          <li>
            If you invite people to your care circle, they see only your name, how urgent a check was (urgent or emergency)
            and when, and your phone number if you saved one. They never see your symptoms, your answers or Nabad&apos;s
            advice.
          </li>
          <li>
            If you create a share link for a visit summary, anyone with that link can open it until it expires or you
            stop sharing it.
          </li>
          <li>The Nabad team&apos;s usage dashboard shows only anonymous totals, never names, emails or symptoms.</li>
        </ul>
        <p>More details are in the <a href="/privacy">Privacy Policy</a>.</p>
      </Question>

      {/* backend/src/routes/triage.js (prepareRuleEmergency, priorConversations), backend/src/triage/ai/prompt.js,
          backend/src/healthProfile.js (buildHealthSummary), backend/src/reports/chat.js. */}
      <Question id="what-goes-to-ai">
        <p>Nabad uses Google&apos;s Gemini AI service, over an encrypted connection. For a symptom check it sends:</p>
        <ul>
          <li>your description and the follow-up answers you choose,</li>
          <li>
            your My health summary: age, sex, pregnancy, long-term conditions, allergies, current medicines and any recent
            water and sleep log (the same text you see on My health),
          </li>
          <li>up to three earlier saved checks for the same profile, marked as history.</li>
        </ul>
        <p>
          The health assistant sends your question, the recent messages in that conversation and any report you attach.
        </p>
        <p>
          Never sent: your name, email address, date of birth (only an age) or account details. And when the safety rules
          find an emergency, nothing is sent to the AI at all.
        </p>
      </Question>

      {/* backend/src/dailyAiLimits.js, backend/src/triage/ai/modelAccess.js, backend/src/routes/triage.js. */}
      <Question id="daily-limit">
        <p>
          The AI service has a limited daily allowance that everyone using Nabad shares. A daily limit per account
          (20 AI symptom checks by default) keeps enough for everyone. A check and its follow-up questions count as one,
          and a check doesn&apos;t count if the AI didn&apos;t answer.
        </p>
        <p>
          When you reach the limit, the symptom check still works: Nabad&apos;s safety rules give the result on their own.
          Emergencies are never limited or counted, and emergency guidance and 140 show as usual. The count starts again at
          midnight, Beirut time.
        </p>
      </Question>

      {/* backend/src/passwordLockout.js, backend/src/routes/auth.js (login, reset-password). */}
      <Question id="cant-sign-in">
        <p>
          After 5 wrong passwords in a row, Nabad pauses password sign-in to your account for 15 minutes, to stop someone
          guessing it. If the wrong passwords continue after that, the next pause lasts 30 minutes, then 60 minutes, and
          never longer than an hour. Nabad emails you when a pause starts.
        </p>
        <ul>
          <li>
            While paused, sign-in says &quot;Invalid email or password&quot;, even with the right password. Wait, then try
            again.
          </li>
          <li>
            <a href="/forgot-password">Resetting your password</a> ends the pause straight away. So does signing in
            successfully after it ends.
          </li>
          <li>If you use Continue with Google, Google sign-in still works during a pause.</li>
          <li>A sign-in code by email expires after 10 minutes. You can ask for a new one on the sign-in page.</li>
        </ul>
      </Question>

      {/* frontend/pages/security.js, frontend/pages/profile.js (link to /security), backend/src/routes/auth.js (2fa routes). */}
      <Question id="two-factor">
        <ol>
          <li>Sign in and open your profile, then choose &quot;Open security settings&quot;.</li>
          <li>Choose &quot;Set up two-factor authentication&quot;.</li>
          <li>Enter the 6-digit code Nabad emails you (it expires after 10 minutes), then choose &quot;Enable 2FA&quot;.</li>
        </ol>
        <p>
          From then on, Nabad emails you a code each time you sign in with your password, unless you chose to remember that
          device for 30 days. If you sign in with Google, turn on 2-Step Verification in your Google account instead.
        </p>
      </Question>

      {/* frontend/pages/profile.js (Danger zone), backend/src/routes/profile.js (DELETE /me), .github/workflows/db-backup.yml (retention). */}
      <Question id="delete-account">
        <ol>
          <li>Sign in and open your profile. If you want a copy first, choose &quot;Download my data&quot;.</li>
          <li>In &quot;Danger zone&quot;, choose &quot;Delete my account&quot;.</li>
          <li>Enter your password (or your email, if you sign in with Google), type DELETE and confirm.</li>
        </ol>
        <p>
          This deletes your account, your health records, every linked profile and their records, your feedback on
          hospitals and clinics, and your care circles. It can&apos;t be undone. Encrypted backups of the database are kept
          for about 5 weeks, so your data stays in them until they expire.
        </p>
      </Question>

      {/* frontend/locales/en (the only language), backend/src/triage/urgency.js and everydayWording.js (English phrases only),
          backend/src/reports/englishPolicy.js. */}
      <Question id="english-only">
        <p>
          Nabad&apos;s safety rules, the part that checks every symptom description first and spots emergencies, recognise
          English words only, and they were tested with English cases. Keeping Nabad in English keeps that safety check
          reliable, so please describe your symptoms in English.
        </p>
        <p>The health assistant accepts questions in English or Arabic, and always replies in English.</p>
      </Question>

      {/* frontend/pages/contact.js, CONTACT_EMAIL and STATUS_PAGE_URL in frontend/components/ui/PageLayout.js. */}
      <Question id="contact">
        <p>
          Email the team at <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>. Say which page you were on, what you
          did and what happened; a screenshot helps. Please don&apos;t include passwords or health details. The team
          can&apos;t answer health questions.
        </p>
        <p>
          Yes, there is a status page. If Nabad isn&apos;t loading, check the{" "}
          <a href={STATUS_PAGE_URL} target="_blank" rel="noopener noreferrer">status page</a> first: it shows whether Nabad
          is up and any recent outages. More ways to reach us are on the <a href="/contact">Contact page</a>.
        </p>
      </Question>
    </PageLayout>
  );
}
