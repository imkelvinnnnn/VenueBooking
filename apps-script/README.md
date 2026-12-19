# Enable recurring series in Venue Desk

Deploy the Apps Script changes before publishing the updated admin page. The page uses two new commands so an older server cannot accidentally create weekly bookings when you select every two or three weeks.

1. Open the Apps Script project that serves the URL in `admin.js`. Keep your current `Code.gs` and its settings. Add a script file named `BookingSeries` and paste in the contents of [BookingSeries.gs](BookingSeries.gs).
2. Find `function adminRpc_(d)` in `Code.gs`. Inside its existing `switch (d.command)`, insert these two cases alongside `case 'editBooking'`. They use the existing session check and `const p = d.payload || {}`. Leave the public `doPost` and `doGet` handlers unchanged.

   ```js
   case 'getBookingSeries': return getBookingSeries_(p);
   case 'saveBookingSeries': return saveBookingSeries_(p);
   ```

3. Check that the **Bookings** sheet has `bookingType` in O1 and columns P through R are unused. The first series save adds `seriesId`, `seriesDate` and `seriesRule` there. Existing values in A through O and the existing booking column list keep their positions. The Apps Script project and spreadsheet should both use **Asia/Kuala_Lumpur**.
4. Save, then choose **Deploy → Manage deployments → Edit → New version → Deploy** on the existing web app to keep the URL. Publish `admin.html`, `admin.js` and `admin.css` together.

This extension uses the existing backend helpers for validation, locking, venue blocks, booking rows and Calendar descriptions. It was checked against the saved 26 November 2026 backend. The previous `createRecurringBookings` command can stay in place for older clients.

## How edits work

- **Repeat every (weeks)** starts at 1. The first matching weekday on or after the start date anchors the interval. The until date is included when it matches. The limit is 104 scheduled dates.
- **Edit one** changes only that occurrence. **Edit series** updates upcoming occurrences. Changing just the end date preserves individual changes and skipped dates. Shortening the schedule marks removed bookings rejected and removes their Calendar events. Series changes do not send individual emails or WhatsApp messages.
- For older bookings, review the checklist of matches before saving. Only checked bookings are linked. Older bookings with different details stay separate. The first and last selected dates define the previous weekly schedule.
- Creation skips blocked or conflicting dates. A conflict on a series edit stops the edit before any events change. Keep full rows together when sorting the sheet. One member stores the shared rule in R, even if that member has since been rejected.

## Quick check in a test calendar

Create a Sunday booking from 1 January to 17 February 2030 with an interval of 2. Expect 6 and 20 January, then 3 and 17 February. Change the interval to 3 and extend through 10 March. Expect 6 and 27 January, 17 February and 10 March. Shorten the end date to 28 February and confirm only 10 March is removed. Check both the sheet and Calendar.
