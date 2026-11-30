import { useEffect, useRef, useState } from "react";
import useSearchTarget from "../lib/useSearchTarget";
import ProfileHeader from "../components/ProfileHeader";
import PageLayout from "../components/ui/PageLayout";
import PageTitle from "../components/ui/PageTitle";
import Card from "../components/ui/Card";
import Button from "../components/ui/Button";
import Input from "../components/ui/Input";
import Alert from "../components/ui/Alert";
import EmptyState from "../components/ui/EmptyState";
import MoreMenu from "../components/ui/MoreMenu";
import InlinePanel from "../components/ui/InlinePanel";
import { DocumentsSkeleton } from "../components/ui/Skeleton";
import { useActiveProfile } from "../context/ActiveProfileContext";
import { deleteMedicalDocument, getMedicalDocuments, medicalDocumentDownloadUrl, medicalDocumentPreviewUrl, updateMedicalDocumentMetadata, uploadMedicalDocument } from "../lib/medicalDocumentApi";
import { announceNotificationsChanged } from "../lib/notificationApi";
import { formatDate } from "../lib/dates";

const MAX_SIZE = 10 * 1024 * 1024;
const DOCUMENT_TYPES = [["imaging", "Imaging (X-ray or scan)"], ["lab", "Lab result"], ["letter", "Letter"], ["other", "Other"]];
const prettySize = (size) => size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`;
const prettyDate = formatDate;
const dateLabel = (value) => value ? prettyDate(`${value}T00:00:00`) : "Date not provided";
const PREVIEW_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", "text/plain", "text/csv"]);

function fileToPayload(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Couldn't read ${file.name}. Please choose it again.`));
    reader.onload = () => resolve({ filename: file.name, mimeType: file.type || "application/octet-stream", data: String(reader.result).split(",")[1] });
    reader.readAsDataURL(file);
  });
}

function DocumentMetadataEditor({ profileId, document, onSaved }) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState(document.documentType || "other");
  const [date, setDate] = useState(document.documentDate || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function save(event) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const updated = await updateMedicalDocumentMetadata(profileId, document.id, { documentType: type, documentDate: date });
      onSaved(updated); setNotice("Document details saved."); setOpen(false);
    } catch (saveError) { setError(saveError.message || "We couldn't save these document details."); }
    finally { setBusy(false); }
  }
  return (
    <div className="medical-documents__edit">
      <Button variant="secondary" disabled={busy} aria-expanded={open} aria-controls={open ? `document-editor-${document.id}` : undefined} onClick={() => {
        setType(document.documentType || "other"); setDate(document.documentDate || "");
        setError(""); setNotice(""); setOpen(!open);
      }}>Edit type or date</Button>
      {open && <form id={`document-editor-${document.id}`} onSubmit={save} className="form">
        <div className="medical-documents__edit-field">
        <label className="field__label" htmlFor={`edit-document-type-${document.id}`}>Document type</label>
        <select id={`edit-document-type-${document.id}`} className="input" value={type} onChange={(event) => setType(event.target.value)} disabled={busy}>
          {DOCUMENT_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        </div>
        <div className="medical-documents__edit-field">
        <label className="field__label" htmlFor={`edit-document-date-${document.id}`}>Document date</label>
        <input id={`edit-document-date-${document.id}`} className="input" type="date" min="1900-01-01" max="2100-12-31" value={date} onChange={(event) => setDate(event.target.value)} disabled={busy} />
        </div>
        <div className="medical-documents__edit-actions">
        <Button type="submit" disabled={busy}>{busy ? "Saving..." : "Save details"}</Button>
        <Button variant="secondary" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
        </div>
        {error && <Alert tone="danger" role="alert">{error}</Alert>}
      </form>}
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}

export default function MedicalDocumentsPage() {
  const { activeProfile } = useActiveProfile();
  const profileId = activeProfile?.id;
  const inputRef = useRef(null);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const addButtonRef = useRef(null);
  const profileRef = useRef(profileId);
  profileRef.current = profileId;
  const [documents, setDocuments] = useState(null);
  useSearchTarget(documents, "document");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [uploadProgress, setUploadProgress] = useState("");
  const [deletingId, setDeletingId] = useState("");
  const [documentType, setDocumentType] = useState("other");
  const [documentDate, setDocumentDate] = useState("");
  // Files chosen with "Add documents", waiting for their type and date before they upload.
  const [pendingFiles, setPendingFiles] = useState(null);
  const [filterType, setFilterType] = useState("");
  const [search, setSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  useEffect(() => {
    dragDepth.current = 0;
    setDragging(false);
    if (!profileId) return undefined;
    const requested = profileId;
    setDocuments(null); setError(""); setPendingFiles(null);
    getMedicalDocuments(requested)
      .then((data) => { if (profileRef.current === requested) setDocuments(data.documents); })
      .catch(() => { if (profileRef.current === requested) setError("We couldn't load this profile's documents. Please refresh the page."); });
  }, [profileId]);

  // Step 1: files are chosen and checked, then the details panel asks for their type and date.
  function handleFiles(event) {
    prepareFiles(event.target.files);
    event.target.value = "";
  }

  function prepareFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length || !profileId || busy) return;
    if (files.length > 10) { setError("Choose up to 10 files at a time."); return; }
    for (const file of files) {
      if (!file.size) { setError(`${file.name} is empty.`); return; }
      if (file.size > MAX_SIZE) { setError(`${file.name} is larger than 10 MB.`); return; }
    }
    setError(""); setNotice("");
    setDocumentType("other"); setDocumentDate("");
    setPendingFiles(files);
  }

  function enterDropZone(event) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepth.current += 1;
    if (profileId && !busy) setDragging(true);
  }

  function overDropZone(event) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = profileId && !busy ? "copy" : "none";
  }

  function leaveDropZone() {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (!dragDepth.current) setDragging(false);
  }

  function dropFiles(event) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    prepareFiles(event.dataTransfer.files);
  }

  // Step 2: upload them with the details from the panel.
  async function uploadPending(event) {
    event.preventDefault();
    const files = pendingFiles || [];
    const targetProfileId = profileId;
    if (!files.length || !targetProfileId) return;
    const details = { documentType, documentDate };
    setPendingFiles(null);
    setBusy(true); setError(""); setNotice(""); setUploadProgress("");
    let uploaded = 0;
    try {
      for (const file of files) {
        const payload = await fileToPayload(file);
        if (profileRef.current === targetProfileId) setUploadProgress(`Processing ${file.name}`);
        const result = await uploadMedicalDocument(targetProfileId, payload, details);
        announceNotificationsChanged();
        uploaded += 1;
        if (profileRef.current === targetProfileId) {
          setDocuments((current) => [result.document, ...(current || [])]);
          setUploadProgress(`${uploaded} of ${files.length} uploaded`);
        }
      }
      if (profileRef.current === targetProfileId) setNotice(files.length === 1 ? "Document uploaded." : `${files.length} documents uploaded.`);
    } catch (uploadError) {
      if (profileRef.current === targetProfileId) {
        setError(uploadError.message || "We couldn't upload the selected documents. Please try again.");
        if (uploaded) setNotice(`${uploaded} of ${files.length} documents uploaded before the upload stopped.`);
      }
    } finally { setBusy(false); setUploadProgress(""); }
  }

  const chooseFiles = () => inputRef.current?.click();
  const forName = activeProfile?.isSelf === false ? ` for ${activeProfile.fullName}` : "";

  const visibleDocuments = (documents || []).filter((document) => {
    const type = document.documentType || "other";
    const date = document.documentDate || "";
    return (!search.trim() || document.filename.toLowerCase().includes(search.trim().toLowerCase())) && (!filterType || type === filterType) && (!dateFrom || (date && date >= dateFrom)) && (!dateTo || (date && date <= dateTo));
  });
  const handleMetadataSaved = (updated) => setDocuments((current) => current?.map((document) => document.id === updated.id ? updated : document) || []);

  async function handleDelete(document) {
    if (!window.confirm(`Delete ${document.filename}? This cannot be undone.`)) return;
    const targetProfileId = profileId;
    setDeletingId(document.id); setError(""); setNotice("");
    try {
      await deleteMedicalDocument(targetProfileId, document.id);
      if (profileRef.current === targetProfileId) {
        setDocuments((current) => current?.filter((item) => item.id !== document.id) || []);
        setNotice(`${document.filename} deleted.`);
      }
    } catch (deleteError) {
      if (profileRef.current === targetProfileId) setError(deleteError.message || "We couldn't delete this document. Please try again.");
    } finally { setDeletingId(""); }
  }

  return (
    <PageLayout title="My documents" header={<ProfileHeader />}>
      <PageTitle lead="X-rays, lab results and letters, kept together and ready for a visit. Any file type up to 10 MB each."
        action={<Button ref={addButtonRef} onClick={chooseFiles} disabled={busy || !profileId}>
          Add documents{forName}
        </Button>}
        more={documents?.length > 0 && <MoreMenu id="documents-more" items={[{ label: "Attach documents to visit preparation", href: "/visit-prep" }]} />}>
        My documents
      </PageTitle>
      <input ref={inputRef} className="visually-hidden" type="file" multiple onChange={handleFiles} aria-label="Choose medical documents" tabIndex={-1} />

      <div
        className="medical-documents__drop-zone"
        data-dragging={dragging && !busy}
        onDragEnter={enterDropZone}
        onDragOver={overDropZone}
        onDragLeave={leaveDropZone}
        onDrop={dropFiles}
      >
        {dragging && !busy ? "Drop files here" : "Drag and drop files here"}
      </div>

      {/* After choosing files: their type and date, for every file in this upload. */}
      {pendingFiles && <InlinePanel id="document-details" title={pendingFiles.length === 1 ? "Details for 1 file" : `Details for ${pendingFiles.length} files`} onClose={() => setPendingFiles(null)} returnFocusTo={addButtonRef}>
        <ul className="medical-documents__pending">{pendingFiles.map((file, index) => <li key={`${file.name}-${index}`}>{file.name} <span className="text-muted">· {prettySize(file.size)}</span></li>)}</ul>
        <form onSubmit={uploadPending} className="form">
          <Input as="select" id="medical-document-type" label="Document type" value={documentType} onChange={(event) => setDocumentType(event.target.value)}>
            {DOCUMENT_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Input>
          <Input id="medical-document-date" label="Document date (if known)" type="date" min="1900-01-01" max="2100-12-31" value={documentDate} onChange={(event) => setDocumentDate(event.target.value)}
            hint="These details will be used for every file in this upload." />
          <div className="form-actions">
            <Button type="submit">{pendingFiles.length === 1 ? "Upload 1 file" : `Upload ${pendingFiles.length} files`}</Button>
            <Button variant="secondary" onClick={() => setPendingFiles(null)}>Cancel</Button>
          </div>
        </form>
      </InlinePanel>}

      <Card className="medical-documents" aria-labelledby="documents-heading">
        <div className="medical-documents__header">
          <div>
            <h2 id="documents-heading">{activeProfile?.isSelf ? "Your documents" : `${activeProfile?.fullName || "Profile"}'s documents`}</h2>
          </div>
        </div>
        {error && <Alert tone="danger" role="alert">{error}</Alert>}
        {notice && <p role="status" className="text-muted">{notice}</p>}
        {busy && <p className="text-muted progress-note" role="status">{uploadProgress ? `${uploadProgress}...` : "Uploading documents..."}</p>}
        {documents === null ? <DocumentsSkeleton label="Loading documents..." /> : documents.length ? <>
          <div className="medical-documents__filters" role="group" aria-label="Filter documents">
            <label className="field__label" htmlFor="filter-document-search">Search by file name</label>
            <input id="filter-document-search" className="input" type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
            <label className="field__label" htmlFor="filter-document-type">Filter by type</label>
            <select id="filter-document-type" className="input" value={filterType} onChange={(event) => setFilterType(event.target.value)}>
              <option value="">All types</option>
              {DOCUMENT_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <label className="field__label" htmlFor="filter-document-date-from">Document date from</label>
            <input id="filter-document-date-from" className="input" type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} />
            <label className="field__label" htmlFor="filter-document-date-to">Document date to</label>
            <input id="filter-document-date-to" className="input" type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} />
          </div>
          {visibleDocuments.length ? <ul className="medical-documents__list">{visibleDocuments.map((document) => (
            <li key={document.id} id={`document-${document.id}`} tabIndex={-1}>
              <div><strong>{document.filename}</strong><p className="text-muted">Uploaded {prettyDate(document.uploadedAt)} · {prettySize(document.size)}</p></div>
              <p>{DOCUMENT_TYPES.find(([value]) => value === (document.documentType || "other"))?.[1] || "Other"} · {dateLabel(document.documentDate)}</p>
              {PREVIEW_TYPES.has(document.mimeType) && <a href={medicalDocumentPreviewUrl(profileId, document.id)} target="_blank" rel="noopener noreferrer" className="button button--secondary">Preview</a>}
              <a href={medicalDocumentDownloadUrl(profileId, document.id)} className="button button--secondary">Download</a>
              <Button type="button" variant="danger-quiet" disabled={deletingId === document.id} onClick={() => handleDelete(document)}>{deletingId === document.id ? "Deleting..." : "Delete"}</Button>
              <DocumentMetadataEditor profileId={profileId} document={document} onSaved={handleMetadataSaved} />
            </li>
          ))}</ul> : <EmptyState title="No documents match these filters. Try another file name, type, or date range." action={<Button variant="secondary" onClick={() => { setSearch(""); setFilterType(""); setDateFrom(""); setDateTo(""); }}>Clear filters</Button>} />}
        </> : <EmptyState title="No documents added yet: upload medical files, so they are ready when this profile needs them." />}
      </Card>
    </PageLayout>
  );
}

MedicalDocumentsPage.requireSignIn = true;
