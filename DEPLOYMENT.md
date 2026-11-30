# DSASMS Deployment & Operations Guide

## 1. Prerequisites
- Node.js 20+
- Firebase CLI (`npm install -g firebase-tools`)
- Verified Firebase Project configured in `firebase-applet-config.json`

## 2. Authentication Configuration
- Google Sign-In is enabled via Firebase Authentication.
- To enable Email/Password authentication in production:
  1. Open Firebase Console -> **Authentication** -> **Sign-in method**.
  2. Enable **Email/Password** and **Email verification** enforcement.
- **First Administrator Setup**:
  - Do not hardcode credentials or passwords.
  - Sign in with the primary administrator Google account configured in `firestore.rules` (`isBootstrappedAdmin()`), or promote a verified user by creating `/admins/{uid}` and updating `/users/{uid}.role = 'ADMIN'` via Firebase Console or an existing administrator.

## 3. Local Development Commands
```bash
npm install
npm run dev          # Starts Vite dev server on port 3000
npm test             # Runs deterministic Vitest reconciliation & rules suite
npm run lint         # TypeScript type-checking
npx eslint firestore.rules
```

## 4. Production Build & Firebase Deployment Commands
```bash
npm run build
firebase login
firebase use <your-project-id>
firebase deploy --only firestore:rules,firestore:indexes,hosting
# Optional Cloud Functions deployment (requires Blaze plan):
cd functions && npm install && npm run build && cd ..
firebase deploy --only functions
```
