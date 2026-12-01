import { sellerJob } from './factory';
import { settlements } from './fields';
import { mapSettlement } from './mappers';
export default sellerJob('sp_settlements', {
  lookbackDays: 89,
  columns: settlements,
  mapper: mapSettlement,
  key: ['settlement_id', 'source_line'],
  reportType: 'GET_V2_SETTLEMENT_REPORT_DATA_FLAT_FILE_V2',
  acquisition: 'pregenerated',
  partitionKind: 'settlement',
  write: 'window',
});
