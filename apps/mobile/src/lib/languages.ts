// Provider languages arrive as ISO 639-1 codes (services/api Language table: code + name). Shown by name.
export const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English', ml: 'Malayalam', kn: 'Kannada', hi: 'Hindi', ta: 'Tamil', te: 'Telugu', mr: 'Marathi', bn: 'Bengali',
  gu: 'Gujarati', pa: 'Punjabi', ur: 'Urdu', or: 'Odia', as: 'Assamese', kok: 'Konkani', tcy: 'Tulu',
};
/** Name for a code; unknown values are shown as given (title-cased) so nothing is lost. */
export const languageName = (code: string) => LANGUAGE_NAMES[code.toLowerCase()] ?? (code.length > 3 ? code : code.toUpperCase());
/** Languages offered in the search filter (code sent to the API, name shown). */
export const FILTER_LANGUAGES = ['ml', 'en', 'hi', 'ta', 'kn', 'te'].map((code) => ({ code, name: LANGUAGE_NAMES[code] }));
