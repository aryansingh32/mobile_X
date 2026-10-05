import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useReducedMotion } from '../../hooks/useReducedMotion';

/**
 * Depth + parallax system.
 *
 * A port of the 6-layer depth model to React Native. The web version of this
 * idea leans on CSS `filter: blur()` and `clip-path`; neither exists here, so:
 *
 *   - "blur" is faked with stacked, low-opacity concentric rounded views
 *     (the falloff-ring trick HomeScreen already used for its header glow),
 *   - parallax is driven by a shared Animated scrollY rather than a scroll
 *     listener, so everything runs on the native driver and never touches
 *     the JS thread while the finger is down.
 *
 * Only `transform` and `opacity` are animated — the two properties RN can
 * hand to the native driver, and the RN equivalent of the web rule about
 * sticking to GPU-safe properties. Nothing here animates layout.
 *
 * Every layer honours the OS "Reduce Motion" setting: parallax collapses to
 * a static layer rather than being merely slowed down.
 */

/** Parallax rate per depth level. 1.0 == moves exactly with content. */
export const DEPTH_RATE: Record<number, number> = {
  0: 0.10, // far background
  1: 0.25, // glow / atmosphere
  2: 0.50, // mid decoration
  3: 0.80, // main objects
  4: 1.00, // UI / text
  5: 1.20, // foreground FX
};

type DepthLayerProps = {
  depth: 0 | 1 | 2 | 3 | 4 | 5;
  /** Shared scroll position driving the parallax. */
  scrollY?: Animated.Value;
  /**
   * How far the layer may drift, in px, across `distance` of scrolling.
   * Kept small — on a phone, generous parallax reads as jitter, not depth.
   */
  drift?: number;
  distance?: number;
  /** Decorative layers are hidden from screen readers. */
  decorative?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
};

export const DepthLayer: React.FC<DepthLayerProps> = ({
  depth,
  scrollY,
  drift = 40,
  distance = 320,
  decorative = depth !== 4,
  style,
  children,
}) => {
  const reducedMotion = useReducedMotion();

  const translateY = useMemo(() => {
    if (!scrollY || reducedMotion) return null;
    // Layers behind the content (rate < 1) lag it; foreground FX (rate > 1)
    // outrun it. That difference is the whole illusion.
    const rate = DEPTH_RATE[depth] ?? 1;
    const offset = (1 - rate) * drift;
    return scrollY.interpolate({
      inputRange: [0, distance],
      outputRange: [0, offset],
      extrapolate: 'clamp',
    });
  }, [scrollY, reducedMotion, depth, drift, distance]);

  return (
    <Animated.View
      pointerEvents={decorative ? 'none' : 'box-none'}
      accessibilityElementsHidden={decorative}
      importantForAccessibility={decorative ? 'no-hide-descendants' : 'auto'}
      style={[style, translateY ? { transform: [{ translateY }] } : null]}
    >
      {children}
    </Animated.View>
  );
};

/**
 * Slow idle float for a hero element, so it is never completely static.
 *
 * Returns a transform-ready value; 6–14s period on purpose. Anything faster
 * reads as a fidget rather than as weight. Returns a frozen value under
 * Reduce Motion — the loop is never started at all, rather than started and
 * hidden, so it costs nothing.
 */
export const useFloatLoop = (amplitude = 6, durationMs = 9000) => {
  const value = useRef(new Animated.Value(0)).current;
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (reducedMotion) return;

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(value, {
          toValue: 1,
          duration: durationMs / 2,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(value, {
          toValue: 0,
          duration: durationMs / 2,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [value, reducedMotion, durationMs]);

  // Memoized: a bare `value.interpolate(...)` in the render body builds a new
  // AnimatedInterpolation node every render, and returning a fresh style
  // object forces RN to tear down and re-attach the native animated node each
  // time the host component re-renders. On a screen that re-renders on every
  // balance tick that is pure waste on the UI thread.
  return useMemo(() => {
    if (reducedMotion) return { transform: [] as never[] };
    return {
      transform: [
        { translateY: value.interpolate({ inputRange: [0, 1], outputRange: [0, -amplitude] }) },
      ],
    };
  }, [value, reducedMotion, amplitude]);
};

type GlowBlobProps = {
  size: number;
  color: string;
  /** Peak opacity at the centre; each ring steps down from here. */
  intensity?: number;
  rings?: number;
  style?: StyleProp<ViewStyle>;
};

/**
 * Soft radial glow, approximated without a blur filter.
 *
 * RN has no `filter: blur()`, and expo-blur only blurs what is *behind* a
 * view, which is the wrong tool for emitting light. Concentric rounded views
 * at decreasing size and increasing opacity produce a convincing falloff and
 * cost nothing to composite.
 */
export const GlowBlob: React.FC<GlowBlobProps> = ({ size, color, intensity = 0.18, rings = 3, style }) => (
  <View pointerEvents="none" style={[styles.blobWrap, { width: size, height: size }, style]}>
    {Array.from({ length: rings }).map((_, i) => {
      const t = i / rings;
      const ringSize = size * (1 - t * 0.55);
      return (
        <View
          key={i}
          style={[
            styles.blobRing,
            {
              width: ringSize,
              height: ringSize,
              borderRadius: ringSize / 2,
              backgroundColor: color,
              opacity: intensity * (0.45 + t * 0.9),
            },
          ]}
        />
      );
    })}
  </View>
);

type AuroraBackdropProps = {
  /** Vertical gradient behind everything — the depth-0 plate. */
  colors: readonly [string, string, ...string[]];
  locations?: readonly [number, number, ...number[]];
  scrollY?: Animated.Value;
  /** Glow blobs forming the depth-1 atmosphere. */
  blobs?: { size: number; color: string; intensity?: number; top?: number; left?: number; right?: number }[];
  style?: StyleProp<ViewStyle>;
};

/**
 * The depth-0 + depth-1 plate that stops a screen reading as a flat block.
 *
 * WalletScreen's hero was a solid `#161616` rectangle with a hairline border;
 * HomeScreen already hand-rolled a gradient plus glow rings. This generalises
 * that treatment so both screens share one atmosphere implementation instead
 * of one screen having it and the other not.
 */
const AuroraBackdropImpl: React.FC<AuroraBackdropProps> = ({ colors, locations, scrollY, blobs = [], style }) => (
  <View pointerEvents="none" style={[StyleSheet.absoluteFill, style]}>
    <DepthLayer depth={0} scrollY={scrollY} drift={28} style={StyleSheet.absoluteFill}>
      <LinearGradient colors={colors} locations={locations} style={StyleSheet.absoluteFill} />
    </DepthLayer>

    <DepthLayer depth={1} scrollY={scrollY} drift={56} style={StyleSheet.absoluteFill}>
      {blobs.map((blob, i) => (
        <GlowBlob
          key={i}
          size={blob.size}
          color={blob.color}
          {...(blob.intensity !== undefined ? { intensity: blob.intensity } : {})}
          style={{
            position: 'absolute',
            ...(blob.top !== undefined ? { top: blob.top } : {}),
            ...(blob.left !== undefined ? { left: blob.left } : {}),
            ...(blob.right !== undefined ? { right: blob.right } : {}),
          }}
        />
      ))}
    </DepthLayer>
  </View>
);

/**
 * Memoized because it is pure decoration that never depends on screen state:
 * it sits behind heroes on screens (Wallet, Home) that re-render on every
 * balance, XP and ad-state change, and re-rendering the gradient plus its
 * glow rings on each of those is wasted work.
 *
 * Callers must pass a stable `blobs` reference (hoist it to a module
 * constant) — an inline array literal is a new object every render and
 * defeats this entirely.
 */
export const AuroraBackdrop = React.memo(AuroraBackdropImpl);

const styles = StyleSheet.create({
  blobWrap: { alignItems: 'center', justifyContent: 'center' },
  blobRing: { position: 'absolute' },
});
