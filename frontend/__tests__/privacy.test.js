import { render, screen } from "@testing-library/react";
import PrivacyPolicy from "../pages/privacy";

describe("Privacy Policy Page", () => {
  test("shows the privacy policy title", () => {
    render(<PrivacyPolicy />);

    expect(
      screen.getByRole("heading", {
        name: "Privacy Policy",
      })
    ).toBeInTheDocument();
  });

  test("shows important privacy sections", () => {
    render(<PrivacyPolicy />);

    expect(
      screen.getByText("Information Nabad stores")
    ).toBeInTheDocument();

    expect(
      screen.getByText("How symptom information is used")
    ).toBeInTheDocument();

    expect(
      screen.getByText("Services Nabad uses")
    ).toBeInTheDocument();

    expect(
      screen.getByText("Logs and health information")
    ).toBeInTheDocument();

    expect(
      screen.getByText("Account security")
    ).toBeInTheDocument();

    expect(
      screen.getByText("Your choices and deleting your data")
    ).toBeInTheDocument();
  });

  test("says how long deleted account data can remain in encrypted backups", () => {
    const { container } = render(<PrivacyPolicy />);

    expect(container).toHaveTextContent(
      "Nabad keeps encrypted nightly backups of its database with Backblaze in the EU for up to about 35 days, so data from a deleted account can remain in those backups until they expire."
    );
  });

  test("shows the last updated date", () => {
    render(<PrivacyPolicy />);

    expect(
      screen.getByText(/December 1, 2026/)
    ).toBeInTheDocument();
  });

  test("explains how the AI in the symptom check uses the description", () => {
    const { container } = render(<PrivacyPolicy />);

    expect(screen.getByRole("heading", { name: "AI in the symptom check" })).toHaveAttribute("id", "ai-symptom-check");
    expect(container).toHaveTextContent("sent over an encrypted connection to Google's Gemini AI service to help assess urgency");
    expect(container).toHaveTextContent("your description is not sent to the AI");
    // SCRUM-279: the My health summary is now sent too, so "profile details" became name, email, date of birth.
    expect(container).toHaveTextContent("Your name, email, date of birth and account details are not sent with your description.");
    expect(container).toHaveTextContent("Nabad does not write your description or the AI's reply to its logs.");
    expect(container).not.toHaveTextContent("train AI");
    expect(container).not.toHaveTextContent("outside AI company");
    expect(screen.getByText("Google Gemini")).toBeInTheDocument();
  });

  test("explains how the health assistant and report review use the AI", () => {
    const { container } = render(<PrivacyPolicy />);

    expect(screen.getByRole("heading", { name: "AI in the health assistant" })).toHaveAttribute("id", "ai-health-assistant");
    expect(container).toHaveTextContent("any report you attach are sent over an encrypted connection to Google's Gemini AI service");
    expect(container).toHaveTextContent("Your name, email and profile details are not sent with your question.");
  });

  test("mentions the services Nabad uses", () => {
    render(<PrivacyPolicy />);

    expect(screen.getByText("Vercel")).toBeInTheDocument();
    expect(screen.getByText("Render")).toBeInTheDocument();
    expect(screen.getByText("MongoDB Atlas")).toBeInTheDocument();
    expect(screen.getByText("Brevo")).toBeInTheDocument();
    expect(screen.getByText("Google")).toBeInTheDocument();
    expect(screen.getByText("OpenStreetMap")).toBeInTheDocument();
    expect(screen.getByText("HeiGIT OpenRouteService").closest("li")).toHaveTextContent(
      "Nabad does not send your user ID, account details or health information."
    );
    expect(screen.getByText("Sentry")).toBeInTheDocument();
  });

  test("explains that error reports carry no personal or health information", () => {
    const { container } = render(<PrivacyPolicy />);

    expect(screen.getByRole("heading", { name: "Error reports" })).toHaveAttribute("id", "error-reports");
    expect(container).toHaveTextContent("Error reports never contain personal or health information.");
    expect(container).toHaveTextContent("It never includes your symptoms or other health information");
    expect(container).toHaveTextContent("Nabad does not record your screen or your clicks and typing for error reports.");
  });

  test("has a link back to the dashboard", () => {
    render(<PrivacyPolicy />);

    expect(
      screen.getByRole("link", {
        name: "Back to Dashboard",
      })
    ).toHaveAttribute("href", "/dashboard");
  });
});


test("explains anonymous counters and public-only offline caching", () => {
  const { container } = render(<PrivacyPolicy />);
  expect(screen.getByRole("heading", { name: "Anonymous usage statistics" })).toBeInTheDocument();
  expect(container).toHaveTextContent("kept for up to 90 days");
  expect(container).toHaveTextContent("how many have two-factor sign-in turned on, and how many care providers are listed. These are totals only.");
  expect(container).toHaveTextContent("does not cache your account pages, health records or API responses");
  expect(screen.getByRole("heading", { name: "Offline emergency help" })).toBeInTheDocument();
});

test("provider contribution privacy and deletion choices are explained", () => {
  render(<PrivacyPolicy />);
  expect(screen.getByRole("heading", { name: "Provider visit feedback and corrections" })).toBeInTheDocument();
  expect(screen.getByText(/Your note and incorrect-information reports are private/)).toBeInTheDocument();
});

test("says the care circle alert email never shows the level or health details", () => {
  const { container } = render(<PrivacyPolicy />);
  expect(container).toHaveTextContent("The email only asks them to contact you and to open Nabad: its subject and first line never say how urgent the check was or anything about your health.");
  expect(container).toHaveTextContent("How urgent the check was (urgent or emergency) and when it happened, in Nabad only");
});
