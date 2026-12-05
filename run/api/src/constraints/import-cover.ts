import type { ConstraintMap } from '../constraints.js';

const map: ConstraintMap = {
  event_covers_pkey: { status: 500, code: 'internal' },
  event_covers_event_id_fkey: { status: 404, code: 'not_found' },
  event_covers_mime_chk: { status: 400, code: 'unsupported_media_type' },
};
export default map;
