# Films with Friends Web

The browser client for Films with Friends. It shares the production Firebase project, Google sign-in accounts, Firestore data, and invite-email function with the Android and iOS apps.

## Local configuration

1. Register a **Web app** in Firebase project `films-with-friends-app`.
2. Copy `.env.example` to `.env` and fill in the public Firebase Web configuration and the existing TMDB **v3 API Key**. Do not use the TMDB API Read Access Token.
3. In Firebase Authentication, allow the local and production domains used by this web app.
4. Run `npm run dev`.

The Firebase values identify a client application; they are intentionally bundled into a web app. Do not place server secrets, Firebase Admin credentials, or the Resend key in `.env`.

## Firebase Hosting

This follows the same structure as the woodworking portfolio:

- Firebase Hosting serves the built `dist/` directory.
- Cloudflare remains the DNS provider for the custom domain.
- Every browser route rewrites to `index.html`.
- Security and long-lived cache headers are defined in `firebase.json`.
- `/.well-known/assetlinks.json` is served directly to preserve the existing Android App Link association once the custom domain is moved to Firebase Hosting.

Build first, then deploy only this site:

```sh
npm run build
firebase deploy --only hosting --project films-with-friends-app
```

Do not deploy Firestore rules or Cloud Functions from this repository.
