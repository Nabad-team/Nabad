import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import MedicalDocumentsPage from "../pages/medical-documents";
import { ActiveProfileProvider } from "../context/ActiveProfileContext";
import { getMyProfile, addLinkedProfile } from "../lib/profileApi";
import * as fakeProfileApi from "../test-utils/fakeProfileApi";
import { deleteMedicalDocument, getMedicalDocuments, updateMedicalDocumentMetadata, uploadMedicalDocument } from "../lib/medicalDocumentApi";
import { NOTIFICATIONS_CHANGED } from "../lib/notificationApi";

jest.mock("../lib/profileApi", () => require("../test-utils/fakeProfileApi"));
jest.mock("../lib/medicalDocumentApi", () => ({
  getMedicalDocuments: jest.fn(),
  deleteMedicalDocument: jest.fn(),
  uploadMedicalDocument: jest.fn(),
  updateMedicalDocumentMetadata: jest.fn(),
  medicalDocumentDownloadUrl: (profileId, id) => `/api/medical-documents/${id}/download?profileId=${profileId}`,
  medicalDocumentPreviewUrl: (profileId, id) => `/api/medical-documents/${id}/preview?profileId=${profileId}`,
}));
let mockStatus = "signedIn";
jest.mock("../components/SessionTimeout", () => ({
  ...jest.requireActual("../components/SessionTimeout"),
  useSessionStatus: () => mockStatus,
  useSignedIn: () => mockStatus === "signedIn",
}));

function renderPage() {
  return render(<ActiveProfileProvider><MedicalDocumentsPage /></ActiveProfileProvider>);
}

describe("Medical documents page", () => {
  beforeEach(() => {
    localStorage.clear();
    fakeProfileApi.resetFakeProfiles();
    getMedicalDocuments.mockReset().mockResolvedValue({ documents: [] });
    deleteMedicalDocument.mockReset();
    uploadMedicalDocument.mockReset();
    updateMedicalDocumentMetadata.mockReset();
    mockStatus = "signedIn";
  });

  test("loads documents for the active profile and shows a helpful empty state", async () => {
    renderPage();
    expect(await screen.findByText(/No documents added yet/)).toBeInTheDocument();
    expect(getMedicalDocuments).toHaveBeenCalledWith("self");
    // Data first: no upload form until files are chosen. Add documents is in the header row only.
    expect(screen.getAllByRole("button", { name: "Add documents" })).toHaveLength(1);
    expect(screen.queryByLabelText("Document type")).not.toBeInTheDocument();
    expect(screen.getByText(/Any file type up to 10 MB each/)).toBeInTheDocument();
  });

  test("highlights file drags without flickering over child elements and stages dropped files", async () => {
    renderPage();
    await screen.findByText(/No documents added yet/);
    const zone = screen.getByText("Drag and drop files here");
    fireEvent.dragEnter(zone, { dataTransfer: { types: ["text/plain"] } });
    expect(zone).toHaveAttribute("data-dragging", "false");

    const file = new File(["Example report"], "example.txt", { type: "text/plain" });
    const dataTransfer = { types: ["Files"], files: [file] };
    fireEvent.dragEnter(zone, { dataTransfer });
    fireEvent.dragEnter(zone, { dataTransfer });
    fireEvent.dragLeave(zone, { dataTransfer });
    expect(zone).toHaveAttribute("data-dragging", "true");
    fireEvent.drop(zone, { dataTransfer });

    expect(zone).toHaveAttribute("data-dragging", "false");
    expect(await screen.findByText("example.txt")).toBeInTheDocument();
    expect(screen.getByLabelText("Document type")).toHaveFocus();
    expect(uploadMedicalDocument).not.toHaveBeenCalled();
  });

  test("uploads a selected PDF and displays the returned document", async () => {
    const notificationChanged = jest.fn();
    window.addEventListener(NOTIFICATIONS_CHANGED, notificationChanged);
    uploadMedicalDocument.mockResolvedValue({ document: { id: "doc-1", filename: "blood-test.pdf", mimeType: "application/pdf", documentType: "lab", documentDate: "2026-10-10", size: 2048, uploadedAt: "2026-10-12T10:00:00.000Z" } });
    renderPage();
    await screen.findByText(/No documents added yet/);
    const file = new File(["%PDF-1.4 test"], "blood-test.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("Choose medical documents"), { target: { files: [file] } });
    // Type and date are asked after the files are chosen, in a panel that takes focus.
    const panel = await screen.findByRole("region", { name: "Details for 1 file" });
    expect(within(panel).getByText("blood-test.pdf")).toBeInTheDocument();
    expect(screen.getByLabelText("Document type")).toHaveFocus();
    expect(uploadMedicalDocument).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Document type"), { target: { value: "lab" } });
    fireEvent.change(screen.getByLabelText("Document date (if known)"), { target: { value: "2026-10-10" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Upload 1 file" }));
    expect(await screen.findByRole("link", { name: "Download" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Details for 1 file" })).not.toBeInTheDocument();
    expect(uploadMedicalDocument).toHaveBeenCalledWith("self", expect.objectContaining({ filename: "blood-test.pdf", mimeType: "application/pdf", data: expect.any(String) }), { documentType: "lab", documentDate: "2026-10-10" });
    expect(screen.getByRole("link", { name: "Download" })).toHaveAttribute("href", "/api/medical-documents/doc-1/download?profileId=self");
    expect(screen.getByRole("link", { name: "Preview" })).toHaveAttribute("href", "/api/medical-documents/doc-1/preview?profileId=self");
    expect(screen.getByRole("link", { name: "Preview" })).toHaveAttribute("target", "_blank");
    expect(await screen.findByRole("status")).toHaveTextContent("Document uploaded.");
    expect(notificationChanged).toHaveBeenCalledTimes(1);
    window.removeEventListener(NOTIFICATIONS_CHANGED, notificationChanged);
  });

  test("uploads a DICOM X-ray file even when the browser does not identify its MIME type", async () => {
    uploadMedicalDocument.mockResolvedValue({ document: { id: "doc-dcm", filename: "scan.dcm", size: 12, uploadedAt: "2026-10-12T10:00:00.000Z" } });
    renderPage();
    await screen.findByText(/No documents added yet/);
    const file = new File(["dicom data"], "scan.dcm", { type: "" });
    fireEvent.change(screen.getByLabelText("Choose medical documents"), { target: { files: [file] } });
    fireEvent.click(await screen.findByRole("button", { name: "Upload 1 file" }));
    expect(await screen.findByRole("link", { name: "Download" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Preview" })).not.toBeInTheDocument();
    expect(uploadMedicalDocument).toHaveBeenCalledWith("self", expect.objectContaining({ filename: "scan.dcm", mimeType: "application/octet-stream" }), { documentType: "other", documentDate: "" });
  });

  test("loads the linked profile's documents when that profile is active", async () => {
    const child = await addLinkedProfile({ fullName: "Sami Haddad", dateOfBirth: "2018-04-02", relationship: "child" });
    localStorage.setItem("nabad-active-profile-id", child.id);
    getMedicalDocuments.mockResolvedValue({ documents: [{ id: "child-doc", filename: "child-xray.png", mimeType: "image/png", size: 1024, uploadedAt: "2026-10-12T10:00:00.000Z" }] });
    renderPage();
    expect(await screen.findByRole("heading", { name: "Sami Haddad's documents" })).toBeInTheDocument();
    expect(await screen.findByText("child-xray.png")).toBeInTheDocument();
    await waitFor(() => expect(getMedicalDocuments).toHaveBeenCalledWith(child.id));
  });

  test("filters documents by type and clinical date range", async () => {
    getMedicalDocuments.mockResolvedValue({ documents: [
      { id: "doc-lab", filename: "blood-test.pdf", documentType: "lab", documentDate: "2026-10-12", size: 100, uploadedAt: "2026-10-13T10:00:00.000Z" },
      { id: "doc-image", filename: "xray.png", documentType: "imaging", documentDate: "2026-08-02", size: 100, uploadedAt: "2026-10-14T10:00:00.000Z" },
      { id: "doc-old-lab", filename: "old-test.pdf", documentType: "lab", documentDate: "2026-05-10", size: 100, uploadedAt: "2026-10-15T10:00:00.000Z" },
    ] });
    renderPage();
    expect(await screen.findByText("blood-test.pdf")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Filter by type"), { target: { value: "lab" } });
    fireEvent.change(screen.getByLabelText("Document date from"), { target: { value: "2026-10-01" } });
    expect(screen.getByText("blood-test.pdf")).toBeInTheDocument();
    expect(screen.queryByText("xray.png")).not.toBeInTheDocument();
    expect(screen.queryByText("old-test.pdf")).not.toBeInTheDocument();
  });

  test("updates type and clinical date for an existing document", async () => {
    const savedDocument = { id: "old-doc", filename: "old-scan.dcm", documentType: "other", documentDate: "", size: 500, uploadedAt: "2026-10-12T10:00:00.000Z" };
    getMedicalDocuments.mockResolvedValue({ documents: [savedDocument] });
    updateMedicalDocumentMetadata.mockResolvedValue({ ...savedDocument, documentType: "imaging", documentDate: "2026-09-01" });
    renderPage();
    expect(await screen.findByText("old-scan.dcm")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Edit type or date"));
    fireEvent.change(document.getElementById("edit-document-type-old-doc"), { target: { value: "imaging" } });
    fireEvent.change(document.getElementById("edit-document-date-old-doc"), { target: { value: "2026-09-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Document details saved.");
    expect(updateMedicalDocumentMetadata).toHaveBeenCalledWith("self", "old-doc", { documentType: "imaging", documentDate: "2026-09-01" });
  });

  test("asks for confirmation and removes the document after deletion succeeds", async () => {
    const savedDocument = { id: "doc-delete", filename: "mistaken-upload.pdf", documentType: "other", documentDate: "", size: 500, uploadedAt: "2026-10-12T10:00:00.000Z" };
    getMedicalDocuments.mockResolvedValue({ documents: [savedDocument] });
    deleteMedicalDocument.mockResolvedValue(undefined);
    const confirm = jest.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    renderPage();
    expect(await screen.findByText("mistaken-upload.pdf")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(deleteMedicalDocument).not.toHaveBeenCalled();
    expect(screen.getByText("mistaken-upload.pdf")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("status")).toHaveTextContent("mistaken-upload.pdf deleted.");
    expect(deleteMedicalDocument).toHaveBeenCalledWith("self", "doc-delete");
    expect(screen.queryByText("mistaken-upload.pdf")).not.toBeInTheDocument();
    confirm.mockRestore();
  });
});

describe("My documents: choosing files first", () => {
  beforeEach(() => {
    localStorage.clear();
    fakeProfileApi.resetFakeProfiles();
    getMedicalDocuments.mockReset().mockResolvedValue({ documents: [] });
    uploadMedicalDocument.mockReset();
    mockStatus = "signedIn";
  });

  test("Cancel closes the details panel without uploading and returns focus to Add documents", async () => {
    renderPage();
    await screen.findByText(/No documents added yet/);
    const add = screen.getAllByRole("button", { name: "Add documents" })[0];
    add.focus();
    fireEvent.change(screen.getByLabelText("Choose medical documents"), { target: { files: [new File(["a"], "a.pdf"), new File(["b"], "b.pdf")] } });
    const panel = await screen.findByRole("region", { name: "Details for 2 files" });
    fireEvent.click(within(panel).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(add).toHaveFocus());
    expect(screen.queryByRole("region", { name: "Details for 2 files" })).not.toBeInTheDocument();
    expect(uploadMedicalDocument).not.toHaveBeenCalled();
  });

  test("Escape closes the details panel", async () => {
    renderPage();
    await screen.findByText(/No documents added yet/);
    fireEvent.change(screen.getByLabelText("Choose medical documents"), { target: { files: [new File(["a"], "a.pdf")] } });
    const panel = await screen.findByRole("region", { name: "Details for 1 file" });
    fireEvent.keyDown(within(panel).getByLabelText("Document type"), { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Details for 1 file" })).not.toBeInTheDocument();
  });

  test("checks the files before asking for details", async () => {
    renderPage();
    await screen.findByText(/No documents added yet/);
    fireEvent.change(screen.getByLabelText("Choose medical documents"), { target: { files: [new File([], "empty.pdf")] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("empty.pdf is empty.");
    expect(screen.queryByRole("region", { name: /Details for/ })).not.toBeInTheDocument();
  });
});
