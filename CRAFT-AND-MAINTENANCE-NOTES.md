# HYPERCINEMA — Frontend maintenance notes

This revision focuses on maintainability and product consistency rather than adding decorative effects.

- Shared visual rules are grouped into `public/css/site-foundation.css` and `public/css/site-refinements.css`. Page-specific styles remain between those layers so the existing cascade is preserved.
- The service worker shell cache was versioned to refresh the consolidated stylesheets.
- Page descriptions and a single theme colour were added to the public pages.
- Removed a profile password form that only changed text in the browser and did not update the account password on the server.
- Removed the local `.env` file from the distributable project. Configure secrets in the hosting provider and use `.env.example` only as a template.
- `npm run check` now syntax-checks the server, route, service and browser JavaScript files.

These changes improve consistency and reduce misleading UI. They do not guarantee a result from third-party AI-detection services, and this project still needs live provider testing after deployment.
