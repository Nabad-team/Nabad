import { useEffect, useRef, useState } from "react";
import ProfileHeader from "../components/ProfileHeader";
import PageLayout from "../components/ui/PageLayout";
import PageTitle from "../components/ui/PageTitle";
import Card from "../components/ui/Card";
import Button from "../components/ui/Button";
import Alert from "../components/ui/Alert";
import { CardsSkeleton, LinesSkeleton } from "../components/ui/Skeleton";
import MoreMenu from "../components/ui/MoreMenu";
import DoctorQuestions, { QUESTIONS_TITLE, questionsSectionText } from "../components/DoctorQuestions";
import { useActiveProfile } from "../context/ActiveProfileContext";
import { getHealthProfile } from "../lib/healthProfileApi";
import { factText } from "../lib/healthProfile";
import { getSymptomsForProfile } from "../lib/symptomApi";
import { getMedicalDocuments, medicalDocumentDownloadUrl } from "../lib/medicalDocumentApi";
import { formatDate, formatDateTime } from "../lib/dates";
import { exportVisitPrep } from "../lib/visitPrepExport";
import { exportVisitPrepPdf } from "../lib/visitPrepPdf";
import { createVisitPrepShare, getVisitPrep, getVisitPrepShares, revokeVisitPrepShare, saveVisitPrep } from "../lib/visitPrepApi";

const CATEGORY_LABELS = {
  sex: "Sex assigned at birth", height: "Height", weight: "Weight", bloodType: "Blood type",
  pregnancy: "Pregnancy", smoking: "Smoking", condition: "Long-term condition", allergy: "Allergy",
};
const SUMMARY_LIMIT = 20;
// Recent symptom checks shown on screen before "Show all".
const SYMPTOMS_SHOWN = 5;
const ALLERGY_TYPES = { medication: "Medication", food: "Food", other: "Other" };
const MEDICATION_FORMS = { tablet: "Tablet", syrup: "Syrup", injection: "Injection", inhaler: "Inhaler", drops: "Drops", other: "Other" };
const DOCUMENT_TYPES = { imaging: "Imaging", lab: "Lab result", letter: "Letter", other: "Other" };

function summaryFactText(fact) {
  if (fact.category !== "allergy") return factText(fact);
  const { type, name, reaction } = fact.value;
  return `${name} (${ALLERGY_TYPES[type] || type}${reaction ? `; reaction: ${reaction}` : ""})`;
}

function medicationDetails(medication) {
  const dose = [medication.dose, medication.unit].filter(Boolean).join(" ");
  const form = medication.form && medication.form !== "other" ? MEDICATION_FORMS[medication.form] || medication.form : "";
  return [dose, form, medication.frequency].filter(Boolean).join(" · ");
}

export default function VisitPrepPage() {
  const { activeProfile } = useActiveProfile();
  const profileId = activeProfile?.id;
  const profileRef = useRef(profileId);
  profileRef.current = profileId;
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [documents, setDocuments] = useState(null);
  const [documentsRequested, setDocumentsRequested] = useState(false);
  const [documentsError, setDocumentsError] = useState("");
  const [selectedDocumentIds, setSelectedDocumentIds] = useState([]);
  const [visitNotes, setVisitNotes] = useState("");
  const [notesDraft, setNotesDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState("");
  const [overrides, setOverrides] = useState({});
  // SCRUM-333: questions for the doctor, saved at any time; they go into the link, the export and the PDF.
  const [questions, setQuestions] = useState([]);
  const [sectionDrafts, setSectionDrafts] = useState({});
  const [exporting, setExporting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [shares, setShares] = useState([]);
  const sharesRef = useRef(shares);
  sharesRef.current = shares;
  const [shareExpiry, setShareExpiry] = useState("7");
  // "Share with a doctor" opens the sharing panel and moves focus to its first control. The panel also stays
  // open whenever links exist, so the clinician's confirmation status is always visible.
  const [sharingOpen, setSharingOpen] = useState(false);
  const [focusSharing, setFocusSharing] = useState(0);
  useEffect(() => {
    if (focusSharing) document.getElementById("visit-prep-share-expiry")?.focus();
  }, [focusSharing]);
  const [newShareUrl, setNewShareUrl] = useState("");
  const [copiedShareUrl, setCopiedShareUrl] = useState("");
  const copyAttempt = useRef(0);
  const [sharing, setSharing] = useState(false);
  const [refreshingShares, setRefreshingShares] = useState(false);
  const [showAllSymptoms, setShowAllSymptoms] = useState(false);
  const sheetRef = useRef(null);

  useEffect(() => {
    if (!profileId) return undefined;
    let current = true;
    setData(null);
    setError("");
    setDocuments(null);
    setDocumentsRequested(false);
    setDocumentsError("");
    setSelectedDocumentIds([]);
    setVisitNotes("");
    setNotesDraft("");
    setEditing(false);
    setNotice("");
    setOverrides({});
    setQuestions([]);
    setSectionDrafts({});
    copyAttempt.current += 1;
    setShares([]); setNewShareUrl(""); setCopiedShareUrl(""); setSharingOpen(false); setShowAllSymptoms(false);
    Promise.all([getHealthProfile(profileId), getSymptomsForProfile(profileId), getVisitPrep(profileId), getVisitPrepShares(profileId)])
      .then(async ([health, symptoms, sheet, shared]) => {
        let savedDocuments = null;
        if (sheet.documentIds.length) savedDocuments = await getMedicalDocuments(profileId);
        if (current) {
          setOverrides(sheet.overrides || {});
          setQuestions(sheet.questions || []);
          setVisitNotes(sheet.notes || "");
          setSelectedDocumentIds(sheet.documentIds || []);
          setShares(shared.shares || []);
          if (savedDocuments) { setDocuments(savedDocuments.documents); setDocumentsRequested(true); }
          setData({ health, symptoms });
        }
      })
      .catch(() => { if (current) setError("We couldn't prepare this summary. Please check your connection and try again."); });
    return () => { current = false; };
  }, [profileId]);

  useEffect(() => {
    if (!profileId) return undefined;
    const timer = setInterval(async () => {
      try {
        const result = await getVisitPrepShares(profileId);
        if (profileRef.current !== profileId) return;
        const confirmed = (result.shares || []).find((item) => item.confirmedAt && !sharesRef.current.find((old) => old.id === item.id)?.confirmedAt);
        if (confirmed) setNotice(`Doctor confirmation received from ${confirmed.confirmedBy}.`);
        setShares(result.shares || []);
      } catch { /* The next automatic check can retry without interrupting the visit sheet. */ }
    }, 15000);
    return () => clearInterval(timer);
  }, [profileId]);

  const name = activeProfile?.fullName || "This profile";
  const facts = data?.health.facts || [];
  const background = facts.filter((fact) => ["condition", "allergy", "pregnancy", "smoking", "bloodType"].includes(fact.category));
  const basics = facts.filter((fact) => ["sex", "height", "weight"].includes(fact.category));
  const medications = data?.health.medications || [];
  const symptomRecords = (data?.symptoms || []).slice(0, SUMMARY_LIMIT);
  const selectedDocuments = (documents || []).filter((document) => selectedDocumentIds.includes(document.id));
  const editableSections = [
    ["background", "Patient and health background"],
    ["medications", "Current medications"],
    ["symptoms", "Recent symptom checks"],
  ];

  // Every section of the sheet as [title, text], in the order a clinician reads it: the same for the shared link,
  // the export and the PDF.
  function sheetSections() {
    return [
      ...editableSections.map(([key, title]) => [title, sectionText(key)]),
      ...(questions.length ? [[QUESTIONS_TITLE, questionsSectionText(questions)]] : []),
      ...(visitNotes ? [["Notes for your clinician", visitNotes]] : []),
    ];
  }

  function sectionText(key) {
    const section = sheetRef.current?.querySelector(`[data-summary-section="${key}"]`)?.cloneNode(true);
    if (!section) return "";
    section.querySelectorAll("p, li, h3").forEach((element) => element.append("\n"));
    return section.textContent.trim();
  }

  async function exportSheet() {
    setExporting(true);
    setError("");
    try {
      await exportVisitPrep({ name, sections: sheetSections(), documents: selectedDocuments, downloadUrl: (id) => medicalDocumentDownloadUrl(profileId, id) });
    } catch (exportError) {
      setError(exportError.message || "We couldn't export this visit sheet. Please try again.");
    } finally { setExporting(false); }
  }

  async function printSheet() {
    setExporting(true); setError("");
    try {
      await exportVisitPrepPdf({ name, sections: sheetSections(), documents: selectedDocuments, downloadUrl: (id) => medicalDocumentDownloadUrl(profileId, id) });
      if (profileRef.current === profileId) setNotice("PDF downloaded with the selected documents. Open it to print or share.");
    } catch (failure) { if (profileRef.current === profileId) setError(failure.message || "Could not create the PDF."); }
    finally { setExporting(false); }
  }

  async function toggleDocument(id) {
    const ids = selectedDocumentIds.includes(id) ? selectedDocumentIds.filter((item) => item !== id) : [...selectedDocumentIds, id];
    setSaving(true); setError("");
    try {
      await saveVisitPrep(profileId, { overrides, notes: visitNotes, documentIds: ids });
      if (profileRef.current === profileId) setSelectedDocumentIds(ids);
    } catch (failure) { if (profileRef.current === profileId) setError(failure.message); }
    finally { setSaving(false); }
  }

  function loadDocuments() {
    if (!profileId) return;
    const requestedProfile = profileId;
    setDocumentsRequested(true);
    setDocuments(null);
    setDocumentsError("");
    getMedicalDocuments(requestedProfile)
      .then((result) => { if (profileRef.current === requestedProfile) setDocuments(result.documents || []); })
      .catch(() => {
        if (profileRef.current === requestedProfile) {
          setDocuments([]);
          setDocumentsError("Uploaded documents couldn't be loaded. Try again or open Medical documents.");
        }
      });
  }

  function startEditing() {
    setNotesDraft(visitNotes);
    setSectionDrafts(Object.fromEntries(editableSections.map(([key]) => [key, sectionText(key)])));
    setEditing(true);
    setNotice("");
  }

  async function saveEdits(event) {
    event.preventDefault();
    setSaving(true); setError("");
    const changes = { ...overrides };
    for (const [key, value] of Object.entries(sectionDrafts)) {
      if (value !== sectionText(key)) changes[key] = value;
    }
    try {
      await saveVisitPrep(profileId, { overrides: changes, notes: notesDraft.trim(), documentIds: selectedDocumentIds });
      if (profileRef.current !== profileId) return;
      setVisitNotes(notesDraft.trim()); setOverrides(changes); setEditing(false);
      setNotice("Your changes are saved and included in this visit sheet and its printout.");
    } catch (failure) { if (profileRef.current === profileId) setError(failure.message); }
    finally { setSaving(false); }
  }

  async function createShare() {
    const attempt = ++copyAttempt.current;
    setSharing(true); setError(""); setNotice(""); setNewShareUrl(""); setCopiedShareUrl("");
    const sections = sheetSections().map(([title, text]) => ({ title, text: text || "No information recorded." }));
    try {
      const result = await createVisitPrepShare(profileId, { patientName: name, sections, documentIds: selectedDocumentIds, expiresInDays: Number(shareExpiry) });
      if (profileRef.current !== profileId) return;
      const url = `${window.location.origin}/visit-prep-share/${result.token}`;
      setNewShareUrl(url); setShares((current) => [result.share, ...current]);
      try {
        await navigator.clipboard.writeText(url);
        if (profileRef.current !== profileId || copyAttempt.current !== attempt) return;
        setCopiedShareUrl(url);
        setNotice("Secure link created and copied. It is shown only in this browser session.");
      } catch {
        if (profileRef.current === profileId && copyAttempt.current === attempt) setNotice("Secure link created. Copy it below now; it will not be shown again.");
      }
    } catch (failure) { if (profileRef.current === profileId) setError(failure.message); }
    finally { setSharing(false); }
  }

  async function revokeShare(share) {
    if (!window.confirm("Revoke this link? Anyone using it will immediately lose access.")) return;
    setSharing(true); setError("");
    try {
      const result = await revokeVisitPrepShare(profileId, share.id);
      if (profileRef.current === profileId) { setShares((current) => current.map((item) => item.id === share.id ? result.share : item)); copyAttempt.current += 1; setNotice("Shared link revoked."); setNewShareUrl(""); setCopiedShareUrl(""); }
    } catch (failure) { if (profileRef.current === profileId) setError(failure.message); }
    finally { setSharing(false); }
  }

  async function copyShareLink() {
    const attempt = ++copyAttempt.current;
    try {
      await navigator.clipboard.writeText(newShareUrl);
      if (profileRef.current !== profileId || copyAttempt.current !== attempt) return;
      setCopiedShareUrl(newShareUrl);
      setNotice("Secure link copied to your clipboard.");
    } catch {
      if (profileRef.current !== profileId || copyAttempt.current !== attempt) return;
      setCopiedShareUrl("");
      const input = document.getElementById("visit-prep-new-share");
      input?.focus();
      input?.select();
      setNotice("Copy the selected secure link.");
    }
  }

  async function refreshShareStatus() {
    setRefreshingShares(true); setError("");
    try {
      const result = await getVisitPrepShares(profileId);
      if (profileRef.current === profileId) { setShares(result.shares || []); setNotice("Clinician confirmation status updated."); }
    } catch (failure) { if (profileRef.current === profileId) setError(failure.message); }
    finally { setRefreshingShares(false); }
  }

  const showSharing = sharingOpen || shares.length > 0 || Boolean(newShareUrl);

  return (
    <PageLayout title="Visit preparation" header={<ProfileHeader />}>
      {/* One primary action, and the rest under More, on the right of the title row like every other page. The sharing
          panel opens from the primary button and stays open while links exist, so a clinician's confirmation is always visible. */}
      <PageTitle lead="A structured summary of saved symptom checks and confirmed health information."
        action={data && <Button aria-expanded={showSharing} aria-controls={showSharing ? "visit-prep-sharing" : undefined} disabled={editing}
          onClick={() => { setSharingOpen(true); setFocusSharing((count) => count + 1); }}>Share with a doctor</Button>}
        more={data && <MoreMenu id="visit-prep-more" items={[
          !editing && { label: "Edit visit sheet", disabled: exporting || saving, onClick: startEditing },
          { label: "Print or save as PDF", disabled: editing || exporting || saving, onClick: printSheet },
          { label: exporting ? "Exporting..." : "Export sheet with attachments", disabled: editing || exporting || saving, onClick: exportSheet },
        ]} />}
        loadingActions={!data && !error ? 2 : 0}>
        Visit preparation
      </PageTitle>
      {error && <Alert tone="danger" role="alert">{error}</Alert>}
      {!data && !error && <CardsSkeleton label="Preparing your summary..." count={3} />}
      {data && (
        <>
        <div role="status">{notice && <p className="visit-prep__notice">{notice}</p>}</div>
        {showSharing && <Card id="visit-prep-sharing" className="section visit-prep__sharing" aria-labelledby="visit-prep-sharing-heading">
          <h2 id="visit-prep-sharing-heading">Share securely with a doctor</h2>
          <p className="text-muted">Create a read-only snapshot. The unguessable link expires automatically, can be revoked, and lets the clinician mark the sheet accurate.</p>
          <div className="visit-prep__share-controls">
            <label className="field__label" htmlFor="visit-prep-share-expiry">Link expires after</label>
            <select id="visit-prep-share-expiry" className="input" value={shareExpiry} onChange={(event) => setShareExpiry(event.target.value)} disabled={sharing || editing}>
              <option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option>
            </select>
            <Button type="button" onClick={createShare} disabled={sharing || editing || saving}>{sharing ? "Creating..." : "Create secure link"}</Button>
          </div>
          {newShareUrl && (
            <div className="visit-prep__new-share">
              <label className="field__label" htmlFor="visit-prep-new-share">New secure link — copy it now</label>
              <div className="visit-prep__copy-row">
                <input id="visit-prep-new-share" className="input" readOnly value={newShareUrl} onFocus={(event) => event.target.select()} />
                <Button type="button" variant="secondary" onClick={copyShareLink} disabled={sharing}
                  aria-label={copiedShareUrl === newShareUrl ? "Copied secure link. Copy again" : "Copy secure link"}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="11" height="11" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></svg>
                  <span>{copiedShareUrl === newShareUrl ? "Copied" : "Copy"}</span>
                </Button>
              </div>
            </div>
          )}
          {shares.length > 0 && <>
            <div className="visit-prep__status-heading"><p className="text-muted">The clinician’s confirmation appears below automatically. You can also refresh it now.</p><Button size="small" variant="secondary" type="button" disabled={refreshingShares} onClick={refreshShareStatus}>{refreshingShares ? "Refreshing..." : "Refresh status"}</Button></div>
            <ul className="visit-prep__shares" aria-label="Shared visit links">{shares.map((share) => {
            const expired = new Date(share.expiresAt) <= new Date();
            const inactive = Boolean(share.revokedAt) || expired;
            return <li className={share.confirmedAt ? "visit-prep__share--confirmed" : ""} key={share.id}><div><strong>{share.confirmedAt ? `✓ Confirmed accurate by ${share.confirmedBy}` : inactive ? (share.revokedAt ? "Revoked" : "Expired") : "Awaiting clinician confirmation"}</strong><span className="text-muted">Created {formatDate(share.createdAt)} · expires {formatDate(share.expiresAt)}{share.confirmedAt ? ` · confirmed ${formatDate(share.confirmedAt)}` : ""}{share.viewCount ? ` · opened ${share.viewCount} time${share.viewCount === 1 ? "" : "s"}` : ""}</span></div>{!inactive && <Button size="small" variant="secondary" type="button" disabled={sharing} onClick={() => revokeShare(share)}>Revoke</Button>}</li>;
          })}</ul></>}
        </Card>}
        {editing && <Card className="section visit-prep__editor" aria-labelledby="visit-prep-editor-heading">
          <h2 id="visit-prep-editor-heading">Review and edit your visit sheet</h2>
          <p className="text-muted">Add or correct anything you want your clinician to know. Saved changes and document selections are kept for this profile when you return.</p>
          <form className="form" onSubmit={saveEdits}><fieldset disabled={saving} style={{ border: 0, padding: 0, minWidth: 0 }}>
            {editableSections.map(([key, title]) => <div key={key}>
              <label className="field__label" htmlFor={`visit-prep-edit-${key}`}>{title}</label>
              <textarea id={`visit-prep-edit-${key}`} className="input" rows="6" maxLength="20000" value={sectionDrafts[key] || ""} onChange={(event) => setSectionDrafts((current) => ({ ...current, [key]: event.target.value }))} />
            </div>)}
            <label className="field__label" htmlFor="visit-prep-notes">Notes for your clinician</label>
            <textarea id="visit-prep-notes" className="input" rows="6" maxLength="5000" value={notesDraft} onChange={(event) => setNotesDraft(event.target.value)} placeholder="What would you like to discuss? Is anything missing or incorrect?" />
            <div className="visit-prep__edit-actions">
              <Button type="submit">Save changes</Button>
              <Button type="button" variant="secondary" onClick={() => { setEditing(false); setNotesDraft(visitNotes); }}>Cancel</Button>
            </div>
          </fieldset></form>
        </Card>}
        <div className="stack visit-prep" ref={sheetRef}>
          <Card className="section" aria-labelledby="visit-prep-person-heading">
            <h2 id="visit-prep-person-heading">Patient and health background</h2>
            <div data-summary-section="background" className="visit-prep__summary-text">
            {overrides.background !== undefined ? <p>{overrides.background}</p> : <>
            <p><strong>Name:</strong> {name}</p>
            {data.health.age && <p><strong>Age:</strong> {data.health.age.text}</p>}
            {data.health.dateOfBirth && <p><strong>Date of birth:</strong> {formatDate(data.health.dateOfBirth)}</p>}
            <h3>Relevant health information</h3>
            {background.length ? <ul>{background.map((fact) => <li key={fact.id}><strong>{CATEGORY_LABELS[fact.category]}:</strong> {summaryFactText(fact)}</li>)}</ul> : <p className="text-muted">No confirmed conditions, allergies or other background information recorded.</p>}
            {basics.length > 0 && <>
              <h3>Other recorded details</h3>
              <ul>{basics.map((fact) => <li key={fact.id}><strong>{CATEGORY_LABELS[fact.category]}:</strong> {factText(fact)}</li>)}</ul>
            </>}
            </>}
            </div>
          </Card>

          <Card className="section" aria-labelledby="visit-prep-medications-heading">
            <h2 id="visit-prep-medications-heading">Current medications</h2>
            <div data-summary-section="medications" className="visit-prep__summary-text">
            {overrides.medications !== undefined ? <p>{overrides.medications}</p> : <>
            {medications.length ? <ul aria-label="Current medications">
              {medications.map((medication) => (
                <li key={medication.id}>
                  <strong>{medication.name}</strong>
                  {medicationDetails(medication) && ` · ${medicationDetails(medication)}`}
                </li>
              ))}
            </ul> : <p className="text-muted">No active medications recorded.</p>}
            </>}
            </div>
          </Card>

          <DoctorQuestions profileId={profileId} questions={questions} onChange={setQuestions} disabled={editing} />

          <Card className="section visit-prep__document-picker" aria-labelledby="visit-prep-documents-heading">
            <h2 id="visit-prep-documents-heading">Documents for this visit</h2>
            <p className="text-muted">Select relevant uploaded records to include with this sheet. Selections are saved automatically.</p>
            {!documentsRequested ? <Button variant="secondary" onClick={loadDocuments}>Choose uploaded documents</Button> : <>
              {documentsError && <Alert tone="danger" role="alert">{documentsError} <a href="/medical-documents">Open medical documents</a></Alert>}
              {documents === null ? <LinesSkeleton label="Loading uploaded documents..." lines={3} /> : documentsError ? <Button variant="secondary" onClick={loadDocuments}>Retry loading documents</Button> : documents.length ? <ul className="visit-prep__document-options">
              {documents.map((document) => (
                <li key={document.id}>
                  <label>
                    <input type="checkbox" disabled={saving || exporting || editing} checked={selectedDocumentIds.includes(document.id)} onChange={() => toggleDocument(document.id)} />
                    <span><strong>{document.filename}</strong><span className="text-muted">{DOCUMENT_TYPES[document.documentType] || "Other"}{document.documentDate ? ` · ${formatDate(document.documentDate)}` : " · Date not provided"}</span></span>
                  </label>
                </li>
              ))}
              </ul> : <p className="text-muted">No uploaded documents for this profile. <a href="/medical-documents">Upload a medical document</a>.</p>}
            </>}
          </Card>

          {selectedDocuments.length > 0 && <Card className="section visit-prep__attached" aria-labelledby="visit-prep-attached-heading">
            <h2 id="visit-prep-attached-heading">Documents attached to this visit</h2>
            <ul>{selectedDocuments.map((document) => <li key={document.id}>
              <strong>{document.filename}</strong> · {DOCUMENT_TYPES[document.documentType] || "Other"}{document.documentDate ? ` · ${formatDate(document.documentDate)}` : " · Date not provided"} {" "}
              <a href={medicalDocumentDownloadUrl(profileId, document.id)}>Download</a>
            </li>)}</ul>
            <p className="text-muted">Print or save as PDF downloads one PDF with selected PDF pages and images appended. Open the downloaded file to print. For other file formats, use Export sheet with attachments to include the original files.</p>
          </Card>}

          {visitNotes && <Card className="section visit-prep__notes" aria-labelledby="visit-prep-notes-heading">
            <h2 id="visit-prep-notes-heading">Notes for your clinician</h2>
            <p>{visitNotes}</p>
          </Card>}

          <Card className="section" aria-labelledby="visit-prep-symptoms-heading">
            <h2 id="visit-prep-symptoms-heading">Recent symptom checks</h2>
            <div data-summary-section="symptoms" className="visit-prep__summary-text">
            {overrides.symptoms !== undefined ? <p>{overrides.symptoms}</p> : <>
            {symptomRecords.length ? <ol id="visit-prep-symptom-list" className="visit-prep__symptoms" aria-label="Recent symptom checks">
              {/* All of them stay in the page, so the shared link, the export, the PDF and paper keep every check;
                  on screen only the newest few show until "Show all". */}
              {symptomRecords.map((record, position) => (
                <li key={record.id} className={!showAllSymptoms && position >= SYMPTOMS_SHOWN ? "visit-prep__symptom--more" : undefined}>
                  <p><strong>{record.createdAt ? formatDateTime(record.createdAt) : "Date not recorded"}</strong>{record.urgencyResult?.label ? ` · ${record.urgencyResult.label}` : ""}</p>
                  <p>{record.symptoms || record.description}</p>
                  {record.conversation?.length > 2 && <ul aria-label="Follow-up details">{record.conversation.slice(2).filter((message) => message.role === "patient").map((message, index) => <li key={`${record.id}-${index}`}>{message.content}</li>)}</ul>}
                </li>
              ))}
            </ol> : <p className="text-muted">No saved symptom checks yet.</p>}
            {data.symptoms.length > SUMMARY_LIMIT && <p className="text-muted">Showing the {SUMMARY_LIMIT} most recent checks.</p>}
            </>}
            </div>
            {/* Outside the summary text, so the button's label never reaches the shared link or the export. */}
            {overrides.symptoms === undefined && symptomRecords.length > SYMPTOMS_SHOWN && <p className="visit-prep__symptoms-toggle">
              <Button variant="secondary" size="small" aria-expanded={showAllSymptoms} aria-controls="visit-prep-symptom-list" onClick={() => setShowAllSymptoms((value) => !value)}>
                {showAllSymptoms ? `Show the ${SYMPTOMS_SHOWN} newest` : `Show all (${symptomRecords.length})`}
              </Button>
            </p>}
          </Card>
          <p className="text-muted">Based on information saved in Nabad. Please review it with your clinician; it may not include everything you want to discuss.</p>
        </div>
        </>
      )}
    </PageLayout>
  );
}

VisitPrepPage.requireSignIn = true;
