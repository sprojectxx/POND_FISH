/**
 * Firebase Phone Authentication Client Service
 * Traceability: PondFish Integration Specification (Section 6)
 * Encapsulates real Firebase Phone OTP dispatch and confirmation for React Native.
 * Uses @react-native-firebase/auth exclusively. Zero mock pathways.
 */

import auth from '@react-native-firebase/auth';

let confirmationResult = null;

/**
 * Initiates real Firebase Phone OTP verification for an Indian mobile number
 * @param {string} mobileNumber - 10 digit Indian mobile number
 * @returns {Promise<{ verificationId?: string }>}
 */
export async function sendFirebasePhoneOtp(mobileNumber) {
  const digits = typeof mobileNumber === 'string' ? mobileNumber.replace(/\D/g, '').slice(-10) : '';
  if (!/^[6-9]\d{9}$/.test(digits)) {
    const invalidErr = new Error('Please enter a valid 10-digit Indian mobile number.');
    invalidErr.code = 'auth/invalid-phone-number';
    throw invalidErr;
  }

  const formattedNumber = `+91${digits}`;
  confirmationResult = null;

  try {
    confirmationResult = await auth().signInWithPhoneNumber(formattedNumber);
    return { verificationId: confirmationResult?.verificationId || null };
  } catch (error) {
    console.warn('[FIREBASE PHONE AUTH DISPATCH ERROR]', error?.code, error?.message);
    let message = error?.message || 'Unable to send verification code. Please try again.';
    if (error?.code === 'auth/too-many-requests') {
      message = 'Too many OTP requests. Please wait a few minutes and try again.';
    } else if (error?.code === 'auth/network-request-failed') {
      message = 'Network error while requesting OTP. Please check your connection.';
    } else if (error?.code === 'auth/invalid-phone-number') {
      message = 'Invalid mobile number format. Please check and try again.';
    }
    const wrapped = new Error(message);
    wrapped.code = error?.code || 'FIREBASE_OTP_SEND_FAILED';
    throw wrapped;
  }
}

/**
 * Confirms OTP code with Firebase and returns real Firebase ID token
 * @param {string} otpCode - 6 digit verification code
 * @returns {Promise<{ idToken: string, user: object }>}
 */
export async function verifyFirebasePhoneOtp(otpCode) {
  if (!confirmationResult || typeof confirmationResult.confirm !== 'function') {
    throw new Error('No active verification session found. Please request a new OTP.');
  }

  try {
    const userCredential = await confirmationResult.confirm(otpCode);
    if (!userCredential || !userCredential.user) {
      throw new Error('Firebase authentication failed. No user record returned.');
    }

    const idToken = await userCredential.user.getIdToken();
    if (!idToken) {
      throw new Error('Failed to retrieve Firebase ID token from authenticated user.');
    }

    return {
      idToken,
      user: userCredential.user,
    };
  } catch (error) {
    console.error('[FIREBASE OTP CONFIRMATION ERROR]', error.code, error.message);
    throw new Error(error.message || 'The verification code is incorrect or expired. Please try again.');
  }
}
