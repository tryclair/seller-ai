import { sellerJob } from './factory';
import { returns } from './fields';
import { mapReturn } from './mappers';
export default sellerJob('sp_returns', {
  lookbackDays: 59,
  exactTimes: true,
  columns: returns,
  key: ['return_event_id'],
  reportType: 'GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE',
  blockedReason:
    'Enable only after a real return report confirms return_event_id (RMA or source event identity).',
  mapper: mapReturn,
});
