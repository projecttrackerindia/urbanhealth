// Download / share a signed file URL (reports, prescriptions). Signed URLs live 5 minutes, so fetch one right before use.
import { Platform, Share } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import * as Sharing from 'expo-sharing';
import { Directory, File, Paths } from 'expo-file-system';

export async function downloadAndOpen(url: string, filename: string) {
  if (Platform.OS === 'web') {
    await WebBrowser.openBrowserAsync(url);
    return;
  }
  try {
    const dir = new Directory(Paths.cache, 'downloads');
    if (!dir.exists) dir.create({ intermediates: true });
    const target = new File(dir, filename);
    if (target.exists) target.delete();
    const file = await File.downloadFileAsync(url, target);
    if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', dialogTitle: filename, UTI: 'com.adobe.pdf' });
    else await WebBrowser.openBrowserAsync(url);
  } catch {
    await WebBrowser.openBrowserAsync(url);
  }
}

export async function shareLink(title: string, url: string) {
  await Share.share({ title, message: `${title}\n${url}`, url });
}
