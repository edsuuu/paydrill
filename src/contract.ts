export const VERSION = '0.1.0';

export const EVENT_TYPES = [
  'charge.created',
  'charge.paid',
  'charge.declined',
  'charge.in_review',
  'charge.expired',
  'charge.canceled',
  'charge.refunded',
  'refund.succeeded',
  'dispute.opened',
  'dispute.won',
  'dispute.lost',
  'subscription.created',
  'subscription.renewed',
  'subscription.past_due',
  'subscription.canceled',
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

export type Metadata = Record<string, string>;

export type ChargeStatus =
  | 'pending'
  | 'paid'
  | 'declined'
  | 'in_review'
  | 'expired'
  | 'canceled'
  | 'partially_refunded'
  | 'refunded'
  | 'disputed'
  | 'charged_back';

export type DeclineReason =
  | 'insufficient_funds'
  | 'expired_card'
  | 'invalid_cvv'
  | 'card_blocked'
  | 'suspected_fraud'
  | 'review_rejected';

export interface PixDetails {
  copy_paste: string;
  qr_svg_url: string;
  expires_at: string;
}

export interface Charge {
  id: string;
  object: 'charge';
  simulation: true;
  method: 'pix' | 'card';
  amount: number;
  currency: 'BRL';
  reference: string;
  status: ChargeStatus;
  version: number;
  amount_refunded: number;
  decline_reason: DeclineReason | null;
  pix: PixDetails | null;
  card: { token: string } | null;
  subscription_id: string | null;
  metadata: Metadata;
  created_at: string;
  updated_at: string;
}

export interface Refund {
  id: string;
  object: 'refund';
  simulation: true;
  charge_id: string;
  reference: string;
  amount: number;
  status: 'succeeded';
  version: number;
  created_at: string;
  updated_at: string;
}

export type DisputeStatus = 'open' | 'won' | 'lost';

export interface Dispute {
  id: string;
  object: 'dispute';
  simulation: true;
  charge_id: string;
  reference: string;
  amount: number;
  status: DisputeStatus;
  version: number;
  created_at: string;
  updated_at: string;
}

export type SubscriptionStatus = 'active' | 'past_due' | 'canceled';
export type SubscriptionInterval = 'day' | 'week' | 'month';

export interface Subscription {
  id: string;
  object: 'subscription';
  simulation: true;
  card_token: string;
  amount: number;
  currency: 'BRL';
  interval: SubscriptionInterval;
  reference: string;
  status: SubscriptionStatus;
  version: number;
  latest_charge_id: string | null;
  next_charge_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CardToken {
  id: string;
  object: 'token';
  simulation: true;
  test_card: string;
  created_at: string;
}

export interface TestCard {
  token: string;
  number: string;
  outcome: 'paid' | 'declined' | 'in_review';
  decline_reason: DeclineReason | null;
  description: string;
}

export interface WebhookEndpoint {
  id: string;
  object: 'webhook_endpoint';
  simulation: true;
  url: string;
  events: EventType[] | null;
  secret: string;
  created_at: string;
}

export type Resource = Charge | Refund | Dispute | Subscription;

export interface SimEvent {
  id: string;
  type: EventType;
  sequence: number;
  created_at: string;
  simulation: true;
  data: { object: Resource };
}

export interface List<Item> {
  object: 'list';
  simulation: true;
  data: Item[];
}

export type ErrorCode =
  | 'invalid_request'
  | 'invalid_json'
  | 'unauthorized'
  | 'not_found'
  | 'invalid_state'
  | 'idempotency_key_reused'
  | 'refund_exceeds_balance'
  | 'not_a_test_card'
  | 'target_not_local'
  | 'clock_cannot_go_back'
  | 'attack_running'
  | 'host_not_allowed'
  | 'origin_not_allowed'
  | 'unsupported_media_type'
  | 'body_too_large'
  | 'internal_error'
  | 'not_implemented';

export interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    param?: string;
    current_status?: string;
  };
  simulation: true;
}

export type ProfileName = 'ordenado' | 'duplicado' | 'atrasado' | 'fora-de-ordem' | 'nunca' | 'caos';

export interface DeliveryProfile {
  duplicate: number;
  duplicate_chance: number;
  gap_ms: number;
  delay_ms: [number, number];
  delay_chance: number;
  reorder_window_ms: number;
  drop: number;
}

const ORDERED: DeliveryProfile = {
  duplicate: 1,
  duplicate_chance: 0,
  gap_ms: 0,
  delay_ms: [0, 0],
  delay_chance: 0,
  reorder_window_ms: 0,
  drop: 0,
};

export const DELIVERY_PROFILES: Record<ProfileName, DeliveryProfile> = {
  ordenado: ORDERED,
  duplicado: { ...ORDERED, duplicate: 2, duplicate_chance: 1 },
  atrasado: { ...ORDERED, delay_ms: [30_000, 30_000], delay_chance: 1 },
  'fora-de-ordem': { ...ORDERED, reorder_window_ms: 5_000 },
  nunca: { ...ORDERED, drop: 1 },
  caos: {
    duplicate: 2,
    duplicate_chance: 0.25,
    gap_ms: 0,
    delay_ms: [1_000, 60_000],
    delay_chance: 0.25,
    reorder_window_ms: 5_000,
    drop: 0.15,
  },
};

export type ClockMode = 'auto' | 'manual';

export type DeliveryState = 'planned' | 'held' | 'sent' | 'ok' | 'failed' | 'dropped';
export type DeliveryAnomaly = 'duplicate' | 'delayed' | 'reordered' | 'dropped' | 'retry';

export interface DeliveryLine {
  id: string;
  event_id: string;
  endpoint_id: string;
  attempt: number;
  due_at: string;
  state: DeliveryState;
  anomalies: DeliveryAnomaly[];
  delivery_order: number | null;
  status: number | null;
  response_body: string | null;
  error: DeliveryError | null;
  duration_ms: number | null;
}

export type DeliveryError = 'timeout' | 'connection_failed' | 'interrupted';

export interface ClockLine {
  action: 'advance' | 'set' | 'mode';
  from: string;
  to: string;
  mode: ClockMode;
}

export interface AttackLine {
  attack_id: string;
  attack: AttackName | 'conferencia';
  round: number | null;
  message: string;
}

interface TapeLineBase {
  seq: number;
  at: string;
}

export type TapeEntry =
  | { kind: 'event'; event: SimEvent }
  | { kind: 'delivery'; delivery: DeliveryLine }
  | { kind: 'clock'; clock: ClockLine }
  | { kind: 'attack'; attack: AttackLine };

export type TapeLine = TapeLineBase & TapeEntry;

export const ATTACK_NAMES = ['aviso-duplicado', 'aviso-fora-de-ordem', 'cobranca-dupla', 'estorno-duplo'] as const;

export type AttackName = (typeof ATTACK_NAMES)[number];

export interface AttackRequest {
  method: 'POST' | 'PUT' | 'PATCH';
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface AttackSettings {
  target: string;
  checkout: AttackRequest;
  refund?: AttackRequest;
  probe: { path: string; headers?: Record<string, string> };
  rounds: number;
  parallel: number;
  settle_ms: number;
  wait_ms: number;
  attacks: AttackName[];
}

export type AttackFindingKind = 'creditou_a_mais' | 'cobrou_a_mais' | 'estornou_a_mais' | 'saldo_errado';

export interface AttackFinding {
  kind: AttackFindingKind;
  reference: string;
  round: number;
  expected: number;
  actual: number;
  message: string;
}

export interface AttackResult {
  attack: AttackName;
  state: 'ran' | 'not_configured';
  /** Só em `not_configured`: o que falta na configuração. */
  reason: string | null;
  rounds: number;
  findings: AttackFinding[];
  inconclusive: { round: number; reason: string }[];
}

export type AttackExitCode = 0 | 1 | 2 | 64;

export type PreflightStep = 'sonda' | 'checkout' | 'aviso' | 'paralelismo';

export interface AttackRound {
  attack: AttackName;
  round: number;
  /** Valor de {{run}}. */
  run: string;
  /** Fração do valor pago que vira {{partial}}. */
  share: number;
}

export interface AttackSchedule {
  attack_id: string;
  preflight_run: string;
  rounds: AttackRound[];
}

export interface AttackReport {
  id: string;
  simulation: true;
  state: 'running' | 'finished';
  exit_code: AttackExitCode | null;
  verdict: string | null;
  seed: number;
  preflight: { step: PreflightStep; ok: boolean; message: string }[];
  results: AttackResult[];
  measured_parallelism: number | null;
  credit_ms: number | null;
  repeat: string;
}

export interface CommandBodies {
  'clock.tick': Record<string, never>;
  'clock.advance': { advance: string };
  'clock.set': { to: number };
  'clock.mode': { mode: ClockMode };
  'charge.create': {
    method: 'pix' | 'card';
    amount: number;
    reference: string;
    card_token?: string;
    expires_in?: number;
    metadata?: Metadata;
  };
  'charge.cancel': { charge_id: string };
  'charge.pay': { charge_id: string };
  'charge.review': { charge_id: string; approve: boolean };
  'charge.dispute': { charge_id: string };
  'dispute.resolve': { dispute_id: string; outcome: 'won' | 'lost' };
  'token.create': { test_card: string };
  'refund.create': { charge_id: string; amount?: number };
  'subscription.create': { card_token: string; amount: number; interval: SubscriptionInterval; reference: string };
  'subscription.cancel': { subscription_id: string };
  'endpoint.create': { url: string; events: EventType[] | null };
  'endpoint.delete': { endpoint_id: string };
  'profile.set': { profile: DeliveryProfile };
  'delivery.result': {
    delivery_id: string;
    status: number | null;
    response_body: string | null;
    error: DeliveryError | null;
    duration_ms: number | null;
    interrupted?: true;
  };
  'delivery.resend': { delivery_id: string };
  'delivery.hold': { on: boolean };
  'delivery.release': { event_id: string; copies: number };
  'attack.start': { attacks: AttackName[]; rounds: number };
  'attack.note': AttackLine;
}

export interface CommandResults {
  'clock.tick': void;
  'clock.advance': void;
  'clock.set': void;
  'clock.mode': void;
  'charge.create': Charge;
  'charge.cancel': Charge;
  'charge.pay': Charge;
  'charge.review': Charge;
  'charge.dispute': Dispute;
  'dispute.resolve': Dispute;
  'token.create': CardToken;
  'refund.create': Refund;
  'subscription.create': Subscription;
  'subscription.cancel': Subscription;
  'endpoint.create': WebhookEndpoint;
  'endpoint.delete': WebhookEndpoint;
  'profile.set': void;
  'delivery.result': void;
  'delivery.resend': DeliveryLine;
  'delivery.hold': void;
  'delivery.release': DeliveryLine[];
  'attack.start': AttackSchedule;
  'attack.note': void;
}

export type CommandType = keyof CommandBodies;

export interface IdempotencyMark {
  key: string;
  fingerprint: string;
}

export type Command = {
  [Type in CommandType]: {
    type: Type;
    at: number;
    body: CommandBodies[Type];
    idempotency?: IdempotencyMark;
  };
}[CommandType];

export interface TimerBodies {
  'charge.expire': { charge_id: string };
  'charge.review': { charge_id: string };
  'dispute.open': { charge_id: string };
  'subscription.cycle': { subscription_id: string };
  'subscription.retry': { subscription_id: string; attempt: number };
  'delivery.due': { delivery_ids: string[] };
  'delivery.window': { endpoint_id: string };
}

export type TimerType = keyof TimerBodies;

export interface KernelModule {
  commands?: { [Type in CommandType]?: (body: CommandBodies[Type]) => CommandResults[Type] };
  timers?: { [Type in TimerType]?: (body: TimerBodies[Type]) => void };
  onEvent?(event: SimEvent): void;
}

export interface OutgoingDelivery {
  delivery_id: string;
  url: string;
  attempt: number;
  event: SimEvent;
}

export interface JournalHeader {
  paydrill_journal: 1;
  version: string;
  seed: number;
  start: number;
  mode: ClockMode;
}

export interface Checkpoint {
  checkpoint: number;
  hash: string;
}

export interface SimKeys {
  api_key: string;
  publishable_key: string;
  webhook_secret: string;
}

export interface StartLine extends SimKeys {
  url: string;
  seed: number;
}

export interface SimulatorState extends SimKeys {
  simulation: true;
  version: string;
  url: string;
  seed: number;
  hash: string;
  clock: { now: string; mode: ClockMode; next_timer_at: string | null };
  profile: DeliveryProfile;
  endpoints: WebhookEndpoint[];
  counts: { charges: number; events: number; deliveries: number };
}
