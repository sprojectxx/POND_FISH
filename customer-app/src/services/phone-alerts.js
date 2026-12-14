import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, PermissionsAndroid, Platform } from 'react-native';
import { getApp } from '@react-native-firebase/app';
import {
  deleteToken, getInitialNotification, getMessaging, getToken, onMessage,
  onNotificationOpenedApp, onTokenRefresh,
} from '@react-native-firebase/messaging';
import { api } from './api';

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
      if (active && message?.data?.notificationId) onOpen(message.data.notificationId);
    };
    const unsubscribeOpen = onNotificationOpenedApp(messaging, open);
    const unsubscribeMessage = onMessage(messaging, () => onReceive());
    getInitialNotification(messaging).then(open).catch(() => {});
    return () => {
      active = false;
      unsubscribeOpen();
      unsubscribeMessage();
    };
  }, [onOpen, onReceive]);

  useEffect(() => {
    if (Platform.OS !== 'android' || !enabled) return;
    if (!/^A[\w-]{38}$/.test(getApp().options.apiKey || '')) {
      setRegistrationIssue({
        message: 'This build has an invalid Firebase configuration. Phone alerts need an updated PondFish build.',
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
