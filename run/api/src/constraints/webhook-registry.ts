import type { ConstraintMap } from '../constraints.js';

const INTERNAL = { status: 500, code: 'internal' };
const map: ConstraintMap = {
  webhooks_pkey: INTERNAL,
  webhooks_seq_key: INTERNAL,
  webhooks_org_id_fkey: { status: 404, code: 'not_found' },
  webhooks_events_chk: { status: 400, code: 'validation_error' },
  webhooks_created_by_fkey: { status: 404, code: 'not_found' },
  webhooks_scope_chk: { status: 400, code: 'validation_error' },
  webhook_events_pkey: INTERNAL,
  webhook_events_org_id_fkey: { status: 404, code: 'not_found' },
  webhook_jobs_pkey: INTERNAL,
  webhook_jobs_event_id_fkey: INTERNAL,
  webhook_jobs_webhook_id_fkey: { status: 404, code: 'not_found' },
  webhook_jobs_status_chk: INTERNAL,
  webhook_jobs_attempts_chk: INTERNAL,
  webhook_deliveries_pkey: INTERNAL,
  webhook_deliveries_seq_key: INTERNAL,
  webhook_deliveries_webhook_id_fkey: { status: 404, code: 'not_found' },
};
export default map;
