import { useEffect, useRef, useState } from "react";
import Button from "./ui/Button";
import Alert from "./ui/Alert";
import { LinesSkeleton } from "./ui/Skeleton";
import { getHistory } from "../lib/wellbeingApi";
import { formatDate } from "../lib/dates";
import { QUALITY_WORDS, averages, goalText, hoursText, litresText, shortDate, sleepTimesText } from "../lib/wellbeing";

export const SUMMARY_DAYS = 14;

// "Summary for your doctor": the last 14 days of fluids and sleep for one profile, as plain facts in one table.
// When it is open, printing the page prints only this (see "Printing the doctor summary" in styles/components.css),
// so "Print or save as PDF" gives a clean page to take to an appointment.
//   name:  whose summary it is (the active profile's name). today: "YYYY-MM-DD", the last day in the table.
export default function DoctorSummary({ profileId, name, today, onClose }) {
  const [history, setHistory] = useState(null);
  const [failed, setFailed] = useState(false);
  const headingRef = useRef(null);

  useEffect(() => {
    let current = true;
    getHistory(profileId, today, SUMMARY_DAYS)
      .then((data) => { if (current) setHistory(data); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [profileId, today]);
  // Once it has loaded, take keyboard and screen reader users to it.
  useEffect(() => { if (history) headingRef.current?.focus(); }, [history]);

  if (failed) {
    return (
      <div className="stack">
        <Alert tone="danger" as="p" role="alert">We couldn't load the summary. Please check your connection and try again.</Alert>
        <div><Button variant="secondary" onClick={onClose}>Close</Button></div>
      </div>
    );
  }
  if (!history) return <LinesSkeleton label="Loading the summary..." lines={4} />;

  const { days, goal } = history;
  const { waterDays, sleepDays, waterMl, sleepHours } = averages(days);
  // Newest first, as a doctor reads back from today.
  const rows = days.slice().reverse();

  return (
    <div className="doctor-summary">
      <h3 ref={headingRef} tabIndex={-1} className="doctor-summary__title">Water and sleep: {name}</h3>
      <dl className="doctor-summary__facts">
        <div><dt>Period</dt><dd>{formatDate(days[0].date)} to {formatDate(days[days.length - 1].date)}</dd></div>
        <div><dt>Daily fluid goal</dt><dd>{goal ? goalText(goal) : "None set"}</dd></div>
        <div>
          <dt>Average fluids</dt>
          <dd>{waterDays ? `${litresText(waterMl)} a day (${waterDays} of ${SUMMARY_DAYS} days logged)` : "Nothing logged"}</dd>
        </div>
        <div>
          <dt>Average sleep</dt>
          <dd>{sleepDays ? `${hoursText(sleepHours)} a night (${sleepDays} of ${SUMMARY_DAYS} nights logged)` : "Nothing logged"}</dd>
        </div>
      </dl>

      <div className="doctor-summary__scroll" role="region" aria-labelledby="doctor-table-caption" tabIndex={0}>
        <table className="doctor-summary__table phone-card-table" role="table" aria-labelledby="doctor-table-caption">
          <caption id="doctor-table-caption">Fluids and sleep, day by day (newest first)</caption>
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">Date</th>
              <th role="columnheader" scope="col">Fluids</th>
              <th role="columnheader" scope="col">Sleep</th>
              <th role="columnheader" scope="col">Bedtime to wake-up</th>
              <th role="columnheader" scope="col">Sleep quality</th>
              <th role="columnheader" scope="col">Note</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {rows.map((day) => (
              <tr role="row" key={day.date}>
                <th role="rowheader" scope="row">{shortDate(day.date)}</th>
                <td role="cell"><span className="phone-card-label" aria-hidden="true">Fluids</span><span>{day.totalMl === null ? <span className="text-muted">Not logged</span> : litresText(day.totalMl)}</span></td>
                <td role="cell"><span className="phone-card-label" aria-hidden="true">Sleep</span><span>{day.sleep ? hoursText(day.sleep.hours) : <span className="text-muted">Not logged</span>}</span></td>
                <td role="cell"><span className="phone-card-label" aria-hidden="true">Bedtime to wake-up</span><span>{sleepTimesText(day.sleep)}</span></td>
                <td role="cell"><span className="phone-card-label" aria-hidden="true">Sleep quality</span><span>{day.sleep ? QUALITY_WORDS[day.sleep.quality - 1] : ""}</span></td>
                <td role="cell"><span className="phone-card-label" aria-hidden="true">Note</span><span>{day.sleep?.note || ""}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="doctor-summary__source text-muted">
        Self-reported in Nabad, not measured by a clinician. Made on {formatDate(today)}.
      </p>
      <div className="button-row doctor-summary__actions">
        <Button onClick={() => window.print()}>Print or save as PDF</Button>
        <Button variant="secondary" onClick={onClose}>Close summary</Button>
      </div>
    </div>
  );
}
