# Usability walkthrough for the final presentation

This is an engineering walkthrough of the three tasks in the Nabad usability
test kit. It was run in Chromium at 375 CSS pixels against a disposable local
instance with the synthetic Maya Example account. The baseline was `ea17b62`.
No participant sessions, timings, quotes or ease ratings were collected.

| Task | Engineering observation | Change |
| --- | --- | --- |
| Symptom check | The kit's sample sore throat and fever opened a follow-up. Skipping to the result moved focus to the urgency heading and exposed how soon to seek care. | No change from this walkthrough. |
| Find care | Applying the Beirut city filter returned results, but the phone filter panel stayed open above them. A provider detail page could be opened from the results. | Close the phone panel on search, keep focus on the search action and update a persistent results-count live region. |
| Add medicine | The schedule field mentioned the calendar, with no pointer to the separate reminder setup. Adding a reminder left focus on the Add reminder time button. The synthetic medication could be saved with a 20:00 reminder. | Point from the schedule hint to daily reminders and focus the new time field immediately after adding it. |

The follow-up browser run confirmed that Find care closed its filter panel,
adding a reminder moved focus to the time control, and the synthetic 20:00
reminder saved successfully. The affected frontend suites passed 46 tests.

The participant study remains pending. Use the kit's consent, task and results
tables for three to five first-time users and record anonymized observations
before presenting participant findings.
