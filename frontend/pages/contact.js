import PageLayout, { CONTACT_EMAIL, STATUS_PAGE_URL } from "../components/ui/PageLayout";
import PageTitle from "../components/ui/PageTitle";
import Alert from "../components/ui/Alert";

// How to reach the team. Public: linked from the footer. The address is CONTACT_EMAIL in PageLayout.
export default function ContactPage() {
  return (
    <PageLayout title="Contact">
      <PageTitle lead="Questions, feedback or something not working? We'd like to hear from you.">
        Contact us
      </PageTitle>

      <Alert tone="danger" title="This is not for medical help." className="page-alert">
        <p>The team can&apos;t answer health questions. In an emergency, call 140.</p>
      </Alert>

      <p>
        Many questions, such as why you can&apos;t sign in or what is sent to the AI, are answered on the{" "}
        <a href="/help">Help and FAQ</a> page.
      </p>

      <h2>Email the team</h2>
      <p>
        <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
      </p>

      <h2 id="report-a-problem">Report a problem</h2>
      <p>
        If Nabad isn&apos;t loading, check our{" "}
        <a href={STATUS_PAGE_URL} target="_blank" rel="noopener noreferrer">
          status page
        </a>{" "}
        first. It shows whether the app is up and any recent outages.
      </p>
      <p>
        If something looks wrong or doesn&apos;t work, email us with the page you were on, what you did and what
        happened. A screenshot helps. Please don&apos;t include passwords or health details.
      </p>
    </PageLayout>
  );
}
