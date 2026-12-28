import type { IntegrationProvider, Locale, Scope } from '@jarvis/types';

interface ScopeText {
  title: string;
  description: string;
}

export interface ScopeDefinition {
  scope: Scope;
  /** Null when the permission does not depend on a connected account. */
  provider: IntegrationProvider | null;
  text: Record<Locale, ScopeText>;
}

export const SCOPES: readonly ScopeDefinition[] = [
  {
    scope: 'web:read',
    provider: null,
    text: {
      it: {
        title: 'Navigazione web',
        description: 'Cercare sul web e leggere pagine pubbliche. Le ricerche escono da JARVIS.',
      },
      en: {
        title: 'Web browsing',
        description: 'Search the web and read public pages. Searches leave JARVIS.',
      },
    },
  },
  {
    scope: 'google.calendar:read',
    provider: 'google',
    text: {
      it: { title: 'Leggere il calendario', description: 'Vedere gli eventi di Google Calendar.' },
      en: { title: 'Read calendar', description: 'See your Google Calendar events.' },
    },
  },
  {
    scope: 'google.calendar:write',
    provider: 'google',
    text: {
      it: {
        title: 'Modificare il calendario',
        description: 'Creare ed eliminare eventi di Google Calendar.',
      },
      en: { title: 'Edit calendar', description: 'Create and delete Google Calendar events.' },
    },
  },
  {
    scope: 'google.gmail:read',
    provider: 'google',
    text: {
      it: { title: 'Leggere le email', description: 'Cercare e leggere i messaggi di Gmail.' },
      en: { title: 'Read email', description: 'Search and read Gmail messages.' },
    },
  },
  {
    scope: 'google.gmail:send',
    provider: 'google',
    text: {
      it: {
        title: 'Inviare email',
        description: 'Inviare email a tuo nome. Ogni invio richiede comunque la tua conferma.',
      },
      en: {
        title: 'Send email',
        description: 'Send email on your behalf. Every message still needs your confirmation.',
      },
    },
  },
  {
    scope: 'google.contacts:read',
    provider: 'google',
    text: {
      it: { title: 'Leggere i contatti', description: 'Cercare nei Contatti Google.' },
      en: { title: 'Read contacts', description: 'Search your Google Contacts.' },
    },
  },
  {
    scope: 'google.drive:read',
    provider: 'google',
    text: {
      it: { title: 'Leggere i file', description: 'Cercare e leggere i file di Google Drive.' },
      en: { title: 'Read files', description: 'Search and read Google Drive files.' },
    },
  },
  {
    scope: 'device.calendar:read',
    provider: 'device',
    text: {
      it: {
        title: 'Calendario del telefono',
        description: "Leggere gli eventi del dispositivo mentre l'app è aperta.",
      },
      en: {
        title: 'Phone calendar',
        description: 'Read events on this device while the app is open.',
      },
    },
  },
  {
    scope: 'device.calendar:write',
    provider: 'device',
    text: {
      it: {
        title: 'Aggiungere eventi al telefono',
        description: "Creare eventi nel calendario del dispositivo mentre l'app è aperta.",
      },
      en: {
        title: 'Add events on the phone',
        description: 'Create events in the device calendar while the app is open.',
      },
    },
  },
  {
    scope: 'device.contacts:read',
    provider: 'device',
    text: {
      it: {
        title: 'Contatti del telefono',
        description: "Cercare nella rubrica del dispositivo mentre l'app è aperta.",
      },
      en: {
        title: 'Phone contacts',
        description: 'Search the device address book while the app is open.',
      },
    },
  },
  {
    scope: 'home:read',
    provider: 'home_assistant',
    text: {
      it: { title: 'Stato della casa', description: 'Leggere lo stato dei dispositivi di casa.' },
      en: { title: 'Home status', description: 'Read the state of your home devices.' },
    },
  },
  {
    scope: 'home:control',
    provider: 'home_assistant',
    text: {
      it: {
        title: 'Controllare la casa',
        description:
          'Accendere, spegnere e regolare. Serrature e allarmi chiedono sempre conferma.',
      },
      en: {
        title: 'Control the home',
        description: 'Switch and adjust devices. Locks and alarms always ask for confirmation.',
      },
    },
  },
  {
    scope: 'http:call',
    provider: 'http_api',
    text: {
      it: {
        title: "Chiamare l'API collegata",
        description: 'Inviare richieste al servizio esterno che hai configurato.',
      },
      en: {
        title: 'Call the connected API',
        description: 'Send requests to the external service you configured.',
      },
    },
  },
  {
    scope: 'computer:read',
    provider: 'computer',
    text: {
      it: {
        title: 'Leggere nel computer',
        description: 'Vedere progetti, file e stato di Git nelle cartelle che hai autorizzato.',
      },
      en: {
        title: 'Read on the computer',
        description: 'See projects, files and Git status in the folders you have authorised.',
      },
    },
  },
  {
    scope: 'computer:write',
    provider: 'computer',
    text: {
      it: {
        title: 'Modificare file nel computer',
        description:
          'Creare e cambiare file nelle cartelle autorizzate. Eliminarli chiede sempre conferma.',
      },
      en: {
        title: 'Change files on the computer',
        description:
          'Create and change files in the authorised folders. Deleting them always asks first.',
      },
    },
  },
  {
    scope: 'computer:run',
    provider: 'computer',
    text: {
      it: {
        title: 'Lavorare nel computer',
        description:
          "Eseguire comandi, prove e Claude Code con l'account riservato a JARVIS. Pubblicare e inviare dati chiede sempre conferma.",
      },
      en: {
        title: 'Work on the computer',
        description:
          'Run commands, tests and Claude Code with the account reserved to JARVIS. Publishing and sending data always ask first.',
      },
    },
  },
];

const BY_SCOPE = new Map(SCOPES.map((definition) => [definition.scope, definition]));

export function scopeDefinition(scope: Scope): ScopeDefinition {
  const definition = BY_SCOPE.get(scope);
  if (!definition) throw new Error(`Unknown scope: ${scope}`);
  return definition;
}

export function scopesOf(provider: IntegrationProvider | null): ScopeDefinition[] {
  return SCOPES.filter((definition) => definition.provider === provider);
}
