/**
 * "Continue with Google" on Android.
 *
 * The Google sign-in library has native code, so it only exists in a development or release build of the app,
 * not in Expo Go. We check for its native module before loading it, so Expo Go and the web simply hide the
 * button instead of crashing. The Web client ID (EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID) is the audience of the ID
 * token; the server accepts only tokens for that client (PREDICTLY_GOOGLE_CLIENT_IDS).
 */
import { Platform, TurboModuleRegistry } from 'react-native';

const WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? '';

export const googleSignInAvailable: boolean =
  Platform.OS === 'android' && WEB_CLIENT_ID.length > 0 && TurboModuleRegistry.get('RNGoogleSignin') != null;

let configured = false;

/** Opens Google's account picker. Returns the ID token, or null if the owner backed out. */
export async function getGoogleIdToken(): Promise<string | null> {
  // Loaded lazily: importing the library without its native module throws.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const lib = require('@react-native-google-signin/google-signin') as typeof import('@react-native-google-signin/google-signin');
  const { GoogleSignin, isSuccessResponse, isErrorWithCode, statusCodes } = lib;
  if (!configured) {
    GoogleSignin.configure({ webClientId: WEB_CLIENT_ID });
    configured = true;
  }
  try {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const res = await GoogleSignin.signIn();
    if (!isSuccessResponse(res)) return null;
    const token = res.data.idToken;
    // Forget the choice on the phone so the picker shows again next time (to switch accounts); our own
    // session token is what keeps the owner signed in.
    await GoogleSignin.signOut().catch(() => null);
    if (!token) throw new Error('no-id-token');
    return token;
  } catch (err) {
    if (isErrorWithCode(err) && (err.code === statusCodes.SIGN_IN_CANCELLED || err.code === statusCodes.IN_PROGRESS)) {
      return null;
    }
    throw err;
  }
}
