/**
 * Reusable Mobile Freshness Badge Component
 * Traceability: PondFish Complete Design System (Freshness Indicator Specification)
 * Maps GREEN / GREY / RED states to visual badges.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { colors } from '../theme/colors';

export default function FreshnessBadge({ freshness, style }) {
  if (!freshness || (!freshness.state && !freshness.label)) {
    return null;
  }

  const state = freshness.state || 'UNKNOWN';
  let label = freshness.label;
  let badgeColor = colors.freshGreen;
  let badgeBg = 'rgba(22, 163, 74, 0.14)';
  let dotColor = colors.freshGreen;

  if (state === 'GREY') {
    label = label || '24–48h Standard Freshness';
    badgeColor = colors.freshGrey;
    badgeBg = 'rgba(100, 116, 139, 0.15)';
    dotColor = colors.freshGrey;
  } else if (state === 'RED') {
    label = label || '48h+ Markdown';
    badgeColor = colors.freshRed;
    badgeBg = 'rgba(220, 38, 38, 0.14)';
    dotColor = colors.freshRed;
  } else if (state === 'GREEN') {
    label = label || '0–24h Fresh Catch';
  } else {
    label = label || 'Fresh Arrival';
    badgeColor = '#0369A1';
    badgeBg = 'rgba(2, 132, 199, 0.12)';
    dotColor = '#0284C7';
  }

  return (
    <View style={[styles.badge, { backgroundColor: badgeBg }, style]}>
      <View style={[styles.dot, { backgroundColor: dotColor }]} />
      <Text style={[styles.text, { color: badgeColor }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    alignSelf: 'flex-start',
    gap: 5,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  text: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
});
