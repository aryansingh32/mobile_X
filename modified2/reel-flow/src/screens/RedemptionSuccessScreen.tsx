import React, { useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { VIBIcon } from '../components/ui/VIBIcon';
import { GiftBoxBurst } from '../components/ui/GiftBoxBurst';
import { COLORS, MOTION, SPACING, TYPOGRAPHY } from '../constants/theme';
import AppButton from '../components/ui/AppButton';

export type RedemptionSuccessScreenProps = {
  itemName: string;
  coinsSpent: number;
  detail?: React.ReactNode;
  title?: string;
  onDone: () => void;
};

// This is the payoff moment for the app's entire core loop — coins turned
// into a real reward — so it gets the same "box opens, coins burst, text
// staggers in" treatment as the onboarding reveal (AllSetScreen), reusing
// GiftBoxBurst which was already built for exactly this kind of moment but
// had never actually been wired into a screen. Static CheckCircle2 icon
// swapped out for it below.
export const RedemptionSuccessScreen: React.FC<RedemptionSuccessScreenProps> = ({ itemName, coinsSpent, detail, title, onDone }) => {
  const [opened, setOpened] = useState(false);
  const textFade = useRef(new Animated.Value(0)).current;
  const textY = useRef(new Animated.Value(14)).current;
  const footerFade = useRef(new Animated.Value(0)).current;

  const handleOpened = () => {
    setOpened(true);
    Animated.stagger(120, [
      Animated.parallel([
        Animated.timing(textFade, { toValue: 1, duration: MOTION.base, useNativeDriver: true }),
        Animated.spring(textY, { toValue: 0, useNativeDriver: true, ...MOTION.spring_soft }),
      ]),
      Animated.timing(footerFade, { toValue: 1, duration: MOTION.base, useNativeDriver: true }),
    ]).start();
  };

  return (
    <View style={styles.overlay}>
      <GiftBoxBurst size={140} onOpened={handleOpened} />
      <Animated.View style={{ opacity: textFade, transform: [{ translateY: textY }] }}>
        <Text style={styles.title}>{title || 'Congratulations!'}</Text>
        <Text style={styles.subtitle}>You have redeemed {itemName}</Text>
        {detail ? <Text style={styles.detail}>{detail}</Text> : null}
        {coinsSpent > 0 && (
          <View style={styles.coinsRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={styles.coinsText}>{coinsSpent} </Text>
              <VIBIcon size={24} animated />
              <Text style={styles.coinsText}> redeemed</Text>
            </View>
          </View>
        )}
      </Animated.View>
      <Animated.View style={{ opacity: footerFade }} pointerEvents={opened ? 'auto' : 'none'}>
        <AppButton label="Back to Home" onPress={onDone} fullWidth={false} style={styles.button} />
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: COLORS.bg_primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xxxl,
    zIndex: 50,
  },
  title: { ...TYPOGRAPHY.h1, color: COLORS.white, textAlign: 'center', marginTop: SPACING.xl },
  subtitle: { ...TYPOGRAPHY.body, color: COLORS.white_80, marginTop: SPACING.sm, textAlign: 'center' },
  detail: { ...TYPOGRAPHY.caption, color: COLORS.white_55, marginTop: SPACING.sm, textAlign: 'center' },
  coinsRow: { marginTop: SPACING.lg },
  coinsText: { ...TYPOGRAPHY.h2, color: COLORS.yellow, fontWeight: '800' },
  button: { marginTop: SPACING.xxl, paddingHorizontal: SPACING.xxxl },
});

export default RedemptionSuccessScreen;
