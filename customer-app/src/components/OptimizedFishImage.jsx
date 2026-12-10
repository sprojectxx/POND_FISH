import React, { useState, useEffect, useRef } from 'react';
import { View, Text, Image, StyleSheet } from 'react-native';
import { isValidImageUri, resolveImageUri } from '../utils/image-validator';
import { api } from '../services/api';

export { isValidImageUri };

const SUPABASE_FISH_STORAGE_BASE =
  'https://urkxrefqtrwjfttrukhw.supabase.co/storage/v1/object/public/fish-assets';
const CDN_FAILOVER_TIMEOUT_MS = 3500;

function getAlternateFishUri(resolvedUri) {
  if (!resolvedUri || typeof resolvedUri !== 'string') return null;
  const match = resolvedUri.match(/^https?:\/\/pondfish-cdn\.[^/]+\.workers\.dev\/fish-assets\/(.+)$/i);
  if (!match || !match[1]) return null;
  return `${SUPABASE_FISH_STORAGE_BASE}/${match[1]}`;
}

/**
 * OptimizedFishImage
 * 
 * Reusable product image component providing safe remote image loading and error fallbacks:
 * 1. Validates remote URI presence before triggering native image decode.
 * 2. Fails over cleanly from stalled CDN proxy URLs to direct storage on timeout or error.
 * 3. Does not modify or rewrite image URLs with speculative CDN query parameters.
 * 4. Enables client-side image downsampling via resizeMethod="resize" on Android.
 * 5. Memoized to avoid unnecessary image reloading on parent component re-renders.
 */
function OptimizedFishImage({
  uri,
  style,
  resizeMode = 'cover',
  resizeMethod = 'resize',
  fallbackText = '🐟',
  fallbackStyle,
  testID,
}) {
  const [hasError, setHasError] = useState(false);
  const [useAlternate, setUseAlternate] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const loadedRef = useRef(false);
  const timerRef = useRef(null);

  const hasValidUri = isValidImageUri(uri);
  const primaryUri = hasValidUri ? resolveImageUri(uri, api?.getBaseUrl?.()) : null;
  const alternateUri = getAlternateFishUri(primaryUri);
  const activeUri = useAlternate && alternateUri ? alternateUri : primaryUri;

  // Reset error & failover state whenever URI prop changes
  useEffect(() => {
    setHasError(false);
    setUseAlternate(false);
    setRetryCount(0);
    loadedRef.current = false;
  }, [uri]);

  // If CDN proxy stalls without responding, fail over cleanly to direct object storage
  useEffect(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!activeUri || !alternateUri || useAlternate || hasError) {
      return undefined;
    }
    loadedRef.current = false;
    timerRef.current = setTimeout(() => {
      if (!loadedRef.current) {
        setUseAlternate(true);
      }
    }, CDN_FAILOVER_TIMEOUT_MS);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [activeUri, alternateUri, useAlternate, hasError]);

  const handleLoadSuccess = () => {
    loadedRef.current = true;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const handleLoadError = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (alternateUri && !useAlternate) {
      setUseAlternate(true);
      return;
    }
    if (retryCount < 1) {
      setRetryCount((c) => c + 1);
      return;
    }
    setHasError(true);
  };

  if (!hasValidUri || !activeUri || hasError) {
    return (
      <View
        style={[styles.fallbackContainer, style, fallbackStyle]}
        testID={testID ? `${testID}-fallback` : 'optimized-image-fallback'}
      >
        <Text style={styles.fallbackEmoji}>{fallbackText}</Text>
      </View>
    );
  }

  return (
    <Image
      key={`${activeUri}:${retryCount}`}
      source={{ uri: activeUri }}
      style={style}
      resizeMode={resizeMode}
      resizeMethod={resizeMethod}
      onLoad={handleLoadSuccess}
      onError={handleLoadError}
      testID={testID || 'optimized-image'}
    />
  );
}

const styles = StyleSheet.create({
  fallbackContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F1F5F9',
  },
  fallbackEmoji: {
    fontSize: 24,
  },
});

export default React.memo(OptimizedFishImage);

