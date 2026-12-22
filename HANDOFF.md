# HANDOFF: Sporthèque "Carnet de quart" (updated 22 Dec 2026)

Read this, then `.claude/skills/sportheque-checklist/SKILL.md` (the owner's rules and decisions). Static site, no build step.
Live: GitHub Pages (main) https://aeonchiron.github.io/sportheque-checklist/ · Netlify (server, accounts) https://sportheque-checklist.netlify.app/

## Rules that matter most
- Netlify deploys only when a commit message has `[netlify]`, and only when the owner asks (it costs credits).
- Push to main only when the owner asks. Before committing: `npm run sw`, then `npm test` (87 pass).
- Québec French, tutoiement, plain words. Never rank people or name them on what's missing. Prices in CAD.
- Screenshot every visible change (Playwright, deviceScaleFactor 2). Add a `js/updates.js` entry at each big update.

## Done (live on GitHub Pages, main = 961ebbb)
- The 4 intro videos are upscaled (1080/1440/2160, picked per screen). Phones, tablets and laptops were checked across 17 sizes.
- Emails are off (`CONFIG.emailAlerts: false`, `reportTo: ''`). Notes and reports reach supervisors in the app.
- The rabbit's ear is no longer cut at the top right on PC.
- Employee tutorial (Mode formation) is a practice shift (`startPractice()` in js/app.js). A few how-to bubbles come first,
  then the employee does the whole list alone. "Why" tips appear on 3 tasks. Then Terminer, send, and a home tour.
  Text types itself. The coach in the corner talks: `media/coach-1/2/3.mp4` (calm / explaining / cheerful, picked by tone).
- "Il manque un produit" is now inside Signaler and opens the supplies list. The separate employee tile is gone.
- Mode formation seeds only one special task (Félix, 9+ days out) and no weekly repeat. A test checks this.
- Fixed two canvas errors (negative arc radius in the confetti and in the water-glass bubbles).

## Checklist audit, batch 1 (22 Dec, this commit)
- Shared phone: a shift or report waiting offline is only sent by the account that made it (it used to be lost at the next person's sign-in).
- Server: supervisor sign-up always needs SUPERVISOR_CODE, and that code is never sent to the browser.
  Set a NEW SUPERVISOR_CODE before that deploy: the old one was public. A re-sent report is stored once. A password reset signs out the old phones.
  90-day photo cleanup runs daily, even with no new report.
- Supplies: "depuis" uses the local day, and the button works again after a network error. "Envoi du courriel" is gone.
- Lighter first load (two big rabbit drawings wait until needed). `dev-server.js` works on Windows.
- Batch 2: a double tap sends one report; a report made offline during a shift goes out by itself, once, with its photo.
  Played on a phone-size browser (real accounts, local server): start in 2 taps, check/uncheck, "Pas pu faire" + reason, photo report,
  close mid-shift, offline finish, "Hier en bref", open a problem + photo, mark fixed. Hours change and special task: checked on the server only.
- Batch 3: buttons are at least 44 px high (exceptions: the 7 week-day columns on a 320 px phone, the proportional day bar in La méthode).
  Checked: 28 days of zones and weekly tasks against js/manual.js, 5,520 odd-hour plans (time changes, New Year), holidays, "Hier en bref" by hand (4 shifts, 96 %),
  and 9 screens at 320, 430, 820 and 1440 px, light/dark, FR/EN: nothing cut off, no page errors. A shift of about 11 h or more gets one meal only.
- Batch 4: contrast fixed (axe: 0 on 6 screens per role, light/dark), README rewritten, GUIDE-SUPERVISEUR.md added (owner must fill in 3 blanks).
- NOT checked yet: removing a special task on screen, monthly totals by hand, a real screen reader, all English text, data backup and restore, a real iPhone.

## Tutorial, simpler (22 Dec)
- Practice shift: start, clock in, open a task, tap its steps, keep going; 2 "why" tips at most (owner's choice, replaces the "about 4" ask).
- Guide bar (`cue()` in startPractice): always names the next tap, or says to scroll down/up; a tap on it scrolls there. Works in task sheets and in Signaler.

## Unfinished
- Netlify: deploy asked by the owner on 22 Dec, with the commit "Big check-up". The owner must still set a new SUPERVISOR_CODE (the old one was public).
- The rabbit animation work is in a separate session (the owner works on it there). Don't redo it here.

## Known bugs / rough edges
- At 2560 px and 4K, the rabbit touches the daily message box by about 3 px. The text isn't covered.
- `/api/auth` answers 401 in the logs when nobody is logged in. This is expected, not an error.
- The owner's old email is still in git history (the repo is public). Rewriting history needs his OK.

## Asked by the owner, not done yet
- The cheerful talking loop on the final bravo: that bubble still shows the cheering-rabbit drawing.
