import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ProfileHeader from "../components/ProfileHeader";
import PageLayout from "../components/ui/PageLayout";
import PageTitle from "../components/ui/PageTitle";
import Input from "../components/ui/Input";
import Button from "../components/ui/Button";
import Alert from "../components/ui/Alert";
import EmptyState from "../components/ui/EmptyState";
import Card from "../components/ui/Card";
import MoreMenu from "../components/ui/MoreMenu";
import InlinePanel from "../components/ui/InlinePanel";
import { VitalsSkeleton } from "../components/ui/Skeleton";
import { useActiveProfile } from "../context/ActiveProfileContext";
import { addVital, deleteVital, listVitals } from "../lib/vitalsApi";
import { formatDateTime } from "../lib/dates";

const nowLocal = () => {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
};
const numberOrUndefined = value => value === "" ? undefined : Number(value);
const dateText = formatDateTime;

function TrendChart({ title, readings, lines, unit }) {
  const points = readings.slice().reverse().map((reading, index) => ({ reading, x: readings.length === 1 ? 50 : 6 + index * 88 / (readings.length - 1) }));
  const values = points.flatMap(({ reading }) => lines.map(line => reading[line.key]).filter(Number.isFinite));
  if (!values.length) return <div className="vitals-chart vitals-chart--empty"><h3>{title}</h3><p className="text-muted">No readings in this range.</p></div>;
  const min = Math.min(...values), max = Math.max(...values), spread = Math.max(max - min, 1);
  const path = key => points.filter(({ reading }) => Number.isFinite(reading[key])).map(({ reading, x }, i) => `${i ? "L" : "M"}${x},${86 - (reading[key] - min) * 70 / spread}`).join(" ");
  const primary = lines[0];
  const comparable = readings.filter((reading) => Number.isFinite(reading[primary.key]));
  const change = comparable.length > 1 ? comparable[0][primary.key] - comparable[1][primary.key] : null;
  return <section className="vitals-chart" aria-label={`${title} trend`}>
    <div className="vitals-chart__heading"><h3>{title}</h3><span>{min}–{max} {unit}</span></div>
    {change !== null && <p className="text-muted text-sm">Latest {primary.label.toLowerCase()} is {change === 0 ? "unchanged" : `${Math.round(Math.abs(change) * 10) / 10} ${unit} ${change > 0 ? "higher" : "lower"}`} than the previous reading.</p>}
    <svg viewBox="0 0 100 100" role="group" aria-label={`${title} values from ${min} to ${max} ${unit}. Tab through the points for exact readings.`} preserveAspectRatio="none">
      {[16, 51, 86].map(y => <line key={y} x1="5" x2="95" y1={y} y2={y} className="vitals-chart__grid" />)}
      {lines.map(line => <path key={line.key} d={path(line.key)} className={`vitals-chart__line vitals-chart__line--${line.key}`} />)}
      {points.flatMap(({ reading, x }) => lines.filter((line) => Number.isFinite(reading[line.key])).map((line) => {
        const y = 86 - (reading[line.key] - min) * 70 / spread;
        const label = `${line.label}: ${reading[line.key]} ${unit}, ${dateText(reading.recordedAt)}`;
        return <circle key={`${reading.id}-${line.key}`} cx={x} cy={y} r="2.2" tabIndex="0" role="img" aria-label={label} className={`vitals-chart__point vitals-chart__point--${line.key}`}><title>{label}</title></circle>;
      }))}
    </svg>
    {lines.length > 1 && <p className="vitals-chart__legend">{lines.map(line => <span key={line.key} className={`vitals-chart__key vitals-chart__key--${line.key}`}>{line.label}</span>)}</p>}
  </section>;
}

export default function VitalsPage() {
  const { activeProfile, error: profilesError } = useActiveProfile();
  const profileId = activeProfile?.id;
  const [range, setRange] = useState("30");
  const [readings, setReadings] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ systolic: "", diastolic: "", heartRate: "", temperature: "", recordedAt: "" });
  const [logging, setLogging] = useState(false);
  const logButtonRef = useRef(null);

  const load = useCallback(async () => {
    if (!profileId) return;
    setReadings(null); setError("");
    try { setReadings((await listVitals(profileId, range)).readings); }
    catch (err) { setError(err.message); }
  }, [profileId, range]);
  useEffect(() => { setForm(current => ({ ...current, recordedAt: nowLocal() })); setLogging(false); }, [profileId]);
  function openLog() {
    setMessage(""); setError("");
    if (!logging) setForm(current => ({ ...current, recordedAt: nowLocal() }));
    setLogging(true);
  }
  useEffect(() => { load(); }, [load]);

  async function submit(event) {
    event.preventDefault(); setError(""); setMessage(""); setBusy(true);
    try {
      await addVital(profileId, { systolic: numberOrUndefined(form.systolic), diastolic: numberOrUndefined(form.diastolic), heartRate: numberOrUndefined(form.heartRate), temperature: numberOrUndefined(form.temperature), recordedAt: new Date(form.recordedAt).toISOString() });
      setForm({ systolic: "", diastolic: "", heartRate: "", temperature: "", recordedAt: nowLocal() });
      setLogging(false); setMessage("Vital reading saved."); await load();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  async function remove(reading) {
    if (!window.confirm(`Delete the reading from ${dateText(reading.recordedAt)}?`)) return;
    setBusy(true); setError("");
    try { await deleteVital(profileId, reading.id); setMessage("Vital reading deleted."); await load(); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  const sorted = useMemo(() => readings || [], [readings]);
  const who = activeProfile?.isSelf === false ? activeProfile.fullName : null;

  return <PageLayout title={who ? `Vitals for ${who}` : "My vitals"} header={<ProfileHeader />}>
    <PageTitle lead={`Log measurements and see how they change over time${who ? ` for ${who}` : ""}.`}
      action={profileId && <Button ref={logButtonRef} onClick={openLog} aria-expanded={logging} aria-controls={logging ? "log-vitals" : undefined}>Log reading</Button>}
      more={sorted.length > 0 && <MoreMenu id="vitals-more" items={[{ label: "Review vitals before a visit", href: "/visit-prep" }]} />}>{who ? `Vitals for ${who}` : "My vitals"}</PageTitle>
    {profilesError && <Alert tone="danger" as="p">{profilesError}</Alert>}
    {error && <Alert tone="danger" as="p" role="alert">{error}</Alert>}
    {message && <Alert tone="success" as="p" role="status">{message}</Alert>}

    {/* Data first: the history is the page; "Log reading" opens the form here, above it. */}
    {profileId && logging && <InlinePanel id="log-vitals" title="Log a reading" onClose={() => setLogging(false)} returnFocusTo={logButtonRef}>
      <p className="text-muted">Enter one or more measurements. These readings do not replace medical advice.</p>
      <form onSubmit={submit} className="form vitals-form">
        <div className="vitals-form__grid">
          <Input id="vital-systolic" label="Systolic (mmHg)" type="number" min="50" max="300" value={form.systolic} onChange={e => setForm({ ...form, systolic: e.target.value })} />
          <Input id="vital-diastolic" label="Diastolic (mmHg)" type="number" min="30" max="200" value={form.diastolic} onChange={e => setForm({ ...form, diastolic: e.target.value })} />
          <Input id="vital-heart-rate" label="Heart rate (bpm)" type="number" min="20" max="250" value={form.heartRate} onChange={e => setForm({ ...form, heartRate: e.target.value })} />
          <Input id="vital-temperature" label="Temperature (°C)" type="number" min="30" max="45" step="0.1" value={form.temperature} onChange={e => setForm({ ...form, temperature: e.target.value })} />
          <Input id="vital-recorded-at" label="Date and time" type="datetime-local" required value={form.recordedAt} onChange={e => setForm({ ...form, recordedAt: e.target.value })} />
        </div>
        <div className="form-actions">
          <Button type="submit" disabled={busy}>{busy ? "Saving…" : `Save reading${who ? ` for ${who}` : ""}`}</Button>
          <Button variant="secondary" disabled={busy} onClick={() => setLogging(false)}>Cancel</Button>
        </div>
      </form>
    </InlinePanel>}

    <Card aria-labelledby="vitals-history-heading">
      <div className="vitals-history__heading"><div><h2 id="vitals-history-heading">History and trends</h2><p className="text-muted">Up to 1,000 readings are shown.</p></div>
        <label className="field__label" htmlFor="vitals-range">Time range<select id="vitals-range" className="input" value={range} onChange={e => setRange(e.target.value)}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="all">All time</option></select></label>
      </div>
      {readings === null && profileId && !error ? <VitalsSkeleton label="Loading vital readings..." /> : sorted.length === 0 ? <EmptyState title="No vital readings in this range yet: log a reading, or choose a wider time range." /> : <>
        <div className="vitals-charts">
          <TrendChart title="Blood pressure" readings={sorted.filter(r => r.systolic !== null)} lines={[{ key: "systolic", label: "Systolic" }, { key: "diastolic", label: "Diastolic" }]} unit="mmHg" />
          <TrendChart title="Heart rate" readings={sorted.filter(r => r.heartRate !== null)} lines={[{ key: "heartRate", label: "Heart rate" }]} unit="bpm" />
          <TrendChart title="Temperature" readings={sorted.filter(r => r.temperature !== null)} lines={[{ key: "temperature", label: "Temperature" }]} unit="°C" />
        </div>
        <div className="vitals-table-wrap">
          <table className="vitals-table phone-card-table" role="table" aria-labelledby="vital-readings-caption">
            <caption id="vital-readings-caption">Vital readings, newest first</caption>
            <thead role="rowgroup"><tr role="row">
              <th role="columnheader" scope="col">Date</th>
              <th role="columnheader" scope="col">Blood pressure</th>
              <th role="columnheader" scope="col">Heart rate</th>
              <th role="columnheader" scope="col">Temperature</th>
              <th role="columnheader" scope="col"><span className="sr-only">Actions</span></th>
            </tr></thead>
            <tbody role="rowgroup">{sorted.map(reading => (
              <tr role="row" key={reading.id}>
                <th role="rowheader" scope="row">{dateText(reading.recordedAt)}</th>
                <td role="cell"><span className="phone-card-label" aria-hidden="true">Blood pressure</span><span>{reading.systolic === null ? "—" : `${reading.systolic}/${reading.diastolic} mmHg`}</span></td>
                <td role="cell"><span className="phone-card-label" aria-hidden="true">Heart rate</span><span>{reading.heartRate === null ? "—" : `${reading.heartRate} bpm`}</span></td>
                <td role="cell"><span className="phone-card-label" aria-hidden="true">Temperature</span><span>{reading.temperature === null ? "—" : `${reading.temperature}°C`}</span></td>
                <td role="cell"><Button variant="danger-quiet" size="small" disabled={busy} onClick={() => remove(reading)} aria-label={`Delete reading from ${dateText(reading.recordedAt)}`}>Delete</Button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </>}
    </Card>
  </PageLayout>;
}

VitalsPage.requireSignIn = true;
