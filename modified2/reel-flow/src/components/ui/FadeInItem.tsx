import React, { useEffect, useRef } from 'react';
import { Animated, StyleProp, ViewStyle } from 'react-native';
import { MOTION } from '../../constants/theme';
import { useReducedMotion } from '../../hooks/useReducedMotion';

type FadeInItemProps = {
  /** Position in the list — each item's entrance is delayed by index * delayStep. */
  index?: number;
  delayStep?: number;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
};

/**
 * One-shot fade + slide-up entrance for a list/grid item, staggered by
 * index. Several screens (Achievements, Daily Missions, Notifications,
 * Games grid) render their whole list with zero mount animation — content
 * just pops in instantly. This is the reusable version of the fade+
 * spring_soft pattern already used ad hoc in WalletScreen's hero,
 * RewardsScreen's header, and AllSetScreen's text reveal — pull it out here
 * instead of re-declaring the same two Animated.Values in every screen.
 */
export const FadeInItem: React.FC<FadeInItemProps> = ({ index = 0, delayStep = 60, children, style }) => {
  const fade = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(12)).current;
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    const delay = Math.min(index, 12) * delayStep; // cap so a long list doesn't feel sluggish to finish revealing

    // Under Reduce Motion, keep the opacity fade (which conveys "this is
    // arriving") but drop the translation and the stagger delay. A slide is
    // still vestibular motion, and a long staggered cascade is exactly the
    // sort of sequential movement the setting exists to suppress.
    if (reducedMotion) {
      translateY.setValue(0);
      Animated.timing(fade, { toValue: 1, duration: MOTION.fast, useNativeDriver: true }).start();
      return;
    }

    Animated.parallel([
      Animated.timing(fade, { toValue: 1, duration: MOTION.base, delay, useNativeDriver: true }),
      Animated.spring(translateY, { toValue: 0, delay, useNativeDriver: true, ...MOTION.spring_soft }),
    ]).start();
    // Intentionally run once on mount only — this animates the item's
    // entrance, not its subsequent re-renders (e.g. a progress update).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reducedMotion]);

  return (
    <Animated.View style={[style, { opacity: fade, transform: [{ translateY }] }]}>
      {children}
    </Animated.View>
  );
};

export default FadeInItem;
