// Automated tests for the Help and FAQ page (/help).
import { render, screen, within } from "@testing-library/react";
import HelpPage, { QUESTIONS } from "../pages/help";
import { CONTACT_EMAIL, STATUS_PAGE_URL } from "../components/ui/PageLayout";

describe("Help and FAQ page", () => {
  test("has one h1, puts 140 first, and every question is a level-2 heading with its own anchor", () => {
    render(<HelpPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: "Help and FAQ" })).toBeInTheDocument();
    const emergency = screen.getByText("In an emergency, call 140 now.");
    for (const { id, question } of QUESTIONS) {
      const heading = screen.getByRole("heading", { level: 2, name: question });
      expect(heading).toHaveAttribute("id", id);
      expect(emergency.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(new Set(QUESTIONS.map(({ id }) => id)).size).toBe(QUESTIONS.length);
  });

  test("the list at the top links to every question on the page", () => {
    render(<HelpPage />);
    const index = screen.getByRole("navigation", { name: "Questions on this page" });
    expect(within(index).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(QUESTIONS.map(({ id }) => `#${id}`));
    for (const { id } of QUESTIONS) expect(document.getElementById(id)).not.toBeNull();
  });

  test("says Nabad is not a doctor and gives 140 as a phone link", () => {
    const { container } = render(<HelpPage />);
    expect(container).toHaveTextContent("Nabad gives guidance, not a diagnosis.");
    expect(within(document.getElementById("emergency").parentElement).getByRole("link", { name: "140" })).toHaveAttribute("href", "tel:140");
  });

  test("explains that the rules go first and the AI can raise the level but never lower it", () => {
    render(<HelpPage />);
    const answer = screen.getByRole("region", { name: "How does Nabad decide how urgent my symptoms are?" });
    expect(answer).toHaveTextContent("safety rules always go first");
    expect(answer).toHaveTextContent("It can make the result more urgent, but never less urgent than the rules.");
    expect(answer).toHaveTextContent("If the rules find an emergency, you get the result straight away.");
  });

  test("says what is sent to the AI and what never is", () => {
    render(<HelpPage />);
    const answer = screen.getByRole("region", { name: "What is sent to the AI service, and what is never sent?" });
    expect(answer).toHaveTextContent("Never sent: your name, email address, date of birth (only an age) or account details.");
    expect(answer).toHaveTextContent("when the safety rules find an emergency, nothing is sent to the AI at all");
  });

  test("says emergencies are never limited", () => {
    render(<HelpPage />);
    const answer = screen.getByRole("region", { name: /daily limit/ });
    expect(answer).toHaveTextContent("Emergencies are never limited or counted");
    expect(answer).toHaveTextContent("the symptom check still works");
  });

  test("explains the sign-in lock: 5 wrong passwords, 15 minutes, never more than an hour, cleared by a reset", () => {
    render(<HelpPage />);
    const answer = screen.getByRole("region", { name: "Why can't I sign in? Why is my account locked?" });
    expect(answer).toHaveTextContent("After 5 wrong passwords in a row, Nabad pauses password sign-in to your account for 15 minutes");
    expect(answer).toHaveTextContent("never longer than an hour");
    expect(within(answer).getByRole("link", { name: "Resetting your password" })).toHaveAttribute("href", "/forgot-password");
  });

  test("explains two-factor sign-in, account deletion and why Nabad is in English", () => {
    render(<HelpPage />);
    expect(screen.getByRole("region", { name: "How do I turn on two-factor sign-in?" })).toHaveTextContent("Set up two-factor authentication");
    expect(screen.getByRole("region", { name: "How do I delete my account and my data?" })).toHaveTextContent("type DELETE");
    expect(screen.getByRole("region", { name: "Why is Nabad only in English?" })).toHaveTextContent("recognise English words only");
  });

  test("links the team's email, the Contact page and the status page (in a new tab)", () => {
    render(<HelpPage />);
    const answer = screen.getByRole("region", { name: /report a problem/ });
    expect(within(answer).getByRole("link", { name: CONTACT_EMAIL })).toHaveAttribute("href", `mailto:${CONTACT_EMAIL}`);
    expect(within(answer).getByRole("link", { name: "Contact page" })).toHaveAttribute("href", "/contact");
    const status = within(answer).getByRole("link", { name: "status page" });
    expect(status).toHaveAttribute("href", STATUS_PAGE_URL);
    expect(status).toHaveAttribute("target", "_blank");
    expect(status).toHaveAttribute("rel", "noopener noreferrer");
  });
});
