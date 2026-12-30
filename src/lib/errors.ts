import { DbError } from '@/db/errors'

/** Reasons the app refuses something. Each has a text in messages/en/errors.json, with the same key. */
export const errorCodes = [
  'not_signed_in', 'forbidden', 'not_found', 'invalid', 'reload', 'unexpected', 'offline', 'no_answer', 'not_loaded', 'already_saved', 'app_updated',
  // gear
  'unit_double_booked', 'bulk_not_enough', 'unit_not_bookable', 'equipment_still_booked', 'line_repeated', 'own_times_order',
  'gear_back_in_past', 'event_over', 'not_enough_free', 'gear_conflicts', 'gear_is_back', 'quantity_limit',
  // events and crew
  'event_times_order', 'shift_times_order', 'event_closed', 'event_cancelled', 'event_not_confirmed', 'status_step', 'shift_over',
  'shift_changed', 'place_changed', 'already_on_shift', 'employee_inactive', 'overlap_needs_confirmation', 'gear_already_out', 'gear_just_left', 'local_time_missing',
  'local_time_twice', 'time_far_off', 'time_too_long', 'restore_too_late', 'event_called_off',
  // inventory
  'label_taken', 'category_taken', 'item_exists', 'tracking_locked', 'has_history',
  // people
  'last_owner', 'email_needed', 'email_in_use', 'email_of_colleague', 'invitation_invalid', 'sign_in_by_others', 'phone_invalid', 'mail_not_sent', 'wrong_password', 'password_short', 'too_many_attempts',
  // teams
  'team_taken', 'team_needed',
  // Google
  'google_failed', 'google_cancelled', 'google_unknown', 'google_taken', 'google_calendar_refused', 'last_way_to_sign_in',
] as const
export type ErrorCode = (typeof errorCodes)[number]

/** An expected refusal, shown to the person. `details` may only hold what that person is allowed to see. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly details?: Record<string, unknown>,
  ) {
    super(code)
    this.name = 'AppError'
  }
}

/** Rule names in the database, and what the app calls them. The app checks first; these are the safety net. */
const byConstraint: Record<string, ErrorCode> = {
  event_units_no_double_booking: 'unit_double_booked',
  bulk_stock_not_exceeded: 'bulk_not_enough',
  event_units_unit_bookable: 'unit_not_bookable',
  equipment_still_booked: 'equipment_still_booked',
  event_units_line_not_repeated: 'line_repeated',
  event_bulk_items_line_not_repeated: 'line_repeated',
  event_units_own_times_in_order: 'own_times_order',
  event_bulk_items_own_times_in_order: 'own_times_order',
  events_times_in_order: 'event_times_order',
  events_status_step: 'status_step',
  events_called_off: 'event_called_off',
  event_shifts_times_in_order: 'shift_times_order',
  shift_assignments_asked_before_yes: 'event_not_confirmed',
  shift_assignments_pkey: 'already_on_shift',
  equipment_units_label_key: 'label_taken',
  equipment_categories_name_key: 'category_taken',
  equipment_units_company_id_item_id_tracking_fkey: 'tracking_locked',
  event_bulk_items_company_id_item_id_tracking_fkey: 'tracking_locked',
  equipment_items_company_id_category_id_fkey: 'not_found',
  event_units_company_id_unit_id_fkey: 'not_found', // the unit was deleted at the same moment
  employees_phone_international: 'phone_invalid',
  companies_phone_international: 'phone_invalid',
  company_keeps_an_owner: 'last_owner',
  teams_name_key: 'team_taken',
  event_teams_company_id_team_id_fkey: 'not_found', // the team was deleted at the same moment
  accounts_provider_id_account_id_key: 'google_taken',
  saved_requests_pkey: 'already_saved',
}

/** For a page: what its address names does not exist, belongs to someone else, or can be no id at all. */
export const isMissing = (error: unknown) => ['not_found', 'invalid'].includes(toAppError(error).code)

/** Turns any error into a code the screens can show. */
export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error
  if (error instanceof DbError) {
    if (error.constraint && byConstraint[error.constraint]) return new AppError(byConstraint[error.constraint]!)
    if (error.code === '22P02') return new AppError('not_found') // an id in the address that is not an id
    if (['22021', '22P05', '22007', '22008'].includes(error.code ?? '')) return new AppError('invalid') // characters or dates that the database cannot hold
    if (error.code === '28000') return new AppError('invitation_invalid')
  }
  return new AppError('unexpected')
}
