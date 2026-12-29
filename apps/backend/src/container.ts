import { AgentRegistry } from '@jarvis/agent-sdk';
import {
  ClaudeChatModel,
  ClaudeWebSearch,
  createOpenAiClient,
  DemoChatModel,
  HashEmbeddingModel,
  OpenAiChatModel,
  OpenAiEmbeddingModel,
  OpenAiRealtime,
  OpenAiSpeech,
  OpenAiWebSearch,
  type ChatModel,
  type EmbeddingModel,
  type RealtimeProvider,
  type SpeechProvider,
  type WebSearchProvider,
} from '@jarvis/ai-engine';
import { ClaudeCode, lastingMarker } from '@jarvis/ai-engine/claude-code';
import { MemoryEngine } from '@jarvis/memory-engine';
import { systemClock, type Clock } from '@jarvis/shared';
import { Redis } from 'ioredis';
import { AgentService } from './agents/agent-service';
import { BUILTIN_AGENTS } from './agents/builtin';
import { MemoryEventBus, RedisEventBus, type EventBus } from './core/bus';
import type { Config } from './core/config';
import { UserEvents } from './core/events';
import { IsolatedRunner } from './core/isolated';
import { JobQueue, type JobQueueOptions } from './core/jobs';
import { MemoryKeyValueStore, RedisKeyValueStore, type KeyValueStore } from './core/kv';
import { createLogger, type AppLogger } from './core/logger';
import { createMetrics } from './core/metrics';
import { openDatabase, type Database } from './database/client';
import { ConversationRepository } from './database/conversations';
import { FinanceRepository } from './database/finance';
import { NoteRepository } from './database/notes';
import { SearchRepository } from './database/searches';
import { getSettings, getUser } from './database/users';
import { WorkRepository } from './database/work';
import { DocumentService } from './memory/document-service';
import { ImageService } from './memory/image-service';
import { PgMemoryStore } from './memory/pg-memory-store';
import { createMailer, type Mailer } from './notifications/mailer';
import { NotificationService } from './notifications/notification-service';
import { ApnsSender, FcmSender } from './notifications/push';
import { PushService, type PushServiceOptions } from './notifications/push-service';
import { WebPushSender } from './notifications/web-push';
import { ActivityService } from './orchestrator/activity-service';
import { AgendaService } from './orchestrator/agenda-service';
import { AppointmentService } from './orchestrator/appointment-service';
import { ApprovalService } from './orchestrator/approval-service';
import { AutomationService } from './orchestrator/automation-service';
import { ChatService } from './orchestrator/chat-service';
import { AnswerService } from './orchestrator/answer-service';
import { Consultations } from './orchestrator/consultations';
import { ConversationMaintenance } from './orchestrator/conversation-maintenance';
import { GoalService } from './orchestrator/goal-service';
import { ConversationHistory } from './orchestrator/history';
import { cleanUp, refreshEmbeddings } from './orchestrator/housekeeping';
import { RunContextBuilder } from './orchestrator/run-context';
import { RunExecutor } from './orchestrator/run-executor';
import { RunRepository } from './orchestrator/run-repository';
import { RunStreams } from './orchestrator/run-stream';
import { SiriQuestions, type SiriPatience } from './orchestrator/siri-questions';
import { SuggestionService } from './orchestrator/suggestion-service';
import { TaskFollowUp } from './orchestrator/task-follow-up';
import { Scheduler } from './orchestrator/scheduler';
import { ToolRecords } from './orchestrator/tool-records';
import { AccessTokens } from './security/access-tokens';
import { AccountService } from './security/account-service';
import { AuditLog } from './security/audit';
import { AuthService } from './security/auth-service';
import { SecretBox } from './security/crypto';
import { LockService } from './security/lock';
import { PasswordHasher, type ScryptCost } from './security/passwords';
import { PermissionService } from './security/permission-service';
import { RateLimiter } from './security/rate-limiter';
import { ReportService } from './security/report-service';
import { SafeFetcher } from './security/safe-fetch';
import { SecondFactor } from './security/second-factor';
import { SiriCommands } from './security/siri-commands';
import { UsageService } from './security/usage-service';
import { createToolRegistry, TOOL_NAMES } from './tools';
import { ComputerService, type ComputerServiceOptions } from './tools/computers/computer-service';
import { ComputerTasks, type ComputerTasksOptions } from './tools/computers/computer-tasks';
import { DeviceBridge } from './tools/device-bridge';
import { ExchangeRates } from './tools/exchange-rates';
import { GOOGLE_URLS, GoogleOAuth, type GoogleUrls } from './tools/integrations/google';
import { IntegrationService } from './tools/integrations/integration-service';
import { Provenance } from './tools/provenance';
import type { ToolServices } from './tools/services';
import { OwnModel, type EarsHome, type VoiceHome } from './voice/own-model';
import { VoiceService } from './voice/voice-service';

const EMBEDDING_DIMENSIONS = 1536;
/** A conversation is summarised once it has been quiet for this long. */
const MAINTENANCE_DELAY_MS = 90_000;
/** How long the phone of who asks through Siri is kept waiting. To be measured on a real one. */
const SIRI_PATIENCE: SiriPatience = { waitMs: 6_500, moreMs: 1_500 };
/** Every answer looks again at the photos of the conversation, from the last one. */
const PHOTOS = 8;
/** How many bytes the photos of a person may take. A page has its database in the phone's memory. */
const PHOTO_ROOM = 1024 ** 3;
const PHOTO_ROOM_IN_PAGE = 40 * 1024 ** 2;

interface Ai {
  model: ChatModel;
  /** How many photos the model can look at together. */
  photos: number;
  embeddings: EmbeddingModel;
  realtime: RealtimeProvider | null;
  speech: SpeechProvider | null;
  webSearch: WebSearchProvider | null;
}

/**
 * Replacements used by the tests and by the server inside a page: everything else is the code that
 * runs in production.
 */
export interface ContainerOverrides extends Partial<Ai> {
  logger?: AppLogger;
  clock?: Clock;
  /** Already open. The embedded one always is: see `keeper.ts`. */
  db?: Database;
  mailer?: Mailer;
  pushSenders?: PushServiceOptions['senders'];
  passwordCost?: ScryptCost;
  isolated?: IsolatedRunner;
  fetcher?: SafeFetcher;
  /** Where the natural voice and private listening are. They are offered only when there is one person. */
  voiceHome?: VoiceHome;
  earsHome?: EarsHome;
  googleUrls?: GoogleUrls;
  exchangeRatesUrl?: string;
  jobs?: Pick<
    JobQueueOptions,
    'concurrency' | 'pollMs' | 'leaseMs' | 'retryBaseMs' | 'repeatFailures'
  >;
  deviceWait?: { waitMs: number; notifyAfterMs: number };
  computerWait?: Pick<ComputerServiceOptions, 'requestMs'> &
    Pick<ComputerTasksOptions, 'receivedMs' | 'patienceMs'>;
  maintenanceDelayMs?: number;
  siriPatience?: SiriPatience;
}

/** What an answer can be made from, when Claude Code gives it: about as much as the runner allows. */
const CLAUDE_BYTES = 500_000;

function createAi({ ai: config, env }: Config, logger: AppLogger): Ai & { close?: () => void } {
  if (config.provider === 'claude') {
    const others = {
      embeddings: new HashEmbeddingModel(EMBEDDING_DIMENSIONS),
      realtime: null,
      speech: null,
    };
    if ('model' in config) {
      const { model, webSearch, photos } = config;
      return { model, webSearch, photos: Math.min(PHOTOS, photos), ...others };
    }
    const { command, folder, models } = config;
    const claude = new ClaudeCode({ command, folder, models, logger });
    return {
      model: new ClaudeChatModel(claude.ask, { maxBytes: CLAUDE_BYTES, marker: lastingMarker() }),
      webSearch: new ClaudeWebSearch(claude.ask),
      photos: PHOTOS,
      ...others,
      close: () => claude.close(),
    };
  }
  if (config.provider === 'demo') {
    return {
      model: new DemoChatModel({ delayMs: env === 'test' ? 0 : 25 }),
      photos: PHOTOS,
      embeddings: new HashEmbeddingModel(EMBEDDING_DIMENSIONS),
      realtime: null,
      speech: null,
      webSearch: null,
    };
  }
  const client = createOpenAiClient({ apiKey: config.apiKey, baseUrl: config.baseUrl });
  const { models } = config;
  return {
    model: new OpenAiChatModel({
      client,
      models: { smart: models.smart, fast: models.fast },
      reasoning: config.reasoning,
    }),
    photos: config.images ? PHOTOS : 0,
    embeddings: new OpenAiEmbeddingModel(client, models.embedding, EMBEDDING_DIMENSIONS),
    realtime: new OpenAiRealtime(client, {
      realtime: models.realtime,
      transcription: models.transcription,
    }),
    speech: new OpenAiSpeech(client, {
      transcription: models.transcription,
      speech: models.speech,
    }),
    webSearch: new OpenAiWebSearch(client, models.fast),
  };
}

function connectRedis(url: string, logger: AppLogger): Redis {
  const redis = new Redis(url, { maxRetriesPerRequest: 3, connectTimeout: 10_000 });
  // Without a listener a lost connection would crash the process. The client reconnects alone.
  redis.on('error', (error: Error) => logger.warn({ err: error }, 'redis connection problem'));
  return redis;
}

export type Container = Awaited<ReturnType<typeof createContainer>>;

/** Builds every service of the server and connects them. */
export async function createContainer(config: Config, overrides: ContainerOverrides = {}) {
  const logger = overrides.logger ?? createLogger(config);
  const clock = overrides.clock ?? systemClock;
  const metrics = createMetrics();
  const ai = createAi(config, logger);
  const { model, photos, embeddings, realtime, speech, webSearch } = { ...ai, ...overrides };

  // Infrastructure
  const db = overrides.db ?? (await openDatabase(config.database, logger));
  let kv: KeyValueStore;
  let bus: EventBus;
  if (config.redisUrl) {
    const redis = connectRedis(config.redisUrl, logger);
    kv = new RedisKeyValueStore(redis);
    bus = new RedisEventBus(redis, connectRedis(config.redisUrl, logger), logger);
  } else {
    kv = new MemoryKeyValueStore(() => clock().getTime());
    bus = new MemoryEventBus(logger);
  }
  const events = new UserEvents(bus, logger);
  const jobs = new JobQueue({ db, bus, logger, metrics, ...overrides.jobs });
  const isolated = overrides.isolated ?? new IsolatedRunner();
  const box = new SecretBox(config.encryptionKeys);
  const fetcher = overrides.fetcher ?? new SafeFetcher();

  // Security
  const audit = new AuditLog(db, clock);
  const limiter = new RateLimiter(kv);
  const permissions = new PermissionService(db);
  const externalAi = config.ai.provider !== 'demo';
  const usage = new UsageService(db, config.limits, externalAi, metrics, clock);
  const notifications = new NotificationService(db, jobs, events);
  const mailer = overrides.mailer ?? createMailer(config, logger);
  const secondFactor = new SecondFactor({
    db,
    box,
    limiter,
    audit,
    notifications,
    standalone: config.standalone,
    clock,
  });
  const auth = new AuthService({
    db,
    hasher: new PasswordHasher(overrides.passwordCost),
    accessTokens: new AccessTokens(config.jwtSecret, clock),
    secondFactor,
    limiter,
    audit,
    notifications,
    mailer,
    bus,
    events,
    publicUrl: config.publicUrl,
    maxAccounts: config.maxAccounts,
    clock,
    logger,
  });
  const push = new PushService({
    db,
    box,
    senders: overrides.pushSenders ?? {
      ...(config.apns ? { apns: new ApnsSender(config.apns, clock) } : {}),
      ...(config.fcm ? { fcm: new FcmSender(config.fcm, clock) } : {}),
      // The browsers receive them only for pages with an `https` address.
      ...(config.webDir && config.publicUrl.startsWith('https://')
        ? { web: new WebPushSender({ config, fetcher, clock }) }
        : {}),
    },
    metrics,
    clock,
    logger,
  });

  // Data
  const conversations = new ConversationRepository(db);
  const work = new WorkRepository(db);
  const notes = new NoteRepository(db, work);
  const searches = new SearchRepository(db);
  const appointments = new AppointmentService({ db, notifications, clock });
  const finance = new FinanceRepository(db);
  const memoryStore = new PgMemoryStore(db);
  const memory = new MemoryEngine({ store: memoryStore, embeddings, model, clock });
  const documents = new DocumentService({ db, jobs, events, embeddings, isolated, work, usage });
  const photoRoom = config.standalone ? PHOTO_ROOM_IN_PAGE : PHOTO_ROOM;
  const images = new ImageService(db, photos > 0, photoRoom);

  // Integrations
  const integrations = new IntegrationService({
    db,
    kv,
    box,
    permissions,
    audit,
    fetcher,
    google:
      config.google &&
      new GoogleOAuth(
        config.google,
        `${config.publicUrl}/v1/integrations/google/callback`,
        overrides.googleUrls ?? GOOGLE_URLS,
        clock,
      ),
    allowPrivate: config.allowPrivateIntegrations,
    standalone: config.standalone,
    appScheme: config.appScheme,
    webOrigins: [...config.corsOrigins, ...(config.webDir ? [config.publicUrl] : [])],
    clock,
    logger,
  });
  const device = new DeviceBridge({
    db,
    bus,
    events,
    notifications,
    clock,
    ...overrides.deviceWait,
  });
  const computers = new ComputerService({
    db,
    kv,
    bus,
    events,
    integrations,
    notifications,
    audit,
    clock,
    standalone: config.standalone,
    ...overrides.computerWait,
  });
  const computerTasks = new ComputerTasks({
    db,
    bus,
    events,
    jobs,
    audit,
    computers,
    clock,
    ...overrides.computerWait,
  });

  const provenance = new Provenance(db);

  // Agents. The executor, the goals and the tools need each other: functions break the circle.
  const { standalone } = config;
  const registry = createToolRegistry({ webSearch: webSearch !== null, standalone });
  const agents = new AgentService(
    db,
    new AgentRegistry(TOOL_NAMES).register(
      ...BUILTIN_AGENTS.filter((agent) => !(standalone && agent.provider)),
    ),
    registry,
  );
  const runs = new RunRepository(db);
  const streams = new RunStreams(bus, kv, logger);
  const context = new RunContextBuilder({
    agents,
    registry,
    permissions,
    integrations,
    computers,
    notifications,
    work,
    provenance,
    memory,
    standalone,
    clock,
    logger,
  });
  const records = new ToolRecords({ registry, metrics, audit });
  const history = new ConversationHistory({ conversations, documents, registry, photos });
  const executor: RunExecutor = new RunExecutor({
    db,
    runs,
    conversations,
    history,
    images,
    context,
    registry,
    services: () => toolServices,
    steps: () => goals,
    permissions,
    usage,
    notifications,
    streams,
    events,
    records,
    jobs,
    model,
    metrics,
    clock,
    logger,
    secret: config.jwtSecret,
    onReadAloud: (name) => voice.getReady(name),
    maintenanceDelayMs: overrides.maintenanceDelayMs ?? MAINTENANCE_DELAY_MS,
  });
  const goals: GoalService = new GoalService({
    db,
    runs,
    conversations,
    agents,
    registry,
    permissions,
    memory,
    usage,
    notifications,
    audit,
    events,
    streams,
    jobs,
    model,
    clock,
    logger,
    secret: config.jwtSecret,
  });
  const consultations = new Consultations({
    db,
    context,
    permissions,
    usage,
    records,
    metrics,
    model,
    clock,
    secret: config.jwtSecret,
  });
  const automations = new AutomationService({
    db,
    jobs,
    goals: standalone ? null : () => goals,
    briefing: (user) => agenda.briefing(user),
    notifications,
    audit,
    publicUrl: config.publicUrl,
    clock,
  });
  const agenda: AgendaService = new AgendaService({
    db,
    appointments,
    automations,
    work,
    integrations,
    permissions,
    clock,
    logger,
  });
  const approvals = new ApprovalService({
    db,
    runs,
    jobs,
    events,
    audit,
    permissions,
    goals: () => goals,
    clock,
  });
  const { voiceHome, earsHome } = overrides;
  const naturalVoice = voiceHome ? await OwnModel.voice(voiceHome, { logger }) : null;
  const ears = earsHome ? await OwnModel.ears(earsHome, { logger }) : null;
  const voice: VoiceService = new VoiceService({
    db,
    kv,
    conversations,
    runs,
    executor,
    context,
    agents,
    usage,
    audit,
    jobs,
    box,
    realtime,
    speech,
    naturalVoice,
    ears,
    clock,
    secret: config.jwtSecret,
  });
  const chat = new ChatService({
    db,
    conversations,
    history,
    images,
    documents,
    runs,
    executor,
    streams,
    agents,
    work,
    usage,
    jobs,
    voice,
  });
  const siriCommands = new SiriCommands({
    db,
    usage,
    audit,
    notifications,
    events,
    standalone: config.standalone,
    clock,
  });
  const siriQuestions = new SiriQuestions({
    db,
    commands: siriCommands,
    chat,
    runs,
    usage,
    limiter,
    push,
    patience: overrides.siriPatience ?? SIRI_PATIENCE,
  });
  const activities = new ActivityService({
    db,
    registry,
    chat,
    goals,
    streams,
    computerTasks,
    audit,
  });
  const lock = new LockService({ db, auth, activities, audit, events, clock });
  const suggestions = new SuggestionService({
    db,
    auth,
    registry,
    integrations,
    naturalVoice,
    ears: speech ? null : ears,
    standalone,
    clock,
  });
  const maintenance = new ConversationMaintenance({
    db,
    conversations,
    runs,
    memory,
    events,
    model,
    usage,
    secret: config.jwtSecret,
  });
  const account = new AccountService({
    db,
    auth,
    integrations,
    voice,
    activities,
    computers,
    streams,
    audit,
    clock,
  });
  const answers = new AnswerService(db);
  const reports = new ReportService({
    db,
    answers,
    mailer,
    supportEmail: config.contacts.supportEmail,
    logger,
  });
  const toolServices: ToolServices = {
    clock,
    users: { get: (id) => getUser(db, id), settings: (id) => getSettings(db, id) },
    memory,
    memoryStore,
    conversations,
    work,
    notes,
    searches,
    appointments,
    agenda,
    finance,
    rates: new ExchangeRates(clock, overrides.exchangeRatesUrl),
    documents,
    automations,
    goals,
    suggestions,
    consultations,
    integrations,
    device,
    computers,
    computerTasks,
    webSearch,
    fetcher,
    isolated,
    provenance,
    auth,
    secondFactor,
    siriCommands,
    lock,
    activities,
    audit,
    permissions,
    usage,
  };

  jobs.register('run.execute', {
    run: ({ runId }, job) => executor.execute(runId, job),
    onDead: ({ runId }, error) => executor.abandon(runId, error),
  });
  jobs.register('goal.plan', {
    run: ({ goalId }, job) => goals.plan(goalId, job),
    onDead: ({ goalId }, error) => goals.abandon(goalId, error),
  });
  jobs.register('goal.advance', {
    run: ({ goalId }) => goals.advance(goalId),
    onDead: ({ goalId }, error) => goals.abandon(goalId, error),
  });
  jobs.register('goal.verify', {
    run: ({ stepId, runId }, job) => goals.verify(stepId, runId, job),
    onDead: ({ stepId }) => goals.acceptUnverified(stepId),
  });
  jobs.register('goal.finish', {
    run: ({ goalId }, job) => goals.finish(goalId, job),
    onDead: ({ goalId }, error) => goals.abandon(goalId, error),
  });
  jobs.register('automation.fire', {
    run: ({ automationRunId }, job) => automations.fire(automationRunId, job),
    onDead: ({ automationRunId }, error) => automations.abandon(automationRunId, error),
  });
  jobs.register('conversation.maintain', {
    run: ({ conversationId }, job) => maintenance.run(conversationId, job),
  });
  jobs.register('document.process', {
    run: ({ documentId }, job) => documents.process(documentId, job),
    onDead: ({ documentId }, error) => documents.abandon(documentId, error),
  });
  jobs.register('push.send', { run: ({ notificationId }) => push.deliver(notificationId) });
  jobs.register('voice.hang_up', { run: async ({ callId }) => realtime?.hangUp(callId) });
  const followUps = new TaskFollowUp({
    db,
    tasks: computerTasks,
    chat,
    notifications,
    jobs,
    clock,
  });
  jobs.register('computer.follow_up', {
    run: ({ taskId, attempt }) => followUps.run(taskId, attempt),
  });

  const scheduler = new Scheduler(
    [
      { name: 'automations', everyMs: 15_000, run: () => automations.fireDue() },
      { name: 'appointments', everyMs: 15_000, run: () => appointments.announceDue() },
      { name: 'approvals', everyMs: 15_000, run: () => approvals.expire() },
      { name: 'voice-sessions', everyMs: 15_000, run: () => voice.closeAbandoned() },
      { name: 'device-commands', everyMs: 60_000, run: () => device.expire() },
      { name: 'computer-tasks', everyMs: 60_000, run: () => computerTasks.expire() },
      {
        name: 'embeddings',
        everyMs: 60_000,
        run: () => refreshEmbeddings(db, embeddings, { externalAi }),
      },
      { name: 'clean-up', everyMs: 3_600_000, run: () => cleanUp(db, audit) },
    ],
    logger,
  );

  return {
    config,
    logger,
    clock,
    metrics,
    db,
    kv,
    events,
    jobs,
    scheduler,
    realtime,
    speech,
    naturalVoice,
    ears,
    webSearch,
    mailer,
    limiter,
    audit,
    auth,
    secondFactor,
    siriCommands,
    siriQuestions,
    lock,
    account,
    answers,
    reports,
    permissions,
    usage,
    notifications,
    push,
    conversations,
    work,
    notes,
    searches,
    appointments,
    agenda,
    finance,
    memory,
    memoryStore,
    documents,
    images,
    integrations,
    device,
    computers,
    computerTasks,
    agents,
    registry,
    runs,
    executor,
    goals,
    automations,
    approvals,
    chat,
    activities,
    suggestions,
    voice,
    toolServices,
    startWorkers(): void {
      jobs.start();
      scheduler.start();
    },
    /** Finishes the work in progress, then closes the connections. */
    async close(graceMs?: number): Promise<void> {
      await scheduler.stop();
      await jobs.stop(graceMs);
      ai.close?.();
      await naturalVoice?.close();
      await ears?.close();
      await push.close();
      await bus.close();
      await kv.close();
      await db.close();
    },
  };
}
