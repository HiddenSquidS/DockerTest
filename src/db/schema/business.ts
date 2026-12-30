import { bigint, boolean, integer, jsonb, pgTable, pgView, text, timestamp, uuid } from 'drizzle-orm/pg-core'

// Typed view of the tables in drizzle/*.sql, for queries only. The SQL is the truth: keys, rules, triggers and
// row-level security live there. Columns the app never touches (generated and copied ones) are left out.
const at = (name: string) => timestamp(name, { withTimezone: true })
const id = () => uuid('id').primaryKey().defaultRandom()
const companyId = () => uuid('company_id').notNull()
const createdAt = () => at('created_at').notNull().defaultNow()
const updatedAt = () => at('updated_at').notNull().defaultNow()

export const companies = pgTable('companies', {
  id: id(),
  name: text('name').notNull(),
  timeZone: text('time_zone').notNull(),
  defaultPrepMinutes: integer('default_prep_minutes').notNull().default(0),
  defaultReturnMinutes: integer('default_return_minutes').notNull().default(0),
  urgentNoticeHours: integer('urgent_notice_hours').notNull().default(48),
  country: text('country').notNull(),
  contactPhone: text('contact_phone').notNull(),
  contactEmail: text('contact_email'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const employees = pgTable('employees', {
  id: id(),
  companyId: companyId(),
  userId: text('user_id'),
  role: text('role', { enum: ['owner', 'manager', 'employee'] }).notNull().default('employee'),
  fullName: text('full_name').notNull(),
  email: text('email'),
  phone: text('phone'),
  notes: text('notes'),
  deactivatedAt: at('deactivated_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  /** Only for managers: they see and plan only the events and people of their teams */
  seesOnlyTeams: boolean('sees_only_teams').notNull().default(false),
})

export const invitations = pgTable('invitations', {
  id: id(),
  companyId: companyId(),
  employeeId: uuid('employee_id').notNull(),
  email: text('email').notNull(),
  tokenHash: text('token_hash').notNull(),
  invitedBy: uuid('invited_by'),
  expiresAt: at('expires_at').notNull().defaultNow(), // the database default is 7 days
  acceptedAt: at('accepted_at'),
  revokedAt: at('revoked_at'),
  createdAt: createdAt(),
})

export const equipmentCategories = pgTable('equipment_categories', {
  id: id(),
  companyId: companyId(),
  name: text('name').notNull(),
})

export const equipmentItems = pgTable('equipment_items', {
  id: id(),
  companyId: companyId(),
  categoryId: uuid('category_id'),
  itemGroup: text('item_group', { enum: ['musical', 'miscellaneous'] }).notNull(),
  name: text('name').notNull(),
  brand: text('brand'),
  model: text('model'),
  tracking: text('tracking', { enum: ['individual', 'bulk'] }).notNull(),
  bulkQuantity: integer('bulk_quantity'),
  notes: text('notes'),
  archivedAt: at('archived_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const equipmentUnits = pgTable('equipment_units', {
  id: id(),
  companyId: companyId(),
  itemId: uuid('item_id').notNull(),
  assetLabel: text('asset_label').notNull(),
  serialNumber: text('serial_number'),
  condition: text('condition', { enum: ['good', 'worn', 'damaged'] }).notNull().default('good'),
  status: text('status', { enum: ['in_service', 'out_of_service', 'retired'] }).notNull().default('in_service'),
  notes: text('notes'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const events = pgTable('events', {
  id: id(),
  companyId: companyId(),
  name: text('name').notNull(),
  locationName: text('location_name').notNull(),
  locationAddress: text('location_address'),
  timeZone: text('time_zone').notNull(),
  startsAt: at('starts_at').notNull(),
  endsAt: at('ends_at').notNull(),
  gearOutAt: at('gear_out_at').notNull(),
  gearBackAt: at('gear_back_at').notNull(),
  status: text('status', { enum: ['tentative', 'confirmed', 'cancelled'] }).notNull().default('tentative'),
  calledOffAt: at('called_off_at'),
  notes: text('notes'),
  version: integer('version').notNull().default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const eventShifts = pgTable('event_shifts', {
  id: id(),
  companyId: companyId(),
  eventId: uuid('event_id').notNull(),
  name: text('name').notNull(),
  startsAt: at('starts_at').notNull(),
  endsAt: at('ends_at').notNull(),
  createdAt: createdAt(),
})

export const shiftAssignments = pgTable('shift_assignments', {
  companyId: companyId(),
  eventId: uuid('event_id').notNull(),
  shiftId: uuid('shift_id').notNull(),
  employeeId: uuid('employee_id').notNull(),
  duty: text('duty'),
  response: text('response', { enum: ['pending', 'accepted', 'declined'] }).notNull().default('pending'),
  askedAt: at('asked_at'),
  askedBecause: text('asked_because', { enum: ['assigned', 'times_changed', 'restored', 'asked_again'] }).notNull().default('assigned'),
  respondedAt: at('responded_at'),
  respondedBy: uuid('responded_by'),
  answeredAt: at('answered_at'),
  assignedBy: uuid('assigned_by'),
  createdAt: createdAt(),
})

export const crewOverlapConfirmations = pgTable('crew_overlap_confirmations', {
  companyId: companyId(),
  employeeId: uuid('employee_id').notNull(),
  shiftId: uuid('shift_id').notNull(),
  otherShiftId: uuid('other_shift_id').notNull(),
  confirmedBy: uuid('confirmed_by').notNull(),
  confirmedAt: at('confirmed_at').notNull().defaultNow(),
})

export const eventUnits = pgTable('event_units', {
  id: id(),
  companyId: companyId(),
  eventId: uuid('event_id').notNull(),
  unitId: uuid('unit_id').notNull(),
  ownGearOutAt: at('own_gear_out_at'),
  ownGearBackAt: at('own_gear_back_at'),
  createdAt: createdAt(),
})

export const eventBulkItems = pgTable('event_bulk_items', {
  id: id(),
  companyId: companyId(),
  eventId: uuid('event_id').notNull(),
  itemId: uuid('item_id').notNull(),
  quantity: integer('quantity').notNull(),
  ownGearOutAt: at('own_gear_out_at'),
  ownGearBackAt: at('own_gear_back_at'),
  createdAt: createdAt(),
})

/** Both kinds of gear line in one list, with the times that count. */
export const eventEquipment = pgView('event_equipment', {
  companyId: uuid('company_id').notNull(),
  eventId: uuid('event_id').notNull(),
  lineId: uuid('line_id').notNull(),
  itemId: uuid('item_id').notNull(),
  itemName: text('item_name').notNull(),
  unitId: uuid('unit_id'), // null = bulk line
  assetLabel: text('asset_label'),
  quantity: integer('quantity').notNull(),
  gearOutAt: at('gear_out_at').notNull(),
  gearBackAt: at('gear_back_at').notNull(),
  hasOwnTimes: boolean('has_own_times').notNull(),
  needsReplacement: boolean('needs_replacement').notNull(),
}).existing()

export const teams = pgTable('teams', {
  id: id(),
  companyId: companyId(),
  name: text('name').notNull(),
  createdAt: createdAt(),
})

export const teamMembers = pgTable('team_members', {
  companyId: companyId(),
  teamId: uuid('team_id').notNull(),
  employeeId: uuid('employee_id').notNull(),
  isLeader: boolean('is_leader').notNull().default(false),
})

/** The teams that work on an event: they decide who sees it */
export const eventTeams = pgTable('event_teams', {
  companyId: companyId(),
  eventId: uuid('event_id').notNull(),
  teamId: uuid('team_id').notNull(),
})

/** To disconnect, set `endedAt`: the worker empties the calendar, gives the permission back and deletes the row. */
export const calendarConnections = pgTable('calendar_connections', {
  id: id(),
  companyId: companyId(),
  employeeId: uuid('employee_id').notNull(),
  kind: text('kind', { enum: ['personal', 'company'] }).notNull(),
  googleSub: text('google_sub').notNull(),
  googleEmail: text('google_email').notNull(),
  /** Encrypted: src/lib/secret-box.ts */
  refreshToken: text('refresh_token').notNull(),
  sharesBusy: boolean('shares_busy').notNull().default(false),
  calendarId: text('calendar_id'),
  calendarLabel: text('calendar_label'),
  endedAt: at('ended_at'),
  refusedAt: at('refused_at'),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: at('next_attempt_at').notNull().defaultNow(),
  lastError: text('last_error'),
  syncedAt: at('synced_at'),
  createdAt: createdAt(),
})

export const calendarEntries = pgTable('calendar_entries', {
  companyId: companyId(),
  connectionId: uuid('connection_id').notNull(),
  subjectId: uuid('subject_id').notNull(),
  contentHash: text('content_hash').notNull(),
  endsAt: at('ends_at').notNull(),
})

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: id(),
  companyId: companyId(),
  employeeId: uuid('employee_id').notNull(),
  endpoint: text('endpoint').notNull(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  deviceName: text('device_name'),
  createdAt: createdAt(),
})

export const savedRequests = pgTable('saved_requests', {
  companyId: companyId(),
  userId: text('user_id').notNull(),
  key: uuid('key').notNull(),
  createdAt: createdAt(),
})

export const notificationKinds = ['cancelled', 'times_changed', 'assigned', 'asked_again', 'removed', 'location_changed', 'declined'] as const
export type NotificationKind = (typeof notificationKinds)[number]

/** One entry per shift, as written by app.tell_crew(). Name and old times are those before the save. */
export type NotificationChange = {
  shift_id: string
  change: NotificationKind
  name?: string
  old_starts_at?: string
  old_ends_at?: string
  /** The event's time zone before the save, only if it changed. Old times are to be shown in it. */
  old_time_zone?: string
  undid_yes?: true
}

export const notifications = pgTable('notifications', {
  id: id(),
  companyId: companyId(),
  employeeId: uuid('employee_id').notNull(),
  eventId: uuid('event_id').notNull(),
  kind: text('kind', { enum: notificationKinds }).notNull(),
  shiftStartsAt: at('shift_starts_at'),
  data: jsonb('data').$type<{ changes: NotificationChange[]; old_place?: [string, string | null]; employee_id?: string }>().notNull(),
  isUrgent: boolean('is_urgent').notNull().default(false),
  handledAt: at('handled_at'),
  createdAt: createdAt(),
})

export const notificationDeliveries = pgTable('notification_deliveries', {
  companyId: companyId(),
  notificationId: uuid('notification_id').notNull(),
  channel: text('channel', { enum: ['email', 'push', 'sms'] }).notNull(),
  status: text('status', { enum: ['pending', 'sent', 'failed', 'skipped'] }).notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: at('next_attempt_at').notNull().defaultNow(),
  sentAt: at('sent_at'),
  lastError: text('last_error'),
  toldUntil: at('told_until'),
  toldShifts: uuid('told_shifts').array(),
  toldPlace: boolean('told_place'),
})

export const auditLog = pgTable('audit_log', {
  id: bigint('id', { mode: 'number' }).primaryKey(),
  companyId: companyId(),
  at: at('at').notNull(),
  actorUserId: text('actor_user_id'),
  tableName: text('table_name').notNull(),
  subjectId: uuid('subject_id').notNull(),
  action: text('action', { enum: ['insert', 'update', 'delete'] }).notNull(),
  changes: jsonb('changes').notNull(),
})
