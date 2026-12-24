import { db } from '../../utils/cf';
import { runReminders } from '../../utils/reminders';
import { requireTaskSecret } from '../../utils/task-secret';

export default defineEventHandler(async (event) => {
  const cfg = useRuntimeConfig(event);
  requireTaskSecret(event, cfg.taskSecret, import.meta.dev);
  const nowIso = new Date().toISOString().replace('T', ' ').slice(0, 19);
  return await runReminders(db(event), {
    privateJwk: cfg.vapidPrivateJwk as string,
    publicKey: cfg.vapidPublicKey as string,
    subject: cfg.vapidSubject as string,
  }, nowIso);
});
