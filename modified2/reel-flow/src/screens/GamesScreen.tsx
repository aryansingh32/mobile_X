import { useShallow } from 'zustand/react/shallow';
import React, { useCallback, useImperativeHandle, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft } from 'lucide-react-native';
import { useAppStore } from '../store/useAppStore';
import { levelFromXp, useGameStatsStore } from '../store/useGameStatsStore';
import { fetchGamesFromOrigin, Game } from '../api/games';
import { GamePlayerOverlay, GamePlayerOverlayHandle } from '../components/ui/GamePlayerOverlay';
import { GameGridCard } from '../components/ui/GameGridCard';

// Lets the app's shared Android hardware-back handler close an open game
// (running the same ad-gated exit flow the in-app back arrow uses) instead
// of always closing the whole Games screen in one jump — see App.tsx.
export interface GamesScreenHandle {
  handleBack: () => boolean;
}

export const GamesScreen = React.forwardRef<GamesScreenHandle, { onBack: () => void }>(({ onBack }, ref) => {
  const insets = useSafeAreaInsets();
  const [selectedGame, setSelectedGame] = useState<Game | null>(null);
  const { games, setGames, trackEvent } = useAppStore(useShallow(s => ({ games: s.games, setGames: s.setGames, trackEvent: s.trackEvent })));
  const [loading, setLoading] = useState(games.length === 0);
  const xp = useGameStatsStore((s) => s.xp);
  const progress = levelFromXp(xp);
  const playerRef = useRef<GamePlayerOverlayHandle>(null);

  useImperativeHandle(ref, () => ({
    handleBack: () => playerRef.current?.handleBack() ?? false,
  }), []);

  // Home usually prefetches `games` into the shared store before this screen
  // is ever opened, so the common case is an instant, already-populated list
  // (loading starts false above). If it hasn't landed yet (e.g. Games opened
  // first), fetch here and gate on the real request instead of a fixed timer
  // — `fetchGamesFromOrigin` never throws (falls back to the bundled
  // metadata list on any error/timeout), so this always resolves.
  React.useEffect(() => {
    if (games.length > 0) {
      setLoading(false);
      return;
    }
    let mounted = true;
    fetchGamesFromOrigin().then((fetched) => {
      if (!mounted) return;
      setGames(fetched);
      setLoading(false);
    });
    return () => { mounted = false; };
  }, [games.length, setGames]);

  const handleGamePress = useCallback((game: Game) => {
    trackEvent('GAMES_PLAYED', 1);
    setSelectedGame(game);
  }, [trackEvent]);

  const renderGame = useCallback(({ item }: { item: any }) => (
    <GameGridCard game={item} onPress={handleGamePress} />
  ), [handleGamePress]);

  return (
    <View style={styles.root}>
      <GamePlayerOverlay
        ref={playerRef}
        selectedGame={selectedGame}
        onExit={() => setSelectedGame(null)}
      />

      <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <TouchableOpacity style={styles.iconButton} onPress={onBack} accessibilityRole="button" accessibilityLabel="Back to home">
          <ArrowLeft color="#FFF" size={22} />
        </TouchableOpacity>
        <View style={styles.headerCopy}>
          <Text style={styles.kicker}>Arcade</Text>
          <Text style={styles.title}>All Games ({games.length})</Text>
        </View>
        <View style={styles.levelBox} accessibilityLabel={`Arcade level ${progress.level}`}>
          <Text style={styles.levelText}>Lv {progress.level}</Text>
          <View style={styles.levelTrack}>
            <View style={[styles.levelFill, { width: `${Math.round((progress.into / progress.needed) * 100)}%` }]} />
          </View>
          <Text style={styles.levelXp}>{progress.into}/{progress.needed} XP</Text>
        </View>
      </View>

      {loading ? (
        <View style={[styles.grid, styles.scrollContent]}>
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <View key={`shimmer-${i}`} style={styles.shimmerCard} />
          ))}
        </View>
      ) : games.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={styles.emptyText}>No games available right now.</Text>
        </View>
      ) : (
        // Windowed grid — this library ships 90+ games; a ScrollView.map()
        // over all of them mounted ~90 native view subtrees and kicked off
        // that many concurrent thumbnail fetches at once on screen open,
        // the single worst list-perf offender in the app on low-end devices.
        <FlatList
          data={games}
          keyExtractor={(game: any) => String(game.id)}
          renderItem={renderGame}
          numColumns={2}
          columnWrapperStyle={styles.gridRow}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          initialNumToRender={8}
          maxToRenderPerBatch={6}
          windowSize={7}
          removeClippedSubviews={Platform.OS === 'android'}
        />
      )}
    </View>
  );
});

GamesScreen.displayName = 'GamesScreen';

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#111',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 14,
    backgroundColor: '#1A1A1A',
  },
  iconButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#2A2A2A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: {
    marginLeft: 12,
    flex: 1,
  },
  levelBox: {
    alignItems: 'flex-end',
    minWidth: 92,
  },
  levelText: {
    color: '#FFD700',
    fontSize: 15,
    fontWeight: '900',
  },
  levelTrack: {
    width: 92,
    height: 5,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.12)',
    marginTop: 4,
    overflow: 'hidden',
  },
  levelFill: {
    height: '100%',
    backgroundColor: '#FFD700',
  },
  levelXp: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: 10,
    fontWeight: '700',
    marginTop: 3,
  },
  kicker: {
    color: '#FFD700',
    fontSize: 12,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  title: {
    color: '#FFF',
    fontSize: 24,
    fontWeight: '900',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  gridRow: {
    justifyContent: 'space-between',
  },
  emptyState: {
    padding: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: 14,
  },
  shimmerCard: {
    width: '48%',
    aspectRatio: 0.8,
    backgroundColor: '#222',
    borderRadius: 16,
    marginBottom: 16,
  },
});
