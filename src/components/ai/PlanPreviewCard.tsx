import { ListChecks, Search } from 'lucide-react-native';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';

/** 两项本机操作都不依赖 AI 授权，查询也不带入对话。 */
export function PlanPreviewCard({ onOpen, onAsk }: { onOpen: () => void; onAsk: () => void }) {
  return (
    <SurfaceGroup>
      <SimpleMenuRow icon={Search} label="问我的记录" onPress={onAsk} />
      <SimpleMenuRow icon={ListChecks} label="查看本地训练方案" onPress={onOpen} last />
    </SurfaceGroup>
  );
}
