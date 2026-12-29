import { AppError, sleep, truncate } from '@jarvis/shared';
import type { ToolRisk } from '@jarvis/types';
import { z } from 'zod';
import { searchWords } from '../database/search';
import { say, tool } from './define';
import type { HomeState } from './integrations/home-assistant';

const DOMAINS = [
  'light',
  'switch',
  'climate',
  'cover',
  'fan',
  'media_player',
  'lock',
  'alarm_control_panel',
  'vacuum',
  'humidifier',
  'water_heater',
  'input_boolean',
  'scene',
  'script',
  'sensor',
  'binary_sensor',
] as const;

const ActionSchema = z.enum([
  'turn_on',
  'turn_off',
  'open',
  'close',
  'stop',
  'lock',
  'unlock',
  'arm_home',
  'arm_away',
  'disarm',
  'set_temperature',
  'set_brightness',
  'set_volume',
  'play',
  'pause',
  'start',
  'return_to_base',
]);
type Action = z.infer<typeof ActionSchema>;

interface Service {
  service: string;
  /** Name of the number the service needs, with its allowed range. */
  value?: { field: string; min: number; max: number; scale?: number };
}

const SWITCHABLE: Partial<Record<Action, Service>> = {
  turn_on: { service: 'turn_on' },
  turn_off: { service: 'turn_off' },
};

const SERVICES: Record<string, Partial<Record<Action, Service>>> = {
  light: {
    ...SWITCHABLE,
    set_brightness: { service: 'turn_on', value: { field: 'brightness_pct', min: 1, max: 100 } },
  },
  switch: SWITCHABLE,
  input_boolean: SWITCHABLE,
  fan: SWITCHABLE,
  humidifier: SWITCHABLE,
  climate: {
    ...SWITCHABLE,
    set_temperature: {
      service: 'set_temperature',
      value: { field: 'temperature', min: 5, max: 35 },
    },
  },
  water_heater: {
    ...SWITCHABLE,
    set_temperature: {
      service: 'set_temperature',
      value: { field: 'temperature', min: 30, max: 65 },
    },
  },
  cover: {
    open: { service: 'open_cover' },
    close: { service: 'close_cover' },
    stop: { service: 'stop_cover' },
  },
  media_player: {
    ...SWITCHABLE,
    play: { service: 'media_play' },
    pause: { service: 'media_pause' },
    stop: { service: 'media_stop' },
    set_volume: {
      service: 'volume_set',
      value: { field: 'volume_level', min: 0, max: 100, scale: 0.01 },
    },
  },
  vacuum: {
    start: { service: 'start' },
    pause: { service: 'pause' },
    stop: { service: 'stop' },
    return_to_base: { service: 'return_to_base' },
  },
  lock: { lock: { service: 'lock' }, unlock: { service: 'unlock' } },
  alarm_control_panel: {
    arm_home: { service: 'alarm_arm_home' },
    arm_away: { service: 'alarm_arm_away' },
    disarm: { service: 'alarm_disarm' },
  },
  scene: { turn_on: { service: 'turn_on' } },
  script: { turn_on: { service: 'turn_on' } },
};

/** Locks, alarms and gates protect the home; a scene or a script can move any of them. */
const SENSITIVE_DOMAINS = new Set(['lock', 'alarm_control_panel', 'cover', 'scene', 'script']);

const domainOf = (entityId: string) => entityId.split('.')[0] ?? '';

function riskOf({ entityId }: { entityId: string }): ToolRisk {
  return SENSITIVE_DOMAINS.has(domainOf(entityId)) ? 'sensitive' : 'write_external';
}

const ATTRIBUTES = [
  'brightness',
  'current_temperature',
  'temperature',
  'hvac_action',
  'volume_level',
  'unit_of_measurement',
  'device_class',
  'battery_level',
];

/** Short values only: states and names come from devices and must not carry a speech. */
function describe(state: HomeState) {
  const name = state.attributes.friendly_name;
  const attributes: Record<string, string | number> = {};
  for (const key of ATTRIBUTES) {
    const value = state.attributes[key];
    if (typeof value === 'number') attributes[key] = value;
    if (typeof value === 'string') attributes[key] = truncate(value, 30);
  }
  return {
    entityId: state.entity_id,
    name: typeof name === 'string' ? truncate(name, 60) : undefined,
    state: truncate(state.state, 40),
    ...attributes,
  };
}

/** Whoever writes "dell’ingresso" also looks for "dell'ingresso". */
const simple = (text: string) => searchWords(text).join(' ');

export const homeTools = [
  tool({
    name: 'home_list_devices',
    title: { it: 'Leggi lo stato della casa', en: 'Read the home status' },
    description:
      'Elenca i dispositivi di Home Assistant con identificativo e stato. Filtra per tipo o per nome.',
    input: z.object({
      domain: z.enum(DOMAINS).optional().describe('Tipo di dispositivo'),
      search: z.string().max(60).optional().describe('Parte del nome, per esempio "salotto"'),
    }),
    risk: 'read_external',
    forAnyone: true,
    provider: 'home_assistant',
    scopes: ['home:read'],
    summarize: (_input, locale) =>
      say(locale, 'Leggere lo stato della casa', 'Read the home status'),
    execute: async ({ domain, search }, { services, userId, signal }) => {
      const home = await services.integrations.homeAssistant(userId);
      const known = new Set<string>(DOMAINS);
      const wanted = simple(search ?? '');
      const devices = (await home.states(signal))
        .filter((state) =>
          domain ? domainOf(state.entity_id) === domain : known.has(domainOf(state.entity_id)),
        )
        .map(describe)
        .filter(({ entityId, name = '' }) =>
          [entityId, name].some((text) => simple(text).includes(wanted)),
        );
      return { content: { total: devices.length, devices: devices.slice(0, 120) } };
    },
  }),

  tool({
    name: 'home_control',
    title: { it: 'Controlla un dispositivo', en: 'Control a device' },
    description:
      "Comanda un dispositivo di Home Assistant. L'entityId viene da home_list_devices. Serrature, allarmi, porte motorizzate, scene e script chiedono sempre conferma.",
    input: z.object({
      entityId: z.string().regex(/^[a-z_]+\.[a-z0-9_]{1,200}$/),
      action: ActionSchema,
      value: z
        .number()
        .optional()
        .describe('Per set_temperature gradi; per set_brightness e set_volume percentuale'),
    }),
    risk: 'sensitive',
    // Behind a switch there can be a gate, a boiler or an alarm.
    forAnyone: ({ entityId }) => domainOf(entityId) === 'light',
    riskOf,
    provider: 'home_assistant',
    scopes: ['home:control'],
    summarize: ({ entityId, action, value }, locale) => {
      const command = `${action}${value === undefined ? '' : ` ${value}`}`;
      return say(
        locale,
        `Casa: comando "${command}" a ${entityId}`,
        `Home: command "${command}" to ${entityId}`,
      );
    },
    execute: async ({ entityId, action, value }, { services, userId, signal }) => {
      const domain = domainOf(entityId);
      const service = SERVICES[domain]?.[action];
      if (!service) {
        const allowed = Object.keys(SERVICES[domain] ?? {}).join(', ');
        throw new AppError(
          'validation_error',
          `${entityId} non accetta "${action}". Azioni possibili: ${allowed || 'nessuna'}`,
        );
      }
      const data: Record<string, unknown> = { entity_id: entityId };
      if (service.value) {
        const { field, min, max, scale = 1 } = service.value;
        if (value === undefined || value < min || value > max) {
          throw new AppError('validation_error', `"value" deve essere tra ${min} e ${max}`);
        }
        data[field] = value * scale;
      }
      const home = await services.integrations.homeAssistant(userId);
      await home.callService(domain, service.service, data, signal);
      // Devices report the new state a moment later.
      await sleep(800, signal);
      return { content: { done: action, now: describe(await home.state(entityId, signal)) } };
    },
  }),
];
