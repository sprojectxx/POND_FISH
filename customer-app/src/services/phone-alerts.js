import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, DeviceEventEmitter, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { getApp } from '@react-native-firebase/app';
import {
  deleteToken, getInitialNotification, getMessaging, getToken, onMessage,
  onNotificationOpenedApp, onTokenRefresh,
} from '@react-native-firebase/messaging';
import { api } from './api';

export const PHONE_ALERT_OPENED_EVENT = 'PondFishPhoneAlertOpened';

export function buildPhoneTrayPayload(message) {
  const data = message?.data && typeof message.data === 'object' ? message.data : {};
  const title = message?.notification?.title || data.title || 'PondFish Update';
  const body = message?.notification?.body || data.body || '';
  const notificationKey = data.notificationId || message?.messageId || null;
  return {
    title: String(title),
    body: String(body),
    data,
    dataJson: JSON.stringify(data),
    notificationKey: notificationKey ? String(notificationKey) : null,
  };
}

export async function showPhoneTrayNotification(message) {
  if (Platform.OS !== 'android') return false;
  const notifier = NativeModules?.PhoneAlertNotifier;
  if (!notifier || typeof notifier.showNotification !== 'function') return false;
  const payload = buildPhoneTrayPayload(message);
  if (!payload.title && !payload.body) return false;
  return Boolean(
    await notifier.showNotification(
      payload.title,
      payload.body,
      payload.dataJson,
      payload.notificationKey
    )
  );
}

function parseAlertDataPayload(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function usePhoneAlerts({ enabled, onOpen, onReceive, isLoggingOut }) {
  const permissionRequested = useRef(false);
  const synchronizeRef = useRef(null);
  const [registrationIssue, setRegistrationIssue] = useState(null);
  const retry = useCallback(() => synchronizeRef.current?.(), []);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const messaging = getMessaging();
    let active = true;
    const open = (message) => {
      if (!active || !message?.data) return;
      const data = message.data;
      if (data.notificationId || data.screen || data.type || data.bookingId || data.journeyId || data.subscriptionId) {
        onOpen({
          notificationId: data.notificationId || null,
          screen: data.screen || null,
          type: data.type || null,
          bookingId: data.bookingId || null,
          journeyId: data.journeyId || null,
          subscriptionId: data.subscriptionId || null,
        });
      }
    };
    const openRawPayload = (raw) => {
      const data = parseAlertDataPayload(raw);
      if (data) open({ data });
    };
    const unsubscribeOpen = onNotificationOpenedApp(messaging, open);
    const unsubscribeMessage = onMessage(messaging, (remoteMessage) => {
      onReceive();
      showPhoneTrayNotification(remoteMessage).catch(() => {});
    });
    const localOpenSub = typeof DeviceEventEmitter?.addListener === 'function'
      ? DeviceEventEmitter.addListener(PHONE_ALERT_OPENED_EVENT, openRawPayload)
      : null;
    getInitialNotification(messaging).then(open).catch(() => {});
    if (typeof NativeModules?.PhoneAlertNotifier?.getInitialLocalNotification === 'function') {
      NativeModules.PhoneAlertNotifier.getInitialLocalNotification()
        .then(openRawPayload)
        .catch(() => {});
    }
    return () => {
      active = false;
      unsubscribeOpen();
      unsubscribeMessage();
      localOpenSub?.remove?.();
    };
  }, [onOpen, onReceive]);

  useEffect(() => {
    if (Platform.OS !== 'android' || !enabled) return;
    if (!/^A[\w-]{38}$/.test(getApp().options.apiKey || '')) {
      setRegistrationIssue({
        message: 'Push alerts are inactive in this build (missing Firebase API key); in-app notifications and WhatsApp OTP login remain unaffected.',
        retryable: false,
      });
      return;
    }

    const messaging = getMessaging();
    const controller = new AbortController();
    let registeredToken;
    let pending = Promise.resolve();

    function synchronize() {
      pending = pending.then(async () => {
        if (controller.signal.aborted || isLoggingOut.current || AppState.currentState !== 'active') return;
        const report = (message, retryable = true) => {
          if (!controller.signal.aborted && !isLoggingOut.current) setRegistrationIssue({ message, retryable });
        };
        if (Platform.Version >= 33) {
          const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
          if (!(await PermissionsAndroid.check(permission))) {
            if (controller.signal.aborted) return;
            if (!permissionRequested.current) {
              permissionRequested.current = true;
              if (await PermissionsAndroid.request(permission) !== PermissionsAndroid.RESULTS.GRANTED) {
                report('Allow PondFish notifications in Android settings to receive phone alerts.', false);
                return;
              }
            } else {
              report('Allow PondFish notifications in Android settings to receive phone alerts.', false);
              return;
            }
          }
        }

        let token;
        try {
          token = await getToken(messaging);
        } catch {
          report('Firebase could not register this phone for alerts.');
          return;
        }
        if (!token) {
          report('Firebase did not return a phone alert token.');
          return;
        }
        if (controller.signal.aborted || isLoggingOut.current) return;
        if (token !== registeredToken) {
          try {
            const result = await api.registerDeviceToken(token, 'android', { signal: controller.signal });
            if (!result?.success) throw new Error('Device registration failed');
          } catch {
            report('PondFish could not save this phone for alerts.');
            return;
          }
          registeredToken = token;
        }
        if (!controller.signal.aborted && !isLoggingOut.current) setRegistrationIssue(null);
      }).catch(() => {
        if (!controller.signal.aborted) {
          setRegistrationIssue({ message: 'PondFish could not check your notification settings.', retryable: true });
        }
      });
    }

    synchronizeRef.current = synchronize;
    const unsubscribeToken = onTokenRefresh(messaging, synchronize);
    const state = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        onReceive();
        synchronize();
      }
    });
    synchronize();
    return () => {
      controller.abort();
      synchronizeRef.current = null;
      unsubscribeToken();
      state.remove();
    };
  }, [enabled, isLoggingOut, onReceive]);

  return { registrationIssue, retry };
}

export async function resetPhoneAlertToken() {
  if (Platform.OS === 'android') await deleteToken(getMessaging());
}
