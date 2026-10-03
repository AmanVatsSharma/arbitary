import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import en from './app/locales/en/translation.json';
import zh from './app/locales/zh/translation.json';

void i18n.use(initReactI18next).init({
  resources: { en, zh },
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

export default i18n;
