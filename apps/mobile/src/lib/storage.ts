// Secure key/value storage: SecureStore on iOS/Android (Keychain/Keystore), localStorage on web.
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const web = {
  get: async (k: string) => (typeof localStorage === 'undefined' ? null : localStorage.getItem(k)),
  set: async (k: string, v: string) => { if (typeof localStorage !== 'undefined') localStorage.setItem(k, v); },
  del: async (k: string) => { if (typeof localStorage !== 'undefined') localStorage.removeItem(k); },
};
const native = {
  get: (k: string) => SecureStore.getItemAsync(k),
  set: (k: string, v: string) => SecureStore.setItemAsync(k, v),
  del: (k: string) => SecureStore.deleteItemAsync(k),
};
export const secureStorage = Platform.OS === 'web' ? web : native;
