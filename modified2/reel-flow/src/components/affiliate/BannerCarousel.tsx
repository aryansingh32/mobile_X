import React, { useEffect, useRef, useState } from 'react';
import { View, StyleSheet, FlatList, Dimensions, TouchableOpacity } from 'react-native';
import { Image } from 'expo-image';
import { AffiliateBanner } from '../../api/affiliate';
import { COLORS } from '../../constants/theme';

const { width: windowWidth } = Dimensions.get('window');
const BANNER_HEIGHT = 150;
const AUTO_SCROLL_MS = 4000;

interface Props {
  banners: AffiliateBanner[];
  onPress: (banner: AffiliateBanner) => void;
}

export const BannerCarousel: React.FC<Props> = ({ banners, onPress }) => {
  const listRef = useRef<FlatList>(null);
  const indexRef = useRef(0);
  const [activeIndex, setActiveIndex] = useState(0);
  // Sized to the space the parent gives it. A fixed window-32 width plus its
  // own 16px padding double-padded inside an already padded screen, so the
  // banner sat off-centre and was clipped on the right.
  const [bannerWidth, setBannerWidth] = useState(windowWidth - 32);
  const step = bannerWidth + 12;

  useEffect(() => {
    if (banners.length <= 1) return;
    const interval = setInterval(() => {
      indexRef.current = (indexRef.current + 1) % banners.length;
      listRef.current?.scrollToIndex({ index: indexRef.current, animated: true });
      setActiveIndex(indexRef.current);
    }, AUTO_SCROLL_MS);
    return () => clearInterval(interval);
  }, [banners.length]);

  if (banners.length === 0) return null;

  return (
    <View style={styles.container} onLayout={(e) => setBannerWidth(e.nativeEvent.layout.width)}>
      <FlatList
        ref={listRef}
        data={banners}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyExtractor={(item) => String(item.id)}
        pagingEnabled={false}
        snapToInterval={step}
        decelerationRate="fast"
        ItemSeparatorComponent={() => <View style={{ width: 12 }} />}
        onMomentumScrollEnd={(e) => {
          const idx = Math.round(e.nativeEvent.contentOffset.x / step);
          indexRef.current = idx;
          setActiveIndex(idx);
        }}
        getItemLayout={(_, index) => ({ length: step, offset: step * index, index })}
        renderItem={({ item }) => (
          <TouchableOpacity activeOpacity={0.9} onPress={() => onPress(item)}>
            <Image source={{ uri: item.imageUrl }} style={[styles.banner, { width: bannerWidth }]} contentFit="cover" cachePolicy="memory-disk" transition={150} />
          </TouchableOpacity>
        )}
      />
      {banners.length > 1 && (
        <View style={styles.dots}>
          {banners.map((_, idx) => (
            <View key={idx} style={[styles.dot, idx === activeIndex && styles.dotActive]} />
          ))}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { marginBottom: 4 },
  banner: {
    height: BANNER_HEIGHT,
    borderRadius: 18,
    backgroundColor: COLORS.bg_card,
  },
  dots: { flexDirection: 'row', justifyContent: 'center', marginTop: 10, gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: COLORS.white_30 },
  dotActive: { backgroundColor: COLORS.yellow, width: 16 },
});
