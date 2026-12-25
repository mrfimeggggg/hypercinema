# HYPERCINEMA — Frontend maintenance update

Shared styling is now organized into two files:
- `public/css/site-foundation.css` contains the base, component and signature rules in their original cascade order.
- `public/css/site-refinements.css` contains the final responsive and accessibility refinements.

Page-specific stylesheets load between these shared layers. This keeps the original visual order while reducing repeated shared stylesheet requests. The service-worker cache was updated to the new shell version.

The profile no longer displays a password-change form that only changed local browser text and did not update the server account. The local `.env` file was removed from the distributable archive; configure production secrets in the hosting dashboard.

Run `npm run check` to syntax-check the JavaScript files. A successful syntax check does not replace live testing of the database, payment provider, catalogue APIs or streaming sources.
