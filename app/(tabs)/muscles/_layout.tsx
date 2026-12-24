import { Navigator, useIsFocused, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { MuscleAtlas } from '@/components/MuscleAtlas';
import { useWebInert } from '@/hooks/use-web-inert';
import { muscleMapProjection } from '@/services/muscle-map-service';
import { useUserStore } from '@/stores/user-store';

export const unstable_settings = { initialRouteName: 'index' };

export default function MuscleAtlasLayout() {
  return (
    <Navigator initialRouteName="index">
      <AtlasContent />
    </Navigator>
  );
}

function AtlasContent() {
  const router = useRouter();
  const { state, navigation, NavigationContent } = Navigator.useContext();
  const activeTab = useIsFocused();
  const goal = useUserStore((user) => user.profile.goal);
  const route = state.routes[state.index];
  const browsing = route?.name === 'browse';
  const atlasActive = activeTab && !browsing;
  const atlasSurface = useWebInert(!atlasActive);
  const panel = browsing ? state.routes[state.index - 1] : route;
  const params = panel?.name === 'panel' ? panel.params : undefined;
  const selectedId = params && 'id' in params && typeof params.id === 'string' ? params.id : undefined;
  const selected = selectedId ? muscleMapProjection(selectedId)?.muscle : undefined;

  const closePanel = () => {
    if (state.index > 0) navigation.goBack();
    else router.replace('/muscles');
  };

  return (
    <NavigationContent>
      <View ref={atlasSurface} style={[styles.body, browsing && styles.hidden]}>
        <MuscleAtlas
          active={atlasActive}
          selected={selected}
          onBack={() => {
            if (selected) closePanel();
            else if (router.canGoBack()) router.back();
            else router.replace('/library');
          }}
          onSelect={(id) => {
            if (route?.name === 'panel') navigation.setParams({ id });
            else router.push({ pathname: '/muscles/panel', params: { id } });
          }}
          onClose={closePanel}
          onBrowse={() => {
            if (selected) router.push({ pathname: '/muscles/browse', params: { muscle: selected.id, goal } });
          }}
        />
      </View>
      <Navigator.Slot />
    </NavigationContent>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1 },
  hidden: { display: 'none' },
});
