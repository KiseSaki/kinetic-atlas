import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import { planReminderSettings, supportsPlanReminders } from '@/services/notification-service';
import { useUserStore } from '@/stores/user-store';
import type { TrainingPlan } from '@/types/training';

function wantedReminders(plans: readonly TrainingPlan[]) {
  return plans.filter(({ archivedAt, reminderEnabled }) => !archivedAt && reminderEnabled).map(({ id }) => id).sort();
}

export function readPlanReminderIds() {
  const { plans, persistenceError, dataWriteFailed } = useUserStore.getState();
  return useUserStore.persist.hasHydrated() && !persistenceError && !dataWriteFailed ? wantedReminders(plans) : null;
}

/** 只在计划提醒意愿变化或回到前台时核对本机排程。 */
export function PlanReminderListener({ ready }: { ready: boolean }) {
  const wanted = useUserStore(useShallow((state) => wantedReminders(state.plans)));
  const dataWriteFailed = useUserStore((state) => state.dataWriteFailed);
  useEffect(() => {
    if (!ready || dataWriteFailed || !supportsPlanReminders()) return;
    const sync = () => { void planReminderSettings.run({ kind: 'sync' }, readPlanReminderIds); };
    sync();
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') sync(); });
    return () => subscription.remove();
  }, [ready, dataWriteFailed, wanted]);
  return null;
}
