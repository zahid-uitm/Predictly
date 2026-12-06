# "Continue with Google" (Android)

Owners can sign in with their Google account as well as with email and password.

## How it works

1. The app opens Google's account picker on the phone, using `@react-native-google-signin/google-signin`.
2. Google gives the app an **ID token**, a signed statement of who the owner is. The app sends it to `POST /auth/google`.
3. The API checks the token itself (`backend/app/core/google.py`):
   - it is signed with one of Google's published keys;
   - it was issued by Google;
   - it was made for our Web OAuth client (the *audience*);
   - it has not expired;
   - its email address is verified by Google.
4. The API then signs the owner in:
   - **Existing account with that email:** that account is signed in.
   - **New email:** the app asks for the business name once, then the account is created. It has no password and can only be entered with Google.

The library has native code, so it does **not** work in Expo Go. You need a development build of the app (an APK you install). In Expo Go and on the web the Google button is hidden, and everything else works as before.

Google sign-in stays turned off until both of these are set:
- `PREDICTLY_GOOGLE_CLIENT_IDS` on the server;
- `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` in the app.

## One-time setup

The `npx` commands are run through `cmd /c` because `fnm exec` cannot start `npx` directly on Windows.

### 1. Build the development app (gives the SHA-1 fingerprint Google needs)

Run these from the `mobile` folder:

```powershell
fnm exec --using=22 cmd /c "npx eas-cli@latest build --profile development --platform android"
```

- The first time, EAS asks to create the project on expo.dev and to generate an Android keystore. Answer yes to both.
- The build runs in Expo's cloud and takes about 10–20 minutes.
- When it finishes, it prints a link and a QR code for the APK.

Then show the keystore's fingerprint:

```powershell
fnm exec --using=22 cmd /c "npx eas-cli@latest credentials --platform android"
```

Choose the `development` profile and note the **SHA1 Fingerprint**.

### 2. Google Cloud Console

Go to <https://console.cloud.google.com>.

1. **Create a project**, for example "Predictly".
2. **Set up the consent screen:** open *Google Auth Platform* → *Branding* (or *OAuth consent screen*).
   - App name: Predictly.
   - User type: **External**.
   - Publishing status can stay **Testing**. Under *Audience* → *Test users*, add every Gmail address that should be able to sign in.
3. **Create the Web client:** *Clients* → *Create client* → **Web application**.
   - Name: "Predictly server".
   - No URIs are needed.
   - Copy the **Client ID**. It ends in `.apps.googleusercontent.com`.
4. **Create the Android client:** *Clients* → *Create client* → **Android**.
   - Package name: `com.predictly.app`
   - SHA-1: the fingerprint from step 1.
   - You will not use this client's ID anywhere. Google only needs it to exist.

### 3. Tell the server and the app about the Web client ID

Use the same Web client ID in both places.

**Server:** in the project's `.env`, the one Docker Compose reads, add:

```
PREDICTLY_GOOGLE_CLIENT_IDS=["<web client id>"]
```

Then restart the API:

```powershell
docker compose up -d
```

**App:** create `mobile/.env.local` with:

```
EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=<web client id>
```

### 4. Run it on the phone

1. Install the APK from step 1 on the phone: open the build link on the phone and allow installing from that source.
2. Start the dev server from the `mobile` folder:

   ```powershell
   fnm exec --using=22 node node_modules/expo/bin/cli start --dev-client --lan
   ```

3. Open the **Predictly** app you installed, not Expo Go. It finds the dev server on your Wi-Fi, or you can scan the QR code.
4. The login and sign-up screens now show **Continue with Google**.

You only need to rebuild the APK when native code changes, for example when a library with native code is added. Normal code changes reload over Wi-Fi, just as they do in Expo Go.

## Troubleshooting

- **The button does not show:**
  - You are in Expo Go, or on the web.
  - Or `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` is missing. Restart the dev server after editing `.env.local`.
- **The picker closes straight away, or you get a "DEVELOPER_ERROR":**
  - The Android client's package name or SHA-1 does not match the build.
  - Or the Web client ID in `.env.local` is wrong.
- **"Google sign-in is not set up yet":** `PREDICTLY_GOOGLE_CLIENT_IDS` is not set on the server, or the API was not restarted after setting it.
- **"could not be checked":** the server's client ID is different from the app's.
- **Your account cannot sign in while the app is in Testing:** add the Gmail address as a test user (step 2).
- **iPhone:** not set up. It needs an Apple Developer account, an iOS OAuth client, and the library's config plugin with `iosUrlScheme` in `app.json`.
