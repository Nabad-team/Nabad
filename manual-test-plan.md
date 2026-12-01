# Manual release test plan

Run these checks in staging before each release. Record build/commit, browser and device, tester, date, result, and any defect ID for every case. Use test accounts and synthetic health details only. Confirm email links arrive in the staging mailbox. Do not use real patient data.

## Signup and account access

1. Sign up with a new valid email, a name, and a passphrase of at least 15 characters (for example "my cat sleeps on the sofa"; no mix of character types is needed). Paste it in and use Show password to check it. Confirm the checklist ticks off as you type, the account is created, and the user lands on onboarding.
2. Complete each onboarding step, use Back, then finish. Confirm the dashboard appears. Repeat using Skip.
3. Try invalid email, missing fields, an already registered email, and passwords that are: shorter than 15 characters (try exactly 14, such as "fourteen chars"), common ("passwordpassword"), containing your name, your email name or "Nabad", known from a data leak (only with PWNED_PASSWORDS_CHECK on), and very long (37 Arabic letters). Confirm each shows its own plain message (never the browser's "match the requested format") and no account is created.
4. Log out or use a private browser and sign in with the correct password. Confirm access to the dashboard. Try a wrong password and an unknown email; confirm the same generic credential error.
5. Submit five incorrect passwords for a test account. Confirm temporary lockout, then verify a correct password cannot bypass it until the lock expires.
6. Confirm the auth cookie is HttpOnly, Secure in production, SameSite=Lax, and expires as configured. Confirm unauthenticated requests to protected API routes are rejected.

## Email verification

1. Sign up with a new address. Confirm a "Verify your Nabad email" message arrives in the staging mailbox with a link to `/verify-email?token=...` and that the dashboard shows the "Please verify your email" banner.
2. Open the link (also try it on a different browser or device where you are not signed in). Confirm "Your email is verified" appears, and that the dashboard banner is gone after reloading.
3. Open the same link again. Confirm it is rejected as invalid or expired and nothing changes.
4. On a new unverified account, select Resend verification email twice within a minute. Confirm the second attempt asks you to wait, and that after a minute a new email arrives. Confirm the older link no longer works and the newest one does.
5. Edit one character of a link's token, and remove the token from the address. Confirm both show a plain error and the account stays unverified.
6. Confirm a Google sign-in account never shows the banner, and that completing a password reset or entering an emailed 2FA code also clears it.

## Emergency contact

1. On Profile with no contact saved, add a name and a Lebanese phone number. Confirm it shows with Edit contact and Remove contact buttons and survives a page reload.
2. Select Edit contact. Confirm the form is pre-filled. Change both fields, save, and confirm the new values show and survive a reload. Repeat, but select Cancel, and confirm nothing changed.
3. While editing, enter an invalid phone ("abc") and an empty name. Confirm each shows a plain message, the typed values stay in the form, and the saved contact is unchanged after a reload.
4. Select Remove contact, then Keep contact. Confirm the contact is still there. Select Remove contact, then Yes, remove. Confirm the add form returns empty and the contact is gone after a reload.
5. Add a new contact after removing one. Confirm it saves normally.

## Password recovery

1. Request a reset for a registered staging user. Confirm a reset email arrives with a one-hour link.
2. Request a reset for an unknown address. Confirm the page displays the same generic response and does not reveal account existence.
3. Open a valid link, set a new password, and sign in with it. Confirm the previous password no longer works.
4. Try an expired, modified, and already-used link, plus passwords that are too short, common, contain the account's name or email name, or are too long. Confirm each is rejected with a plain message and can’t change the account password, and that a valid link still works afterwards.
5. Sign in as a user created before the 12-character rule with their old shorter password. Confirm they can still sign in and are not asked to change it.

## Two-factor authentication

1. Sign in, open Profile → Account security, and begin setup. Confirm a 6-digit code is emailed to the account address.
2. Submit an incorrect code. Confirm setup remains disabled. Submit the valid code and confirm 2FA becomes enabled.
3. Sign out and sign back in. Confirm password alone does not create a session and a valid emailed code completes login.
4. Confirm each 2FA code expires after 10 minutes, succeeds only once, and cannot be reused after successful verification.
5. Enter an incorrect code five times. Confirm the current code is cancelled and a new code is required.
6. Request a replacement code twice within 60 seconds. Confirm the second request is rejected with a retry message. After 60 seconds, confirm a new code can be requested.
7. Disable 2FA with the correct password. Confirm subsequent sign-in no longer prompts for a code.

## Google sign-in

1. From the login page, select Continue with Google and choose a Google account.
2. Confirm the OAuth callback creates or links the Nabad account using the verified Google identity and signs the user in.
3. Confirm the OAuth state is required and an invalid state cannot complete sign-in.
4. For an account with 2FA enabled, confirm Google sign-in still requires the Nabad email verification code before a session is issued.

## Triage and emergency routing — release gate

There is one triage engine: the safety rules in `backend/src/triage/urgency.js` set the minimum level, and the optional AI model (`triage/ai/`, turned on by the `LLM_*` variables) can only raise it. The only triage page is Dashboard → Type / Speak (`/symptoms`).

1. A signed-in user can submit a symptom description on `/symptoms` and receives an urgency level, how soon to get care and a plain-language explanation, never a diagnosis.
2. An unauthenticated request to `/api/triage/ai-assess` returns 401. `/api/triage/assess` and `/api/triage/emergency-route` (retired) return 404.
3. "Chest pain and trouble breathing" returns Emergency straight away, with no follow-up questions, a call-140 link and, if one is saved, the user's emergency contact.
4. "Runny nose and sneezing" returns a routine result with self-care guidance; urgent and soon results never show self-care.
5. Empty, non-text, and overlong symptom descriptions are rejected with clear validation messages.
6. The AI notice shows under the symptom box, and "How this works" opens the "AI in the symptom check" section of the privacy policy. Check it is still true for the model set on Render.
7. SCRUM-279, My health: with a pregnancy, an age over 65 or a long-term condition saved in My health, "runny nose" returns "See a doctor soon", the explanation lists it under "From My health:", and the pregnant / age / long-term illness question is not asked. With age and "not pregnant" saved and no condition, that question asks only about a long-term illness or weak immune system. A check for a linked profile (for example a baby under 3 months) uses that person's My health, never the account owner's.
8. SCRUM-280, adaptive follow-up questions (AI on): "I have a fever" shows one question at a time with "Question 1 of at most 3", and each answer brings the next question or the final result; there are never more than 3 rounds, and "Skip to my result" (or "See my result now" when the result so far is urgent) ends them. No result shows until the questions are done or skipped; an emergency shows at once. "Headache" always asks whether it started suddenly and is the worst ever, even when the AI is confident. Answering "Yes" to "short of breath even while resting" gives Emergency at once with no more questions. With the AI off (or unavailable), all the questions show at once, as before.

Do not approve a release containing triage or routing changes while any corresponding scenario is blocked or failing.
