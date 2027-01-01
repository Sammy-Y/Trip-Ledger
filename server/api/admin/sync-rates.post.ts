import { db } from '../../utils/cf';
import { dailyMaintenance } from '../../utils/maintenance';
import { requireTaskSecret } from '../../utils/task-secret';

/** 手動觸發 + 給 scheduled task 當 self-fetch 後路用。順便清過期的 session。 */
export default defineEventHandler(async (event) => {
  const cfg = useRuntimeConfig(event);
  requireTaskSecret(event, cfg.taskSecret, import.meta.dev);
  return await dailyMaintenance(db(event), {
    base: cfg.fxBase as string,
    sourceUrl: cfg.fxSourceUrl as string,
  });
});
