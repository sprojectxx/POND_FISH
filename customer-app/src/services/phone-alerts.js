import { useEffect, useRef } from 'react';
import { AppState, PermissionsAndroid, Platform } from 'react-native';
import {
  deleteToken, getInitialNotification, getMessaging, getToken, onMessage,
  onNotificationOpenedApp, onTokenRefresh,
} from '@react-native-firebase/messaging';
import { api } from './api';

export function usePhoneAlerts({ enabled, onOpen, onReceive, isLoggingOut }) {
  const permissionRequested = useRef(false);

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
    const messaging = getMessaging();
    const controller = new AbortController();
    let registeredToken;
    let pending = Promise.resolve();

    function synchronize() {
      pending = pending.then(async () => {
        if (controller.signal.aborted || isLoggingOut.current || AppState.currentState !== 'active') return;
        if (Platform.Version >= 33) {
          const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
          if (!(await PermissionsAndroid.check(permission))) {
            if (permissionRequested.current || controller.signal.aborted) return;
            permissionRequested.current = true;
            if (await PermissionsAndroid.request(permission) !== PermissionsAndroid.RESULTS.GRANTED) return;
          }
        }
        const token = await getToken(messaging);
        if (!token || token === registeredToken || controller.signal.aborted || isLoggingOut.current) return;
        await api.registerDeviceToken(token, 'android', { signal: controller.signal });
        registeredToken = token;
      }).catch(() => {
        // The inbox stays available. Retry registration when the app next becomes active.
      });
    }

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
      unsubscribeToken();
      state.remove();
    };
  }, [enabled, isLoggingOut, onReceive]);
}

export async function resetPhoneAlertToken() {
  if (Platform.OS === 'android') await deleteToken(getMessaging());
}
