import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Dimensions, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import * as Clipboard from 'expo-clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CheckCircle2, Clock, Copy } from 'lucide-react-native';
import { VIBIcon } from '../components/ui/VIBIcon';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { triggerHaptic } from '../utils/haptics';
import { COLORS } from '../constants/theme';

export type RedemptionSuccessScreenProps = {
  itemName: string;
  coinsSpent: number;
  /** 'delivered' when a code was issued instantly; otherwise it awaits review. */
  status?: 'pending' | 'delivered';
  code?: string;
  /** Extra line under the receipt (e.g. a voucher serial number). */
  detail?: React.ReactNode;
  title?: string;
  onDone: () => void;
};

const { width: W, height: H } = Dimensions.get('window');
const HERO = Math.min(W * 0.58, 240);
const RAY_COUNT = 12;
const COIN_COUNT = 10;

/**
 * The payoff moment of the app's core loop: coins turned into a real reward.
 * Built in depth layers so it reads as a scene rather than a flat card:
 *   0  gradient backdrop, warming to gold at the centre
 *   1  breathing glow behind the chest
 *   2  slowly turning light rays
 *   3  the chest (hero): springs in, then floats
 *   4  title, receipt and button, rising in sequence
 *   5  VIB coins bursting out of the chest, and twinkling sparkles
 * Only transform/opacity animate (native driver). Reduce Motion shows the
 * final state with no loops.
 */
export const RedemptionSuccessScreen: React.FC<RedemptionSuccessScreenProps> = ({
  itemName, coinsSpent, status = 'pending', code, detail, title, onDone,
}) => {
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const [copied, setCopied] = useState(false);

  const heroIn = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const float = useRef(new Animated.Value(0)).current;
  const glow = useRef(new Animated.Value(0)).current;
  const rays = useRef(new Animated.Value(0)).current;
  const burst = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const twinkle = useRef(new Animated.Value(0)).current;
  const lines = useRef([0, 1, 2, 3].map(() => new Animated.Value(reduced ? 1 : 0))).current;

  const coins = useMemo(
    () => Array.from({ length: COIN_COUNT }, (_, i) => {
      const angle = (i / COIN_COUNT) * Math.PI * 2 + (i % 2 ? 0.25 : -0.1);
      const dist = HERO * (0.75 + (i % 3) * 0.2);
      return { dx: Math.cos(angle) * dist, dy: Math.sin(angle) * dist * 0.8 - HERO * 0.25, size: 18 + (i % 3) * 6, spin: `${(i % 2 ? 1 : -1) * (120 + i * 25)}deg` };
    }),
    [],
  );
  const sparkles = useMemo(
    () => Array.from({ length: 14 }, (_, i) => ({
      x: ((i * 73) % 100) / 100 * W,
      y: ((i * 41) % 100) / 100 * H * 0.42,
      size: 3 + (i % 3) * 2,
      phase: (i % 4) / 4,
    })),
    [],
  );

  useEffect(() => {
    triggerHaptic('success', 'haptics_ad_reward');
    if (reduced) return;

    const loops = [
      Animated.loop(Animated.sequence([
        Animated.timing(float, { toValue: 1, duration: 3000, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(float, { toValue: 0, duration: 3000, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ])),
      Animated.loop(Animated.sequence([
        Animated.timing(glow, { toValue: 1, duration: 2400, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(glow, { toValue: 0, duration: 2400, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])),
      Animated.loop(Animated.timing(rays, { toValue: 1, duration: 40000, easing: Easing.linear, useNativeDriver: true })),
      Animated.loop(Animated.timing(twinkle, { toValue: 1, duration: 2200, easing: Easing.linear, useNativeDriver: true })),
    ];

    Animated.sequence([
      Animated.spring(heroIn, { toValue: 1, friction: 5, tension: 70, useNativeDriver: true }),
      Animated.parallel([
        Animated.timing(burst, { toValue: 1, duration: 1100, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.stagger(110, lines.map((v) => Animated.spring(v, { toValue: 1, friction: 8, tension: 60, useNativeDriver: true }))),
      ]),
    ]).start();
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [reduced]);

  const rise = (v: Animated.Value) => ({
    opacity: v,
    transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [24, 0] }) }],
  });

  const copyCode = async () => {
    if (!code) return;
    await Clipboard.setStringAsync(code).catch(() => undefined);
    triggerHaptic('impact-light');
    setCopied(true);
  };

  const delivered = status === 'delivered';

  return (
    <View style={styles.root}>
      {/* depth 0 — backdrop */}
      <LinearGradient
        colors={['#0B0712', '#1A0F05', '#2A1704', '#0B0712']}
        locations={[0, 0.35, 0.5, 1]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />

      {/* depth 5 (far half) — sparkles across the sky */}
      {sparkles.map((s, i) => (
        <Animated.View
          key={`s${i}`}
          pointerEvents="none"
          style={[styles.sparkle, {
            left: s.x, top: s.y + insets.top, width: s.size, height: s.size, borderRadius: s.size / 2,
            opacity: reduced ? 0.5 : twinkle.interpolate({
              inputRange: [0, s.phase, Math.min(1, s.phase + 0.25), 1],
              outputRange: [0.15, 0.15, 0.95, 0.15],
            }),
          }]}
        />
      ))}

      <View style={[styles.stage, { marginTop: insets.top + 24 }]}>
        {/* depth 2 — light rays */}
        <Animated.View
          pointerEvents="none"
          style={[styles.rays, {
            opacity: heroIn.interpolate({ inputRange: [0, 1], outputRange: [0, 0.55] }),
            transform: [{ rotate: rays.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }],
          }]}
        >
          {Array.from({ length: RAY_COUNT }, (_, i) => (
            <View key={i} style={[styles.ray, { transform: [{ rotate: `${(360 / RAY_COUNT) * i}deg` }] }]}>
              <LinearGradient colors={['rgba(255,200,60,0)', 'rgba(255,200,60,0.18)', 'rgba(255,214,90,0.5)']} locations={[0, 0.55, 1]} style={styles.rayFill} />
            </View>
          ))}
        </Animated.View>

        {/* depth 1 — glow: stacked rings fake a soft radial falloff */}
        <Animated.View
          pointerEvents="none"
          style={[styles.glowWrap, {
            opacity: glow.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }),
            transform: [{ scale: glow.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1.06] }) }],
          }]}
        >
          {[1.5, 1.25, 1.0, 0.78, 0.58].map((f) => (
            <View key={f} style={[styles.glowRing, { width: HERO * f, height: HERO * f, borderRadius: HERO * f }]} />
          ))}
        </Animated.View>

        {/* depth 3 — hero */}
        <Animated.View
          style={{
            opacity: heroIn.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 1, 1] }),
            transform: [
              { translateY: float.interpolate({ inputRange: [0, 1], outputRange: [0, -10] }) },
              { scale: heroIn.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) },
            ],
          }}
        >
          <Image source={require('../../assets/images/chest.webp')} style={{ width: HERO, height: HERO * 0.88 }} contentFit="contain" />
        </Animated.View>

        {/* depth 5 — coin burst out of the chest */}
        {coins.map((c, i) => (
          <Animated.View
            key={`c${i}`}
            pointerEvents="none"
            style={[styles.coin, {
              opacity: burst.interpolate({ inputRange: [0, 0.1, 0.75, 1], outputRange: [0, 1, 1, reduced ? 0 : 0] }),
              transform: [
                { translateX: burst.interpolate({ inputRange: [0, 1], outputRange: [0, c.dx] }) },
                { translateY: burst.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0, c.dy, c.dy + 40] }) },
                { rotate: burst.interpolate({ inputRange: [0, 1], outputRange: ['0deg', c.spin] }) },
                { scale: burst.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0.3, 1.1, 0.8] }) },
              ],
            }]}
          >
            <VIBIcon size={c.size} animated={false} />
          </Animated.View>
        ))}
      </View>

      {/* depth 4 — copy, receipt, action */}
      <View style={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
        <Animated.Text style={[styles.eyebrow, rise(lines[0]!)]}>
          {delivered ? 'REWARD UNLOCKED' : 'REDEMPTION SUBMITTED'}
        </Animated.Text>
        <Animated.Text style={[styles.title, rise(lines[0]!)]}>{title || 'Congratulations!'}</Animated.Text>
        <Animated.Text style={[styles.subtitle, rise(lines[1]!)]}>
          {delivered ? `Your ${itemName} is ready.` : `Your ${itemName} request is in.`}
        </Animated.Text>

        <Animated.View style={[styles.receipt, rise(lines[2]!)]}>
          <View style={styles.row}>
            <Text style={styles.rowLabel}>Reward</Text>
            <Text style={styles.rowValue} numberOfLines={1}>{itemName}</Text>
          </View>
          {coinsSpent > 0 && (
            <View style={styles.row}>
              <Text style={styles.rowLabel}>VIB used</Text>
              <View style={styles.rowRight}>
                <Text style={styles.rowValueGold}>{coinsSpent.toLocaleString()}</Text>
                <VIBIcon size={16} style={{ marginLeft: 4 }} />
              </View>
            </View>
          )}
          <View style={[styles.row, styles.rowLast]}>
            <Text style={styles.rowLabel}>Status</Text>
            <View style={[styles.statusChip, delivered ? styles.chipDone : styles.chipPending]}>
              {delivered ? <CheckCircle2 size={13} color={COLORS.green} /> : <Clock size={13} color={COLORS.yellow} />}
              <Text style={[styles.chipText, { color: delivered ? COLORS.green : COLORS.yellow }]}>
                {delivered ? 'Delivered' : 'In review'}
              </Text>
            </View>
          </View>

          {code ? (
            <Pressable onPress={copyCode} style={({ pressed }) => [styles.codeBox, pressed && { opacity: 0.8 }]} accessibilityRole="button" accessibilityLabel="Copy code">
              <Text style={styles.code} selectable>{code}</Text>
              <View style={styles.copy}>
                <Copy size={14} color="#000" />
                <Text style={styles.copyText}>{copied ? 'Copied' : 'Copy'}</Text>
              </View>
            </Pressable>
          ) : null}
          {detail ? <Text style={styles.detail}>{detail}</Text> : null}
          {!delivered && (
            <Text style={styles.detail}>We'll notify you when it's sent. Track it any time under Wallet → Rewards.</Text>
          )}
        </Animated.View>

        <Animated.View style={[{ alignSelf: 'stretch' }, rise(lines[3]!)]}>
          <Pressable onPress={onDone} style={({ pressed }) => [styles.button, pressed && { transform: [{ scale: 0.98 }] }]} accessibilityRole="button">
            <LinearGradient colors={['#FFE27A', '#FFC400']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.buttonFill}>
              <Text style={styles.buttonText}>Done</Text>
            </LinearGradient>
          </Pressable>
        </Animated.View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFillObject, backgroundColor: '#0B0712', zIndex: 50 },
  stage: { height: HERO * 1.5, alignItems: 'center', justifyContent: 'center' },
  rays: { position: 'absolute', width: HERO * 2.6, height: HERO * 2.6, alignItems: 'center', justifyContent: 'center' },
  ray: { position: 'absolute', width: 18, height: HERO * 2.6, alignItems: 'center' },
  rayFill: { width: 18, height: HERO * 1.3 },
  glowWrap: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
  glowRing: { position: 'absolute', backgroundColor: 'rgba(255,184,0,0.09)' },
  coin: { position: 'absolute' },
  sparkle: { position: 'absolute', backgroundColor: '#FFE9A8' },
  content: { flex: 1, alignItems: 'center', paddingHorizontal: 24, justifyContent: 'flex-end' },
  eyebrow: { color: '#FFC400', fontSize: 12, fontWeight: '800', letterSpacing: 2.5 },
  title: { color: '#FFF', fontSize: 34, fontWeight: '900', marginTop: 6, textAlign: 'center' },
  subtitle: { color: 'rgba(255,255,255,0.75)', fontSize: 15, marginTop: 6, textAlign: 'center' },
  receipt: {
    alignSelf: 'stretch', marginTop: 22, padding: 16, borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: 'rgba(255,200,60,0.22)',
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(255,255,255,0.1)' },
  rowLast: { borderBottomWidth: 0 },
  rowLabel: { color: 'rgba(255,255,255,0.55)', fontSize: 13 },
  rowRight: { flexDirection: 'row', alignItems: 'center' },
  rowValue: { color: '#FFF', fontSize: 14, fontWeight: '700', flexShrink: 1, marginLeft: 16, textAlign: 'right' },
  rowValueGold: { color: '#FFD54A', fontSize: 15, fontWeight: '900' },
  statusChip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  chipPending: { backgroundColor: 'rgba(255,196,0,0.14)' },
  chipDone: { backgroundColor: 'rgba(46,204,113,0.14)' },
  chipText: { fontSize: 12, fontWeight: '800' },
  codeBox: { marginTop: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12, borderRadius: 14, backgroundColor: 'rgba(0,0,0,0.35)', borderWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(255,200,60,0.5)' },
  code: { color: '#FFF', fontSize: 16, fontWeight: '800', letterSpacing: 1.5, flexShrink: 1 },
  copy: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#FFC400', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, marginLeft: 10 },
  copyText: { color: '#000', fontWeight: '800', fontSize: 12 },
  detail: { color: 'rgba(255,255,255,0.55)', fontSize: 12, lineHeight: 17, marginTop: 10, textAlign: 'center' },
  button: { marginTop: 20, borderRadius: 16, overflow: 'hidden' },
  buttonFill: { paddingVertical: 16, alignItems: 'center' },
  buttonText: { color: '#1A1000', fontSize: 16, fontWeight: '900' },
});

export default RedemptionSuccessScreen;
