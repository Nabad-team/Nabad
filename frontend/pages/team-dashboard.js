import { useEffect, useState } from "react";
import ProfileHeader from "../components/ProfileHeader";
import PageLayout, { STATUS_PAGE_URL } from "../components/ui/PageLayout";
import PageTitle from "../components/ui/PageTitle";
import Card from "../components/ui/Card";
import Alert from "../components/ui/Alert";
import { CardsSkeleton } from "../components/ui/Skeleton";
import { getUsageSummary } from "../lib/usageApi";
import { formatDateTime } from "../lib/dates";

// SCRUM-311: "As a developer, I want usage analytics (e.g. number of triage sessions run) so that the team
// can track adoption." Anonymous daily totals for the Nabad team: symptom checks, initial checks,
// follow-up rounds and new accounts, plus all-time totals (accounts, two-factor sign-in, care providers listed).
// No names, emails, symptoms, urgency levels or results: the API never sends any, only counts.
// Only team members listed in TEAM_DASHBOARD_EMAILS (backend) can load it; everyone else sees "not available".

export const RANGES = [7, 30, 90];
const METRICS = [
  { key: "sessionsStarted", label: "Symptom checks started", help: "New checks, not counting follow-up rounds." },
  { key: "assessments", label: "Assessments completed", help: "Every completed result, including follow-up rounds." },
  { key: "followupAssessments", label: "Follow-up rounds", help: "Results after answering follow-up questions." },
  { key: "newAccounts", label: "New accounts", help: "Accounts created on that day." },
];
const number = new Intl.NumberFormat("en-GB");
// "33.3" -> "33.3%"; null (no accounts yet) -> "no accounts yet".
export const percentText = (value) => (value === null || value === undefined ? "no accounts yet" : `${number.format(value)}%`);
// All-time totals: counts the database computes, the same whatever period is chosen.
const OVERALL = [
  { key: "accounts", label: "Accounts", help: () => "All accounts, verified or not." },
  { key: "twoFactorAccounts", label: "Two-factor sign-in on", help: (overall) => `${percentText(overall.twoFactorPercent)} of all accounts. Google sign-in accounts use Google's own 2-step verification instead.` },
  { key: "providersListed", label: "Care providers listed", help: () => "Hospitals, clinics, labs and imaging centres in Find care." },
];
// "2026-11-10" -> "10 Nov", in UTC like the counts.
export const dayLabel = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });

// One column per day. The drawing is hidden from screen readers: the caption and the table say the same.
function DailyChart({ id, title, daily, metric }) {
  const max = Math.max(1, ...daily.map((row) => row[metric]));
  const total = daily.reduce((sum, row) => sum + row[metric], 0);
  const busiest = daily.reduce((best, row) => (row[metric] > (best?.[metric] ?? -1) ? row : best), null);
  return (
    <figure className="usage-chart" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="usage-chart__title">{title} per day</h2>
      <figcaption className="usage-chart__summary">
        {total === 0 ? "None in this period." : `${number.format(total)} in ${daily.length} days. Busiest day: ${dayLabel(busiest.day)} (${number.format(busiest[metric])}).`}
      </figcaption>
      <div className="usage-chart__plot" aria-hidden="true">
        <span className="usage-chart__max">{number.format(max)}</span>
        <div className="usage-chart__area" style={{ gridTemplateColumns: `repeat(${daily.length}, 1fr)` }}>
          {daily.map((row) => (
            <div key={row.day} className="usage-chart__column" title={`${dayLabel(row.day)}: ${number.format(row[metric])}`}>
              {row[metric] > 0 && <div className="usage-chart__bar" style={{ height: `${(row[metric] / max) * 100}%` }} />}
            </div>
          ))}
        </div>
        <div className="usage-chart__axis">
          <span>{dayLabel(daily[0].day)}</span>
          <span>{dayLabel(daily[daily.length - 1].day)}</span>
        </div>
      </div>
    </figure>
  );
}

export default function TeamDashboardPage() {
  const [days, setDays] = useState(30);
  const [state, setState] = useState({ loading: true });

  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    setState({ loading: true });
    getUsageSummary(days, controller.signal)
      .then((summary) => { if (current) setState({ summary }); })
      .catch((error) => {
        if (!current || error.name === "AbortError") return;
        setState({ error: error.status === 404 ? "notTeam" : error.message || "We couldn't load the usage numbers. Please try again." });
      });
    return () => { current = false; controller.abort(); };
  }, [days]);

  const { summary, error, loading } = state;
  return (
    <PageLayout title="Team dashboard" header={<ProfileHeader />}>
      <PageTitle lead="How many people use Nabad, day by day. Anonymous totals only: no names, emails, symptoms or results.">Team dashboard</PageTitle>

      {error === "notTeam" ? (
        <Alert tone="info" role="status" title="This page is for the Nabad team">
          It is only available to team members. If you are on the team, ask the person who manages the server to add your verified email.
        </Alert>
      ) : (
        <>
          <p className="usage-status">
            Is Nabad up?{" "}
            <a href={STATUS_PAGE_URL} target="_blank" rel="noopener noreferrer">Service status</a>{" "}
            (opens the public status page in a new tab)
          </p>

          <fieldset className="usage-range">
            <legend>Period</legend>
            {RANGES.map((range) => (
              <label key={range} className="usage-range__option">
                <input type="radio" name="usage-range" value={range} checked={days === range} onChange={() => setDays(range)} />
                Last {range} days
              </label>
            ))}
          </fieldset>

          {error && <Alert tone="danger" role="alert">{error}</Alert>}
          {loading && <CardsSkeleton label="Loading usage numbers..." count={2} grid />}

          {summary && (
            <>
              <p className="usage-period">
                {dayLabel(summary.from)} to {dayLabel(summary.to)} (days in UTC). Updated {formatDateTime(summary.generatedAt)} (Beirut time).
              </p>
              <ul className="usage-totals" aria-label="Totals for the period">
                {METRICS.map((metric) => (
                  <li key={metric.key}>
                    <Card as="div" className="usage-total">
                      <span className="usage-total__value">{number.format(summary.totals[metric.key])}</span>
                      <span className="usage-total__label">{metric.label}</span>
                      <span className="usage-total__help">{metric.help}</span>
                    </Card>
                  </li>
                ))}
              </ul>

              {summary.overall && (
                <section aria-labelledby="usage-overall-title" className="usage-overall">
                  <h2 id="usage-overall-title">All time</h2>
                  <ul className="usage-totals" aria-label="All-time totals">
                    {OVERALL.map((metric) => (
                      <li key={metric.key}>
                        <Card as="div" className="usage-total">
                          <span className="usage-total__value">{number.format(summary.overall[metric.key])}</span>
                          <span className="usage-total__label">{metric.label}</span>
                          <span className="usage-total__help">{metric.help(summary.overall)}</span>
                        </Card>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <div className="usage-charts">
                <DailyChart id="sessions" title="Symptom checks started" daily={summary.daily} metric="sessionsStarted" />
                <DailyChart id="accounts" title="New accounts" daily={summary.daily} metric="newAccounts" />
              </div>

              <details className="usage-table">
                <summary>Show the numbers for each day</summary>
                <table className="phone-card-table" role="table" aria-label="Daily usage">
                  <caption className="visually-hidden">Usage per day, oldest first</caption>
                  <thead role="rowgroup">
                    <tr role="row">
                      <th role="columnheader" scope="col">Day</th>
                      {METRICS.map((metric) => <th key={metric.key} role="columnheader" scope="col">{metric.label}</th>)}
                    </tr>
                  </thead>
                  <tbody role="rowgroup">
                    {summary.daily.map((row) => (
                      <tr role="row" key={row.day}>
                        <th role="rowheader" scope="row">{dayLabel(row.day)}</th>
                        {METRICS.map((metric) => <td role="cell" key={metric.key}><span className="phone-card-label" aria-hidden="true">{metric.label}</span><span>{number.format(row[metric.key])}</span></td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>

              <p className="usage-note">
                These are counts of requests, not of unique people. Checks are counted after a result is shown, including when the AI is unavailable and the rules answer alone. Counts are kept for 90 days.
              </p>
            </>
          )}
        </>
      )}
    </PageLayout>
  );
}
TeamDashboardPage.requireSignIn = true;
