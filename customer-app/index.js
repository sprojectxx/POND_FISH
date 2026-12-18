import { AppRegistry, LogBox, Text, TextInput, Platform } from 'react-native';
import App from './App';
import { getMessaging, setBackgroundMessageHandler } from '@react-native-firebase/messaging';
import { showPhoneTrayNotification } from './src/services/phone-alerts';

LogBox.ignoreAllLogs();

// Globally set Plus Jakarta Sans as the default font for all Text and TextInput components
const defaultFont = {
  fontFamily: Platform.select({
    ios: 'Plus Jakarta Sans',
    android: 'PlusJakartaSans',
    default: 'PlusJakartaSans',
  }),
};

if (Text.defaultProps == null) {
  Text.defaultProps = {};
}
Text.defaultProps.style = defaultFont;

if (TextInput.defaultProps == null) {
  TextInput.defaultProps = {};
}
TextInput.defaultProps.style = defaultFont;

if (Platform.OS === 'android') {
  // Show a tray alert in background if a data-only FCM message arrives without a notification block.
  setBackgroundMessageHandler(getMessaging(), async (remoteMessage) => {
    if (!remoteMessage?.notification && (remoteMessage?.data?.title || remoteMessage?.data?.body)) {
      await showPhoneTrayNotification(remoteMessage).catch(() => {});
    }
  });
}

AppRegistry.registerComponent('PondFishCustomer', () => App);
